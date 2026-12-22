package server

import (
	"net/http"
	"testing"
)

// A library film lists its cast without the acquisition being on, and a person's page the titles of theirs
// that the profile may open – not the ones above its age limit.
func TestItemPeople(t *testing.T) {
	admin, st, srv := newTestServerFull(t)
	tm := fakeTMDB()
	defer tm.Close()
	srv.Meta.BaseURL, srv.Meta.Delay = tm.URL, 0
	selectFirstProfile(t, admin)
	var id, other int64
	st.DB.QueryRow(`SELECT id FROM items WHERE kind='movie' ORDER BY id LIMIT 1`).Scan(&id)
	st.DB.QueryRow(`SELECT id FROM items WHERE kind='movie' AND id<>? ORDER BY id LIMIT 1`, id).Scan(&other)
	if id == 0 || other == 0 {
		t.Skip("no films in the test library")
	}
	st.DB.Exec(`UPDATE items SET tmdb_id=604 WHERE id=?`, id)
	st.DB.Exec(`UPDATE items SET tmdb_id=603, content_rating='R', rating_level=3 WHERE id=?`, other)

	type person struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
		Role string `json:"role"`
	}
	var ppl struct{ Cast, Crew []person }
	if code := admin.do("GET", "/api/items/"+itoa(id)+"/people", nil, &ppl); code != 200 || len(ppl.Cast) != 0 || ppl.Cast == nil {
		t.Fatalf("without a TMDB key: %d %+v", code, ppl)
	}
	if code := admin.do("GET", "/api/people/6384", nil, nil); code != http.StatusNotFound {
		t.Errorf("person without a TMDB key: %d", code)
	}
	st.SetSetting("tmdb_key", "test")
	if code := admin.do("GET", "/api/items/"+itoa(id)+"/people", nil, &ppl); code != 200 || len(ppl.Cast) != 1 || ppl.Cast[0].ID != 6384 || ppl.Cast[0].Role != "Neo" {
		t.Fatalf("people: %d %+v", code, ppl)
	}
	if code := admin.do("GET", "/api/items/999999/people", nil, nil); code != http.StatusNotFound {
		t.Errorf("unknown item: %d", code)
	}
	type page struct {
		Name  string `json:"name"`
		Bio   string `json:"bio"`
		Items []struct {
			ID int64 `json:"id"`
		} `json:"items"`
		Roles map[string]string `json:"roles"`
	}
	var pg page
	if code := admin.do("GET", "/api/people/6384", nil, &pg); code != 200 || pg.Name != "Keanu Reeves" || pg.Bio == "" ||
		len(pg.Items) != 1 || pg.Items[0].ID != other || pg.Roles[itoa(other)] != "Neo" {
		t.Fatalf("person: %d %+v", code, pg)
	}
	var kid struct {
		ID int64 `json:"id"`
	}
	admin.do("POST", "/api/profiles", map[string]any{"name": "Gyerek", "is_kids": true}, &kid)
	admin.do("POST", "/api/profiles/"+itoa(kid.ID)+"/select", map[string]any{}, nil)
	pg = page{}
	if code := admin.do("GET", "/api/people/6384", nil, &pg); code != 200 || len(pg.Items) != 0 || pg.Bio != "" {
		t.Errorf("kids profile sees an R-rated title or the biography: %d %+v", code, pg)
	}
	if code := admin.do("GET", "/api/items/"+itoa(other)+"/people", nil, nil); code != http.StatusNotFound {
		t.Errorf("cast of a hidden title for a kids profile: %d", code)
	}
}
