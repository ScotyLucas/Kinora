package server

import (
	"context"
	"net/http"
	"time"

	"github.com/ScotyLucas/kinora/internal/meta"
)

// Ratings from other sites and the box office, loaded by the detail page and the Felfedezés dialog
// after they render (meta.TitleScores).

const scoresTimeout = 8 * time.Second

// handleItemScores: GET /api/items/{id}/scores – a film or series in the library.
func (s *Server) handleItemScores(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	it, err := s.st.ItemFull(pathID(r, "id"), c.Profile) // also applies the profile's rating limit
	if err != nil {
		writeErr(w, http.StatusNotFound, "az elem nem található")
		return
	}
	if it.Kind != "movie" && it.Kind != "series" {
		writeErr(w, http.StatusBadRequest, "csak filmhez és sorozathoz van értékelés")
		return
	}
	var tmdb int64
	if it.TmdbID != nil {
		tmdb = *it.TmdbID
	}
	ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
	defer cancel()
	writeJSON(w, http.StatusOK, s.Meta.TitleScores(ctx, it.Kind, tmdb, it.ImdbID))
}

// handleItemTrailer: GET /api/items/{id}/trailer – the YouTube trailer of a film or series in the library,
// found by its TMDB id; {"key": ""} when it has none or TMDB cannot be reached (the clients then hide the button).
func (s *Server) handleItemTrailer(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	it, err := s.st.ItemFull(pathID(r, "id"), c.Profile) // also applies the profile's rating limit
	if err != nil {
		writeErr(w, http.StatusNotFound, "az elem nem található")
		return
	}
	if (it.Kind != "movie" && it.Kind != "series") || it.TmdbID == nil || *it.TmdbID <= 0 {
		writeJSON(w, http.StatusOK, meta.Trailer{})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
	defer cancel()
	t, err := s.Meta.TitleTrailer(viewCtx(r.WithContext(ctx), c), it.Kind, *it.TmdbID)
	if err != nil {
		t = meta.Trailer{}
	}
	writeJSON(w, http.StatusOK, t)
}

// handleDiscoverScores: GET /api/discover/{movies|series}/{id}/scores – a TMDB title.
func (s *Server) handleDiscoverScores(kind string) func(http.ResponseWriter, *http.Request, *reqCtx) {
	return func(w http.ResponseWriter, r *http.Request, c *reqCtx) {
		if s.acqUser(w, c) == nil { // same audience as the dialog itself
			return
		}
		id := pathID(r, "id")
		if id <= 0 {
			writeErr(w, http.StatusBadRequest, "hibás azonosító")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
		defer cancel()
		writeJSON(w, http.StatusOK, s.Meta.TitleScores(ctx, kind, id, ""))
	}
}

// handleDiscoverTrailer: the YouTube trailer of a film or series in the Felfedezés ({"key": ""} when none).
func (s *Server) handleDiscoverTrailer(kind string) func(http.ResponseWriter, *http.Request, *reqCtx) {
	return func(w http.ResponseWriter, r *http.Request, c *reqCtx) {
		if s.acqUser(w, c) == nil {
			return
		}
		id := pathID(r, "id")
		if id <= 0 {
			writeErr(w, http.StatusBadRequest, "hibás azonosító")
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
		defer cancel()
		t, err := s.Meta.TitleTrailer(viewCtx(r.WithContext(ctx), c), kind, id)
		if err != nil {
			writeErr(w, http.StatusBadGateway, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, t)
	}
}

// handleItemTmdbCollection: GET /api/items/{id}/tmdb-collection – the TMDB collection a library film belongs to,
// every part with the item the profile may open, so the title page can show what is there and what is missing.
func (s *Server) handleItemTmdbCollection(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	it, err := s.st.ItemFull(pathID(r, "id"), c.Profile)
	if err != nil {
		writeErr(w, http.StatusNotFound, "az elem nem található")
		return
	}
	empty := map[string]any{}
	if it.Kind != "movie" || it.TmdbID == nil || *it.TmdbID <= 0 || s.Meta == nil || !s.Meta.Enabled() {
		writeJSON(w, http.StatusOK, empty)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
	defer cancel()
	vctx := viewCtx(r.WithContext(ctx), c)
	ref, err := s.Meta.CollectionOf(vctx, *it.TmdbID)
	if err != nil || ref == nil {
		writeJSON(w, http.StatusOK, empty)
		return
	}
	col, err := s.Meta.Collection(vctx, ref.ID)
	if err != nil || len(col.Parts) < 2 {
		writeJSON(w, http.StatusOK, empty)
		return
	}
	ids := make([]int64, len(col.Parts))
	for i, p := range col.Parts {
		ids[i] = p.ID
	}
	have, _ := s.st.MovieTmdbIDs(ids)
	reqs, _ := s.st.RequestStates("movie", ids)
	type part struct {
		meta.SearchResult
		ItemID  int64  `json:"item_id,omitempty"`
		Request string `json:"request,omitempty"` // the newest request for a missing part
	}
	out := struct {
		ID         int64  `json:"id"`
		Name       string `json:"name"`
		Backdrop   string `json:"backdrop,omitempty"`
		Parts      []part `json:"parts"`
		Have       int    `json:"have"`
		CanRequest bool   `json:"can_request"`
	}{ID: col.ID, Name: col.Name, Backdrop: col.Backdrop, Parts: []part{},
		CanRequest: s.Acquire != nil && s.Acquire.Enabled() && !(c.Profile != nil && c.Profile.IsKids)}
	for _, p := range col.Parts {
		pt := part{SearchResult: p, Request: reqs[p.ID]}
		if id := have[p.ID]; id > 0 {
			if _, err := s.st.ItemFull(id, c.Profile); err == nil { // only what this profile may open
				pt.ItemID = id
				out.Have++
			}
		}
		out.Parts = append(out.Parts, pt)
	}
	writeJSON(w, http.StatusOK, out)
}
