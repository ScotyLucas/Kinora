package server

import "testing"

// A library title TMDB does not know (no tmdb_id) answers with an empty key, so the clients hide the
// button; an unknown item is a 404.
func TestItemTrailerWithoutTmdb(t *testing.T) {
	c, st := newTestServer(t)
	selectFirstProfile(t, c)
	var id int64
	st.DB.QueryRow(`SELECT id FROM items WHERE title='Space Drama'`).Scan(&id)
	st.DB.Exec(`UPDATE items SET tmdb_id=NULL WHERE id=?`, id)
	var tr struct {
		Key string `json:"key"`
	}
	if code := c.do("GET", "/api/items/"+itoa(id)+"/trailer", nil, &tr); code != 200 || tr.Key != "" {
		t.Fatalf("trailer: %d %q", code, tr.Key)
	}
	if code := c.do("GET", "/api/items/999999/trailer", nil, nil); code != 404 {
		t.Fatalf("unknown item: %d", code)
	}
}
