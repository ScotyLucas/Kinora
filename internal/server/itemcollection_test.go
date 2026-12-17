package server

import "testing"

// A library film that belongs to a TMDB collection lists the collection's parts in release order, the ones
// in the library with the item to open; a film in no collection, or without TMDB, answers with nothing.
func TestItemTmdbCollection(t *testing.T) {
	admin, st, srv := newTestServerFull(t)
	tm := fakeTMDB()
	defer tm.Close()
	srv.Meta.BaseURL, srv.Meta.Delay = tm.URL, 0
	selectFirstProfile(t, admin)
	var id int64
	st.DB.QueryRow(`SELECT id FROM items WHERE kind='movie' ORDER BY id LIMIT 1`).Scan(&id)
	if id == 0 {
		t.Skip("no film in the test library")
	}
	st.DB.Exec(`UPDATE items SET tmdb_id=700 WHERE id=?`, id)

	var empty map[string]any
	if code := admin.do("GET", "/api/items/"+itoa(id)+"/tmdb-collection", nil, &empty); code != 200 || len(empty) != 0 {
		t.Fatalf("without a TMDB key: %d %v", code, empty)
	}
	st.SetSetting("tmdb_key", "test")
	var col struct {
		ID    int64  `json:"id"`
		Name  string `json:"name"`
		Have  int    `json:"have"`
		Parts []struct {
			ID     int64 `json:"id"`
			ItemID int64 `json:"item_id"`
		} `json:"parts"`
		CanRequest bool `json:"can_request"`
	}
	if code := admin.do("GET", "/api/items/"+itoa(id)+"/tmdb-collection", nil, &col); code != 200 || col.ID != 3000 || col.Have != 1 || len(col.Parts) != 2 {
		t.Fatalf("collection: %d %+v", code, col)
	}
	if col.Parts[0].ID != 700 || col.Parts[0].ItemID != id || col.Parts[1].ItemID != 0 || col.CanRequest {
		t.Errorf("parts: %+v (can request %v)", col.Parts, col.CanRequest)
	}
	st.DB.Exec(`UPDATE items SET tmdb_id=603 WHERE id=?`, id) // in no collection
	empty = nil
	if code := admin.do("GET", "/api/items/"+itoa(id)+"/tmdb-collection", nil, &empty); code != 200 || len(empty) != 0 {
		t.Errorf("no collection: %d %v", code, empty)
	}
}
