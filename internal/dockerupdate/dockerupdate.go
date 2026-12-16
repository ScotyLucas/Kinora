// Package dockerupdate updates a Docker install from the admin dashboard. The program lives in the image, so an
// update pulls the release's image and recreates the container from it, keeping its name, settings, volumes,
// devices and networks. That needs the Docker socket mounted into the container
// (/var/run/docker.sock:/var/run/docker.sock); without it the dashboard shows the docker compose commands.
//
// A container cannot recreate itself (stopping it ends the process), so Start runs a short-lived helper
// container from the new image ("kinora docker-update", see Helper). The helper stops this container, renames
// it, creates and starts the new one under the old name and waits until it is healthy. If it does not become
// healthy, the helper removes it and starts the old container again. Every step goes to update.log in the data
// folder, in the format the dashboard reads (internal/selfupdate.Log).
package dockerupdate

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

// SocketPath is where the Docker socket is looked for inside the container (DOCKER_HOST=unix://… overrides it).
func SocketPath() string {
	if h := os.Getenv("DOCKER_HOST"); strings.HasPrefix(h, "unix://") {
		return strings.TrimPrefix(h, "unix://")
	}
	return "/var/run/docker.sock"
}

var (
	mu   sync.Mutex
	self string // this container's id once Detect found the socket and the container; "" = not possible
)

// Enabled reports whether the dashboard can update this container.
func Enabled() bool {
	mu.Lock()
	defer mu.Unlock()
	return self != ""
}

// Detect looks for the Docker socket and this container behind it. It is called once at start; without a
// usable socket the update stays off.
func Detect(ctx context.Context, log *slog.Logger) {
	sock := SocketPath()
	if _, err := os.Stat(sock); err != nil {
		return
	}
	c := newClient(sock)
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := c.do(ctx, http.MethodGet, "/_ping", nil, nil, nil); err != nil {
		log.Warn("docker socket found but not usable: dashboard updates are off (is the socket's group readable?)", "socket", sock, "err", err)
		return
	}
	id, err := c.selfID(ctx)
	if err != nil {
		log.Warn("docker socket usable, but this container was not found: dashboard updates are off", "err", err)
		return
	}
	mu.Lock()
	self = id
	mu.Unlock()
	log.Info("docker socket found: the dashboard can update this container", "container", shortID(id))
}

// Start pulls the image tagged imageTag (a release's v1.2.3, or the beta channel's edge) and hands the recreation
// to a helper container. It returns once the helper runs; this container is stopped by it shortly after. from
// and to are the versions, for the log.
func Start(ctx context.Context, from, to, imageTag, data string) error {
	mu.Lock()
	id := self
	mu.Unlock()
	if id == "" {
		return errors.New("a Docker-socket nem érhető el")
	}
	c := newClient(SocketPath())
	var me container
	if err := c.do(ctx, http.MethodGet, "/containers/"+id+"/json", nil, nil, &me); err != nil {
		return fmt.Errorf("a konténer adatai nem olvashatók: %w", err)
	}
	ref, err := TargetRef(me.Config.Image, imageTag)
	if err != nil {
		return err
	}
	if err := c.pull(ctx, ref); err != nil {
		return fmt.Errorf("a(z) %s kép nem tölthető le: %w", ref, err)
	}
	var img image
	if err := c.do(ctx, http.MethodGet, "/images/"+url.PathEscape(ref)+"/json", nil, nil, &img); err != nil {
		return fmt.Errorf("a letöltött kép nem olvasható: %w", err)
	}
	if img.ID == me.Image {
		return fmt.Errorf("a(z) %s kép ugyanaz, mint a futó (még nem készült el az új? próbáld később)", ref)
	}
	name := strings.TrimPrefix(me.Name, "/")
	helper := map[string]any{
		"Image":       img.ID,
		"Entrypoint":  []string{"/usr/local/bin/kinora"},
		"Cmd":         []string{"docker-update", id, ref, from, to},
		"User":        "0:0", // the socket; the files it writes keep their owner (it only appends to update.log)
		"Env":         []string{"KINORA_DATA=" + data, "DOCKER_HOST=unix://" + SocketPath()},
		"Labels":      map[string]string{"io.kinora.updater": "1"},
		"Healthcheck": map[string]any{"Test": []string{"NONE"}},
		"HostConfig": map[string]any{
			"AutoRemove":  true,
			"VolumesFrom": []string{id}, // the data folder and the socket, at the same paths
			"NetworkMode": "none",
		},
	}
	var created struct{ ID string }
	q := url.Values{"name": {name + "-update-" + time.Now().Format("20060102150405")}}
	if err := c.do(ctx, http.MethodPost, "/containers/create", q, helper, &created); err != nil {
		return fmt.Errorf("a frissítő konténer nem hozható létre: %w", err)
	}
	if err := c.do(ctx, http.MethodPost, "/containers/"+created.ID+"/start", nil, nil, nil); err != nil {
		c.do(context.Background(), http.MethodDelete, "/containers/"+created.ID, url.Values{"force": {"1"}}, nil, nil)
		return fmt.Errorf("a frissítő konténer nem indul: %w", err)
	}
	return nil
}

