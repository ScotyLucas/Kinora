package server

import (
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"sync"
	"time"

	"github.com/ScotyLucas/kinora/internal/hostmon"
	"github.com/ScotyLucas/kinora/internal/media"
	"github.com/ScotyLucas/kinora/internal/store"
)

// Who is watching what, from which device, and how it goes: the admin's playback page. Jellyfin lists
// sessions, but not why one of them stutters. Every playback is here, also the ones that only read the
// original file; the finished ones stay in a short log.
//
// The state lives in memory and the log in a small file next to the database, so nothing of it is in the
// database (and in its backups).

const (
	playFresh     = 60 * time.Second // clients report about every ten seconds while they play
	playPaused    = 10 * time.Minute // a paused player is quiet
	playGone      = 30 * time.Minute // after this a silent playback is over
	stopHold      = 20 * time.Second // an automatic retry of the player must not undo the admin's stop
	stopTold      = 2 * time.Minute  // how long the player is told about the stop
	stallWindow   = 10 * time.Minute
	maxPlayLog    = 200
	minLogSeconds = 10 // opened and closed at once: not worth a line
)

// playback is one item being played on one device.
type playback struct {
	id        string
	userID    int64
	device    store.Device
	profile   string
	ip        string
	item      *store.Item
	mode      string
	reasons   []string
	session   string
	decision  *media.Decision
	encoder   string // label
	started   time.Time
	seen      time.Time
	position  float64
	posAt     time.Time
	paused    bool
	buffered  *float64
	stalls    *int // nil: this client does not count them
	lastCount int
	stallAt   []time.Time
	stallDisk float64 // the temp disk's load at the worst stall
	sent      int64
	rate      rateWindow
	stopped   time.Time
	logged    bool // already in the log
}

// rateWindow measures bytes per second over the last half minute.
type rateWindow struct {
	slot  [6]int64
	start [6]int64
}

func (r *rateWindow) add(now time.Time, n int64) {
	s := now.Unix() / 5
	i := s % 6
	if r.start[i] != s {
		r.start[i], r.slot[i] = s, 0
	}
	r.slot[i] += n
}

func (r *rateWindow) perSec(now time.Time) float64 {
	s := now.Unix() / 5
	var sum int64
	for i := range r.slot {
		if s-r.start[i] < 6 {
			sum += r.slot[i]
		}
	}
	return float64(sum) / 30
}

// playLogEntry is a finished playback.
type playLogEntry struct {
	At         int64   `json:"at"`
	End        int64   `json:"end"`
	UserID     int64   `json:"user_id"`
	User       string  `json:"user"`
	Profile    string  `json:"profile"`
	Device     string  `json:"device"`
	Platform   string  `json:"platform"`
	ItemID     int64   `json:"item_id"`
	Kind       string  `json:"kind"`
	Title      string  `json:"title"`
	Series     string  `json:"series,omitempty"`
	Season     *int    `json:"season,omitempty"`
	Episode    *int    `json:"episode,omitempty"`
	Mode       string  `json:"mode"`
	VideoCopy  bool    `json:"video_copy"`
	AudioCopy  bool    `json:"audio_copy"`
	Stalls     *int    `json:"stalls"`
	TempBusy   float64 `json:"temp_busy,omitempty"` // the temp disk's load at the worst stall
	StoppedBy  bool    `json:"stopped,omitempty"`   // an admin stopped it
	PositionAt float64 `json:"position"`
}

type playTracker struct {
	mu   sync.Mutex
	list map[string]*playback // device + item
	log  []playLogEntry       // newest first
	file string               // "" = memory only
	host *hostmon.Monitor
}

func newPlayTracker(dataDir string, host *hostmon.Monitor) *playTracker {
	t := &playTracker{list: map[string]*playback{}, host: host}
	if dataDir != "" {
		t.file = filepath.Join(dataDir, "playlog.json")
		if b, err := os.ReadFile(t.file); err == nil {
			json.Unmarshal(b, &t.log) // a damaged file only costs the log
		}
	}
	return t
}

