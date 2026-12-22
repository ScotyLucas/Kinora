package meta

import (
	"context"
	"errors"
	"net/url"
	"sort"
	"strconv"
	"strings"
)

// Felfedezés, going deeper: who made a title and who is in it, its keywords, studios and collection,
// what TMDB recommends after it; a person's filmography; a collection's parts. Everything is cached
// for a day like the lists, so moving back and forth between pages does not ask TMDB again.

// Credit is a person on a title: a role played (cast) or a job done (crew).
type Credit struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Role  string `json:"role,omitempty"` // character, or the job ("Director")
	Photo string `json:"photo,omitempty"`
}

// Tag is a TMDB keyword, studio or network: something a listing can be filtered by.
type Tag struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	Logo string `json:"logo,omitempty"`
}

// CollectionRef is the collection a film belongs to.
type CollectionRef struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Poster   string `json:"poster,omitempty"`
	Backdrop string `json:"backdrop,omitempty"`
}

// TitleExtras is the lower half of a title's Felfedezés page.
type TitleExtras struct {
	Cast        []Credit       `json:"cast"`
	Crew        []Credit       `json:"crew"` // directors and writers, a series' creators
	Keywords    []Tag          `json:"keywords"`
	Studios     []Tag          `json:"studios"`  // production companies (films)
	Networks    []Tag          `json:"networks"` // where a series airs
	Collection  *CollectionRef `json:"collection,omitempty"`
	Recommended []SearchResult `json:"recommended"` // TMDB's recommendations, topped up with similar titles
}

const (
	castMax = 20
	recMax  = 20
)

type creditJSON struct {
	ID          int64   `json:"id"`
	Name        string  `json:"name"`
	Character   string  `json:"character"`
	Job         string  `json:"job"`
	ProfilePath string  `json:"profile_path"`
	Order       int     `json:"order"`
	Popularity  float64 `json:"popularity"`
	Roles       []struct {
		Character    string `json:"character"`
		EpisodeCount int    `json:"episode_count"`
	} `json:"roles"`
	Jobs []struct {
		Job string `json:"job"`
	} `json:"jobs"`
	TotalEpisodes int `json:"total_episode_count"`
}

type tagJSON struct {
	ID       int    `json:"id"`
	Name     string `json:"name"`
	LogoPath string `json:"logo_path"`
}

func (f *Fetcher) photo(p string) string {
	if p == "" {
		return ""
	}
	return f.ImageURL + "w185" + p
}

func (f *Fetcher) tags(in []tagJSON, max int) []Tag {
	out := []Tag{}
	for _, t := range in {
		if len(out) == max {
			break
		}
		tg := Tag{ID: t.ID, Name: t.Name}
		if t.LogoPath != "" {
			tg.Logo = f.ImageURL + "w92" + t.LogoPath
		}
		out = append(out, tg)
	}
	return out
}

// results turns a TMDB result list into SearchResults (films or series).
func (f *Fetcher) results(r searchResp, tv bool) []SearchResult {
	out := []SearchResult{}
	for _, x := range r.Results {
		sr := SearchResult{ID: x.ID, Title: x.Title, Year: yearOf(x.ReleaseDate), Overview: x.Overview, Rating: x.VoteAverage, Votes: x.VoteCount, Genres: x.GenreIDs, Date: x.ReleaseDate}
		if tv {
			sr.Title, sr.Year, sr.Date = x.Name, yearOf(x.FirstAirDate), x.FirstAirDate
		}
		if x.PosterPath != "" {
			sr.Poster = f.ImageURL + "w342" + x.PosterPath
		}
		out = append(out, sr)
	}
	return out
}

// crewJobs are the jobs worth naming on a film's page, in this order.
var crewJobs = []string{"Director", "Screenplay", "Writer", "Novel", "Original Music Composer"}

