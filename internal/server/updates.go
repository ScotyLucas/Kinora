package server

// Release check for the admin dashboard: the server asks GitHub for the newest version of its update channel at
// most every few hours, in the background, and the dashboard shows whether a newer one exists.
//
//   - stable: the latest published release (a v1.2.3 tag).
//   - beta: the rolling "edge" pre-release that CI refreshes from every push to main. Its version comes from git
//     describe ("v1.2.3-15-gabc1234": 15 commits after v1.2.3), so it orders after v1.2.3 and before v1.2.4.
// Nothing is downloaded or installed here; where it can, the dashboard updates the server itself (see
// selfupdate.go), otherwise the admin updates the way their install mode updates.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/ScotyLucas/kinora/internal/selfupdate"
)

const (
	releaseRepo     = "ScotyLucas/Kinora"
	releaseCheckTTL = 6 * time.Hour
	releaseRetryTTL = 30 * time.Minute // after a failed check
	releaseForceGap = time.Minute      // between two "check now" clicks: GitHub allows 60 anonymous requests an hour
)

// ReleaseURL is the GitHub API endpoint asked for the latest release, BetaReleaseURL the rolling pre-release of
// the main branch; tests point them at a local server.
var (
	ReleaseURL     = "https://api.github.com/repos/" + releaseRepo + "/releases/latest"
	BetaReleaseURL = "https://api.github.com/repos/" + releaseRepo + "/releases/tags/" + betaTag
)

// Update channels; the choice is the update_channel setting (or KINORA_UPDATE_CHANNEL).
const (
	channelStable  = "stable"
	channelBeta    = "beta"
	betaTag        = "edge" // the rolling GitHub pre-release and the Docker image tag of the main branch
	settingChannel = "update_channel"
)

type releaseInfo struct {
	Current   string     `json:"current"`
	Latest    string     `json:"latest,omitempty"`
	URL       string     `json:"url,omitempty"`
	Published int64      `json:"published_at,omitempty"`
	Available bool       `json:"available"`
	CheckedAt int64      `json:"checked_at,omitempty"`
	Error     bool       `json:"error,omitempty"`
	Disabled  bool       `json:"disabled,omitempty"`       // dev build or KINORA_UPDATE_CHECK=0
	Mode      string     `json:"mode"`                     // install mode, so the UI can say how to update
	Channel   string     `json:"channel"`                  // stable or beta
	ChannelOS bool       `json:"channel_locked,omitempty"` // set by KINORA_UPDATE_CHANNEL
	CanApply  bool       `json:"can_apply,omitempty"`      // the dashboard can update the server (native install, Docker with the socket)
	Applying  bool       `json:"applying,omitempty"`       // an update started from the dashboard is running
	LastRun   *updateRun `json:"last_run,omitempty"`       // outcome of the last update (update.log)
}

type releaseChecker struct {
	mu      sync.Mutex
	hc      *http.Client
	info    releaseInfo
	next    time.Time
	last    time.Time // when the last check started
	running bool
	applied time.Time // when the dashboard last started an update
	zipURL  string    // the latest release's package for this platform and its checksum (self-update)
	sumURL  string
	dataDir string // a Docker install's update.log lives here
	channel string // the channel info was fetched for
	store   settingStore
}

// settingStore is where the channel choice is kept (the server's store; nil in tests: the default channel).
type settingStore interface {
	Setting(key string) string
	SetSetting(key, value string) error
}

func newReleaseChecker(dataDir string) *releaseChecker {
	return &releaseChecker{hc: &http.Client{Timeout: 15 * time.Second}, dataDir: dataDir}
}

var (
	semverRe = regexp.MustCompile(`(\d+)\.(\d+)\.(\d+)`)
	buildRe  = regexp.MustCompile(`\d+\.\d+\.\d+-(\d+)-g[0-9a-f]+`)
	betaVer  = regexp.MustCompile(`v\d+\.\d+\.\d+-\d+-g[0-9a-f]+`)
)