func playKey(device string, item int64) string { return device + "/" + strconv.FormatInt(item, 10) }

// start records a new playback, or the next stream of a running one (a seek, another audio track).
func (t *playTracker) start(c *reqCtx, ip string, it *store.Item, d *media.Decision, session, encoder string) *playback {
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	k := playKey(c.DeviceID, it.ID)
	p := t.list[k]
	if p != nil && (!p.stopped.IsZero() || now.Sub(p.seen) > playGone) {
		t.finish(k, p)
		p = nil
	}
	if p == nil {
		p = &playback{id: store.RandomToken(8), userID: c.User.ID, item: it, started: now, device: store.Device{ID: c.DeviceID, Username: c.User.Username}}
		if c.Profile != nil {
			p.profile = c.Profile.Name
		}
		t.list[k] = p
	}
	p.item, p.ip, p.seen, p.paused, p.session = it, ip, now, false, session
	if d != nil {
		p.mode, p.reasons, p.decision, p.encoder = d.Mode, d.Reasons, d, encoder
	} else if p.mode == "" {
		p.mode = "direct"
	}
	return p
}

// stream returns the playback a request for the original file belongs to; it appears again by itself after a
// server restart. ok is false when an admin stopped it.
func (t *playTracker) stream(c *reqCtx, ip string, it *store.Item) (p *playback, ok bool) {
	t.mu.Lock()
	p = t.list[playKey(c.DeviceID, it.ID)]
	if p != nil {
		defer t.mu.Unlock()
		return p, p.stopped.IsZero()
	}
	t.mu.Unlock()
	return t.start(c, ip, it, nil, "", ""), true
}

// bySession finds the playback of an HLS session.
func (t *playTracker) bySession(session string) *playback {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, p := range t.list {
		if p.session == session {
			return p
		}
	}
	return nil
}

// playReport is what a client tells with its position. Older apps send only the position.
type playReport struct {
	Position float64
	Ended    bool
	Closed   bool     // the player was closed
	Paused   *bool    // the player stands
	Stalls   *int     // how many times it ran out of data so far
	Buffered *float64 // seconds loaded ahead
}

// progress takes a position report and says whether an admin stopped this playback.
func (t *playTracker) progress(device string, item int64, r playReport) (stopped bool) {
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	k := playKey(device, item)
	p := t.list[k]
	if p == nil {
		return false // watched offline, or already over
	}
	if !p.stopped.IsZero() {
		return now.Sub(p.stopped) < stopTold
	}
	p.seen, p.posAt, p.position = now, now, r.Position
	p.paused = r.Paused != nil && *r.Paused
	if r.Buffered != nil {
		v := min(max(*r.Buffered, 0), 3600)
		p.buffered = &v
	}
	if r.Stalls != nil {
		add := *r.Stalls - p.lastCount
		if add < 0 { // the player was opened again and counts from zero
			add = *r.Stalls
		}
		add = min(max(add, 0), 100)
		p.lastCount = *r.Stalls
		if p.stalls == nil {
			p.stalls = new(int)
		}
		*p.stalls += add
		for range add {
			p.stallAt = append(p.stallAt, now)
		}
		if add > 0 && p.mode != "direct" && t.host != nil {
			if b, ok := t.host.TempBusy(); ok {
				p.stallDisk = max(p.stallDisk, b)
			}
		}
	}
	if r.Ended || r.Closed {
		t.finish(k, p)
	}
	return false
}

// finish moves a playback to the log. The caller holds the lock.
func (t *playTracker) finish(k string, p *playback) {
	delete(t.list, k)
	t.record(p)
}

