package store

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
)

// Versions of a film: every movie file with the same IMDb id is one film; files with no
// IMDb id are one film when they have the same TMDB id (sameFilm). Lists show
// one card per film and library (the file with the lowest id), the detail page offers
// the versions, and the watch state (position, played, favorite, stars, hidden) is
// shared between them.
//
// Versions of an episode: the files of the same episode of one series (a 1080p and a 4K
// copy of a show, joined into one series by the scanner). Lists show the lowest id, the
// detail page offers the copies, the watch state is shared, and the copy a profile played
// last decides which copy of the other episodes of the show it gets (episodePref).

// NotAltVersion hides the other versions of a film in item lists (append to a where).
// It hides the second copy of an episode too (NotAltEpisode).
const NotAltVersion = ` AND NOT (i.kind='movie' AND (i.imdb_id<>'' OR COALESCE(i.tmdb_id,0)>0) AND EXISTS(SELECT 1 FROM items v
 WHERE ` + sameFilm + ` AND v.kind='movie' AND v.library_id=i.library_id AND v.missing=0 AND v.id<i.id))` + NotAltEpisode

// sameFilm says v is a file of the same film as i (both movies): the same IMDb id, or, when
// neither has one, the same TMDB id. A file with an IMDb id never joins one without, so the
// groups stay disjoint; the TMDB match fills in the IMDb id of such files later anyway.
const sameFilm = `((i.imdb_id<>'' AND v.imdb_id=i.imdb_id) OR
 (i.imdb_id='' AND v.imdb_id='' AND COALESCE(i.tmdb_id,0)>0 AND v.tmdb_id=i.tmdb_id))`

// NotAltEpisode hides an episode file when the same series has another file of the same
// episode (a downloaded release folder and its copy imported into the show's folder).
const NotAltEpisode = ` AND NOT (i.kind='episode' AND i.episode_num IS NOT NULL AND EXISTS(SELECT 1 FROM items v
 WHERE v.kind='episode' AND v.series_id=i.series_id AND v.season_num=i.season_num AND v.episode_num=i.episode_num
 AND v.missing=0 AND v.id<i.id))`

// ShowIDs are the catalogue ids of a series.
type ShowIDs struct {
	Tmdb int64
	Imdb string
}

// SeriesExternalIDsOf returns series id → TMDB and IMDb id for the series of a library that have one.
func (s *Store) SeriesExternalIDsOf(libID int64) map[int64]ShowIDs {
	out := map[int64]ShowIDs{}
	rows, err := s.DB.Query(`SELECT id, MAX(COALESCE(tmdb_id,0),0), imdb_id FROM items WHERE library_id=? AND kind='series'
		AND (COALESCE(tmdb_id,0)>0 OR imdb_id<>'')`, libID)
	if err != nil {
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		var x ShowIDs
		if rows.Scan(&id, &x.Tmdb, &x.Imdb) == nil {
			out[id] = x
		}
	}
	return out
}

// HasSplitSeries reports whether two present series of a library are the same TMDB or IMDb
// show: a scan joins them (run one after metadata matched a new copy).
func (s *Store) HasSplitSeries(libID int64) bool {
	var n int
	s.DB.QueryRow(`SELECT (SELECT COUNT(*) FROM (SELECT tmdb_id FROM items WHERE library_id=? AND kind='series' AND missing=0
			AND COALESCE(tmdb_id,0)>0 GROUP BY tmdb_id HAVING COUNT(*)>1))
		+ (SELECT COUNT(*) FROM (SELECT imdb_id FROM items WHERE library_id=? AND kind='series' AND missing=0
			AND imdb_id<>'' GROUP BY imdb_id HAVING COUNT(*)>1))`, libID, libID).Scan(&n)
	return n > 0
}

