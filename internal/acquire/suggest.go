package acquire

import (
	"context"
	"slices"
	"sort"
	"sync"
	"time"

	"github.com/ScotyLucas/kinora/internal/meta"
	"github.com/ScotyLucas/kinora/internal/store"
)

// "Ajánlj valamit" on the Felfedezés page: one title to watch next. What TMDB recommends after the titles the
// profile liked best (its stars and favorites first, then what it watched), ranked by how many of them lead to it and
// how well it is rated, and pushed back by the titles it disliked; popular titles follow when that gives too few.

const (
	suggestSeeds   = 10 // titles to look for more of, per kind
	suggestAvoid   = 5  // disliked titles whose like is pushed back, per kind
	suggestMax     = 60 // suggestions returned
	suggestEnough  = 20 // with fewer from the history, popular titles follow
	suggestBecause = 2  // watched titles named as the reason
	suggestAtOnce  = 5  // TMDB calls at a time
)

// Suggestion is a title with why it is suggested.
type Suggestion struct {
	DiscoverItem
	Because []string `json:"because"`           // the titles it follows from
	Liked   bool     `json:"liked,omitempty"`   // the profile rated those well (else it only watched them)
	Popular bool     `json:"popular,omitempty"` // not from the history: it is popular now (in the genre, if one was asked for)
	score   float64
}

// tvGenre are the film genres TMDB calls otherwise for series; the other shared ones have the same id.
var tvGenre = map[int]int{28: 10759, 12: 10759, 14: 10765, 878: 10765, 10752: 10768}

// Suggest returns suggestions for the profile, best first; kind "" mixes films and series, genre 0 is any
// (a film genre finds its series counterpart).
func (m *Manager) Suggest(ctx context.Context, p *store.Profile, kind string, genre int) ([]Suggestion, error) {
	if !m.Enabled() {
		return nil, ErrDisabled
	}
	kinds := []string{kind}
	if kind == "" {
		kinds = []string{"movie", "series"}
	}
	own, popular := make([][]Suggestion, len(kinds)), make([][]Suggestion, len(kinds))
	n := 0
	var firstErr error
	for i, k := range kinds {
		var err error
		if own[i], err = m.suggestFromHistory(ctx, p, k, genreOf(k, genre)); err != nil && firstErr == nil {
			firstErr = err
		}
		for _, s := range own[i] {
			if s.ItemID == 0 { // the page may leave out what is in the library
				n++
			}
		}
	}
	if n < suggestEnough {
		for i, k := range kinds {
			list, err := m.suggestPopular(ctx, p, k, genreOf(k, genre))
			if err != nil && firstErr == nil {
				firstErr = err
			}
			popular[i] = list
		}
	}
	out := []Suggestion{}
	seen := map[string]map[int64]bool{"movie": {}, "series": {}}
	for _, s := range append(alternate(own), alternate(popular)...) {
		if len(out) < suggestMax && !seen[s.Kind][s.ID] {
			seen[s.Kind][s.ID] = true
			out = append(out, s)
		}
	}
	if len(out) == 0 && firstErr != nil {
		return nil, firstErr
	}
	return out, nil
}

func genreOf(kind string, genre int) int {
	if g := tvGenre[genre]; g > 0 && kind == "series" {
		return g
	}
	return genre
}

// alternate merges the lists one by one, starting with the one whose first title scores best: the scores of
// films and series are not on the same scale, and neither kind should crowd out the other.
func alternate(lists [][]Suggestion) []Suggestion {
	sort.SliceStable(lists, func(i, j int) bool {
		return len(lists[i]) > 0 && (len(lists[j]) == 0 || lists[i][0].score > lists[j][0].score)
	})
	var out []Suggestion
	for i, more := 0, true; more; i++ {
		more = false
		for _, l := range lists {
			if i < len(l) {
				out, more = append(out, l[i]), true
			}
		}
	}
	return out
}

