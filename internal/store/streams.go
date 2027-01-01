package store

import "time"

// TitleRef is a title by its TMDB id.
type TitleRef struct {
	Kind   string // movie | series
	TmdbID int64
}

// StreamService is a streaming service; Count is how many titles of a library it carries.
type StreamService struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Logo  string `json:"logo,omitempty"`
	Count int    `json:"count"`
}

// StreamsDue lists the library's titles whose streaming services are not known for the region, or were last
// asked before the given time: new titles first, then the oldest answers. What is stored for another region is dropped.
func (s *Store) StreamsDue(region string, before time.Time) ([]TitleRef, error) {
	tx, err := s.DB.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	for _, q := range []string{
		`DELETE FROM title_streams WHERE (kind,tmdb_id) IN (SELECT kind,tmdb_id FROM stream_checks WHERE region<>?)`,
		`DELETE FROM stream_checks WHERE region<>?`,
	} {
		if _, err := tx.Exec(q, region); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(`SELECT i.kind, i.tmdb_id FROM items i LEFT JOIN stream_checks c ON c.kind=i.kind AND c.tmdb_id=i.tmdb_id
		WHERE i.kind IN ('movie','series') AND i.missing=0 AND i.tmdb_id>0 AND COALESCE(c.checked_at,0)<?
		GROUP BY i.kind, i.tmdb_id ORDER BY COALESCE(c.checked_at,0), i.tmdb_id`, before.Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []TitleRef
	for rows.Next() {
		var t TitleRef
		if err := rows.Scan(&t.Kind, &t.TmdbID); err != nil {
			return nil, err
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// SetStreams stores where a title streams now, in place of what was known.
func (s *Store) SetStreams(t TitleRef, region string, services []StreamService) error {
	tx, err := s.DB.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.Exec(`DELETE FROM title_streams WHERE kind=? AND tmdb_id=?`, t.Kind, t.TmdbID); err != nil {
		return err
	}
	for _, p := range services {
		if _, err := tx.Exec(`INSERT OR IGNORE INTO title_streams(kind,tmdb_id,provider_id,name,logo) VALUES(?,?,?,?,?)`, t.Kind, t.TmdbID, p.ID, p.Name, p.Logo); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(`INSERT INTO stream_checks(kind,tmdb_id,region,checked_at) VALUES(?,?,?,?)
		ON CONFLICT(kind,tmdb_id) DO UPDATE SET region=excluded.region, checked_at=excluded.checked_at`, t.Kind, t.TmdbID, region, now()); err != nil {
		return err
	}
	return tx.Commit()
}

// StreamFacet counts the titles a profile may see per streaming service, optionally in one library.
func (s *Store) StreamFacet(p *Profile, libID int64) ([]StreamService, error) {
	rf, rargs := RatingSQL(p, "i")
	lib, args := "", []any{}
	if libID > 0 {
		lib, args = " AND i.library_id=?", append(args, libID)
	}
	rows, err := s.DB.Query(`SELECT x.provider_id, MAX(x.name), MAX(x.logo), COUNT(*) FROM items i JOIN title_streams x ON x.kind=i.kind AND x.tmdb_id=i.tmdb_id
		WHERE i.kind IN ('movie','series') AND i.missing=0`+lib+rf+NotAltVersion+` GROUP BY x.provider_id ORDER BY COUNT(*) DESC, MAX(x.name)`, append(args, rargs...)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []StreamService{}
	for rows.Next() {
		var x StreamService
		if err := rows.Scan(&x.ID, &x.Name, &x.Logo, &x.Count); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}
