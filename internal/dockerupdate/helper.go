package dockerupdate

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"reflect"
	"strings"
	"time"

	"github.com/ScotyLucas/kinora/internal/selfupdate"
)

const (
	stopTimeout   = 30 * time.Second // the server's graceful shutdown takes at most ~20 s
	healthTimeout = 4 * time.Minute  // the image's HEALTHCHECK: start period 20 s, interval 30 s, 3 retries
	stableRunning = 30 * time.Second // without a health check: running this long counts as started
)

// Helper is "kinora docker-update <container> <image> <from> <to>", run by Start in a helper container: it
// recreates the container from the image and puts the old one back if the new one does not become healthy.
func Helper(args []string) int {
	if len(args) != 4 {
		fmt.Fprintln(os.Stderr, "használat: kinora docker-update <konténer> <kép> <régi verzió> <új verzió>")
		return 2
	}
	data := os.Getenv("KINORA_DATA")
	logf := func(msg string) {
		fmt.Println(msg)
		if data != "" {
			selfupdate.Log(data, msg)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	u := &updater{c: newClient(SocketPath()), log: logf}
	if err := u.run(ctx, args[0], args[1], args[2], args[3]); err != nil {
		logf("HIBA: " + err.Error())
		return 1
	}
	return 0
}

type updater struct {
	c   *client
	log func(string)
}

func (u *updater) run(ctx context.Context, oldID, ref, from, to string) error {
	var old map[string]any
	if err := u.c.do(ctx, http.MethodGet, "/containers/"+oldID+"/json", nil, nil, &old); err != nil {
		return fmt.Errorf("a régi konténer nem olvasható: %w", err)
	}
	var oldImg map[string]any
	if err := u.c.do(ctx, http.MethodGet, "/images/"+str(old, "Image")+"/json", nil, nil, &oldImg); err != nil {
		oldImg = nil // removed meanwhile: keep the container's settings as they are
	}
	body, extra := recreateBody(old, oldImg, ref)
	name := strings.TrimPrefix(str(old, "Name"), "/")

	if err := u.c.do(ctx, http.MethodPost, "/containers/"+oldID+"/stop", url.Values{"t": {fmt.Sprint(int(stopTimeout.Seconds()))}}, nil, nil); err != nil {
		return fmt.Errorf("a régi konténer nem állítható le: %w", err)
	}
	parked := name + "-old-" + time.Now().Format("20060102150405")
	if err := u.c.do(ctx, http.MethodPost, "/containers/"+oldID+"/rename", url.Values{"name": {parked}}, nil, nil); err != nil {
		u.startOld(oldID, name, "")
		return fmt.Errorf("a régi konténer nem nevezhető át: %w", err)
	}

	newID, err := u.create(ctx, name, body, extra)
	if err == nil {
		err = u.waitHealthy(ctx, newID)
	}
	if err != nil {
		u.log(fmt.Sprintf("HIBA: a(z) %s nem indult el rendben – visszaállás erre: %s (%v)", to, from, err))
		u.startOld(oldID, name, newID)
		return nil // already logged; the old container runs again
	}
	// the old container is no longer needed; its volumes stay (v=0) and so does its image
	if err := u.c.do(ctx, http.MethodDelete, "/containers/"+oldID, url.Values{"v": {"0"}}, nil, nil); err != nil {
		u.log("A régi konténer (" + parked + ") nem törölhető, töröld kézzel: " + err.Error())
	}
	u.log("Sikeres frissítés: kinora " + to)
	return nil
}

// create makes the new container under the old name, connects the networks a create call cannot take, and
// starts it. It returns the id even on failure, so the caller can remove it.
func (u *updater) create(ctx context.Context, name string, body map[string]any, extra map[string]any) (string, error) {
	var created struct{ ID string }
	if err := u.c.do(ctx, http.MethodPost, "/containers/create", url.Values{"name": {name}}, body, &created); err != nil {
		return "", fmt.Errorf("az új konténer nem hozható létre: %w", err)
	}
	for net, ep := range extra {
		if err := u.c.do(ctx, http.MethodPost, "/networks/"+url.PathEscape(net)+"/connect", nil,
			map[string]any{"Container": created.ID, "EndpointConfig": ep}, nil); err != nil {
			return created.ID, fmt.Errorf("a(z) %s hálózat nem csatlakoztatható: %w", net, err)
		}
	}
	if err := u.c.do(ctx, http.MethodPost, "/containers/"+created.ID+"/start", nil, nil, nil); err != nil {
		return created.ID, fmt.Errorf("az új konténer nem indul: %w", err)
	}
	return created.ID, nil
}

// waitHealthy waits until the new container reports healthy (or, without a health check, keeps running).
func (u *updater) waitHealthy(ctx context.Context, id string) error {
	start := time.Now()
	for time.Since(start) < healthTimeout {
		var ct container
		if err := u.c.do(ctx, http.MethodGet, "/containers/"+id+"/json", nil, nil, &ct); err != nil {
			return err
		}
		switch {
		case !ct.State.Running:
			return fmt.Errorf("a konténer leállt (kilépési kód: %d)", ct.State.ExitCode)
		case ct.State.Health != nil && ct.State.Health.Status == "healthy":
			return nil
		case ct.State.Health != nil && ct.State.Health.Status == "unhealthy":
			return errors.New("az állapotellenőrzés hibát jelez")
		case ct.State.Health == nil && time.Since(start) >= stableRunning:
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
	return errors.New("nem lett egészséges időben")
}

// startOld removes the failed new container (if any), gives the old one its name back and starts it.
func (u *updater) startOld(oldID, name, newID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	if newID != "" {
		u.c.do(ctx, http.MethodDelete, "/containers/"+newID, url.Values{"force": {"1"}}, nil, nil)
	}
	if err := u.c.do(ctx, http.MethodPost, "/containers/"+oldID+"/rename", url.Values{"name": {name}}, nil, nil); err != nil && !isConflictSameName(err) {
		u.log("HIBA: a régi konténer nem kapja vissza a nevét: " + err.Error())
	}
	if err := u.c.do(ctx, http.MethodPost, "/containers/"+oldID+"/start", nil, nil, nil); err != nil {
		u.log("HIBA: a visszaállás nem sikerült, indítsd el kézzel: " + err.Error())
		return
	}
	u.log("Visszaállítva: a régi konténer fut")
}

func isConflictSameName(err error) bool {
	var ae *apiError
	return errors.As(err, &ae) && strings.Contains(ae.Msg, "same name")
}

// recreateBody turns the old container's inspect answer into a create request for image ref. Settings that only
// came from the old image (its env defaults, command, labels…) are left out, so the new image's own apply;
// everything set for the container stays. extra holds the networks to connect after the create.
func recreateBody(old, oldImg map[string]any, ref string) (body map[string]any, extra map[string]any) {
	cfg := cloneMap(obj(old, "Config"))
	imgCfg := obj(oldImg, "Config")
	cfg["Image"] = ref
	if id := str(old, "Id"); len(id) >= 12 && str(cfg, "Hostname") == id[:12] {
		delete(cfg, "Hostname") // Docker's default, the new container gets its own
	}
	if imgCfg != nil {
		for _, k := range []string{"Cmd", "Entrypoint", "WorkingDir", "User", "Healthcheck", "StopSignal", "ExposedPorts", "Volumes", "OnBuild", "Shell"} {
			if v, ok := cfg[k]; ok && reflect.DeepEqual(v, imgCfg[k]) {
				delete(cfg, k)
			}
		}
		cfg["Env"] = without(cfg["Env"], imgCfg["Env"])
		if labels, ok := cfg["Labels"].(map[string]any); ok {
			labels = cloneMap(labels)
			imgLabels, _ := imgCfg["Labels"].(map[string]any)
			for k, v := range imgLabels {
				if reflect.DeepEqual(labels[k], v) {
					delete(labels, k)
				}
			}
			cfg["Labels"] = labels
		}
	}
	cfg["HostConfig"] = obj(old, "HostConfig")

	nets := obj(obj(old, "NetworkSettings"), "Networks")
	mode := str(obj(old, "HostConfig"), "NetworkMode")
	if mode == "host" || mode == "none" || strings.HasPrefix(mode, "container:") || len(nets) == 0 {
		return cfg, nil
	}
	first := mode
	if _, ok := nets[first]; !ok {
		first = "bridge"
		if _, ok := nets[first]; !ok {
			for k := range nets {
				first = k
				break
			}
		}
	}
	extra = map[string]any{}
	short := ""
	if id := str(old, "Id"); len(id) >= 12 {
		short = id[:12]
	}
	for k, v := range nets {
		ep := endpoint(v, short)
		if k == first {
			cfg["NetworkingConfig"] = map[string]any{"EndpointsConfig": map[string]any{k: ep}}
		} else {
			extra[k] = ep
		}
	}
	return cfg, extra
}

// endpoint keeps what was configured for a network (fixed address, aliases, links), not what Docker assigned.
func endpoint(v any, short string) map[string]any {
	in, _ := v.(map[string]any)
	out := map[string]any{}
	for _, k := range []string{"IPAMConfig", "Links", "DriverOpts"} {
		if x, ok := in[k]; ok && x != nil {
			out[k] = x
		}
	}
	if al, ok := in["Aliases"].([]any); ok {
		var keep []any
		for _, a := range al {
			if s, _ := a.(string); s != "" && s != short {
				keep = append(keep, a)
			}
		}
		if len(keep) > 0 {
			out["Aliases"] = keep
		}
	}
	return out
}

func obj(m map[string]any, k string) map[string]any {
	v, _ := m[k].(map[string]any)
	return v
}

func str(m map[string]any, k string) string {
	v, _ := m[k].(string)
	return v
}

func cloneMap(m map[string]any) map[string]any {
	b, _ := json.Marshal(m)
	var out map[string]any
	json.Unmarshal(b, &out)
	if out == nil {
		out = map[string]any{}
	}
	return out
}

// without is list a minus the entries also in b (env lists).
func without(a, b any) any {
	al, _ := a.([]any)
	bl, _ := b.([]any)
	if len(al) == 0 || len(bl) == 0 {
		return a
	}
	drop := map[any]bool{}
	for _, x := range bl {
		drop[x] = true
	}
	out := []any{}
	for _, x := range al {
		if !drop[x] {
			out = append(out, x)
		}
	}
	return out
}
