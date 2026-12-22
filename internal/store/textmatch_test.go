package store

import (
	"fmt"
	"strings"
	"testing"
)

func TestFoldText(t *testing.T) {
	for in, want := range map[string]string{
		"Élet és Halál": "elet es halal", "ŐRÜLT NŐK": "orult nok", "Űr": "ur", "plain": "plain", "Straße": "strasse",
		"Amélie": "amelie", "E\u0301let": "elet", "Мир": "мир", "Łódź": "lodz", "": "",
	} {
		if got := foldText(in); got != want {
			t.Errorf("foldText(%q) = %q, want %q", in, got, want)
		}
	}
}

// Case, accents and word order don't matter, and the words may be spread over title, overview and tags.
func TestSearchFolded(t *testing.T) {
	f := fixture(t)
	rename := func(key, title, overview string) {
		if _, err := f.s.DB.Exec(`UPDATE items SET title=?, sort_title=?, overview=? WHERE id=?`, title, ident(title), overview, f.ids[key]); err != nil {
			t.Fatal(err)
		}
	}
	rename("matrix", "Élet és halál", "")
	rename("dune", "Aranyélet", "Egy család.")
	rename("arrival", "Őrült nők ketrece", "Egy élet a színpadon")
	for q, want := range map[string]string{
		"élet":            "Élet és halál,Aranyélet,Őrült nők ketrece", // starts with it, contains it, only the overview does
		"ELET":            "Élet és halál,Aranyélet,Őrült nők ketrece",
		"halál élet":      "Élet és halál",
		"aranyelet":       "Aranyélet",
		"ARANYÉLET":       "Aranyélet",
		"orult":           "Őrült nők ketrece",
		"ketrec orult":    "Őrült nők ketrece",
		"villeneuve elet": "Aranyélet,Őrült nők ketrece", // a tag and the title or the overview
		"élet nincsilyen": "",
		"%":               "",
		"   ":             "",
	} {
		items, err := f.s.Search(f.p, q, 20)
		if err != nil {
			t.Fatal(err)
		}
		if got := titles(items); got != want {
			t.Errorf("search %q: %q, want %q", q, got, want)
		}
	}
	for op, want := range map[string]string{"contains": "Aranyélet,Élet és halál", "starts_with": "Élet és halál", "not_contains": "Finding Nemo,Mystery Tape,Őrült nők ketrece,Test Show"} {
		items, _, err := f.s.Browse(f.p, RuleSet{Rules: []Rule{{"title", op, "ELET"}}}, 0, 100)
		if err != nil {
			t.Fatal(err)
		}
		got := map[string]bool{}
		for _, i := range items {
			got[i.Title] = true
		}
		for _, w := range strings.Split(want, ",") {
			if !got[w] {
				t.Errorf("title %s: %q missing from %q", op, w, titles(items))
			}
		}
		if len(items) != len(strings.Split(want, ",")) {
			t.Errorf("title %s: %q, want %q", op, titles(items), want)
		}
	}
}

func BenchmarkSearch(b *testing.B) {
	s, err := Open(b.TempDir() + "/k.db")
	if err != nil {
		b.Fatal(err)
	}
	defer s.Close()
	lib, _ := s.CreateLibrary("Mix", "/m", "mixed")
	tx, _ := s.DB.Begin()
	over := strings.Repeat("Egy őrült család élete a nagyvárosban, ahol semmi sem az, aminek látszik. ", 5)
	for i := 0; i < 10000; i++ {
		tx.Exec(`INSERT INTO items(library_id,kind,key,title,sort_title,overview,added_at,updated_at) VALUES(?,'movie',?,?,?,?,1,1)`,
			lib.ID, fmt.Sprint(i), fmt.Sprintf("Minta film %d", i), fmt.Sprintf("minta film %05d", i), over)
	}
	tx.Commit()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		s.Search(nil, "halal 777", 60)
	}
}