// Extras fetches the credits, keywords, studios, collection and recommendations of a film or series.
func (f *Fetcher) Extras(ctx context.Context, kind string, id int64) (TitleExtras, error) {
	k := tmdbKind(kind)
	key := "extras:" + f.lang(ctx) + ":" + k + ":" + strconv.FormatInt(id, 10)
	if v, ok := f.cacheGet(key); ok {
		return v.(TitleExtras), nil
	}
	credits := "credits"
	if k == "tv" {
		credits = "aggregate_credits" // the whole run, not just the latest season
	}
	var d struct {
		Companies  []tagJSON `json:"production_companies"`
		Networks   []tagJSON `json:"networks"`
		CreatedBy  []creditJSON `json:"created_by"`
		Collection *struct {
			ID           int64  `json:"id"`
			Name         string `json:"name"`
			PosterPath   string `json:"poster_path"`
			BackdropPath string `json:"backdrop_path"`
		} `json:"belongs_to_collection"`
		Credits struct {
			Cast []creditJSON `json:"cast"`
			Crew []creditJSON `json:"crew"`
		} `json:"credits"`
		Aggregate struct {
			Cast []creditJSON `json:"cast"`
		} `json:"aggregate_credits"`
		Keywords struct {
			Keywords []tagJSON `json:"keywords"` // films
			Results  []tagJSON `json:"results"`  // series
		} `json:"keywords"`
		Recommendations searchResp `json:"recommendations"`
		Similar         searchResp `json:"similar"`
	}
	q := url.Values{"append_to_response": {credits + ",keywords,recommendations,similar"}}
	if err := f.get(ctx, "/"+k+"/"+strconv.FormatInt(id, 10), q, &d); err != nil {
		if errors.Is(err, errNotFound) {
			return TitleExtras{}, errors.New("a cím nem található a TMDB-ben")
		}
		return TitleExtras{}, err
	}
	x := TitleExtras{Cast: []Credit{}, Crew: []Credit{}, Recommended: []SearchResult{}}
	cast := d.Credits.Cast
	if k == "tv" {
		cast = d.Aggregate.Cast
	}
	for _, c := range cast {
		if len(x.Cast) == castMax {
			break
		}
		role := c.Character
		if len(c.Roles) > 0 {
			role = c.Roles[0].Character
		}
		x.Cast = append(x.Cast, Credit{ID: c.ID, Name: c.Name, Role: role, Photo: f.photo(c.ProfilePath)})
	}
	if k == "tv" {
		for _, c := range d.CreatedBy {
			x.Crew = append(x.Crew, Credit{ID: c.ID, Name: c.Name, Role: "Creator", Photo: f.photo(c.ProfilePath)})
		}
	} else {
		seen := map[int64]bool{}
		for _, job := range crewJobs {
			for _, c := range d.Credits.Crew {
				if c.Job == job && !seen[c.ID] && len(x.Crew) < 6 {
					seen[c.ID] = true
					x.Crew = append(x.Crew, Credit{ID: c.ID, Name: c.Name, Role: c.Job, Photo: f.photo(c.ProfilePath)})
				}
			}
		}
	}
	kw := d.Keywords.Keywords
	if k == "tv" {
		kw = d.Keywords.Results
	}
	x.Keywords = f.tags(kw, 12)
	x.Studios = f.tags(d.Companies, 4)
	x.Networks = f.tags(d.Networks, 3)
	if c := d.Collection; c != nil && c.ID > 0 {
		x.Collection = &CollectionRef{ID: c.ID, Name: c.Name}
		if c.PosterPath != "" {
			x.Collection.Poster = f.ImageURL + "w342" + c.PosterPath
		}
		if c.BackdropPath != "" {
			x.Collection.Backdrop = f.ImageURL + "w780" + c.BackdropPath
		}
	}
	// recommendations first (they read better), similar titles fill up the shelf
	seen := map[int64]bool{id: true}
	for _, r := range append(f.results(d.Recommendations, k == "tv"), f.results(d.Similar, k == "tv")...) {
		if !seen[r.ID] && r.Poster != "" && len(x.Recommended) < recMax {
			seen[r.ID] = true
			x.Recommended = append(x.Recommended, r)
		}
	}
	f.cachePut(key, x)
	return x, nil
}

