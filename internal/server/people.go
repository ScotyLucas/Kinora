package server

import (
	"context"
	"net/http"

	"github.com/ScotyLucas/kinora/internal/meta"
	"github.com/ScotyLucas/kinora/internal/store"
)

// handleItemPeople: GET /api/items/{id}/people – who is in a library film or series and who made it (TMDB).
// Unlike the Felfedezés it needs no acquisition; without a TMDB key or id the lists are empty.
func (s *Server) handleItemPeople(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	it, err := s.st.Item(pathID(r, "id"), c.Profile)
	if err != nil {
		writeErr(w, http.StatusNotFound, "az elem nem található")
		return
	}
	out := struct {
		Cast []meta.Credit `json:"cast"`
		Crew []meta.Credit `json:"crew"`
	}{[]meta.Credit{}, []meta.Credit{}}
	if (it.Kind == "movie" || it.Kind == "series") && it.TmdbID != nil && *it.TmdbID > 0 && s.Meta != nil && s.Meta.Enabled() {
		ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
		defer cancel()
		if x, err := s.Meta.Extras(viewCtx(r.WithContext(ctx), c), it.Kind, *it.TmdbID); err == nil {
			out.Cast, out.Crew = x.Cast, x.Crew
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// handlePerson: GET /api/people/{id} – a person (TMDB) and the titles of theirs this profile can open here.
func (s *Server) handlePerson(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	if s.Meta == nil || !s.Meta.Enabled() {
		writeErr(w, http.StatusNotFound, "az elem nem található")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), scoresTimeout)
	defer cancel()
	p, err := s.Meta.Person(viewCtx(r.WithContext(ctx), c), pathID(r, "id"))
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	var movies, series []int64
	roles := map[string]map[int64]string{"movie": {}, "series": {}}
	for _, cr := range p.Credits {
		if cr.Kind == "series" {
			series = append(series, cr.ID)
		} else {
			movies = append(movies, cr.ID)
		}
		roles[cr.Kind][cr.ID] = cr.Role
	}
	items, err := s.st.TitlesByTmdb(c.Profile, movies, series)
	if err != nil {
		s.internalErr(w, r, err)
		return
	}
	out := struct {
		ID         int64            `json:"id"`
		Name       string           `json:"name"`
		Photo      string           `json:"photo,omitempty"`
		Bio        string           `json:"bio,omitempty"`
		Department string           `json:"department,omitempty"`
		Items      []*store.Item    `json:"items"`
		Roles      map[int64]string `json:"roles"` // item id → character or job
	}{ID: p.ID, Name: p.Name, Photo: p.Photo, Department: p.Department, Items: items, Roles: map[int64]string{}}
	if c.Profile == nil || !c.Profile.IsKids { // a biography is not written for children
		out.Bio = p.Bio
	}
	for _, it := range items {
		if it.TmdbID != nil {
			out.Roles[it.ID] = roles[it.Kind][*it.TmdbID]
		}
	}
	writeJSON(w, http.StatusOK, out)
}
