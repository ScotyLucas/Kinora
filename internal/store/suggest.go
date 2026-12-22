package store

import (
	"sort"
	"time"
)

// SuggestSeed is a watched title that suggestions start from.
type SuggestSeed struct {
	TmdbID int64
	Title  string // "" when it is no longer in the library
	Weight float64
}

// seedPool is how many of the latest watched titles compete to be a seed.
const seedPool = 100

// SuggestSeeds returns the watched titles (kind movie | series) that say most about the profile's taste, best first:
// the recommender's weights (recent, favorite, stars), over the history that outlives the library. Titles rated
// low enough to weigh nothing are left out.
func (s *Store) SuggestSeeds(p *Profile, kind string, limit int) ([]SuggestSeed, error) {
	if p == nil {
		return nil, nil
	}
	live := `SELECT i.tmdb_id, COALESCE(u.last_played_at,0) AS at FROM user_data u JOIN items i ON i.id=u.item_id
		WHERE u.profile_id=? AND u.played=1 AND i.kind='movie' AND i.tmdb_id>0`
	if kind == "series" {
		live = `SELECT s.tmdb_id, COALESCE(u.last_played_at,0) AS at FROM user_data u JOIN items e ON e.id=u.item_id
			JOIN items s ON s.id=e.series_id WHERE u.profile_id=? AND u.played=1 AND e.kind='episode' AND s.tmdb_id>0`
	}
	rows, err := s.DB.Query(`SELECT tmdb_id, MAX(at) FROM (
		SELECT tmdb_id, watched_at AS at FROM watch_history WHERE profile_id=? AND kind=? UNION ALL `+live+`)
		GROUP BY tmdb_id ORDER BY 2 DESC, tmdb_id LIMIT ?`, p.ID, kind, p.ID, seedPool)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	nowT := time.Now().Unix()
	var seeds []SuggestSeed
	var ids []int64
	for rows.Next() {
		var id, at int64
		if err := rows.Scan(&id, &at); err != nil {
			return nil, err
		}
		seeds = append(seeds, SuggestSeed{TmdbID: id, Weight: recency(nowT, at)})
		ids = append(ids, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil || len(ids) == 0 {
		return nil, err
	}
	var movies, series []int64
	if kind == "series" {
		series = ids
	} else {
		movies = ids
	}
	items, err := s.TitlesByTmdb(p, movies, series)
	if err != nil {
		return nil, err
	}
	have := map[int64]*Item{}
	for _, it := range items {
		if it.TmdbID != nil {
			have[*it.TmdbID] = it
		}
	}
	out := seeds[:0]
	for _, sd := range seeds {
		if it := have[sd.TmdbID]; it != nil {
			sd.Title = it.Title
			sd.Weight += likeWeight(it.UserData.Favorite, it.UserData.Stars)
		}
		if sd.Weight > 0 {
			out = append(out, sd)
		}
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Weight > out[j].Weight })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

// NotToSuggest returns which of these library titles (TMDB ids) the profile should not be offered: it began or
// finished them or hid them (also when the file is missing now), or may not see them (age limit, library access).
func (s *Store) NotToSuggest(p *Profile, kind string, ids []int64) (map[int64]bool, error) {
	out := map[int64]bool{}
	if p == nil || len(ids) == 0 {
		return out, nil
	}
	in, idA := idArgs(ids)
	rf, rargs := RatingSQL(p, "i")
	args := append([]any{p.ID, p.ID}, rargs...)
	args = append(append(args, kind), idA...)
	rows, err := s.DB.Query(`SELECT i.tmdb_id,
		MAX(EXISTS(SELECT 1 FROM user_data u WHERE u.profile_id=? AND u.item_id=i.id AND (u.played=1 OR u.position>0 OR u.hidden=1))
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
