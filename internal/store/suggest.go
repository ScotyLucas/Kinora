package store

import (
	"database/sql"
	"sort"
	"time"
)

// SuggestSeed is a watched or rated title that suggestions start from.
type SuggestSeed struct {
	TmdbID int64
	Title  string  // "" when nothing knows its name any more
	Weight float64 // below zero for a title the profile did not like
	Liked  bool    // the profile said so: four or five stars, or a favorite
}

// seedPool is how many of the latest watched titles compete to be a seed (every rated one does).
const seedPool = 100

// seedState is what is known about one title before it is weighed.
type seedState struct {
	at      int64 // last watched
	watched bool
	fav     bool
	stars   float64 // 0 = not rated
	title   string
}

// weigh turns it into a seed. What the profile said about a title counts far more than that it was watched, and
// fades more slowly: having sat through something doesn't mean it was liked.
func (t seedState) weigh(id, nowT int64) SuggestSeed {
	sd := SuggestSeed{TmdbID: id, Title: t.title, Liked: t.fav || t.stars >= 4}
	fresh := recency(nowT, t.at)
	said := 0.0
	switch {
	case t.stars >= 4:
		said = t.stars - 2 // 5 stars: 3, 4 stars: 2
	case t.stars > 0 && t.stars < 3:
		said = t.stars - 3 // 2 stars: -1, 1 star: -2
	}
	if t.fav {
		said += 1.5
	}
	switch {
	case said != 0:
		sd.Weight = said * (1 + fresh) / 2
	case t.watched && t.stars > 0: // three stars: it was all right
		sd.Weight = 0.3 * fresh
	case t.watched:
		sd.Weight = 0.5 * fresh
	}
	return sd
}

// SuggestSeeds returns the titles (kind movie | series) that say most about the profile's taste: up to likes ones
// to look for more of, best first, and up to dislikes ones to keep away from, worst first. They come from the
// watch history that outlives the library, the viewings added to the Napló by hand, and the stars and favorites
// given on a title's page or in the Napló.
func (s *Store) SuggestSeeds(p *Profile, kind string, likes, dislikes int) (liked, disliked []SuggestSeed, err error) {
	if p == nil {
		return nil, nil, nil
	}
	live := `SELECT i.tmdb_id, COALESCE(u.last_played_at,0) AS at, 0, 0 FROM user_data u JOIN items i ON i.id=u.item_id
		WHERE u.profile_id=? AND u.played=1 AND i.kind='movie' AND i.tmdb_id>0`
	evKind := "movie"
	if kind == "series" {
		live = `SELECT s.tmdb_id, COALESCE(u.last_played_at,0) AS at, COALESCE(e.season_num,0), COALESCE(e.episode_num,0) FROM user_data u JOIN items e ON e.id=u.item_id
			JOIN items s ON s.id=e.series_id WHERE u.profile_id=? AND u.played=1 AND e.kind='episode' AND s.tmdb_id>0`
		evKind = "episode"
	}
	all := map[int64]*seedState{}
	var ids []int64
	state := func(id int64) *seedState {
		if all[id] == nil {
			all[id] = &seedState{}
			ids = append(ids, id)
		}
		return all[id]
	}
	each := func(scan func(*sql.Rows) error, q string, args ...any) error {
		rows, err := s.DB.Query(q, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			if err := scan(rows); err != nil {
				return err
			}
		}
		return rows.Err()
	}
	episodes := map[int64]int{} // how many were watched
	if err = each(func(r *sql.Rows) error {
		var id, at int64
		var n int
		err := r.Scan(&id, &at, &n)
		t := state(id)
		t.at, t.watched, episodes[id] = at, true, n
		return err
	}, `SELECT tmdb_id, MAX(at), COUNT(DISTINCT season*100000+episode) FROM (
		SELECT tmdb_id, watched_at AS at, season, episode FROM watch_history WHERE profile_id=? AND kind=?
		UNION ALL SELECT tmdb_id, watched_at, COALESCE(season,0), COALESCE(episode,0) FROM watch_events WHERE profile_id=? AND kind=? AND source='manual' AND tmdb_id>0
		UNION ALL `+live+`) GROUP BY tmdb_id ORDER BY 2 DESC, tmdb_id LIMIT ?`, p.ID, kind, p.ID, evKind, p.ID, seedPool); err != nil {
		return nil, nil, err
	}
	// the Napló's stars, for viewings added by hand and titles that left the library (for the others the library
	// item has the same stars, and there they can be taken back): the latest ones of a film, those of a series' episodes
	sum, n := map[int64]float64{}, map[int64]int{}
	rated := func(id int64, stars int) {
		sum[id], n[id] = sum[id]+float64(stars), n[id]+1
	}
	if err = each(func(r *sql.Rows) error {
		var id, at int64
		var stars int
		var title string
		if err := r.Scan(&id, &at, &stars, &title); err != nil {
			return err
		}
		t := state(id)
		t.at, t.watched, t.title = max(t.at, at), true, title
		if stars > 0 && kind == "series" {
			rated(id, stars)
		} else if stars > 0 {
			t.stars = float64(stars)
		}
		return nil
	}, `SELECT e.tmdb_id, e.watched_at, e.rating, CASE WHEN e.kind='episode' THEN e.series_title ELSE e.title END FROM watch_events e
		WHERE e.profile_id=? AND e.kind=? AND e.tmdb_id>0 AND (e.source='manual' OR (e.rating>0 AND NOT EXISTS(SELECT 1 FROM items i WHERE i.id=e.item_id)))
		ORDER BY e.watched_at`, p.ID, evKind); err != nil {
		return nil, nil, err
	}
	if kind == "series" {
		if err = each(func(r *sql.Rows) error {
			var id int64
			var stars int
			err := r.Scan(&id, &stars)
			rated(id, stars)
			return err
		}, `SELECT s.tmdb_id, u.stars FROM user_data u JOIN items e ON e.id=u.item_id JOIN items s ON s.id=e.series_id
			WHERE u.profile_id=? AND e.kind='episode' AND s.tmdb_id>0 AND u.stars IS NOT NULL`, p.ID); err != nil {
			return nil, nil, err
		}
		for id, k := range n {
			if k >= 3 || 2*k >= episodes[id] { // one bad finale doesn't speak for the whole series
				state(id).stars = sum[id] / float64(k)
			}
		}
	}
	// the title's own stars and favorite mark win, also while its file is missing
	if err = each(func(r *sql.Rows) error {
		var id, at int64
		var stars int
		var fav bool
		if err := r.Scan(&id, &stars, &fav, &at); err != nil {
			return err
		}
		t := state(id)
		t.fav, t.at = fav, max(t.at, at)
		if stars > 0 {
			t.stars = float64(stars)
		}
		return nil
	}, `SELECT i.tmdb_id, MAX(COALESCE(u.stars,0)), MAX(u.favorite), MAX(COALESCE(u.last_played_at,0)) FROM user_data u JOIN items i ON i.id=u.item_id
		WHERE u.profile_id=? AND i.kind=? AND i.tmdb_id>0 AND (u.stars IS NOT NULL OR u.favorite=1) GROUP BY i.tmdb_id`, p.ID, kind); err != nil {
		return nil, nil, err
	}
	if len(ids) == 0 {
		return nil, nil, nil
	}
	var movies, series []int64
	if kind == "series" {
		series = ids
	} else {
		movies = ids
	}
	items, err := s.TitlesByTmdb(p, movies, series)
	if err != nil {
		return nil, nil, err
	}
	for _, it := range items {
		if it.TmdbID != nil && all[*it.TmdbID] != nil {
			all[*it.TmdbID].title = it.Title // in the profile's language
		}
	}
	nowT := time.Now().Unix()
	for _, id := range ids {
		switch sd := all[id].weigh(id, nowT); {
		case sd.Weight > 0:
			liked = append(liked, sd)
		case sd.Weight < 0:
			disliked = append(disliked, sd)
		}
	}
	sort.SliceStable(liked, func(i, j int) bool { return liked[i].Weight > liked[j].Weight })
	sort.SliceStable(disliked, func(i, j int) bool { return disliked[i].Weight < disliked[j].Weight })
	return liked[:min(len(liked), likes)], disliked[:min(len(disliked), dislikes)], nil
}

