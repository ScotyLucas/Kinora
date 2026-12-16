package dockerupdate

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"testing"
)

func TestTargetRef(t *testing.T) {
	for _, c := range [][2]string{
		{"ghcr.io/scotylucas/kinora:v1.2.3", "ghcr.io/scotylucas/kinora:v1.2.4"},
		{"ghcr.io/scotylucas/kinora:1.2", "ghcr.io/scotylucas/kinora:v1.2.4"},
		{"ghcr.io/scotylucas/kinora:1.2-amd", "ghcr.io/scotylucas/kinora:v1.2.4-amd"},
		{"ghcr.io/scotylucas/kinora:v1.2.3-amd@sha256:abc", "ghcr.io/scotylucas/kinora:v1.2.4-amd"},
		{"ghcr.io/scotylucas/kinora", "ghcr.io/scotylucas/kinora:v1.2.4"},
		{"localhost:5000/kinora:v1.2.3", "localhost:5000/kinora:v1.2.4"},
	} {
		got, err := TargetRef(c[0], "v1.2.4")
		if err != nil || got != c[1] {
			t.Errorf("TargetRef(%s) = %s, %v; want %s", c[0], got, err, c[1])
		}
	}
	if _, err := TargetRef("sha256:0123", "v1.2.4"); err == nil {
		t.Error("an image id was accepted as a reference")
	}
}

func decode(t *testing.T, s string) map[string]any {
	t.Helper()
	var m map[string]any
	if err := json.Unmarshal([]byte(s), &m); err != nil {
		t.Fatal(err)
	}
	return m
}

// What the container got from its old image is left to the new image; what was set for it stays.
func TestRecreateBody(t *testing.T) {
	old := decode(t, `{
		"Id": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		"Name": "/kinora",
		"Image": "sha256:old",
		"Config": {
			"Hostname": "0123456789ab",
			"Image": "ghcr.io/scotylucas/kinora:v1.2.3",
			"Env": ["PUID=1000", "KINORA_INSTALL=docker", "PATH=/usr/bin", "TZ=Europe/Budapest"],
			"Cmd": ["/usr/local/bin/kinora"],
			"Entrypoint": ["/usr/local/bin/entrypoint.sh"],
			"Labels": {"com.docker.compose.service": "kinora", "org.opencontainers.image.version": "v1.2.3"}
		},
		"HostConfig": {"Binds": ["/srv/kinora:/config", "/var/run/docker.sock:/var/run/docker.sock"], "NetworkMode": "kinora_default",
			"RestartPolicy": {"Name": "unless-stopped"}, "Devices": [{"PathOnHost": "/dev/dri", "PathInContainer": "/dev/dri"}]},
		"NetworkSettings": {"Networks": {
			"kinora_default": {"Aliases": ["kinora", "0123456789ab"], "IPAddress": "172.18.0.2", "NetworkID": "n1"},
			"proxy": {"IPAMConfig": {"IPv4Address": "10.0.0.5"}, "NetworkID": "n2"}
		}}
	}`)
	img := decode(t, `{"Config": {
		"Env": ["KINORA_INSTALL=docker", "PATH=/usr/bin"],
		"Cmd": ["/usr/local/bin/kinora"],
		"Entrypoint": ["/usr/local/bin/entrypoint.sh"],
		"Labels": {"org.opencontainers.image.version": "v1.2.3"}
	}}`)
	body, extra := recreateBody(old, img, "ghcr.io/scotylucas/kinora:v1.2.4")

	if body["Image"] != "ghcr.io/scotylucas/kinora:v1.2.4" {
		t.Errorf("image: %v", body["Image"])
	}
	if !reflect.DeepEqual(body["Env"], []any{"PUID=1000", "TZ=Europe/Budapest"}) {
		t.Errorf("env: only the container's own settings should stay, got %v", body["Env"])
	}
	for _, k := range []string{"Cmd", "Entrypoint", "Hostname"} {
		if _, ok := body[k]; ok {
			t.Errorf("%s came from the old image or Docker and must be left to the new one", k)
		}
	}
	if !reflect.DeepEqual(body["Labels"], map[string]any{"com.docker.compose.service": "kinora"}) {
		t.Errorf("labels: %v", body["Labels"])
	}
	hc, _ := body["HostConfig"].(map[string]any)
	if hc["NetworkMode"] != "kinora_default" || len(hc["Binds"].([]any)) != 2 || hc["Devices"] == nil {
		t.Errorf("host config changed: %v", hc)
	}
	eps := body["NetworkingConfig"].(map[string]any)["EndpointsConfig"].(map[string]any)
	first := eps["kinora_default"].(map[string]any)
	if !reflect.DeepEqual(first, map[string]any{"Aliases": []any{"kinora"}}) {
		t.Errorf("first network: assigned values or the old id alias kept: %v", first)
	}
	if p, ok := extra["proxy"].(map[string]any); !ok || p["IPAMConfig"] == nil || len(extra) != 1 {
		t.Errorf("the second network (with its fixed address) must be connected after the create: %v", extra)
	}
	// the inspect answer itself is not changed
	if old["Config"].(map[string]any)["Image"] != "ghcr.io/scotylucas/kinora:v1.2.3" {
		t.Error("recreateBody changed its input")
	}
}

