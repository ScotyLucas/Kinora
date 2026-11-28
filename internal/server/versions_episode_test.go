package server

import (
	"strings"
	"testing"
)

// The copies of an episode (a 1080p and a 4K copy of a show) are offered on its page, and
// after playing the 4K copy the show's lists and its next episode come in 4K.
func TestEpisodeVersionsAPI(t *testing.T) {
	c, st := newTestServer(t)
	selectFirstProfile(t, c)
	type ep struct {
		id, parent, series, season, num int64
		path                            string
	}
	rows, err := st.DB.Query(`SELECT id, parent_id, series_id, season_num, episode_num, path FROM items
		WHERE kind='episode' AND path LIKE '%Test Show (2020)%Season 01%' ORDER BY episode_num`)
	if err != nil {
		t.Fatal(err)
	}
	var hd []ep
	for rows.Next() {
		var e ep
		rows.Scan(&e.id, &e.parent, &e.series, &e.season, &e.num, &e.path)
		hd = append(hd, e)
	}
	rows.Close()
	if len(hd) < 2 {
		t.Skipf("test show has %d episodes", len(hd))
	}
	uhd := map[int64]int64{}
	for _, e := range hd {
		p := strings.Replace(e.path, "Test Show (2020)", "Test Show 2160p", 1)
		res, err := st.DB.Exec(`INSERT INTO items(library_id,kind,key,title,sort_title,parent_id,series_id,season_num,episode_num,
			runtime_sec,width,height,path,size,container,added_at,updated_at)
			SELECT library_id,kind,?,title,sort_title,parent_id,series_id,season_num,episode_num,runtime_sec,3840,2160,?,size,container,added_at,updated_at
			FROM items WHERE id=?`, "uhd:"+p, p, e.id)
		if err != nil {
			t.Fatal(err)
		}
		uhd[e.num], _ = res.LastInsertId()
	}

	var d struct {
		Item     struct{ ID int64 } `json:"item"`
		Versions []struct {
			ID         int64  `json:"id"`
			Resolution string `json:"resolution"`
		} `json:"versions"`
		Preferred int64               `json:"preferred_version"`
		Next      *struct{ ID int64 } `json:"next"`
	}
	first := hd[0]
	if code := c.do("GET", "/api/items/"+itoa(first.id), nil, &d); code != 200 {
		t.Fatalf("detail %d", code)
	}
	if len(d.Versions) != 2 || d.Versions[0].ID != uhd[first.num] || d.Versions[0].Resolution != "4K" {
		t.Fatalf("versions = %+v, want the 4K copy first", d.Versions)
	}
	if d.Preferred != 0 {
		t.Fatalf("preferred before any play = %d", d.Preferred)
	}

	// play the 4K copy of the first episode
	if code := c.do("POST", "/api/items/"+itoa(uhd[first.num])+"/progress", map[string]any{"position": 30}, nil); code != 200 {
		t.Fatalf("progress %d", code)
	}
	d.Next, d.Preferred = nil, 0
	c.do("GET", "/api/items/"+itoa(first.id), nil, &d)
	if d.Preferred != uhd[first.num] {
		t.Fatalf("preferred = %d, want %d", d.Preferred, uhd[first.num])
	}
	if d.Next == nil || d.Next.ID != uhd[hd[1].num] {
		t.Fatalf("next = %+v, want the 4K copy of episode %d", d.Next, hd[1].num)
	}
	var kids []struct {
		ID           int64 `json:"id"`
		VersionCount int   `json:"version_count"`
	}
	var season struct {
		Episodes []struct {
			ID           int64 `json:"id"`
			VersionCount int   `json:"version_count"`
		} `json:"episodes"`
	}
	c.do("GET", "/api/items/"+itoa(first.parent), nil, &season)
	kids = season.Episodes
	seen := map[int64]bool{}
	for _, k := range kids {
		seen[k.ID] = true
		if k.ID == hd[0].id || k.ID == hd[1].id {
			t.Errorf("season lists the 1080p copy %d", k.ID)
		}
	}
	if !seen[uhd[hd[1].num]] || len(kids) != len(hd) {
		t.Fatalf("season episodes = %+v, want each once, in 4K", kids)
	}
	if kids[0].VersionCount != 2 {
		t.Errorf("version_count = %d", kids[0].VersionCount)
	}
}