// NotToSuggest returns which of these library titles (TMDB ids) the profile should not be offered: it began,
// finished or rated them, saw them elsewhere (Napló) or hid them (also when the file is missing now), or may not see them (age limit, library access).
func (s *Store) NotToSuggest(p *Profile, kind string, ids []int64) (map[int64]bool, error) {
	out := map[int64]bool{}
	if p == nil || len(ids) == 0 {
		return out, nil
	}
	in, idA := idArgs(ids)
	if kind == "movie" { // seen elsewhere and added to the Napló by hand
		rows, err := s.DB.Query(`SELECT DISTINCT tmdb_id FROM watch_events WHERE profile_id=? AND kind='movie' AND source='manual'
			AND tmdb_id IN (`+in+`)`, append([]any{p.ID}, idA...)...)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id int64
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, err
			}
			out[id] = true
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	rf, rargs := RatingSQL(p, "i")
	args := append([]any{p.ID, p.ID}, rargs...)
	args = append(append(args, kind), idA...)
	rows, err := s.DB.Query(`SELECT i.tmdb_id,
		MAX(EXISTS(SELECT 1 FROM user_data u WHERE u.profile_id=? AND u.item_id=i.id AND (u.played=1 OR u.position>0 OR u.hidden=1 OR u.stars IS NOT NULL))
		 OR EXISTS(SELECT 1 FROM items e JOIN user_data u ON u.item_id=e.id
			WHERE u.profile_id=? AND e.series_id=i.id AND e.kind='episode' AND (u.played=1 OR u.position>0))),
		MAX(i.missing=0) AND NOT MAX(CASE WHEN i.missing=0`+rf+` THEN 1 ELSE 0 END)
		FROM items i WHERE i.kind=? AND i.tmdb_id IN (`+in+`) GROUP BY i.tmdb_id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var touched, barred bool
		if err := rows.Scan(&id, &touched, &barred); err != nil {
			return nil, err
		}
		if touched || barred {
			out[id] = true
		}
	}
	return out, rows.Err()
}