// SetSeriesImdbID stores the IMDb id of a series. A folder tag only fills an empty one;
// replace (tvshow.nfo, TMDB) overwrites it.
func (s *Store) SetSeriesImdbID(id int64, imdb string, replace bool) error {
	imdb = NormalizeImdbID(imdb)
	if imdb == "" {
		return nil
	}
	cond := ` AND imdb_id=''`
	if replace {
		cond = ` AND imdb_id<>?`
	}
	args := []any{imdb, id}
	if replace {
		args = append(args, imdb)
	}
	_, err := s.DB.Exec(`UPDATE items SET imdb_id=? WHERE id=? AND kind='series'`+cond, args...)
	return err
}

var reImdb = regexp.MustCompile(`(?i)\btt(\d{7,10})\b`)

// NormalizeImdbID returns "tt0133093" from "tt0133093", "0133093", "133093" or a URL; "" when it is not one.
func NormalizeImdbID(s string) string {
	s = strings.TrimSpace(s)
	if m := reImdb.FindStringSubmatch(s); m != nil {
		return "tt" + m[1]
	}
	if s != "" && len(s) <= 10 && strings.Trim(s, "0123456789") == "" {
		for len(s) < 7 {
			s = "0" + s
		}
		return "tt" + s
	}
	return ""
}

// SetImdbID stores the IMDb id of a movie and merges the watch state of its versions.
func (s *Store) SetImdbID(id int64, imdb string) error {
	imdb = NormalizeImdbID(imdb)
	if imdb == "" {
		return nil
	}
	var old string
	s.DB.QueryRow(`SELECT imdb_id FROM items WHERE id=?`, id).Scan(&old)
	if old == imdb {
		return nil
	}
	if _, err := s.DB.Exec(`UPDATE items SET imdb_id=? WHERE id=? AND kind='movie'`, imdb, id); err != nil {
		return err
	}
	return s.mergeVersionData(id)
}

