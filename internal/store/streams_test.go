package store

import (
	"testing"
	"time"
)

func TestStreams(t *testing.T) {
	f := fixture(t)
	s := f.s
	for key, id := range map[string]int64{"matrix": 603, "arrival": 329865, "nemo": 12, "unknown": -1, "show": 603} {
		if _, err := s.DB.Exec(`UPDATE items SET tmdb_id=? WHERE id=?`, id, f.ids[key]); err != nil {
			t.Fatal(err)
		}
	}
	due := func(region string, before time.Time) int {
		t.Helper()
		l, err := s.StreamsDue(region, before)
		if err != nil {
			t.Fatal(err)
		}
		return len(l)
	}
	week := time.Now().Add(-7 * 24 * time.Hour)
	if n := due("HU", week); n != 4 { // not the unmatched film, nor the one without an id
		t.Fatalf("due: %d", n)
	}
	nf, hbo := StreamService{ID: 8, Name: "Netflix", Logo: "/nf"}, StreamService{ID: 1899, Name: "HBO Max"}
	for ref, l := range map[TitleRef][]StreamService{{"movie", 603}: {nf, hbo}, {"movie", 329865}: {hbo}, {"movie", 12}: {nf}, {"series", 603}: nil} {
		if err := s.SetStreams(ref, "HU", l); err != nil {
			t.Fatal(err)
		}
	}
	if n := due("HU", week); n != 0 {
		t.Errorf("still due: %d", n)
	}
	if n := due("HU", time.Now().Add(time.Minute)); n != 4 {
		t.Errorf("old answers due again: %d", n)
	}
	count := func(p *Profile, op, v string) int {
		t.Helper()
		_, n, err := s.Browse(p, RuleSet{Match: "all", Rules: []Rule{{Field: "streaming", Op: op, Value: v}}}, 0, 50)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	// the series shares the film's TMDB number and must not inherit its services
	if a, b, c := count(f.p, "is", "8"), count(f.p, "is", "8,1899"), count(f.p, "is_not", "8,1899"); a != 2 || b != 3 || c != 3 {
		t.Errorf("netflix %d, either %d, neither %d", a, b, c)
	}
	if _, _, err := s.Browse(f.p, RuleSet{Rules: []Rule{{Field: "streaming", Op: "is", Value: "8,x"}}}, 0, 5); err == nil {
		t.Error("bad service accepted")
	}
	l, err := s.StreamFacet(f.p, f.libID)
	if err != nil || len(l) != 2 || l[0].Count != 2 || l[1].Count != 2 {
		t.Errorf("facet: %v %+v", err, l)
	}
	if l, _ := s.StreamFacet(f.kid, 0); len(l) != 1 || l[0].ID != 8 || l[0].Count != 1 {
		t.Errorf("kids facet: %+v", l)
	}
	// another country: the old answers go, everything is asked again
	if n := due("DE", week); n != 4 || count(f.p, "is", "8") != 0 {
		t.Errorf("after the region changed: %d due", n)
	}
}
