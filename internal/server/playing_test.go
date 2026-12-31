package server

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ScotyLucas/kinora/internal/media"
	"github.com/ScotyLucas/kinora/internal/store"
)

type liveAnswer struct {
	Plays []struct {
		ID, User, Profile, Mode, Network string
		Item                             struct{ ID int64 }
		Position                         *float64
		Paused                           bool
		Stalls                           *int
		StallsNow                        int `json:"stalls_recent"`
		Buffered                         *float64
		Output                           map[string]any
	}
	Host struct{ Disks []map[string]any }
	Log  []playLogEntry
}

var webCaps = map[string]any{"video": []string{"h264"}, "audio": []string{"aac"}, "containers": []string{"mp4"}}

// playable returns a film the given caps play directly, and one the server has to repackage or convert.
func playable(t *testing.T, c *client) (direct, hls int64) {
	t.Helper()
	var l struct{ Items []struct{ ID int64 } }
	c.do("GET", "/api/items?kind=movie&limit=50", nil, &l)
	for _, it := range l.Items {
		var r struct{ Mode, Session string }
		if c.do("POST", fmt.Sprintf("/api/items/%d/playback", it.ID), map[string]any{"caps": webCaps}, &r) != 200 {
			continue
		}
		if r.Mode == "direct" && direct == 0 {
			direct = it.ID
		} else if r.Mode != "direct" && hls == 0 {
			hls = it.ID
		}
		if r.Session != "" {
			c.do("DELETE", "/api/hls/"+r.Session, nil, nil)
		}
		if direct > 0 && hls > 0 {
			return
		}
	}
	t.Skip("the test media has no direct and converted film")
	return
}

func liveNow(c *client) (l liveAnswer) { c.do("GET", "/api/admin/live", nil, &l); return }

func TestLivePlaybacks(t *testing.T) {
	c, _, srv := newTestServerFull(t)
	direct, conv := playable(t, c)
	srv.plays.list = map[string]*playback{}
	if l := liveNow(c); len(l.Plays) != 0 {
		t.Fatalf("nobody watches yet: %+v", l.Plays)
	}

	var r struct {
		URL, Mode, Session string
	}
	c.do("POST", fmt.Sprintf("/api/items/%d/playback", direct), map[string]any{"caps": webCaps}, &r)
	if resp, _ := c.raw("GET", r.URL, nil); resp.StatusCode != 200 {
		t.Fatalf("stream %d", resp.StatusCode)
	}
	progress := fmt.Sprintf("/api/items/%d/progress", direct)
	var pr struct{ Stopped bool }
	c.do("POST", progress, map[string]any{"position": 2, "stalls": 0, "buffered": 12.5}, &pr)
	c.do("POST", progress, map[string]any{"position": 3, "stalls": 2, "buffered": 4, "paused": true}, &pr)
	l := liveNow(c)
	if len(l.Plays) != 1 {
		t.Fatalf("a direct playback is listed too: %+v", l.Plays)
	}
	p := l.Plays[0]
	if p.Mode != "direct" || p.Item.ID != direct || p.User != "admin" || p.Network != "lan" || p.Output != nil || !p.Paused ||
		p.Position == nil || *p.Position != 3 || p.Stalls == nil || *p.Stalls != 2 || p.StallsNow != 2 || *p.Buffered != 4 {
		t.Fatalf("direct: %+v", p)
	}

	c.do("POST", fmt.Sprintf("/api/items/%d/playback", conv), map[string]any{"caps": webCaps}, &r)
	l = liveNow(c)
	if len(l.Plays) != 2 {
		t.Fatalf("two playbacks: %+v", l.Plays)
	}
	var second string
	for _, p := range l.Plays {
		if p.Item.ID == conv {
			second = p.ID
			if p.Output == nil || p.Output["encoder"] == "" || p.Stalls != nil {
				t.Fatalf("converted: %+v", p)
			}
		}
	}

	// the admin stops the converted one: its session goes, the player is told, and an automatic retry is refused
	if code := c.do("DELETE", "/api/admin/live/"+second, nil, nil); code != 200 {
		t.Fatalf("stop %d", code)
	}
	if code := c.do("DELETE", "/api/admin/live/"+second, nil, nil); code != 404 {
		t.Fatalf("second stop %d", code)
	}
	if n := len(srv.Media.Sessions()); n != 0 {
		t.Fatalf("%d sessions left", n)
	}
	if code := c.do("POST", fmt.Sprintf("/api/items/%d/playback", conv), map[string]any{"caps": webCaps}, nil); code != 409 {
		t.Fatalf("retry right after the stop: %d", code)
	}
	c.do("POST", fmt.Sprintf("/api/items/%d/progress", conv), map[string]any{"position": 5}, &pr)
	if !pr.Stopped {
		t.Fatal("the player does not learn about the stop")
	}
	// and later it can go on
	srv.plays.list[playKey(srv.plays.deviceOf(second), conv)].stopped = time.Now().Add(-time.Minute)
	if code := c.do("POST", fmt.Sprintf("/api/items/%d/playback", conv), map[string]any{"caps": webCaps}, nil); code != 200 {
		t.Fatalf("playing again later: %d", code)
	}

	// stopping a direct playback closes its stream
	var d struct{ URL string }
	c.do("POST", fmt.Sprintf("/api/items/%d/playback", direct), map[string]any{"caps": webCaps}, &d)
	for _, p := range liveNow(c).Plays {
		if p.Item.ID == direct {
			c.do("DELETE", "/api/admin/live/"+p.ID, nil, nil)
		}
	}
	if resp, _ := c.raw("GET", d.URL, nil); resp.StatusCode != 403 {
		t.Fatalf("the stream of a stopped playback: %d", resp.StatusCode)
	}
	if resp, _ := c.raw("GET", d.URL+"&dl=1", nil); resp.StatusCode != 200 {
		t.Fatalf("a download is not a playback: %d", resp.StatusCode)
	}
}