// parseSemver reads the first x.y.z in s ("v1.2.3", "kinora 1.2.3-rc1") and, as a fourth number, the commits
// after it of a beta build ("v1.2.3-15-gabc1234" → 1.2.3.15); ok is false for "dev" and the like.
func parseSemver(s string) (v [4]int, ok bool) {
	m := semverRe.FindStringSubmatch(s)
	if m == nil {
		return v, false
	}
	for i := range 3 {
		v[i], _ = strconv.Atoi(m[i+1])
	}
	if b := buildRe.FindStringSubmatch(s); b != nil {
		v[3], _ = strconv.Atoi(b[1])
	}
	return v, true
}

func semverLess(a, b [4]int) bool {
	for i := range a {
		if a[i] != b[i] {
			return a[i] < b[i]
		}
	}
	return false
}

// isBetaBuild: this program was built from the main branch, not from a release tag.
func isBetaBuild() bool { return buildRe.MatchString(Version) }

// Channel is the update channel in use: KINORA_UPDATE_CHANNEL, else the admin's choice, else the one this build
// came from.
func (rc *releaseChecker) Channel() (ch string, locked bool) {
	if c := os.Getenv("KINORA_UPDATE_CHANNEL"); c == channelStable || c == channelBeta {
		return c, true
	}
	if rc.store != nil {
		if c := rc.store.Setting(settingChannel); c == channelStable || c == channelBeta {
			return c, false
		}
	}
	if isBetaBuild() {
		return channelBeta, false
	}
	return channelStable, false
}

// SetChannel stores the admin's choice and forgets the other channel's answer, so the next status asks again.
func (rc *releaseChecker) SetChannel(ch string) error {
	if ch != channelStable && ch != channelBeta {
		return fmt.Errorf("ismeretlen csatorna: %q", ch)
	}
	if _, locked := rc.Channel(); locked {
		return errors.New("a csatornát a KINORA_UPDATE_CHANNEL környezeti változó rögzíti")
	}
	if rc.store == nil {
		return errors.New("nincs hova menteni")
	}
	if err := rc.store.SetSetting(settingChannel, ch); err != nil {
		return err
	}
	rc.mu.Lock()
	if rc.channel != ch {
		rc.useChannel(ch)
		rc.last = time.Time{} // the first check of the new channel is not a repeated click
	}
	rc.mu.Unlock()
	return nil
}

// useChannel forgets the stored answer when it belongs to another channel (switched, or first use). rc.mu is held.
func (rc *releaseChecker) useChannel(ch string) {
	if rc.channel != ch {
		rc.info, rc.next, rc.zipURL, rc.sumURL, rc.channel = releaseInfo{}, time.Time{}, "", "", ch
	}
}

func updateCheckDisabled() bool {
	switch os.Getenv("KINORA_UPDATE_CHECK") {
	case "0", "false", "off", "no":
		return true
	}
	return false
}

// Status returns the last known result and starts a background check when it is stale. It never blocks on the network.
func (rc *releaseChecker) Status(ctx context.Context) releaseInfo {
	ch, locked := rc.Channel()
	rc.mu.Lock()
	defer rc.mu.Unlock()
	rc.useChannel(ch)
	info := rc.info
	info.Current, info.Mode, info.Channel, info.ChannelOS = Version, installMode(), ch, locked
	if _, ok := parseSemver(Version); !ok || updateCheckDisabled() {
		return releaseInfo{Current: Version, Mode: info.Mode, Channel: ch, ChannelOS: locked, Disabled: true}
	}
	if !rc.running && time.Now().After(rc.next) {
		rc.running, rc.last = true, time.Now()
		go rc.check(ctx, ch)
	}
	return rc.withApply(withAvailable(info))
}

func withAvailable(info releaseInfo) releaseInfo {
	if info.Latest != "" {
		cur, _ := parseSemver(Version)
		lat, _ := parseSemver(info.Latest)
		info.Available = semverLess(cur, lat)
	}
	return info
}

