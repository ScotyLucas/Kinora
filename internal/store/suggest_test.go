package store

import (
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

	seeds, err := s.SuggestSeeds(f.p, "movie", 10)
	if err != nil {
		t.Fatal(err)
	}
	// five stars first, then the recent one, then the old one without a title; the one-star film counts against itself
	if len(seeds) != 3 || seeds[0].TmdbID != 603 || seeds[0].Title != "The Matrix" || seeds[1].TmdbID != 329865 || seeds[2].TmdbID != 777 || seeds[2].Title != "" {
		t.Fatalf("film seeds: %+v", seeds)
	}
	if seeds, _ = s.SuggestSeeds(f.p, "movie", 1); len(seeds) != 1 {
		t.Fatalf("limit: %+v", seeds)
	}
	if seeds, _ = s.SuggestSeeds(f.p, "series", 10); len(seeds) != 1 || seeds[0].TmdbID != 1399 {
		t.Fatalf("series seeds: %+v", seeds)
	}
	if seeds, _ = s.SuggestSeeds(f.kid, "movie", 10); len(seeds) != 0 {
		t.Fatalf("another profile's history: %+v", seeds)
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