// PersonCredit is one title of a person's filmography.
type PersonCredit struct {
	SearchResult
	Kind  string  `json:"kind"` // movie | series
	Role  string  `json:"role,omitempty"`
	Votes int     `json:"-"`
	Pop   float64 `json:"-"`
	Date  string  `json:"-"`
}

// PersonInfo is a person's page: who, and in what.
type PersonInfo struct {
	ID         int64          `json:"id"`
	Name       string         `json:"name"`
	Photo      string         `json:"photo,omitempty"`
	Bio        string         `json:"bio,omitempty"`
	Born       string         `json:"born,omitempty"` // YYYY-MM-DD
	Died       string         `json:"died,omitempty"`
	Place      string         `json:"place,omitempty"`
	Department string         `json:"department,omitempty"` // Acting, Directing, Writing, …
	KnownFor   []PersonCredit `json:"known_for"`            // the most voted titles
	Credits    []PersonCredit `json:"credits"`              // everything, newest first
}

// noiseGenres are talk shows, news and reality TV: an actor's guest spots there are not filmography.
var noiseGenres = map[int]bool{10763: true, 10764: true, 10767: true}

// keptJobs are the crew credits shown on a person's page.
var keptJobs = map[string]bool{"Director": true, "Screenplay": true, "Writer": true, "Novel": true, "Creator": true,
	"Original Music Composer": true, "Director of Photography": true}

func selfRole(c string) bool {
	c = strings.ToLower(strings.TrimSpace(c))
	return c == "self" || c == "himself" || c == "herself" || strings.HasPrefix(c, "self ") || strings.HasPrefix(c, "self -")
}

