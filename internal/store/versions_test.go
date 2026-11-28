package store

import "testing"

func TestNormalizeImdbID(t *testing.T) {
	for in, want := range map[string]string{"tt0133093": "tt0133093", " TT0133093 ": "tt0133093", "0133093": "tt0133093",
		"https://www.imdb.com/title/tt0133093/": "tt0133093", "tt12": "", "": "", "abc": ""} {
		if got := NormalizeImdbID(in); got != want {
			t.Errorf("NormalizeImdbID(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestVersionsGroupByImdb(t *testing.T) {
	f := fixture(t)
	s := f.s
	matrix := f.ids["matrix"]
	add := func(path string, height int) int64 {
		res, err := s.DB.Exec(`INSERT INTO items(library_id,kind,key,title,sort_title,year,runtime_sec,height,width,path,size,added_at,updated_at)
			VALUES(?,?,?,?,?,1999,6000,?,?,?,?,?,?)`, f.libID, "movie", path, "The Matrix", "matrix", height, height*16/9, path, height*1000, now(), now())
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	uhd := add("/m/The Matrix (1999) - 2160p.mkv", 2160)
	other := add("/m/Other.mkv", 720)
	for _, id := range []int64{matrix, uhd} {
		if err := s.SetImdbID(id, "tt0133093"); err != nil {
			t.Fatal(err)
		}
	}

	// the list shows one card: the lowest id
	items, _, err := s.Browse(f.p, RuleSet{}, 0, 100)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[int64]*Item{}
	for _, it := range items {
		seen[it.ID] = it
	}
	if seen[uhd] != nil || seen[matrix] == nil || seen[other] == nil {
		t.Fatalf("alt version should be hidden from the list, lead and others shown: %v", seen)
	}
	if seen[matrix].VersionCount != 2 {
		t.Fatalf("version_count = %d, want 2", seen[matrix].VersionCount)
	}

	lead, _ := s.Item(matrix, f.p)
	vs, err := s.Versions(f.p, lead)
	if err != nil || len(vs) != 2 || vs[0].ID != uhd {
		t.Fatalf("versions: %v %v (want the 4K first)", vs, err)
	}

	// watch state follows across versions
	if err := s.SetFlag(f.p.ID, uhd, "favorite", true); err != nil {
		t.Fatal(err)
	}
	if it, _ := s.Item(matrix, f.p); !it.UserData.Favorite {
		t.Fatal("favorite not mirrored to the other version")
	}
	u4k, _ := s.Item(uhd, f.p)
	if _, err := s.ReportProgress(f.p.ID, u4k, 1200, false); err != nil {
		t.Fatal(err)
	}
	if it, _ := s.Item(matrix, f.p); it.UserData.Position != 1200 {
		t.Fatalf("position not mirrored: %v", it.UserData.Position)
	}
	m, _ := s.Item(matrix, f.p)
	if pref := s.PreferredVersion(f.p.ID, m, mustVersions(t, s, f.p, m)); pref != uhd {
		t.Fatalf("preferred version = %d, want %d", pref, uhd)
	}

	// a different id ungroups it again
	if err := s.SetImdbID(uhd, "tt9999999"); err != nil {
		t.Fatal(err)
	}
	items, _, _ = s.Browse(f.p, RuleSet{}, 0, 100)
	found := false
	for _, it := range items {
		found = found || it.ID == uhd
	}
	if !found {
		t.Fatal("ungrouped version should show in the list again")
	}
}

// a film with two versions counts once in the genre chips, as the grid shows one card
func TestFacetsCountVersionsOnce(t *testing.T) {
	f := fixture(t)
	s := f.s
	matrix := f.ids["matrix"]
	res, err := s.DB.Exec(`INSERT INTO items(library_id,kind,key,title,sort_title,year,runtime_sec,height,width,path,size,added_at,updated_at)
		VALUES(?,'movie',?,?,?,1999,6000,2160,3840,?,1,?,?)`, f.libID, "/m/uhd.mkv", "The Matrix", "matrix", "/m/uhd.mkv", now(), now())
	if err != nil {
		t.Fatal(err)
	}
	uhd, _ := res.LastInsertId()
	for _, id := range []int64{matrix, uhd} {
		if err := s.SetImdbID(id, "tt0133093"); err != nil {
			t.Fatal(err)
		}
	}
	count := func() int {
		genres, _, err := s.Facets(f.p, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, g := range genres {
			if g.Value == "FacetTest" {
				return g.Count
			}
		}
		return 0
	}
	for _, id := range []int64{matrix, uhd} {
		if _, err := s.DB.Exec(`INSERT INTO item_genres(item_id,genre) VALUES(?,'FacetTest')`, id); err != nil {
			t.Fatal(err)
		}
	}
	if n := count(); n != 1 {
		t.Fatalf("genre count = %d, want 1", n)
	}
}

// Two copies of a show joined into one series: each episode offers its copies, the watch
// state is shared, and the copy played last is the one the next episodes come in.
func TestEpisodeVersions(t *testing.T) {
	f := fixture(t)
	s := f.s
	var season, sid int64
	s.DB.QueryRow(`SELECT id, series_id FROM items WHERE key='show/s1'`).Scan(&season, &sid)
	hd := map[int]int64{}
	for i := 1; i <= 3; i++ {
		hd[i] = f.ids["ep"+string(rune('0'+i))]
		s.DB.Exec(`UPDATE items SET path=? WHERE id=?`, "/m/Test Show/Season 01/Test Show - S01E0"+string(rune('0'+i))+".mkv", hd[i])
	}
	// watched in the 1080p copy before the 4K copy arrived
	e1, _ := s.Item(hd[1], f.p)
	if _, err := s.ReportProgress(f.p.ID, e1, 1200, true); err != nil {
		t.Fatal(err)
	}
	uhd := map[int]int64{}
	for i := 1; i <= 3; i++ {
		res, err := s.DB.Exec(`INSERT INTO items(library_id,kind,key,title,sort_title,parent_id,series_id,season_num,episode_num,runtime_sec,height,width,path,size,added_at,updated_at)
			VALUES(?,'episode',?,?,?,?,?,1,?,1200,2160,3840,?,9000,?,?)`, f.libID, "uhd"+string(rune('0'+i)), "Ep "+string(rune('0'+i)), "ep",
			season, sid, i, "/m/Test Show 2160p/Season 01/Test.Show.S01E0"+string(rune('0'+i))+".2160p.mkv", now(), now())
		if err != nil {
			t.Fatal(err)
		}
		uhd[i], _ = res.LastInsertId()
	}
	if err := s.MergeEpisodeVersions(f.libID); err != nil {
		t.Fatal(err)
	}
	if it, _ := s.Item(uhd[1], f.p); !it.UserData.Played {
		t.Fatal("played state not merged into the new copy")
	}

	sn, _ := s.Item(season, f.p)
	eps, _ := s.Children(f.p, sn)
	if len(eps) != 4 { // 3 episodes once each + the special
		t.Fatalf("season lists %d episodes, want 4", len(eps))
	}
	e2, _ := s.Item(hd[2], f.p)
	if e2.VersionCount != 2 {
		t.Fatalf("version count = %d", e2.VersionCount)
	}
	vs, _ := s.Versions(f.p, e2)
	if len(vs) != 2 || vs[0].ID != uhd[2] {
		t.Fatalf("versions = %v, want the 4K copy first", vs)
	}

	// playing the 4K copy: progress shared, the show continues in 4K
	u2, _ := s.Item(uhd[2], f.p)
	if _, err := s.ReportProgress(f.p.ID, u2, 300, false); err != nil {
		t.Fatal(err)
	}
	if it, _ := s.Item(hd[2], f.p); it.UserData.Position != 300 {
		t.Fatalf("position not mirrored: %v", it.UserData.Position)
	}
	if n, _ := s.NextEpisode(f.p, u2); n == nil || n.ID != uhd[3] {
		t.Fatalf("next of the 4K copy = %v, want 4K episode 3", n)
	}
	if n, _ := s.NextEpisode(f.p, e1); n == nil || n.ID != uhd[2] {
		t.Fatalf("next of episode 1 = %v, want the 4K copy", n)
	}
	if pn, _ := s.PlayNext(f.p, sid); pn == nil || pn.ID != uhd[2] {
		t.Fatalf("play next = %v, want the 4K episode 2 in progress", pn)
	}
	e3, _ := s.Item(hd[3], f.p)
	if pref := s.PreferredVersion(f.p.ID, e3, mustVersions(t, s, f.p, e3)); pref != uhd[3] {
		t.Fatalf("preferred copy of episode 3 = %d, want %d", pref, uhd[3])
	}
	cw, _ := s.ContinueWatching(f.p, 10)
	if len(cw) != 1 || cw[0].ID != uhd[2] {
		t.Fatalf("continue watching = %v, want the 4K copy", cw)
	}
}

func mustVersions(t *testing.T, s *Store, p *Profile, it *Item) []*Item {
	t.Helper()
	vs, err := s.Versions(p, it)
	if err != nil || len(vs) < 2 {
		t.Fatalf("versions: %v %v", vs, err)
	}
	return vs
}