// CheckNow asks GitHub right away and waits for the answer (the admin's "check now" button). Within releaseForceGap of
// the previous check, or while one is running, it just returns the last known result.
func (rc *releaseChecker) CheckNow(ctx context.Context) releaseInfo {
	ch, locked := rc.Channel()
	rc.mu.Lock()
	rc.useChannel(ch)
	if _, ok := parseSemver(Version); !ok || updateCheckDisabled() {
		rc.mu.Unlock()
		return releaseInfo{Current: Version, Mode: installMode(), Channel: ch, ChannelOS: locked, Disabled: true}
	}
	if rc.running || time.Since(rc.last) < releaseForceGap {
		rc.mu.Unlock()
		return rc.Status(ctx)
	}
	rc.running, rc.last = true, time.Now()
	rc.mu.Unlock()
	rc.check(ctx, ch)
	return rc.Status(ctx)
}

func (rc *releaseChecker) check(ctx context.Context, ch string) {
	rel, err := rc.fetch(ctx, ch)
	rc.mu.Lock()
	defer rc.mu.Unlock()
	rc.running = false
	if rc.channel != ch {
		return // the admin switched channels meanwhile: this answer is for the other one
	}
	now := time.Now()
	if err != nil {
		rc.info.Error = true
		rc.next = now.Add(releaseRetryTTL)
		return
	}
	rc.info = releaseInfo{Latest: rel.tag, URL: rel.url, Published: rel.published, CheckedAt: now.Unix()}
	rc.zipURL, rc.sumURL = rel.zipURL, rel.sumURL
	rc.next = now.Add(releaseCheckTTL)
}

// latestRelease is what fetch reads from GitHub.
type latestRelease struct {
	tag, url       string
	published      int64
	zipURL, sumURL string // this platform's package, only from this repository's release downloads
}

func (rc *releaseChecker) fetch(ctx context.Context, ch string) (latestRelease, error) {
	var out latestRelease
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	u := ReleaseURL
	if ch == channelBeta {
		u = BetaReleaseURL
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return out, err
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "kinora-server/"+Version)
	resp, err := rc.hc.Do(req)
	if err != nil {
		return out, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return out, fmt.Errorf("github: %s", resp.Status)
	}
	var rel struct {
		Tag        string    `json:"tag_name"`
		Name       string    `json:"name"`
		URL        string    `json:"html_url"`
		Draft      bool      `json:"draft"`
		Prerelease bool      `json:"prerelease"`
		Published  time.Time `json:"published_at"`
		Assets     []struct {
			Name string `json:"name"`
			URL  string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&rel); err != nil {
		return out, err
	}
	if ch == channelBeta {
		// the rolling pre-release: its name carries the version of the build ("edge v1.2.3-15-gabc1234")
		v := betaVer.FindString(rel.Name)
		if rel.Tag != betaTag || v == "" || rel.Draft {
			return out, fmt.Errorf("github: unexpected beta release %q %q", rel.Tag, rel.Name)
		}
		rel.Tag = v
	} else if _, ok := parseSemver(rel.Tag); !ok || rel.Draft || rel.Prerelease {
		return out, fmt.Errorf("github: unexpected release %q", rel.Tag)
	}
	// only link to GitHub, never to whatever the response claims
	if !strings.HasPrefix(rel.URL, "https://github.com/") {
		rel.URL = "https://github.com/" + releaseRepo + "/releases"
	}
	out.tag, out.url = rel.Tag, rel.URL
	if !rel.Published.IsZero() {
		out.published = rel.Published.Unix()
	}
	// download only from this repository's release files
	dl := strings.ToLower("https://github.com/" + releaseRepo + "/releases/download/")
	for _, a := range rel.Assets {
		if !strings.HasPrefix(strings.ToLower(a.URL), dl) {
			continue
		}
		switch a.Name {
		case selfupdate.Asset:
			out.zipURL = a.URL
		case selfupdate.Asset + ".sha256":
			out.sumURL = a.URL
		}
	}
	return out, nil
}