// Person fetches a person with their filmography (the biography falls back to English).
func (f *Fetcher) Person(ctx context.Context, id int64) (PersonInfo, error) {
	key := "person:" + f.lang(ctx) + ":" + strconv.FormatInt(id, 10)
	if v, ok := f.cacheGet(key); ok {
		return v.(PersonInfo), nil
	}
	type creditX struct {
		ID           int64   `json:"id"`
		MediaType    string  `json:"media_type"`
		Title        string  `json:"title"`
		Name         string  `json:"name"`
		ReleaseDate  string  `json:"release_date"`
		FirstAirDate string  `json:"first_air_date"`
		PosterPath   string  `json:"poster_path"`
		VoteAverage  float64 `json:"vote_average"`
		VoteCount    int     `json:"vote_count"`
		Popularity   float64 `json:"popularity"`
		Character    string  `json:"character"`
		Job          string  `json:"job"`
		GenreIDs     []int   `json:"genre_ids"`
		Overview     string  `json:"overview"`
	}
	var d struct {
		ID          int64  `json:"id"`
		Name        string `json:"name"`
		Biography   string `json:"biography"`
		Birthday    string `json:"birthday"`
		Deathday    string `json:"deathday"`
		Place       string `json:"place_of_birth"`
		ProfilePath string `json:"profile_path"`
		Department  string `json:"known_for_department"`
		Credits     struct {
			Cast []creditX `json:"cast"`
			Crew []creditX `json:"crew"`
		} `json:"combined_credits"`
	}
	if err := f.get(ctx, "/person/"+strconv.FormatInt(id, 10), url.Values{"append_to_response": {"combined_credits"}}, &d); err != nil {
		if errors.Is(err, errNotFound) {
			return PersonInfo{}, errors.New("a személy nem található a TMDB-ben")
		}
		return PersonInfo{}, err
	}
	p := PersonInfo{ID: d.ID, Name: d.Name, Bio: strings.TrimSpace(d.Biography), Born: d.Birthday, Died: d.Deathday, Place: d.Place,
		Department: d.Department, Photo: f.photo(d.ProfilePath), KnownFor: []PersonCredit{}, Credits: []PersonCredit{}}
	if d.ProfilePath != "" {
		p.Photo = f.ImageURL + "h632" + d.ProfilePath
	}
	if p.Bio == "" && !strings.HasPrefix(f.lang(ctx), "en") {
		var en struct {
			Biography string `json:"biography"`
		}
		if err := f.get(ctx, "/person/"+strconv.FormatInt(id, 10), url.Values{"language": {"en-US"}}, &en); err == nil {
			p.Bio = strings.TrimSpace(en.Biography)
		}
	}
	byKey := map[string]int{} // kind:id → index in p.Credits; a person in several jobs of one title is one entry
	add := func(c creditX, role string) {
		kind := "movie"
		if c.MediaType == "tv" {
			kind = "series"
		} else if c.MediaType != "movie" {
			return
		}
		for _, g := range c.GenreIDs {
			if noiseGenres[g] {
				return
			}
		}
		k := kind + ":" + strconv.FormatInt(c.ID, 10)
		if i, ok := byKey[k]; ok {
			if role != "" && !strings.Contains(p.Credits[i].Role, role) {
				if p.Credits[i].Role == "" {
					p.Credits[i].Role = role
				} else {
					p.Credits[i].Role += " · " + role
				}
			}
			return
		}
		pc := PersonCredit{Kind: kind, Role: role, Votes: c.VoteCount, Pop: c.Popularity,
			SearchResult: SearchResult{ID: c.ID, Title: c.Title, Year: yearOf(c.ReleaseDate), Overview: c.Overview, Rating: c.VoteAverage}, Date: c.ReleaseDate}
		if kind == "series" {
			pc.Title, pc.Year, pc.Date = c.Name, yearOf(c.FirstAirDate), c.FirstAirDate
		}
		if c.PosterPath != "" {
			pc.Poster = f.ImageURL + "w342" + c.PosterPath
		}
		byKey[k] = len(p.Credits)
		p.Credits = append(p.Credits, pc)
	}
	for _, c := range d.Credits.Cast {
		if !selfRole(c.Character) {
			add(c, strings.TrimSpace(c.Character))
		}
	}
	for _, c := range d.Credits.Crew {
		if keptJobs[c.Job] {
			add(c, c.Job)
		}
	}
	// known for: the most voted, so a cameo in a blockbuster does not beat the lead in a classic
	known := append([]PersonCredit(nil), p.Credits...)
	sort.SliceStable(known, func(i, j int) bool { return known[i].Votes > known[j].Votes })
	for _, c := range known {
		if c.Poster != "" && len(p.KnownFor) < 12 {
			p.KnownFor = append(p.KnownFor, c)
		}
	}
	// the filmography: newest first, the announced ones (no date yet) on top
	sort.SliceStable(p.Credits, func(i, j int) bool {
		a, b := p.Credits[i].Date, p.Credits[j].Date
		if (a == "") != (b == "") {
			return a == ""
		}
		return a > b
	})
	f.cachePut(key, p)
	return p, nil
}

// CollectionInfo is a film collection with its parts in release order.
type CollectionInfo struct {
	ID       int64          `json:"id"`
	Name     string         `json:"name"`
	Overview string         `json:"overview,omitempty"`
	Poster   string         `json:"poster,omitempty"`
	Backdrop string         `json:"backdrop,omitempty"`
	Parts    []SearchResult `json:"parts"`
}