func TestRecreateBodyHostNetwork(t *testing.T) {
	old := decode(t, `{"Id": "x", "Config": {"Image": "kinora:v1"}, "HostConfig": {"NetworkMode": "host"},
		"NetworkSettings": {"Networks": {"host": {"NetworkID": "h"}}}}`)
	body, extra := recreateBody(old, nil, "kinora:v2")
	if _, ok := body["NetworkingConfig"]; ok || len(extra) != 0 {
		t.Errorf("host network needs no endpoint settings: %v %v", body["NetworkingConfig"], extra)
	}
}

// fakeDocker answers the API calls the helper makes over a unix socket and records them.
type fakeDocker struct {
	mu        sync.Mutex
	calls     []string
	newHealth string // what the new container reports
}

func (f *fakeDocker) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	f.calls = append(f.calls, r.Method+" "+r.URL.Path+"?"+r.URL.RawQuery)
	f.mu.Unlock()
	switch {
	case r.URL.Path == "/containers/old/json":
		w.Write([]byte(`{"Id":"old","Name":"/kinora","Image":"sha256:old","Config":{"Image":"k:v1.2.3"},"HostConfig":{"NetworkMode":"bridge"},"NetworkSettings":{"Networks":{"bridge":{}}}}`))
	case r.URL.Path == "/images/sha256:old/json":
		w.Write([]byte(`{"Config":{}}`))
	case r.URL.Path == "/containers/create":
		w.Write([]byte(`{"Id":"new"}`))
	case r.URL.Path == "/containers/new/json":
		w.Write([]byte(`{"Id":"new","State":{"Running":true,"Health":{"Status":"` + f.newHealth + `"}}}`))
	default:
		w.WriteHeader(http.StatusNoContent)
	}
}

func runHelper(t *testing.T, health string) (calls []string, log string) {
	t.Helper()
	dir, err := os.MkdirTemp("", "kdu") // unix socket paths are short
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.RemoveAll(dir) })
	sock := filepath.Join(dir, "d.sock")
	ln, err := net.Listen("unix", sock)
	if err != nil {
		t.Skip("no unix sockets here:", err)
	}
	f := &fakeDocker{newHealth: health}
	srv := &http.Server{Handler: f}
	go srv.Serve(ln)
	t.Cleanup(func() { srv.Close() })
	var lines []string
	u := &updater{c: newClient(sock), log: func(s string) { lines = append(lines, s) }}
	if err := u.run(context.Background(), "old", "k:v1.2.4", "v1.2.3", "v1.2.4"); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls, strings.Join(lines, "\n")
}

func TestHelperSwapsContainer(t *testing.T) {
	calls, log := runHelper(t, "healthy")
	want := []string{
		"POST /containers/old/stop?t=30",
		"POST /containers/old/rename?name=kinora-old-",
		"POST /containers/create?name=kinora",
		"POST /containers/new/start?",
		"DELETE /containers/old?v=0",
	}
	assertOrder(t, calls, want)
	if !strings.Contains(log, "Sikeres frissítés: kinora v1.2.4") {
		t.Errorf("log: %s", log)
	}
}

func TestHelperRollsBack(t *testing.T) {
	calls, log := runHelper(t, "unhealthy")
	want := []string{
		"POST /containers/old/stop?t=30",
		"POST /containers/create?name=kinora",
		"DELETE /containers/new?force=1",
		"POST /containers/old/rename?name=kinora",
		"POST /containers/old/start?",
	}
	assertOrder(t, calls, want)
	for _, c := range calls {
		if strings.HasPrefix(c, "DELETE /containers/old") {
			t.Error("the old container was removed although the new one failed")
		}
	}
	if !strings.Contains(log, "HIBA: a(z) v1.2.4 nem indult el rendben") || !strings.Contains(log, "Visszaállítva") {
		t.Errorf("log: %s", log)
	}
}

// assertOrder checks that each wanted call (a prefix) happens, in this order.
func assertOrder(t *testing.T, calls, want []string) {
	t.Helper()
	i := 0
	for _, c := range calls {
		if i < len(want) && strings.HasPrefix(c, want[i]) {
			i++
		}
	}
	if i < len(want) {
		t.Errorf("missing or out of order: %q\ncalls: %q", want[i], calls)
	}
}
