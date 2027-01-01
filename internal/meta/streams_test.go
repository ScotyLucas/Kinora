package meta

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/ScotyLucas/kinora/internal/store"
)

func TestRefreshStreams(t *testing.T) {
	var hits atomic.Int32
	var down atomic.Bool
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		switch {
		case down.Load():
			w.WriteHeader(http.StatusBadGateway)
		case r.URL.Path == "/3/movie/1/watch/providers":
			io.WriteString(w, `{"results":{"HU":{"flatrate":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/nf.jpg"}],"rent":[{"provider_id":2,"provider_name":"Apple TV"}]}}}`)
		case r.URL.Path == "/3/movie/2/watch/providers":
			io.WriteString(w, `{"results":{"DE":{"flatrate":[{"provider_id":8,"provider_name":"Netflix"}]}}}`)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer ts.Close()
	st, err := store.Open(filepath.Join(t.TempDir(), "k.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.SetSetting("metadata_lang", "hu-HU")
	u, _ := st.CreateUser("a", "secret1", true)
	ps, _ := st.Profiles(u.ID)
	lib, _ := st.CreateLibrary("F", "/f", "movies")
	for i := 1; i <= 6; i++ {
		if _, err := st.DB.Exec(`INSERT INTO items(library_id,kind,key,title,sort_title,tmdb_id,added_at,updated_at) VALUES(?,'movie',?,'x','x',?,1,1)`, lib.ID, i, i); err != nil {
			t.Fatal(err)
		}
	}
	f := New(st, t.TempDir(), slog.New(slog.NewTextHandler(io.Discard, nil)))
	f.BaseURL, f.ImageURL, f.Delay = ts.URL+"/3", "https://img/", 0
	ctx := context.Background()
	if err := f.RefreshStreams(ctx); err != ErrNoKey {
		t.Errorf("without a key: %v", err)
	}
	st.SetSetting("tmdb_key", "k123")

	down.Store(true)
	if err := f.RefreshStreams(ctx); err == nil || hits.Load() != 3 {
		t.Errorf("TMDB down: %v after %d calls", err, hits.Load())
	}
	down.Store(false)
	hits.Store(0)
	if err := f.RefreshStreams(ctx); err != nil || hits.Load() != 6 {
		t.Fatalf("first pass: %v, %d calls", err, hits.Load())
	}
	// only what streams here, not rentals or another country
	l, err := st.StreamFacet(ps[0], lib.ID)
	if err != nil || len(l) != 1 || l[0].ID != 8 || l[0].Count != 1 || l[0].Logo != "https://img/w92/nf.jpg" {
		t.Errorf("stored: %v %+v", err, l)
	}
	if err := f.RefreshStreams(ctx); err != nil || hits.Load() != 6 { // also the titles nothing streams, and the ones gone from TMDB
		t.Errorf("asked again: %v, %d calls", err, hits.Load())
	}
	st.SetSetting("watch_region", "DE")
	f.RefreshStreams(ctx)
	if l, _ := st.StreamFacet(ps[0], lib.ID); hits.Load() != 12 || len(l) != 1 || l[0].Count != 1 {
		t.Errorf("new region: %d calls, %+v", hits.Load(), l)
	}
}