// Collection fetches a film collection ("The Lord of the Rings Collection").
func (f *Fetcher) Collection(ctx context.Context, id int64) (CollectionInfo, error) {
	key := "collection:" + f.lang(ctx) + ":" + strconv.FormatInt(id, 10)
	if v, ok := f.cacheGet(key); ok {
		return v.(CollectionInfo), nil
	}
	var d struct {
		ID           int64  `json:"id"`
		Name         string `json:"name"`
		Overview     string `json:"overview"`
		PosterPath   string `json:"poster_path"`
		BackdropPath string `json:"backdrop_path"`
		Parts []struct {
			ID          int64   `json:"id"`
			Title       string  `json:"title"`
			ReleaseDate string  `json:"release_date"`
			Overview    string  `json:"overview"`
			PosterPath  string  `json:"poster_path"`
			VoteAverage float64 `json:"vote_average"`
		} `json:"parts"`
	}
	if err := f.get(ctx, "/collection/"+strconv.FormatInt(id, 10), nil, &d); err != nil {
		if errors.Is(err, errNotFound) {
			return CollectionInfo{}, errors.New("a gyűjtemény nem található a TMDB-ben")
		}
		return CollectionInfo{}, err
	}
	c := CollectionInfo{ID: d.ID, Name: d.Name, Overview: d.Overview, Parts: []SearchResult{}}
	if d.PosterPath != "" {
		c.Poster = f.ImageURL + "w342" + d.PosterPath
	}
	if d.BackdropPath != "" {
		c.Backdrop = f.ImageURL + "w1280" + d.BackdropPath
	}
	sort.SliceStable(d.Parts, func(i, j int) bool {
		a, b := d.Parts[i].ReleaseDate, d.Parts[j].ReleaseDate
		if (a == "") != (b == "") {
			return b == "" // the announced ones last
		}
		return a < b
	})
	for _, p := range d.Parts {
		sr := SearchResult{ID: p.ID, Title: p.Title, Year: yearOf(p.ReleaseDate), Overview: p.Overview, Rating: p.VoteAverage}
		if p.PosterPath != "" {
			sr.Poster = f.ImageURL + "w342" + p.PosterPath
		}
		c.Parts = append(c.Parts, sr)
	}
	f.cachePut(key, c)
	return c, nil
}

// SearchTags finds keywords (what = "keyword") or studios ("company") by name, for the filter bar.
func (f *Fetcher) SearchTags(ctx context.Context, what, query string) ([]Tag, error) {
	if what != "keyword" && what != "company" {
		return nil, errors.New("ismeretlen keresés")
	}
	var r struct {
		Results []tagJSON `json:"results"`
	}
	if err := f.get(ctx, "/search/"+what, url.Values{"query": {query}}, &r); err != nil {
		return nil, err
	}
	return f.tags(r.Results, 12), nil
}

// TagName looks up the name of a keyword, studio ("company") or network, for a filter link that carries only ids.
func (f *Fetcher) TagName(ctx context.Context, what string, id int) (Tag, error) {
	if what != "keyword" && what != "company" && what != "network" {
		return Tag{}, errors.New("ismeretlen címke")
	}
	key := "tag:" + what + ":" + strconv.Itoa(id)
	if v, ok := f.cacheGet(key); ok {
		return v.(Tag), nil
	}
	var t tagJSON
	if err := f.get(ctx, "/"+what+"/"+strconv.Itoa(id), nil, &t); err != nil {
		return Tag{}, err
	}
	out := f.tags([]tagJSON{t}, 1)
	if len(out) == 0 {
		return Tag{}, errors.New("üres válasz")
	}
	f.cachePut(key, out[0])
	return out[0], nil
}

// CollectionOf tells which collection a film belongs to (nil when none), cached like the rest.
func (f *Fetcher) CollectionOf(ctx context.Context, movieID int64) (*CollectionRef, error) {
	key := "colof:" + strconv.FormatInt(movieID, 10)
	if v, ok := f.cacheGet(key); ok {
		return v.(*CollectionRef), nil
	}
	var d movieDetails
	if err := f.get(ctx, "/movie/"+strconv.FormatInt(movieID, 10), nil, &d); err != nil {
		return nil, err
	}
	var ref *CollectionRef
	if d.Collection != nil && d.Collection.ID > 0 {
		ref = &CollectionRef{ID: d.Collection.ID, Name: d.Collection.Name}
	}
	f.cachePut(key, ref)
	return ref, nil
}
