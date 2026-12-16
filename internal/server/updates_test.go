package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/ScotyLucas/kinora/internal/selfupdate"
)

func TestSemver(t *testing.T) {
	for _, c := range []struct {
		a, b string
		less bool
	}{{"v1.0.9", "v1.0.10", true}, {"1.0.10", "v1.0.10", false}, {"v1.2.0", "v1.1.9", false}, {"kinora v0.9.9", "v1.0.0", true},
		// beta builds: after their base release, before the next one, ordered by the commits since
		{"v1.2.3", "v1.2.3-15-gabc1234", true}, {"v1.2.3-15-gabc1234", "v1.2.4", true},
		{"v1.2.3-9-gaaaaaaa", "v1.2.3-15-gbbbbbbb", true}, {"v1.2.3-15-gabc1234", "v1.2.3", false}} {
		a, _ := parseSemver(c.a)
		b, _ := parseSemver(c.b)
		if semverLess(a, b) != c.less {
			t.Errorf("%s < %s: want %v", c.a, c.b, c.less)
		}
	}
	if _, ok := parseSemver("dev"); ok {
		t.Error("dev parsed as a version")
	}
}

func TestReleaseChecker(t *testing.T) {
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"tag_name":"v1.0.10","html_url":"https://github.com/ScotyLucas/Kinora/releases/tag/v1.0.10","published_at":"2026-11-01T10:00:00Z"}`))
	}))
	defer gh.Close()
	oldURL, oldVer := ReleaseURL, Version
	ReleaseURL, Version = gh.URL, "v1.0.9"
	defer func() { ReleaseURL, Version = oldURL, oldVer }()

	rc := newReleaseChecker("")
	if st := rc.Status(context.Background()); st.Available || st.Disabled {
		t.Fatalf("first call must not block or claim an update: %+v", st)
	}
	var st releaseInfo
	for i := 0; i < 100; i++ {
		if st = rc.Status(context.Background()); st.CheckedAt != 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if !st.Available || st.Latest != "v1.0.10" || st.URL == "" || st.Published == 0 {
		t.Fatalf("want v1.0.10 available: %+v", st)
	}
	Version = "v1.0.10"
	if st = rc.Status(context.Background()); st.Available {
		t.Fatalf("same version reported as update: %+v", st)
	}
	Version = "dev"
	if st = rc.Status(context.Background()); !st.Disabled {
		t.Fatalf("dev build must not check: %+v", st)
	}
}

func TestReleaseCheckNow(t *testing.T) {
	calls := 0
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.Write([]byte(`{"tag_name":"v1.0.10","html_url":"https://github.com/ScotyLucas/Kinora/releases/tag/v1.0.10"}`))
	}))
	defer gh.Close()
	oldURL, oldVer := ReleaseURL, Version
	ReleaseURL, Version = gh.URL, "v1.0.9"
	defer func() { ReleaseURL, Version = oldURL, oldVer }()

	rc := newReleaseChecker("")
	if st := rc.CheckNow(context.Background()); !st.Available || st.CheckedAt == 0 {
		t.Fatalf("check now must wait for the answer: %+v", st)
	}
	if st := rc.CheckNow(context.Background()); !st.Available || calls != 1 {
		t.Fatalf("a second click within the gap must not ask GitHub again: calls=%d %+v", calls, st)
	}
	rc.last = time.Now().Add(-2 * releaseForceGap)
	rc.CheckNow(context.Background())
	if calls != 2 {
		t.Fatalf("after the gap check now must ask GitHub: calls=%d", calls)
	}
}

func TestReleaseAssets(t *testing.T) {
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"tag_name":"v1.0.10","html_url":"https://github.com/ScotyLucas/Kinora/releases/tag/v1.0.10","assets":[
			{"name":"kinora-windows-amd64.zip","browser_download_url":"https://github.com/ScotyLucas/kinora/releases/download/v1.0.10/kinora-windows-amd64.zip"},
			{"name":"kinora-windows-amd64.zip.sha256","browser_download_url":"https://evil.example/kinora-windows-amd64.zip.sha256"}]}`))
	}))
	defer gh.Close()
	oldURL := ReleaseURL
	ReleaseURL = gh.URL
	defer func() { ReleaseURL = oldURL }()
	oldAsset := selfupdate.Asset
	selfupdate.Asset = "kinora-windows-amd64.zip"
	defer func() { selfupdate.Asset = oldAsset }()
	rel, err := newReleaseChecker("").fetch(context.Background(), channelStable)
	if err != nil {
		t.Fatal(err)
	}
	if rel.zipURL == "" {
		t.Error("the repository's own package was not picked up")
	}
	if rel.sumURL != "" {
		t.Error("a download from another host was accepted")
	}
}

// The beta channel reads the rolling pre-release; switching channels forgets the other channel's answer.
func TestReleaseChannels(t *testing.T) {
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/beta" {
			w.Write([]byte(`{"tag_name":"edge","name":"edge v1.0.9-4-g1234abc","prerelease":true,"assets":[
				{"name":"kinora-linux-amd64","browser_download_url":"https://github.com/ScotyLucas/Kinora/releases/download/edge/kinora-linux-amd64"}]}`))
			return
		}
		w.Write([]byte(`{"tag_name":"v1.0.9","html_url":"https://github.com/ScotyLucas/Kinora/releases/tag/v1.0.9"}`))
	}))
	defer gh.Close()
	oldURL, oldBeta, oldVer := ReleaseURL, BetaReleaseURL, Version
	ReleaseURL, BetaReleaseURL, Version = gh.URL+"/stable", gh.URL+"/beta", "v1.0.9"
	defer func() { ReleaseURL, BetaReleaseURL, Version = oldURL, oldBeta, oldVer }()
	t.Setenv("KINORA_UPDATE_CHANNEL", "")

	st := &memSettings{m: map[string]string{}}
	rc := newReleaseChecker("")
	rc.store = st
	if info := rc.CheckNow(context.Background()); info.Channel != channelStable || info.Available {
		t.Fatalf("a release build starts on stable, up to date: %+v", info)
	}
	if err := rc.SetChannel("nightly"); err == nil {
		t.Error("unknown channel accepted")
	}
	if err := rc.SetChannel(channelBeta); err != nil {
		t.Fatal(err)
	}
	if info := rc.CheckNow(context.Background()); info.Channel != channelBeta || !info.Available || info.Latest != "v1.0.9-4-g1234abc" {
		t.Fatalf("beta must offer the main branch build: %+v", info)
	}
	// a beta build going back to stable is offered only a newer release
	Version = "v1.0.9-4-g1234abc"
	rc.SetChannel(channelStable)
	rc.last = time.Time{}
	if info := rc.CheckNow(context.Background()); info.Available {
		t.Fatalf("v1.0.9 is older than the running beta: %+v", info)
	}
	t.Setenv("KINORA_UPDATE_CHANNEL", channelBeta)
	if ch, locked := rc.Channel(); ch != channelBeta || !locked || rc.SetChannel(channelStable) == nil {
		t.Error("KINORA_UPDATE_CHANNEL must decide and lock the channel")
	}
}

type memSettings struct{ m map[string]string }

func (s *memSettings) Setting(k string) string { return s.m[k] }
func (s *memSettings) SetSetting(k, v string) error {
	s.m[k] = v
	return nil
}
