package meta

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/ScotyLucas/kinora/internal/store"
)

// The library's "Streaming" filter: which service carries each matched title is asked from TMDB once, then again
// every week, because the catalogues change. It runs beside the metadata refresh and never holds it up.

const (
	streamsTTL   = 7 * 24 * time.Hour
	streamsEvery = time.Hour // how often it looks for titles that are due, besides the kicks
)

// KickStreams asks for a look now: titles were matched, or the region changed.
func (f *Fetcher) KickStreams() {
	select {
	case f.streamKick <- struct{}{}:
	default: // one is waiting already
	}
}

// RunStreams keeps the streaming services of the library's titles up to date until ctx ends.
func (f *Fetcher) RunStreams(ctx context.Context) {
	t := time.NewTicker(streamsEvery)
	defer t.Stop()
	for {
		if err := f.RefreshStreams(ctx); err != nil && ctx.Err() == nil && !errors.Is(err, ErrNoKey) {
			f.log.Warn("streaming services", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-f.streamKick:
		}
	}
}

// RefreshStreams asks about every title that is due. It gives up after a few failures in a row (TMDB or the
// network is down); what is left stays due for the next time.
func (f *Fetcher) RefreshStreams(ctx context.Context) error {
	if !f.Enabled() {
		return ErrNoKey
	}
	region := f.WatchRegion()
	due, err := f.st.StreamsDue(region, time.Now().Add(-streamsTTL))
	if err != nil || len(due) == 0 {
		return err
	}
	f.log.Info("streaming services: asking TMDB", "titles", len(due), "region", region)
	failed := 0
	for _, t := range due {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if f.WatchRegion() != region { // changed meanwhile: start over for the new one
			f.KickStreams()
			return nil
		}
		w, err := f.TitleProviders(ctx, t.Kind, t.TmdbID)
		if err != nil && !errors.Is(err, errNotFound) { // a title gone from TMDB streams nowhere
			failed++
			if failed >= 3 || errors.Is(err, ErrNoKey) || strings.Contains(err.Error(), "401") {
				return err
			}
			continue
		}
		failed = 0
		var list []store.StreamService
		for _, p := range w.Stream {
			list = append(list, store.StreamService{ID: int64(p.ID), Name: p.Name, Logo: p.Logo})
		}
		if err := f.st.SetStreams(t, region, list); err != nil {
			return err
		}
	}
	return nil
}