// record writes the line of a playback in the log, once. The caller holds the lock.
func (t *playTracker) record(p *playback) {
	if p.logged || p.seen.Sub(p.started) < minLogSeconds*time.Second {
		return
	}
	p.logged = true
	e := playLogEntry{At: p.started.Unix(), End: p.seen.Unix(), UserID: p.userID, User: p.device.Username, Profile: p.profile, Device: p.device.Name,
		Platform: p.device.Platform, ItemID: p.item.ID, Kind: p.item.Kind, Title: p.item.Title, Series: p.item.SeriesTitle, Season: p.item.SeasonNum,
		Episode: p.item.EpisodeNum, Mode: p.mode, VideoCopy: p.decision != nil && p.decision.VideoCopy, AudioCopy: p.decision != nil && p.decision.AudioCopy, Stalls: p.stalls, TempBusy: p.stallDisk,
		StoppedBy: !p.stopped.IsZero(), PositionAt: p.position}
	t.log = append([]playLogEntry{e}, t.log...)
	if len(t.log) > maxPlayLog {
		t.log = t.log[:maxPlayLog]
	}
	t.save()
}

func (t *playTracker) save() {
	if t.file == "" {
		return
	}
	b, err := json.Marshal(t.log)
	if err != nil {
		return
	}
	tmp := t.file + ".tmp"
	if os.WriteFile(tmp, b, 0o600) == nil {
		os.Rename(tmp, t.file)
	}
}

// sweep closes the playbacks that went silent.
func (t *playTracker) sweep(now time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for k, p := range t.list {
		if now.Sub(p.seen) > playGone || (!p.stopped.IsZero() && now.Sub(p.stopped) > stopTold) {
			t.finish(k, p)
		}
	}
}

// forget drops everything about a deleted account.
func (t *playTracker) forget(userID int64) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for k, p := range t.list {
		if p.userID == userID {
			delete(t.list, k)
		}
	}
	kept := t.log[:0]
	for _, e := range t.log {
		if e.UserID != userID {
			kept = append(kept, e)
		}
	}
	t.log = kept
	t.save()
}

func (p *playback) live(now time.Time) bool {
	if !p.stopped.IsZero() {
		return false
	}
	quiet := now.Sub(p.seen)
	return quiet < playFresh || (p.paused && quiet < playPaused)
}

// held says that an admin has just stopped this item on this device.
func (t *playTracker) held(device string, item int64) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	p := t.list[playKey(device, item)]
	return p != nil && !p.stopped.IsZero() && time.Since(p.stopped) < stopHold
}

// stop marks a playback as stopped by an admin and returns its HLS session.
func (t *playTracker) stop(id string) (session string, found bool) {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, p := range t.list {
		if p.id == id && p.stopped.IsZero() {
			p.stopped = time.Now()
			t.record(p) // the admin sees it in the log at once; the entry itself stays to tell the player
			return p.session, true
		}
	}
	return "", false
}

func (t *playTracker) sentBytes(p *playback, n int) (goOn bool) {
	now := time.Now()
	t.mu.Lock()
	defer t.mu.Unlock()
	p.sent += int64(n)
	p.rate.add(now, int64(n))
	if p.posAt.IsZero() || now.Sub(p.posAt) > playFresh {
		p.seen = now // a client that never reports its position still counts while it reads
	}
	return p.stopped.IsZero()
}

var errStopped = errors.New("playback stopped by an admin")

// playWriter counts what a playback sends, and cuts the stream once an admin stopped it.
type playWriter struct {
	http.ResponseWriter
	t *playTracker
	p *playback
}

