package store

import (
	"fmt"
	"strings"
	"testing"
	"time"
)

func TestSuggestSeeds(t *testing.T) {
	f := fixture(t)
	s := f.s
	for key, id := range map[string]int64{"matrix": 603, "arrival": 329865, "nemo": 12, "dune": 438631, "show": 1399} {
		s.DB.Exec(`UPDATE items SET tmdb_id=? WHERE id=?`, id, f.ids[key])
	}
	play := func(key string) {
		it, _ := s.Item(f.ids[key], f.p)
		if err := s.SetPlayed(f.p.ID, it, true); err != nil {
			t.Fatal(err)
		}
	}
	for _, k := range []string{"matrix", "arrival", "nemo", "ep1"} {
		play(k)
	}
	one, five := 1, 5
	s.SetStars(f.p.ID, f.ids["matrix"], &five)
	s.SetStars(f.p.ID, f.ids["nemo"], &one)
	// seen a year ago, its file long gone
	s.DB.Exec(`INSERT INTO watch_history(profile_id,kind,tmdb_id,watched_at) VALUES(?,'movie',777,?)`, f.p.ID, time.Now().Unix()-365*86400)

	list := func(p *Profile, kind string, n int) (string, string) {
		t.Helper()
		like, dis, err := s.SuggestSeeds(p, kind, n, 5)
		if err != nil {
			t.Fatal(err)
		}
		str := func(l []SuggestSeed) string {
			out := []string{}
			for _, sd := range l {
				out = append(out, fmt.Sprintf("%d:%s:%v", sd.TmdbID, sd.Title, sd.Liked))
			}
			return strings.Join(out, " ")
		}
		return str(like), str(dis)
	}
	// five stars first, then the unrated one, then the old one without a title; the one-star film is one to keep away from
	like, dis := list(f.p, "movie", 10)
	if like != "603:The Matrix:true 329865:Arrival:false 777::false" || dis != "12:Finding Nemo:false" {
		t.Fatalf("film seeds: %q %q", like, dis)
	}
	if like, _ = list(f.p, "movie", 1); like != "603:The Matrix:true" {
		t.Fatalf("limit: %q", like)
	}
	if like, _ = list(f.p, "series", 10); like != "1399:Test Show:false" {
		t.Fatalf("series seeds: %q", like)
	}
	if like, dis = list(f.kid, "movie", 10); like+dis != "" {
		t.Fatalf("another profile's: %q %q", like, dis)
	}

	// the Napló: films added by hand, liked and not; a rated episode speaks for its series
	at := time.Now().Unix() - 30*86400
	s.AddManualEvent(f.p.ID, ManualEvent{TmdbID: 900, Title: "Moziban", At: at, Rating: 4})
	s.AddManualEvent(f.p.ID, ManualEvent{TmdbID: 901, Title: "Rossz film", At: at, Rating: 1})
	two := 2
	s.SetStars(f.p.ID, f.ids["ep1"], &two)
	like, dis = list(f.p, "movie", 10)
	if like != "603:The Matrix:true 900:Moziban:true 329865:Arrival:false 777::false" || dis != "12:Finding Nemo:false 901:Rossz film:false" {
		t.Fatalf("with the Napló: %q %q", like, dis)
	}
	if like, dis = list(f.p, "series", 10); like != "" || dis != "1399:Test Show:false" {
		t.Fatalf("a badly rated episode: %q %q", like, dis)
	}
	// among several watched ones, one bad episode is not the series
	play("ep2")
	play("ep3")
	if like, dis = list(f.p, "series", 10); like != "1399:Test Show:false" || dis != "" {
		t.Fatalf("one bad episode of three: %q %q", like, dis)
	}
	// stars given in the Napló and taken back on the title's page are gone
	ev, _ := s.Journal(f.p.ID, 0, at+99*86400)
	for _, e := range ev {
		if e.TmdbID == 329865 {
			s.SetEventRating(f.p.ID, e.ID, 1)
		}
	}
	if _, dis = list(f.p, "movie", 10); !strings.Contains(dis, "329865") {
		t.Fatalf("Napló stars: %q", dis)
	}
	s.SetStars(f.p.ID, f.ids["arrival"], nil)
	if _, dis = list(f.p, "movie", 10); strings.Contains(dis, "329865") {
		t.Fatalf("taken back: %q", dis)
	}
	s.SetStars(f.p.ID, f.ids["dune"], &two) // rated but never played here
	if got, _ := s.NotToSuggest(f.p, "movie", []int64{438631}); !got[438631] {
		t.Fatal("a rated title suggested")
	}
	s.SetStars(f.p.ID, f.ids["dune"], nil)
	if got, _ := s.NotToSuggest(f.p, "movie", []int64{900, 902}); len(got) != 1 || !got[900] {
		t.Fatalf("seen elsewhere: %v", got)
	}
	// the library goes: the Napló still knows what was rated there
	matrix, _ := s.Journal(f.p.ID, 0, at+99*86400)
	for _, e := range matrix {
		if e.TmdbID == 603 {
			s.SetEventRating(f.p.ID, e.ID, 5)
		}
	}
	s.DB.Exec(`DELETE FROM libraries WHERE id=?`, f.libID)
	if like, _ = list(f.p, "movie", 2); like != "603:The Matrix:true 900:Moziban:true" {
		t.Fatalf("after the library: %q", like)
	}
}

func TestNotToSuggest(t *testing.T) {
	f := fixture(t)
	s := f.s
	for key, id := range map[string]int64{"matrix": 1, "arrival": 2, "nemo": 3, "dune": 4, "show": 5} {
		s.DB.Exec(`UPDATE items SET tmdb_id=? WHERE id=?`, id, f.ids[key])
	}
	arrival, _ := s.Item(f.ids["arrival"], f.p)
	s.ReportProgress(f.p.ID, arrival, 600, false) // begun
	ep, _ := s.Item(f.ids["ep1"], f.p)
	s.ReportProgress(f.p.ID, ep, 300, false)
	s.DB.Exec(`INSERT INTO user_data(profile_id,item_id,hidden) VALUES(?,?,1)`, f.p.ID, f.ids["dune"])

	got, err := s.NotToSuggest(f.p, "movie", []int64{1, 2, 3, 4, 99})
	if err != nil || len(got) != 2 || !got[2] || !got[4] {
		t.Fatalf("films: %v %v", got, err)
	}
	if got, _ = s.NotToSuggest(f.p, "series", []int64{5}); !got[5] {
		t.Fatalf("a series begun: %v", got)
	}
	if got, _ = s.NotToSuggest(f.kid, "movie", []int64{1, 3}); !got[1] || got[3] {
		t.Fatalf("out of a kid's reach: %v", got)
	}
	// the drive is offline: hidden and begun ones stay out; a film out of reach only by its missing file does not count
	s.DB.Exec(`UPDATE items SET missing=1`)
	if got, _ = s.NotToSuggest(f.p, "movie", []int64{1, 2, 3, 4}); len(got) != 2 || !got[2] || !got[4] {
		t.Fatalf("files missing: %v", got)
	}
}