func (m *Manager) suggestFromHistory(ctx context.Context, p *store.Profile, kind string, genre int) ([]Suggestion, error) {
	liked, disliked, err := m.st.SuggestSeeds(p, kind, suggestSeeds, suggestAvoid)
	if err != nil {
		return nil, err
	}
	seeds := append(liked, disliked...)
	found, errs := make([][]meta.SearchResult, len(seeds)), make([]error, len(seeds))
	var wg sync.WaitGroup
	slots := make(chan struct{}, suggestAtOnce)
	for i, sd := range seeds {
		wg.Add(1)
		go func() {
			defer wg.Done()
			slots <- struct{}{}
			defer func() { <-slots }()
			x, err := m.movies.Extras(ctx, kind, sd.TmdbID)
			found[i], errs[i] = x.Recommended, err
		}()
	}
	wg.Wait()

	type cand struct {
		meta.SearchResult
		score   float64
		because []string
		liked   bool
	}
	byID := map[int64]*cand{}
	var order []*cand
	for i, list := range found { // the seeds come best first, and so do the reasons
		if errs[i] != nil {
			err = errs[i] // one title TMDB can't tell about doesn't spoil the rest
		}
		for rank, r := range list {
			if genre > 0 && !slices.Contains(r.Genres, genre) {
				continue
			}
			c := byID[r.ID]
			if c == nil {
				if i >= len(liked) {
					continue // only a disliked title leads to it
				}
				c = &cand{SearchResult: r}
				byID[r.ID] = c
				order = append(order, c)
			}
			c.score += seeds[i].Weight * (1 - float64(rank)/40) // the last of the 20 counts about half
			// a reason is either what was liked or what was watched, not both in one
			if sd := seeds[i]; sd.Weight > 0 && sd.Title != "" && len(c.because) < suggestBecause && (len(c.because) == 0 || c.liked == sd.Liked) {
				c.because, c.liked = append(c.because, sd.Title), sd.Liked
			}
		}
	}
	res := make([]meta.SearchResult, 0, len(order))
	order = slices.DeleteFunc(order, func(c *cand) bool { return c.score <= 0 }) // more like the disliked ones
	for _, c := range order {
		c.score *= ratingFactor(c.Rating, c.Votes)
	}
	sort.SliceStable(order, func(i, j int) bool { return order[i].score > order[j].score })
	for _, c := range order {
		res = append(res, c.SearchResult)
	}
	out, serr := m.suggestable(p, kind, res)
	if serr != nil {
		return nil, serr
	}
	for i := range out {
		c := byID[out[i].ID]
		out[i].score = c.score
		if c.because != nil {
			out[i].Because, out[i].Liked = c.because, c.liked
		}
	}
	if len(out) > 0 {
		err = nil
	}
	return out, err
}

// ratingFactor favours well rated titles; a rating resting on few votes is pulled towards an average 6.
func ratingFactor(rating float64, votes int) float64 {
	const prior = 50
	r := (rating*float64(votes) + 6*prior) / (float64(votes) + prior)
	return max(0.1, (r-3)/4)
}

func (m *Manager) suggestPopular(ctx context.Context, p *store.Profile, kind string, genre int) ([]Suggestion, error) {
	list := func() ([]meta.SearchResult, error) { return m.movies.MovieList(ctx, "popular", 1) }
	if kind == "series" {
		list = func() ([]meta.SearchResult, error) { return m.movies.TVList(ctx, "tv_popular", 1) }
	}
	if genre > 0 {
		list = func() ([]meta.SearchResult, error) {
			r, err := m.movies.Browse(ctx, meta.BrowseFilter{Kind: kind, Genres: []int{genre}, MinRating: 6})
			return r.Results, err
		}
	}
	res, err := list()
	if err != nil {
		return nil, err
	}
	out, err := m.suggestable(p, kind, res)
	if err != nil {
		return nil, err
	}
	for i := range out {
		out[i].Popular = true
	}
	return out, nil
}

// suggestable marks the titles and drops those there is no point in suggesting: seen, begun, hidden or out of the
// profile's reach, already asked for, or not out yet.
func (m *Manager) suggestable(p *store.Profile, kind string, res []meta.SearchResult) ([]Suggestion, error) {
	items := m.mark
	if kind == "series" {
		items = m.markSeries
	}
	marked := items(res)
	var pid int64
	if p != nil {
		pid = p.ID
	}
	m.MarkWatched(pid, marked)
	ids := make([]int64, len(res))
	for i, r := range res {
		ids[i] = r.ID
	}
	skip, err := m.st.NotToSuggest(p, kind, ids)
	if err != nil {
		return nil, err
	}
	today := time.Now().Format(time.DateOnly)
	out := []Suggestion{}
	for _, it := range marked {
		asked := it.Followed || (it.Request != "" && it.Request != store.ReqCanceled)
		if it.Watched != nil || skip[it.ID] || (it.ItemID == 0 && asked) || it.Date == "" || it.Date > today {
			continue
		}
		out = append(out, Suggestion{DiscoverItem: it, Because: []string{}})
	}
	return out, nil
}