func (w *playWriter) Write(b []byte) (int, error) {
	n, err := w.ResponseWriter.Write(b)
	if !w.t.sentBytes(w.p, n) && err == nil {
		err = errStopped
	}
	return n, err
}
func (w *playWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// ------------------------------------------------------------------ the admin's view

// playView is a running playback as the page shows it.
type playView struct {
	ID         string         `json:"id"`
	UserID     int64          `json:"user_id"`
	User       string         `json:"user"`
	Profile    string         `json:"profile"`
	Device     string         `json:"device"`
	Platform   string         `json:"platform"`
	AppVersion string         `json:"app_version"`
	Network    string         `json:"network"` // lan | tailscale | remote | "" (unknown)
	Item       map[string]any `json:"item"`
	Source     map[string]any `json:"source"`
	Mode       string         `json:"mode"`
	Reasons    []string       `json:"reasons"`
	Output     map[string]any `json:"output,omitempty"` // what the server makes of it; none for the original file
	Position   *float64       `json:"position"`
	Duration   int            `json:"duration"`
	Paused     bool           `json:"paused"`
	Buffered   *float64       `json:"buffered"`
	Stalls     *int           `json:"stalls"`
	StallsNow  int            `json:"stalls_recent"` // in the last ten minutes
	StartedAt  int64          `json:"started_at"`
	SendRate   float64        `json:"send_rate"` // bytes per second over the last half minute
}

var tailscaleNet = &net.IPNet{IP: net.IPv4(100, 64, 0, 0).To4(), Mask: net.CIDRMask(10, 32)}

// networkOf tells a device at home from one far away.
func networkOf(addr string) string {
	ip := net.ParseIP(addr)
	switch {
	case ip == nil:
		return ""
	case tailscaleNet.Contains(ip):
		return "tailscale"
	case ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast():
		return "lan"
	}
	return "remote"
}

func itemView(it *store.Item) map[string]any {
	return map[string]any{"id": it.ID, "kind": it.Kind, "title": it.Title, "series_title": it.SeriesTitle, "series_id": it.SeriesID,
		"season_num": it.SeasonNum, "episode_num": it.EpisodeNum, "year": it.Year, "updated_at": it.UpdatedAt}
}

func audioCodecAt(it *store.Item, idx int) string {
	for _, st := range it.Streams {
		if st.Type == "audio" && st.TypeIndex == idx {
			return st.Codec
		}
	}
	return it.AudioCodec
}

// livePlays lists the running playbacks, the latest first.
func (s *Server) livePlays() []playView {
	now := time.Now()
	devices := map[string]store.Device{}
	if l, err := s.st.AllDevices(); err == nil {
		for _, d := range l {
			devices[d.ID] = d
		}
	}
	t := s.plays
	t.mu.Lock()
	out := []playView{}
	known := map[string]bool{}
	for _, p := range t.list {
		if p.session != "" {
			known[p.session] = true
		}
		if d, ok := devices[p.device.ID]; ok {
			p.device = d
		}
		if !p.live(now) {
			continue
		}
		it := p.item
		v := playView{ID: p.id, UserID: p.userID, User: p.device.Username, Profile: p.profile, Device: p.device.Name, Platform: p.device.Platform,
			AppVersion: p.device.AppVersion, Network: networkOf(p.ip), Item: itemView(it), Mode: p.mode, Reasons: p.reasons, Duration: it.RuntimeSec,
			Paused: p.paused, Buffered: p.buffered, Stalls: p.stalls, StartedAt: p.started.Unix(), SendRate: p.rate.perSec(now)}
		audio := it.AudioCodec
		if p.decision != nil {
			audio = audioCodecAt(it, p.decision.AudioIdx)
		}
		v.Source = map[string]any{"container": it.Container, "video_codec": it.VideoCodec, "audio_codec": audio, "width": it.Width, "height": it.Height, "bitrate": it.Bitrate, "hdr": it.HDR}
		if !p.posAt.IsZero() {
			pos := p.position
			if !p.paused { // between two reports the film goes on
				pos += min(now.Sub(p.posAt).Seconds(), 15)
			}
			if it.RuntimeSec > 0 {
				pos = min(pos, float64(it.RuntimeSec))
			}
			v.Position = &pos
		}
		for _, at := range p.stallAt {
			if now.Sub(at) < stallWindow {
				v.StallsNow++
			}
		}
		if d := p.decision; d != nil && d.Mode != "direct" {
			v.Output = map[string]any{"video_copy": d.VideoCopy, "audio_copy": d.AudioCopy, "bitrate": d.Bitrate, "width": d.Width, "tonemap": d.ToneMap,
				"burn_subtitle": d.BurnSubIdx != nil, "encoder_label": p.encoder, "session": p.session}
		}
		out = append(out, v)
	}
	t.mu.Unlock()
	if s.Media == nil {
		return out
	}
	// a session no playback of ours belongs to: a client of the Jellyfin-compatible API
	for _, ms := range s.Media.Sessions() {
		if known[ms.ID] {
			continue
		}
		it, err := s.st.Item(ms.ItemID, nil)
		if err != nil {
			continue
		}
		v := playView{ID: "s-" + ms.ID, UserID: ms.UserID, Platform: "jellyfin", Item: itemView(it), Mode: ms.Mode, Duration: it.RuntimeSec, StartedAt: now.Unix() - int64(ms.Seconds),
			Source: map[string]any{"container": it.Container, "video_codec": it.VideoCodec, "audio_codec": it.AudioCodec, "width": it.Width, "height": it.Height, "bitrate": it.Bitrate, "hdr": it.HDR},
			Output: map[string]any{"video_copy": ms.Encoder == "copy", "session": ms.ID, "encoder_label": ms.Encoder}}
		if u, err := s.st.UserByID(ms.UserID); err == nil {
			v.User = u.Username
		}
		out = append(out, v)
	}
	for i := range out {
		if o := out[i].Output; o != nil {
			id, _ := o["session"].(string)
			if st, ok := s.Media.Stats(id); ok {
				o["encoder"], o["decode"], o["running"], o["speed"] = st.Encoder, st.Decode, st.Running, st.Speed
			}
		}
	}
	sort.Slice(out, func(a, b int) bool {
		if out[a].StartedAt != out[b].StartedAt {
			return out[a].StartedAt > out[b].StartedAt
		}
		return out[a].ID < out[b].ID
	})
	return out
}

func (t *playTracker) recent(n int) []playLogEntry {
	t.mu.Lock()
	defer t.mu.Unlock()
	return append([]playLogEntry{}, t.log[:min(n, len(t.log))]...)
}

// handleLive is everything that changes by the second: who watches, how the machine copes, what ran before.
func (s *Server) handleLive(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	s.plays.sweep(time.Now())
	jobs := []map[string]any{}
	if s.Downloads != nil {
		names := map[int64]string{}
		for _, j := range s.Downloads.Jobs(0) {
			if j.Status != "running" && j.Status != "queued" {
				continue
			}
			if _, ok := names[j.UserID]; !ok {
				names[j.UserID] = ""
				if u, err := s.st.UserByID(j.UserID); err == nil {
					names[j.UserID] = u.Username
				}
			}
			jobs = append(jobs, map[string]any{"title": j.Title, "quality": j.Quality, "status": j.Status, "progress": j.Progress, "user": names[j.UserID]})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"plays": s.livePlays(), "host": s.host.Snapshot(), "log": s.plays.recent(min(queryInt(r, "log", 20), maxPlayLog)), "downloads": jobs})
}

// handleLiveStop stops anyone's playback. The place in the film stays, so it can be continued.
func (s *Server) handleLiveStop(w http.ResponseWriter, r *http.Request, c *reqCtx) {
	id := r.PathValue("id")
	session, found := s.plays.stop(id)
	if !found && len(id) > 2 && id[:2] == "s-" && s.Media != nil {
		_, found = s.Media.Stats(id[2:])
		session = id[2:]
	}
	if !found {
		writeErr(w, http.StatusNotFound, "ez a lejátszás már véget ért")
		return
	}
	if session != "" && s.Media != nil {
		s.Media.Stop(session)
	}
	s.log.Info("playback stopped by an admin", "admin", c.User.Username, "playback", id)
	ok(w)
}

// hostFolders are the places whose drive the playback page shows.
func (s *Server) hostFolders() []hostmon.Folder {
	out := []hostmon.Folder{{Role: "temp", Path: s.cfg.CacheDir}, {Role: "data", Path: s.cfg.DataDir}}
	if s.st == nil {
		return out
	}
	libs, err := s.st.Libraries()
	if err != nil {
		return out
	}
	for _, l := range libs {
		for _, p := range l.Paths {
			out = append(out, hostmon.Folder{Role: "library", Name: l.Name, Path: p})
		}
	}
	return out
}