// mergeVersionData gives every version of a film the same watch state per profile: the
// most recently played version's position and played flag, any favorite, the best stars.
func (s *Store) mergeVersionData(id int64) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	// film: the item ids of every file of the film of id
	film := `(SELECT ? UNION SELECT v.id FROM items i JOIN items v ON v.kind='movie' AND ` + sameFilm + ` WHERE i.id=? AND i.kind='movie')`
	rows, err := tx.Query(`SELECT DISTINCT profile_id FROM user_data WHERE item_id IN `+film, id, id)
	if err != nil {
		return err
	}
	var profiles []int64
	for rows.Next() {
		var p int64
		rows.Scan(&p)
		profiles = append(profiles, p)
	}
	rows.Close()
	for _, pid := range profiles {
		var lead int64
		err := tx.QueryRow(`SELECT ud.item_id FROM user_data ud JOIN items i ON i.id=ud.item_id
			WHERE ud.profile_id=? AND i.id IN `+film+`
			ORDER BY COALESCE(ud.last_played_at,0) DESC, ud.played DESC, ud.position DESC LIMIT 1`, pid, id, id).Scan(&lead)
		if err != nil {
			continue
		}
		if _, err := tx.Exec(`UPDATE user_data SET
			favorite=(SELECT MAX(u.favorite) FROM user_data u WHERE u.profile_id=? AND u.item_id IN `+film+`),
			stars=(SELECT MAX(u.stars) FROM user_data u WHERE u.profile_id=? AND u.item_id IN `+film+`),
			play_count=(SELECT MAX(u.play_count) FROM user_data u WHERE u.profile_id=? AND u.item_id IN `+film+`)
			WHERE profile_id=? AND item_id=?`, pid, id, id, pid, id, id, pid, id, id, pid, lead); err != nil {
			return err
		}
		if err := mirrorUserData(tx, pid, lead); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// sameVersion joins v to the other versions of i: a film's other files, an episode's other copies.
const sameVersion = `v.id<>i.id AND v.kind=i.kind AND (
	(i.kind='movie' AND ` + sameFilm + `) OR
	(i.kind='episode' AND i.episode_num IS NOT NULL AND v.series_id=i.series_id AND v.season_num IS i.season_num AND v.episode_num=i.episode_num))`

// mirrorUserData copies a movie's or an episode's watch state to its other versions.
func mirrorUserData(q execer, profileID, itemID int64) error {
	_, err := q.Exec(`INSERT INTO user_data(profile_id,item_id,position,played,play_count,last_played_at,favorite,stars,hidden)
		SELECT ud.profile_id, v.id, ud.position, ud.played, ud.play_count, ud.last_played_at, ud.favorite, ud.stars, ud.hidden
		FROM user_data ud JOIN items i ON i.id=ud.item_id
		JOIN items v ON `+sameVersion+`
		WHERE ud.profile_id=? AND ud.item_id=?
		ON CONFLICT(profile_id,item_id) DO UPDATE SET position=excluded.position, played=excluded.played,
		  play_count=excluded.play_count, last_played_at=excluded.last_played_at, favorite=excluded.favorite,
		  stars=excluded.stars, hidden=excluded.hidden`, profileID, itemID)
	return err
}

// MergeEpisodeVersions gives the copies of every episode of a library the same watch state
// per profile, the most recently played copy's (run after a scan: a new copy of a show
// arrives unwatched, or two copies watched apart were just joined).
func (s *Store) MergeEpisodeVersions(libID int64) error {
	rows, err := s.DB.Query(`SELECT DISTINCT ud.profile_id, ud.item_id FROM user_data ud JOIN items i ON i.id=ud.item_id
		WHERE i.library_id=? AND i.kind='episode' AND i.missing=0 AND i.episode_num IS NOT NULL
		AND EXISTS(SELECT 1 FROM items v WHERE `+sameVersion+` AND v.missing=0 AND NOT EXISTS(SELECT 1 FROM user_data u
			WHERE u.item_id=v.id AND u.profile_id=ud.profile_id AND u.played=ud.played AND u.position=ud.position
			AND u.favorite=ud.favorite AND u.hidden=ud.hidden AND COALESCE(u.last_played_at,0)=COALESCE(ud.last_played_at,0)))
		ORDER BY COALESCE(ud.last_played_at,0) DESC, ud.played DESC, ud.position DESC`, libID)
	if err != nil {
		return err
	}
	type pi struct{ profile, item int64 }
	var leads []pi
	for rows.Next() {
		var x pi
		if rows.Scan(&x.profile, &x.item) == nil {
			leads = append(leads, x)
		}
	}
	rows.Close()
	if len(leads) == 0 {
		return nil
	}
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	done := map[pi]bool{} // copies already given a newer state
	for _, l := range leads {
		if done[l] {
			continue
		}
		if err := mirrorUserData(tx, l.profile, l.item); err != nil {
			return err
		}
		vr, err := tx.Query(`SELECT v.id FROM items i JOIN items v ON `+sameVersion+` WHERE i.id=?`, l.item)
		if err != nil {
			return err
		}
		for vr.Next() {
			var id int64
			if vr.Scan(&id) == nil {
				done[pi{l.profile, id}] = true
			}
		}
		vr.Close()
	}
	return tx.Commit()
}

// Versions lists the present versions of a movie or an episode visible to the profile, best
// picture first. It returns nil when it has no other version.
func (s *Store) Versions(p *Profile, it *Item) ([]*Item, error) {
	if it.VersionCount < 2 {
		return nil, nil
	}
	var where string
	var args []any
	switch {
	case it.Kind == "movie" && it.ImdbID != "":
		where, args = ` AND i.kind='movie' AND i.imdb_id=? AND i.missing=0`, []any{it.ImdbID}
	case it.Kind == "movie" && it.TmdbID != nil && *it.TmdbID > 0:
		where, args = ` AND i.kind='movie' AND i.imdb_id='' AND i.tmdb_id=? AND i.missing=0`, []any{*it.TmdbID}
	case it.Kind == "episode" && it.SeriesID != nil && it.EpisodeNum != nil:
		where, args = ` AND i.kind='episode' AND i.series_id=? AND i.season_num IS ? AND i.episode_num=? AND i.missing=0`,
			[]any{*it.SeriesID, it.SeasonNum, *it.EpisodeNum}
	default:
		return nil, nil
	}
	vs, err := s.QueryItems(p, where, args, `ORDER BY i.height DESC, CASE WHEN i.hdr<>'' THEN 0 ELSE 1 END, i.size DESC, i.id`)
	if err != nil || len(vs) < 2 {
		return nil, err
	}
	return vs, nil
}

// versionPrefKey is the version_prefs key of an item: a film's IMDb id ("tmdb:<id>" with none), or "series:<id>" for
// an episode (the copy of a show a profile watches holds for all its episodes).
func versionPrefKey(it *Item) string {
	switch {
	case it.Kind == "movie" && it.ImdbID != "":
		return it.ImdbID
	case it.Kind == "movie" && it.TmdbID != nil && *it.TmdbID > 0:
		return fmt.Sprintf("tmdb:%d", *it.TmdbID)
	case it.Kind == "episode" && it.SeriesID != nil:
		return fmt.Sprintf("series:%d", *it.SeriesID)
	}
	return ""
}

// PreferredVersion returns the version among vs the profile played or picked last (0 = none):
// for an episode, the copy that lies with the episode of the show the profile played last.
func (s *Store) PreferredVersion(profileID int64, it *Item, vs []*Item) int64 {
	key := versionPrefKey(it)
	if key == "" || len(vs) < 2 {
		return 0
	}
	var id int64
	var path string
	s.DB.QueryRow(`SELECT vp.item_id, i.path FROM version_prefs vp JOIN items i ON i.id=vp.item_id AND i.missing=0
		WHERE vp.profile_id=? AND vp.imdb_id=?`, profileID, key).Scan(&id, &path)
	if id == 0 {
		return 0
	}
	if it.Kind == "movie" {
		for _, v := range vs {
			if v.ID == id {
				return id
			}
		}
		return 0
	}
	return closestCopy(path, vs).ID
}

// closestCopy returns the copy whose file shares the longest folder path with ref: the
// same copy of the show (its folder), whichever season or episode ref is.
func closestCopy(ref string, vs []*Item) *Item {
	ref = filepath.ToSlash(ref)
	best, bestN := vs[0], -1
	for _, v := range vs {
		p := filepath.ToSlash(v.Path)
		n := 0
		for n < len(p) && n < len(ref) && p[n] == ref[n] {
			n++
		}
		if n = strings.LastIndex(p[:n], "/"); n > bestN {
			best, bestN = v, n
		}
	}
	return best
}

// PreferredCopy returns the copy of an episode the profile watches the show in (ep itself
// when it has no other copy or the profile has no preference).
func (s *Store) PreferredCopy(p *Profile, ep *Item) *Item {
	if ep == nil || ep.Kind != "episode" || ep.VersionCount < 2 {
		return ep
	}
	vs, err := s.Versions(p, ep)
	if err != nil || vs == nil {
		return ep
	}
	if id := s.PreferredVersion(p.ID, ep, vs); id != 0 && id != ep.ID {
		for _, v := range vs {
			if v.ID == id {
				return v
			}
		}
	}
	return ep
}

// SetVersionPref remembers the version a profile chose or played: of a film, or the copy of a show.
func (s *Store) SetVersionPref(profileID int64, it *Item) error {
	return setVersionPref(s.DB, profileID, it, now())
}

func setVersionPref(q execer, profileID int64, it *Item, at int64) error {
	key := versionPrefKey(it)
	if key == "" {
		return nil
	}
	_, err := q.Exec(`INSERT INTO version_prefs(profile_id,imdb_id,item_id,updated_at) VALUES(?,?,?,?)
		ON CONFLICT(profile_id,imdb_id) DO UPDATE SET item_id=excluded.item_id, updated_at=excluded.updated_at`,
		profileID, key, it.ID, at)
	return err
}