// TargetRef is the image reference of release tag for a container running ref: the same repository with the
// release's tag (v1.2.3), keeping the AMD GPU variant (ghcr.io/scotylucas/kinora:1.2-amd →
// ghcr.io/scotylucas/kinora:v1.2.4-amd).
func TargetRef(ref, tag string) (string, error) {
	if i := strings.Index(ref, "@"); i >= 0 {
		ref = ref[:i] // a pinned digest: the new image has another one
	}
	repo, cur := ref, "latest"
	if i := strings.LastIndex(ref, ":"); i > strings.LastIndex(ref, "/") {
		repo, cur = ref[:i], ref[i+1:]
	}
	if repo == "" || strings.HasPrefix(repo, "sha256") {
		return "", errors.New("a konténer képe nem azonosítható (képazonosítóval indult, nem névvel)")
	}
	suffix := ""
	if strings.HasSuffix(cur, "-amd") {
		suffix = "-amd"
	}
	return repo + ":" + tag + suffix, nil
}

// --- Docker Engine API over the unix socket -------------------------------------------------------------

type client struct{ hc *http.Client }

func newClient(sock string) *client {
	tr := &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "unix", sock)
	}}
	return &client{hc: &http.Client{Transport: tr}}
}

// apiError carries the daemon's status, so callers can tell "not found" apart.
type apiError struct {
	Status int
	Msg    string
}

func (e *apiError) Error() string { return fmt.Sprintf("docker: %d %s", e.Status, e.Msg) }

func isNotFound(err error) bool {
	var ae *apiError
	return errors.As(err, &ae) && ae.Status == http.StatusNotFound
}

// do calls the API (unversioned paths: the daemon's own version, which every supported daemon accepts) and
// decodes the answer into out when it is not nil.
func (c *client) do(ctx context.Context, method, path string, q url.Values, body, out any) error {
	resp, err := c.raw(ctx, method, path, q, body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if out == nil {
		io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
		return nil
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(out)
}

func (c *client) raw(ctx context.Context, method, path string, q url.Values, body any) (*http.Response, error) {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rd = bytes.NewReader(b)
	}
	u := "http://docker" + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, u, rd)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.hc.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 300 && resp.StatusCode != http.StatusNotModified {
		defer resp.Body.Close()
		var e struct{ Message string }
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		if json.Unmarshal(b, &e) != nil || e.Message == "" {
			e.Message = strings.TrimSpace(string(b))
		}
		return nil, &apiError{Status: resp.StatusCode, Msg: e.Message}
	}
	return resp, nil
}

// pull downloads ref; the daemon streams progress objects, and a failure arrives as one with "error".
func (c *client) pull(ctx context.Context, ref string) error {
	repo, tag := ref, "latest"
	if i := strings.LastIndex(ref, ":"); i > strings.LastIndex(ref, "/") {
		repo, tag = ref[:i], ref[i+1:]
	}
	resp, err := c.raw(ctx, http.MethodPost, "/images/create", url.Values{"fromImage": {repo}, "tag": {tag}}, nil)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	dec := json.NewDecoder(resp.Body)
	for {
		var m struct {
			Error string `json:"error"`
		}
		if err := dec.Decode(&m); err == io.EOF {
			return nil
		} else if err != nil {
			return err
		}
		if m.Error != "" {
			return errors.New(m.Error)
		}
	}
}

var mountIDRe = regexp.MustCompile(`/containers/([0-9a-f]{64})/(?:hostname|hosts|resolv\.conf)`)

// selfID finds this container: Docker mounts /etc/hostname from /var/lib/docker/containers/<id>/, else the
// hostname is the short id unless the compose file set another.
func (c *client) selfID(ctx context.Context) (string, error) {
	if b, err := os.ReadFile("/proc/self/mountinfo"); err == nil {
		if m := mountIDRe.FindSubmatch(b); m != nil {
			var ct container
			if err := c.do(ctx, http.MethodGet, "/containers/"+string(m[1])+"/json", nil, nil, &ct); err == nil {
				return ct.ID, nil
			}
		}
	}
	host, err := os.Hostname()
	if err != nil {
		return "", err
	}
	var ct container
	if err := c.do(ctx, http.MethodGet, "/containers/"+url.PathEscape(host)+"/json", nil, nil, &ct); err != nil {
		return "", err
	}
	if ct.Config.Hostname != host {
		return "", fmt.Errorf("a(z) %q nevű konténer nem ez a konténer", host)
	}
	return ct.ID, nil
}

func shortID(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}

// container and image are the parts of the inspect answers this package reads; recreate works on the raw JSON.
type container struct {
	ID     string
	Name   string
	Image  string // image id
	Config struct {
		Image    string
		Hostname string
	}
	State struct {
		Running  bool
		ExitCode int
		Health   *struct{ Status string }
	}
}

type image struct{ ID string }
