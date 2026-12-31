package server

import (
	"fmt"
	"strings"
	"testing"
)

type settingsAnswer struct {
	Values map[string]string
	Undo   string
}

func TestSettingsUndo(t *testing.T) {
	c, st := newTestServer(t)
	st.SetSetting("omdb_key", "oldkey123456")
	var s settingsAnswer
	c.do("PATCH", "/api/admin/settings", map[string]string{"omdb_key": "newkey654321", "server_name": "Mozi"}, &s)
	if s.Undo == "" || st.Setting("omdb_key") != "newkey654321" || strings.Contains(s.Values["omdb_key"], "newkey") {
		t.Fatalf("save: %+v", s)
	}
	first := s.Undo
	s = settingsAnswer{}
	c.do("PATCH", "/api/admin/settings", map[string]string{"server_name": "Mozi"}, &s)
	if s.Undo != "" {
		t.Fatal("nothing changed, there is nothing to undo")
	}
	if code := c.do("POST", "/api/admin/settings/undo/"+first, nil, nil); code != 200 {
		t.Fatalf("undo %d", code)
	}
	if st.Setting("omdb_key") != "oldkey123456" || st.Setting("server_name") == "Mozi" {
		t.Fatalf("after undo: %q %q", st.Setting("omdb_key"), st.Setting("server_name"))
	}
	if code := c.do("POST", "/api/admin/settings/undo/"+first, nil, nil); code != 404 {
		t.Fatalf("a second undo of the same change: %d", code)
	}
	c.do("POST", "/api/logout", nil, nil)
	if code := c.do("POST", "/api/admin/settings/undo/x", nil, nil); code != 401 {
		t.Fatalf("undo without login: %d", code)
	}
}

func TestSettingsUndoKeepsTheLatest(t *testing.T) {
	var u settingsUndo
	var ids []string
	for i := range maxUndo + 5 {
		ids = append(ids, u.keep(map[string]string{"k": fmt.Sprint(i)}))
	}
	if u.take(ids[0]) != nil || u.take(ids[len(ids)-1])["k"] != "24" || len(u.ids) != maxUndo {
		t.Fatal("wrong ones kept")
	}
}

func TestDashboardLibraryBytes(t *testing.T) {
	c, st := newTestServer(t)
	var d struct {
		Library      struct{ Bytes int64 }
		LibraryBytes map[string]int64 `json:"library_bytes"`
	}
	c.do("GET", "/api/admin/dashboard", nil, &d)
	var sum int64
	for _, n := range d.LibraryBytes {
		sum += n
	}
	if len(d.LibraryBytes) != 2 || sum == 0 || sum != d.Library.Bytes {
		t.Fatalf("%+v", d)
	}
	var users []struct {
		ProfileNames []string `json:"profile_names"`
	}
	c.do("GET", "/api/admin/users", nil, &users)
	if ps, _ := st.Profiles(1); len(users) != 1 || len(users[0].ProfileNames) != len(ps) {
		t.Fatalf("profile names: %+v", users)
	}
}