// deviceOf finds the device of a playback id (tests).
func (t *playTracker) deviceOf(id string) string {
	for _, p := range t.list {
		if p.id == id {
			return p.device.ID
		}
	}
	return ""
}

func TestLiveNeedsAdmin(t *testing.T) {
	c, _ := newTestServer(t)
	c.do("POST", "/api/admin/users", map[string]any{"username": "bence", "password": "secret123"}, nil)
	c.do("POST", "/api/logout", nil, nil)
	if code := c.do("GET", "/api/admin/live", nil, nil); code != 401 {
		t.Fatalf("without login: %d", code)
	}
	if code := c.do("POST", "/api/login", map[string]any{"username": "bence", "password": "secret123"}, nil); code != 200 {
		t.Fatalf("login %d", code)
	}
	if code := c.do("GET", "/api/admin/live", nil, nil); code != 403 {
		t.Fatalf("a member reads it: %d", code)
	}
	if code := c.do("DELETE", "/api/admin/live/x", nil, nil); code != 403 {
		t.Fatalf("a member stops: %d", code)
	}
}

func TestPlayLog(t *testing.T) {
	dir := t.TempDir()
	tr := newPlayTracker(dir, nil)
	it := &store.Item{ID: 7, Kind: "movie", Title: "Sintel", RuntimeSec: 900}
	c := &reqCtx{User: &store.User{ID: 3, Username: "anna"}, Profile: &store.Profile{Name: "Anna"}, DeviceID: "d1"}
	n := 1
	tr.start(c, "192.168.1.5", it, &media.Decision{Mode: "transcode"}, "s1", "x264")
	tr.list["d1/7"].started = time.Now().Add(-time.Minute)
	tr.progress("d1", 7, playReport{Position: 60, Stalls: &n})
	one := 1
	tr.progress("d1", 7, playReport{Position: 70, Stalls: &one}) // the same stall, told again
	tr.progress("d1", 7, playReport{Position: 80, Closed: true})
	if len(tr.list) != 0 || len(tr.log) != 1 {
		t.Fatalf("closed: %d running, %d in the log", len(tr.list), len(tr.log))
	}
	e := tr.log[0]
	if e.Title != "Sintel" || e.Profile != "Anna" || e.Mode != "transcode" || e.Stalls == nil || *e.Stalls != 1 || e.PositionAt != 80 {
		t.Fatalf("entry: %+v", e)
	}
	if again := newPlayTracker(dir, nil); len(again.log) != 1 {
		t.Fatal("the log is lost at a restart")
	}
	// opened and closed at once
	tr.start(c, "", it, nil, "", "")
	tr.progress("d1", 7, playReport{Closed: true})
	if len(tr.log) != 1 {
		t.Fatal("a playback of a second was logged")
	}
	// silent for long
	tr.start(c, "", it, nil, "", "")
	p := tr.list["d1/7"]
	p.started, p.seen = time.Now().Add(-2*time.Hour), time.Now().Add(-time.Hour)
	if p.live(time.Now()) {
		t.Fatal("an hour of silence is not a running playback")
	}
	tr.sweep(time.Now())
	if len(tr.log) != 2 || tr.log[0].Mode != "direct" {
		t.Fatalf("sweep: %+v", tr.log)
	}
	tr.forget(3)
	if again := newPlayTracker(dir, nil); len(again.log) != 0 {
		t.Fatal("a deleted account stays in the log")
	}
	os.WriteFile(filepath.Join(dir, "playlog.json"), []byte("{broken"), 0o600)
	if again := newPlayTracker(dir, nil); len(again.log) != 0 {
		t.Fatal("broken log")
	}
}

func TestNetworkOf(t *testing.T) {
	for ip, want := range map[string]string{"192.168.1.4": "lan", "127.0.0.1": "lan", "fd00::1": "lan", "100.101.2.3": "tailscale", "100.1.2.3": "remote", "84.2.3.4": "remote", "x": ""} {
		if got := networkOf(ip); got != want {
			t.Errorf("%s: %q, want %q", ip, got, want)
		}
	}
}

func TestRateWindow(t *testing.T) {
	var r rateWindow
	now := time.Unix(1_000_000, 0)
	r.add(now, 3000)
	r.add(now.Add(5*time.Second), 3000)
	if got := r.perSec(now.Add(5 * time.Second)); got != 200 {
		t.Fatalf("rate %v", got)
	}
	if got := r.perSec(now.Add(2 * time.Minute)); got != 0 {
		t.Fatalf("old bytes count: %v", got)
	}
}
