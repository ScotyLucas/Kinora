package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ScotyLucas/kinora/internal/store"
)

type suggestion struct {
	ID      int64    `json:"id"`
	Kind    string   `json:"kind"`
	Title   string   `json:"title"`
	ItemID  int64    `json:"item_id"`
	Because []string `json:"because"`
	Popular bool     `json:"popular"`
	Liked   bool     `json:"liked"`
}

func suggested(l []suggestion) string {
	s := []string{}
	for _, x := range l {
		s = append(s, fmt.Sprint(x.Kind[:1], x.ID))
	}
	return strings.Join(s, " ")
}

func TestDiscoverSuggest(t *testing.T) {
	admin, st, srv := newTestServerFull(t)
	film := func(id int, rating float64, date string) string {
		return fmt.Sprintf(`{"id":%d,"title":"F%d","name":"S%d","release_date":%q,"first_air_date":%q,"poster_path":"/p.jpg","vote_average":%g,"vote_count":5000,"genre_ids":[%d]}`, id, id, id, date, date, rating, 10+id%2)
	}
	recs := func(l ...string) string { return `{"recommendations":{"results":[` + strings.Join(l, ",") + `]}}` }
	tm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/movie/9001": // 1 comes from both seeds; 2 is badly rated; 3 is not out yet; 9002 has been seen
			fmt.Fprint(w, recs(film(2, 4, "2001-01-01"), film(1, 8, "2002-01-01"), film(3, 9, time.Now().AddDate(0, 0, 3).Format(time.DateOnly)), film(9002, 9, "2003-01-01"), film(4, 7, "2004-01-01")))
		case "/movie/9002":
			fmt.Fprint(w, recs(film(1, 8, "2002-01-01"), film(5, 7.5, "2005-01-01")))
		case "/movie/popular":
			fmt.Fprint(w, `{"results":[`+film(1, 8, "2002-01-01")+`,`+film(50, 7, "2020-01-01")+`]}`)
		case "/movie/9003": // the disliked one
			fmt.Fprint(w, recs(film(5, 7.5, "2005-01-01"), film(6, 9, "2006-01-01")))
		case "/discover/movie":
			if r.URL.Query().Get("with_genres") == "11" {
				fmt.Fprint(w, `{"page":1,"results":[`+film(71, 8, "2020-01-01")+`]}`)
			}
		case "/discover/tv":
			if r.URL.Query().Get("with_genres") == "10759" {
				fmt.Fprint(w, `{"page":1,"results":[`+film(81, 8, "2020-01-01")+`]}`)
			}
		case "/tv/popular":
			fmt.Fprint(w, `{"results":[`+film(60, 7, "2020-01-01")+`]}`)
		default:
			w.WriteHeader(http.StatusNotFound)
			fmt.Fprint(w, `{}`)
		}
	}))
	defer tm.Close()
	srv.Meta.BaseURL, srv.Meta.Delay = tm.URL, 0
	st.SetSetting("tmdb_key", "test")

	var me struct {
		Profiles []struct{ ID int64 } `json:"profiles"`
	}
	admin.do("GET", "/api/me", nil, &me)
	pid := me.Profiles[0].ID
	admin.do("POST", fmt.Sprintf("/api/profiles/%d/select", pid), nil, nil)
	if code := admin.do("GET", "/api/discover/suggest", nil, nil); code != http.StatusConflict {
		t.Errorf("suggest while off: %d", code)
	}
	admin.do("PUT", "/api/admin/acquire/settings", map[string]any{"enabled": true}, nil)

	var l []suggestion
	get := func(path string) int { l = nil; return admin.do("GET", path, nil, &l) }
	// nothing watched: what is popular, said so
	if code := get("/api/discover/suggest"); code != 200 || len(l) != 3 || !l[0].Popular || l[0].Because == nil {
		t.Fatalf("no history: %d %+v", code, l)
	}
	// two films watched, one of the suggestions is in the library
	var films []int64
	rows, _ := st.DB.Query(`SELECT id FROM items WHERE kind='movie' ORDER BY id LIMIT 3`)
	for rows.Next() {
		var id int64
		rows.Scan(&id)
		films = append(films, id)
	}
	rows.Close()
	for i, id := range []int64{9001, 9002, 5} {
		st.DB.Exec(`UPDATE items SET tmdb_id=? WHERE id=?`, id, films[i])
	}
	p, _ := st.Profile(pid)
	for _, id := range films[:2] {
		it, _ := st.Item(id, p)
		st.SetPlayed(pid, it, true)
	}
	if code := get("/api/discover/suggest?kind=movie"); code != 200 || suggested(l) != "m1 m5 m4 m2 m50" {
		t.Fatalf("films: %d %s", code, suggested(l))
	}
	if len(l[0].Because) != 2 || l[0].Popular || l[1].ItemID != films[2] || !l[4].Popular || len(l[4].Because) != 0 {
		t.Errorf("reasons: %+v", l)
	}
	if get("/api/discover/suggest?kind=series"); suggested(l) != "s60" || !l[0].Popular {
		t.Errorf("series: %+v", l)
	}
	if get("/api/discover/suggest"); suggested(l) != "m1 m5 m4 m2 s60 m50" {
		t.Errorf("mixed: %s", suggested(l))
	}
	// a genre: from the history first, then what is popular in it; a film genre finds its series counterpart
	if get("/api/discover/suggest?kind=movie&genre=11"); suggested(l) != "m1 m5 m71" || l[0].Popular || !l[2].Popular {
		t.Errorf("genre: %s", suggested(l))
	}
	if get("/api/discover/suggest?kind=series&genre=28"); suggested(l) != "s81" {
		t.Errorf("series genre: %s", suggested(l))
	}
	if code := get("/api/discover/suggest?genre=x"); code != 400 {
		t.Errorf("bad genre: %d", code)
	}
	// ratings: one seed liked, and a third film disliked, which takes away what only just led to 5
	five, one := 5, 1
	st.SetStars(pid, films[0], &five)
	st.AddManualEvent(pid, store.ManualEvent{TmdbID: 9003, Title: "Rossz", At: time.Now().Unix(), Rating: one})
	if get("/api/discover/suggest?kind=movie"); suggested(l) != "m1 m4 m2 m50" || !l[0].Liked || len(l[0].Because) != 1 {
		t.Errorf("rated: %s %+v", suggested(l), l)
	}
	// asked for already: not suggested again
	if _, err := st.DB.Exec(`INSERT INTO acq_requests(kind,tmdb_id,title,status,created_at,updated_at) VALUES('movie',4,'F4',?,0,0)`, store.ReqPending); err != nil {
		t.Fatal(err)
	}
	if get("/api/discover/suggest?kind=movie"); suggested(l) != "m1 m2 m50" {
		t.Errorf("after a request: %s", suggested(l))
	}
	if code := admin.do("GET", "/api/discover/suggest?kind=book", nil, nil); code != 400 {
		t.Errorf("unknown kind: %d", code)
	}
	var kid store.Profile
	admin.do("POST", "/api/profiles", map[string]any{"name": "Kicsi", "is_kids": true}, &kid)
	admin.do("POST", fmt.Sprintf("/api/profiles/%d/select", kid.ID), nil, nil)
	if code := admin.do("GET", "/api/discover/suggest", nil, nil); code != http.StatusForbidden {
		t.Errorf("kids: %d", code)
	}
}
