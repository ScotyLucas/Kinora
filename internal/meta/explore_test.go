package meta

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/ScotyLucas/kinora/internal/store"
)

func exploreFetcher(t *testing.T, mux *http.ServeMux) *Fetcher {
	t.Helper()
	ts := httptest.NewServer(mux)
	t.Cleanup(ts.Close)
	st, err := store.Open(filepath.Join(t.TempDir(), "k.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	st.SetSetting("tmdb_key", "k123")
	st.SetSetting("metadata_lang", "hu-HU")
	f := New(st, t.TempDir(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	f.BaseURL, f.ImageURL, f.Delay = ts.URL+"/3", "https://img/", 0
	return f
}

func TestExtrasMovieAndSeries(t *testing.T) {
	var hits atomic.Int32
	j := func(w http.ResponseWriter, v any) { json.NewEncoder(w).Encode(v) }
	mux := http.NewServeMux()
	mux.HandleFunc("/3/movie/603", func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if got := r.URL.Query().Get("append_to_response"); got != "credits,keywords,recommendations,similar" {
			t.Errorf("append: %q", got)
		}
		j(w, map[string]any{
			"production_companies":  []map[string]any{{"id": 79, "name": "Village Roadshow", "logo_path": "/vr.png"}},
			"belongs_to_collection": map[string]any{"id": 2344, "name": "Mátrix-gyűjtemény", "poster_path": "/c.jpg", "backdrop_path": "/cb.jpg"},
			"credits": map[string]any{
				"cast": []map[string]any{{"id": 6384, "name": "Keanu Reeves", "character": "Neo", "profile_path": "/k.jpg"}, {"id": 2975, "name": "Laurence Fishburne", "character": "Morpheus"}},
				"crew": []map[string]any{{"id": 9339, "name": "Lilly Wachowski", "job": "Writer"}, {"id": 9340, "name": "Lana Wachowski", "job": "Director"},
					{"id": 9340, "name": "Lana Wachowski", "job": "Writer"}, {"id": 1, "name": "Gaffer Joe", "job": "Gaffer"}},
			},
			"keywords":        map[string]any{"keywords": []map[string]any{{"id": 4565, "name": "dystopia"}}},
			"recommendations": map[string]any{"results": []map[string]any{{"id": 604, "title": "Újratöltve", "release_date": "2003-05-15", "poster_path": "/r.jpg"}, {"id": 999, "title": "Plakát nélkül"}}},
			"similar":         map[string]any{"results": []map[string]any{{"id": 604, "title": "Újratöltve", "poster_path": "/r.jpg"}, {"id": 603, "title": "Önmaga", "poster_path": "/s.jpg"}, {"id": 1891, "title": "Birodalom", "poster_path": "/e.jpg"}}},
		})
	})
	mux.HandleFunc("/3/tv/1399", func(w http.ResponseWriter, r *http.Request) {
		if got := r.URL.Query().Get("append_to_response"); got != "aggregate_credits,keywords,recommendations,similar" {
			t.Errorf("tv append: %q", got)
		}
		j(w, map[string]any{
			"created_by":        []map[string]any{{"id": 9813, "name": "David Benioff"}},
			"networks":          []map[string]any{{"id": 49, "name": "HBO", "logo_path": "/hbo.png"}},
			"aggregate_credits": map[string]any{"cast": []map[string]any{{"id": 22970, "name": "Peter Dinklage", "roles": []map[string]any{{"character": "Tyrion Lannister", "episode_count": 67}}}}},
			"keywords":          map[string]any{"results": []map[string]any{{"id": 818, "name": "based on novel"}}},
			"recommendations":   map[string]any{"results": []map[string]any{{"id": 1402, "name": "The Walking Dead", "first_air_date": "2010-10-31", "poster_path": "/w.jpg"}}},
		})
	})
	f := exploreFetcher(t, mux)
	ctx := context.Background()

	x, err := f.Extras(ctx, "movie", 603)
	if err != nil {
		t.Fatal(err)
	}
	if len(x.Cast) != 2 || x.Cast[0].Name != "Keanu Reeves" || x.Cast[0].Role != "Neo" || x.Cast[0].Photo != "https://img/w185/k.jpg" || x.Cast[1].Photo != "" {
		t.Errorf("cast: %+v", x.Cast)
	}
	// directors first, one entry per person, no gaffers
	if len(x.Crew) != 2 || x.Crew[0].Name != "Lana Wachowski" || x.Crew[0].Role != "Director" || x.Crew[1].Name != "Lilly Wachowski" {
		t.Errorf("crew: %+v", x.Crew)
	}
	if x.Collection == nil || x.Collection.ID != 2344 || x.Collection.Backdrop != "https://img/w780/cb.jpg" {
		t.Errorf("collection: %+v", x.Collection)
	}
	if len(x.Keywords) != 1 || x.Keywords[0].Name != "dystopia" || len(x.Studios) != 1 || x.Studios[0].Logo != "https://img/w92/vr.png" {
		t.Errorf("tags: %+v %+v", x.Keywords, x.Studios)
	}
	// recommendations, then similar; no duplicates, not the title itself, nothing without a poster
	if len(x.Recommended) != 2 || x.Recommended[0].ID != 604 || x.Recommended[0].Year != 2003 || x.Recommended[1].ID != 1891 {
		t.Errorf("recommended: %+v", x.Recommended)
	}
	if _, err := f.Extras(ctx, "movie", 603); err != nil || hits.Load() != 1 {
		t.Errorf("second call should be cached: %v, %d hits", err, hits.Load())
	}

	s, err := f.Extras(ctx, "series", 1399)
	if err != nil {
		t.Fatal(err)
	}
	if len(s.Cast) != 1 || s.Cast[0].Role != "Tyrion Lannister" || len(s.Crew) != 1 || s.Crew[0].Role != "Creator" {
		t.Errorf("series credits: %+v %+v", s.Cast, s.Crew)
	}
	if len(s.Networks) != 1 || s.Networks[0].Name != "HBO" || len(s.Keywords) != 1 || len(s.Recommended) != 1 || s.Recommended[0].Title != "The Walking Dead" {
		t.Errorf("series extras: %+v", s)
	}
}

func TestPersonFilmography(t *testing.T) {
	j := func(w http.ResponseWriter, v any) { json.NewEncoder(w).Encode(v) }
	mux := http.NewServeMux()
	mux.HandleFunc("/3/person/6384", func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("language") == "en-US" {
			j(w, map[string]any{"biography": "Keanu Charles Reeves is a Canadian actor."})
			return
		}
		j(w, map[string]any{"id": 6384, "name": "Keanu Reeves", "biography": "", "birthday": "1964-09-02", "place_of_birth": "Beirut, Lebanon",
			"profile_path": "/k.jpg", "known_for_department": "Acting",
			"combined_credits": map[string]any{
				"cast": []map[string]any{
					{"id": 603, "media_type": "movie", "title": "Mátrix", "release_date": "1999-03-31", "poster_path": "/m.jpg", "vote_count": 25000, "character": "Neo"},
					{"id": 245891, "media_type": "movie", "title": "John Wick", "release_date": "2014-10-22", "poster_path": "/jw.jpg", "vote_count": 19000, "character": "John Wick"},
					{"id": 9999, "media_type": "movie", "title": "Bejelentett", "release_date": "", "character": "?"},
					{"id": 22, "media_type": "tv", "name": "Késő esti show", "first_air_date": "2015-01-01", "genre_ids": []int{10767}, "character": "Self"},
					{"id": 23, "media_type": "tv", "name": "Díjátadó", "first_air_date": "2010-01-01", "character": "Himself"},
				},
				"crew": []map[string]any{
					{"id": 603, "media_type": "movie", "title": "Mátrix", "release_date": "1999-03-31", "job": "Director"},
					{"id": 77, "media_type": "movie", "title": "A 47 ronin", "release_date": "2013-12-06", "job": "Gaffer"},
				},
			}})
	})
	f := exploreFetcher(t, mux)
	p, err := f.Person(context.Background(), 6384)
	if err != nil {
		t.Fatal(err)
	}
	if p.Bio != "Keanu Charles Reeves is a Canadian actor." || p.Photo != "https://img/h632/k.jpg" || p.Born != "1964-09-02" {
		t.Errorf("person: %+v", p)
	}
	// talk shows and appearances as themselves are left out, a gaffer job too; Mátrix is one entry with both roles
	if len(p.Credits) != 3 {
		t.Fatalf("credits: %+v", p.Credits)
	}
	if p.Credits[0].ID != 9999 || p.Credits[1].ID != 245891 || p.Credits[2].ID != 603 || p.Credits[2].Role != "Neo · Director" {
		t.Errorf("order or roles: %+v", p.Credits)
	}
	if len(p.KnownFor) != 2 || p.KnownFor[0].ID != 603 || p.KnownFor[1].ID != 245891 {
		t.Errorf("known for: %+v", p.KnownFor)
	}
}

func TestCollectionOrderAndTags(t *testing.T) {
	var last url.Values
	j := func(w http.ResponseWriter, v any) { json.NewEncoder(w).Encode(v) }
	mux := http.NewServeMux()
	mux.HandleFunc("/3/collection/2344", func(w http.ResponseWriter, r *http.Request) {
		j(w, map[string]any{"id": 2344, "name": "Mátrix-gyűjtemény", "parts": []map[string]any{
			{"id": 999, "title": "Mátrix 5", "release_date": ""},
			{"id": 604, "title": "Újratöltve", "release_date": "2003-05-15"},
			{"id": 603, "title": "Mátrix", "release_date": "1999-03-31", "poster_path": "/m.jpg"},
		}})
	})
	mux.HandleFunc("/3/search/keyword", func(w http.ResponseWriter, r *http.Request) {
		last = r.URL.Query()
		j(w, map[string]any{"results": []map[string]any{{"id": 4565, "name": "dystopia"}}})
	})
	mux.HandleFunc("/3/network/49", func(w http.ResponseWriter, r *http.Request) {
		j(w, map[string]any{"id": 49, "name": "HBO", "logo_path": "/hbo.png"})
	})
	mux.HandleFunc("/3/discover/tv", func(w http.ResponseWriter, r *http.Request) {
		last = r.URL.Query()
		j(w, map[string]any{"page": 1, "total_pages": 1, "results": []any{}})
	})
	f := exploreFetcher(t, mux)
	ctx := context.Background()
	c, err := f.Collection(ctx, 2344)
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Parts) != 3 || c.Parts[0].ID != 603 || c.Parts[1].ID != 604 || c.Parts[2].ID != 999 || c.Parts[0].Poster != "https://img/w342/m.jpg" {
		t.Errorf("parts: %+v", c.Parts)
	}
	tags, err := f.SearchTags(ctx, "keyword", "dysto")
	if err != nil || len(tags) != 1 || tags[0].ID != 4565 || last.Get("query") != "dysto" {
		t.Errorf("tags: %+v %v %v", tags, err, last)
	}
	if _, err := f.SearchTags(ctx, "person", "x"); err == nil {
		t.Error("only keywords and companies can be searched")
	}
	n, err := f.TagName(ctx, "network", 49)
	if err != nil || n.Name != "HBO" || n.Logo != "https://img/w92/hbo.png" {
		t.Errorf("network name: %+v %v", n, err)
	}

	// the new browse filters
	_, err = f.Browse(ctx, BrowseFilter{Kind: "series", Sort: "title", Keywords: []int{4565, 818}, NoKeywords: []int{210024}, Networks: []int{49},
		Studios: []int{3268}, Status: []int{0, 3, 9}, RuntimeMin: 20, RuntimeMax: 60, MinVotes: 100})
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{"sort_by": "name.asc", "with_keywords": "4565,818", "without_keywords": "210024", "with_networks": "49",
		"with_companies": "3268", "with_status": "0|3", "with_runtime.gte": "20", "with_runtime.lte": "60", "vote_count.gte": "100"}
	for k, v := range want {
		if last.Get(k) != v {
			t.Errorf("%s = %q, want %q", k, last.Get(k), v)
		}
	}
	if _, err := f.Browse(ctx, BrowseFilter{Kind: "series", Sort: "revenue"}); err == nil {
		t.Error("series have no revenue order")
	}
}
