// Package selfupdate lets a native install (the Windows service, a systemd service or a plain binary on Linux
// or macOS) replace itself with a newer release, started from the admin dashboard.
//
// The steps, all inside the kinora program:
//
//  1. Prepare (server still running): download the release file of this platform (Asset: the
//     kinora-windows-amd64.zip package on Windows, the bare kinora-<os>-<arch> binary elsewhere) and its
//     .sha256, check the hash, unpack it into <install>/update/stage and check the version of the new program.
//  2. RequestRestart: the server shuts down gracefully (the database is closed).
//  3. Swap: copy kinora.db* to <install>/update/backup/db, move every file the package replaces to
//     <install>/update/backup (Windows lets a running exe be renamed, only not deleted; Unix lets it be
//     replaced), move the new files into place and write the marker <install>/update/pending.json. On Windows
//     the process then exits as a failure and the service's recovery actions start the new kinora.exe; on
//     Linux and macOS it executes the new program in its own place (same process, so systemd or a terminal
//     keeps it).
//  4. Guard, at every service start: with a marker present the new version is on probation. It counts the
//     starts; on the third start, or five minutes after the swap, it puts the old files and database back and
//     exits, so the old version starts again. A start that does not serve within the probation time exits too.
//  5. Confirm: the new version has served for a while; the marker goes and update.log gets "Sikeres frissítés".
//
// update.log keeps the format of update.ps1 ("2006-01-02 15:04:05  message"), so the dashboard reads the
// outcome of either the same way.
package selfupdate

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Asset is the release file this platform updates from, and exeName the program inside the install folder.
// Tests change them to try the other platform's layout.
var (
	Asset   = AssetFor(runtime.GOOS, runtime.GOARCH)
	exeName = exeFor(runtime.GOOS)
)

// AssetFor names the release file of a platform: a zip with ffmpeg on Windows, the bare binary elsewhere.
func AssetFor(goos, goarch string) string {
	if goos == "windows" {
		return "kinora-windows-" + goarch + ".zip"
	}
	return "kinora-" + goos + "-" + goarch
}

func exeFor(goos string) string {
	if goos == "windows" {
		return "kinora.exe"
	}
	return "kinora"
}

// Exe is the program in the install folder: what a restart after a swap or a rollback runs.
func Exe(install string) string { return filepath.Join(install, exeName) }

const (
	// ProbationTime is how long a freshly swapped version may take to start serving.
	ProbationTime = 3 * time.Minute
	// maxStarts: on this start of a version still on probation the old one is put back.
	maxStarts   = 3
	rollbackAge = 5 * time.Minute
	maxUnpacked = 2 << 30 // the package is ~100 MB; refuse anything absurd
)

// ErrRestart is what the server's run loop returns when it stopped for an update.
var ErrRestart = errors.New("restart for update")

var (
	mu         sync.Mutex
	installDir string // "" = self-update is not possible in this process
	stagedTag  string // the release Prepare staged
	restart    = make(chan struct{}, 1)
)

// Enable turns self-update on for this process, with the folder of the running program.
func Enable(install string) {
	mu.Lock()
	installDir = install
	mu.Unlock()
}

// EnableExe turns self-update on for the program at exe (Linux, macOS): the folder is the install folder and the
// file keeps its name, so a binary run as "kinora-linux-amd64" is replaced under that name.
func EnableExe(exe string) {
	mu.Lock()
	installDir, exeName = filepath.Dir(exe), filepath.Base(exe)
	mu.Unlock()
}

// Enabled reports whether this process can update itself.
func Enabled() bool { return InstallDir() != "" }

// InstallDir is the folder of the program when self-update is on.
func InstallDir() string {
	mu.Lock()
	defer mu.Unlock()
	return installDir
}

// RequestRestart asks the run loop to shut down for the swap.
func RequestRestart() {
	select {
	case restart <- struct{}{}:
	default:
	}
}

// Restart is watched by the run loop: a value arrives when an update is staged.
func Restart() <-chan struct{} { return restart }

// Log appends one line to <dir>/update.log in update.ps1's format (dir is the install folder, or the data
// folder of a Docker install).
func Log(dir, msg string) {
	f, err := os.OpenFile(filepath.Join(dir, "update.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return
	}
	defer f.Close()
	eol := "\n"
	if runtime.GOOS == "windows" {
		eol = "\r\n"
	}
	fmt.Fprintf(f, "%s  %s%s", time.Now().Format("2006-01-02 15:04:05"), msg, eol)
}

func updateDir(install string) string { return filepath.Join(install, "update") }
func stageDir(install string) string  { return filepath.Join(updateDir(install), "stage") }
func backupDir(install string) string { return filepath.Join(updateDir(install), "backup") }
func markerPath(install string) string {
	return filepath.Join(updateDir(install), "pending.json")
}

// Release is what Prepare downloads.
type Release struct {
	Tag    string // v1.2.3
	ZipURL string
	SumURL string
}

// CheckVersion runs the unpacked program and checks that it is the expected release (tests replace it). It also
// proves that the binary runs on this machine (architecture, C library) before anything is swapped.
var CheckVersion = func(ctx context.Context, exe, tag string) error {
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, exe, "version").Output()
	if err != nil {
		return fmt.Errorf("az új %s nem indul ezen a gépen: %w", filepath.Base(exe), err)
	}
	if semver(tag) == "" || !SameVersion(string(out), tag) {
		return fmt.Errorf("a csomagban lévő %s verziója váratlan: %s", filepath.Base(exe), strings.TrimSpace(string(out)))
	}
	return nil
}

// SameVersion compares two versions ("kinora v1.2.3" and "1.2.3" are the same: the last word, without the v).
// A beta build's version is longer than x.y.z ("v1.2.3-15-gabc1234"), so two are only the same when all of it is.
func SameVersion(a, b string) bool {
	norm := func(s string) string {
		f := strings.Fields(s)
		if len(f) == 0 {
			return ""
		}
		return strings.TrimPrefix(f[len(f)-1], "v")
	}
	return norm(a) != "" && norm(a) == norm(b)
}

// Semver is the x.y.z in s ("v1.2.3", "kinora 1.2.3"), "" when there is none (dev builds).
func Semver(s string) string { return semver(s) }

var semverRe = regexp.MustCompile(`\d+\.\d+\.\d+`)

func semver(s string) string { return semverRe.FindString(s) }

// Prepare downloads, checks and unpacks rel into <install>/update/stage. The running server is not touched.
func Prepare(ctx context.Context, hc *http.Client, install string, rel Release) error {
	if err := os.RemoveAll(stageDir(install)); err != nil {
		return fmt.Errorf("a régi előkészítés nem törölhető: %w", err)
	}
	if err := os.MkdirAll(updateDir(install), 0o755); err != nil {
		return err
	}
	pkg := filepath.Join(updateDir(install), Asset)
	defer os.Remove(pkg)
	sum, err := download(ctx, hc, rel.ZipURL, pkg)
	if err != nil {
		return fmt.Errorf("a letöltés nem sikerült: %w", err)
	}
	want, err := fetchSum(ctx, hc, rel.SumURL)
	if err != nil {
		return fmt.Errorf("az ellenőrzőösszeg nem tölthető le: %w", err)
	}
	if !strings.EqualFold(want, sum) {
		return errors.New("SHA-256 eltérés, a frissítés megszakítva")
	}
	if err := unpack(pkg, stageDir(install)); err != nil {
		os.RemoveAll(stageDir(install))
		return fmt.Errorf("a csomag nem bontható ki: %w", err)
	}
	if err := CheckVersion(ctx, filepath.Join(stageDir(install), exeName), rel.Tag); err != nil {
		os.RemoveAll(stageDir(install))
		return err
	}
	mu.Lock()
	stagedTag = rel.Tag
	mu.Unlock()
	return nil
}

// StagedTag is the release the last successful Prepare of this process staged.
func StagedTag() string {
	mu.Lock()
	defer mu.Unlock()
	return stagedTag
}

func get(ctx context.Context, hc *http.Client, url string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "kinora-updater")
	resp, err := hc.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("HTTP %s", resp.Status)
	}
	return resp, nil
}

// download saves url to path and returns its SHA-256 (hex).
func download(ctx context.Context, hc *http.Client, url, path string) (string, error) {
	resp, err := get(ctx, hc, url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	f, err := os.Create(path)
	if err != nil {
		return "", err
	}
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(f, h), io.LimitReader(resp.Body, maxUnpacked))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// fetchSum reads "<hex>  <name>" and returns the hex.
func fetchSum(ctx context.Context, hc *http.Client, url string) (string, error) {
	resp, err := get(ctx, hc, url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4096))
	if err != nil {
		return "", err
	}
	b = []byte(strings.TrimPrefix(string(b), "\ufeff"))
	fields := strings.Fields(string(b))
	if len(fields) == 0 || len(fields[0]) != 64 {
		return "", errors.New("hibás ellenőrzőösszeg-fájl")
	}
	if _, err := hex.DecodeString(fields[0]); err != nil {
		return "", errors.New("hibás ellenőrzőösszeg-fájl")
	}
	return fields[0], nil
}

// unpack puts the downloaded release file into dst: a zip is extracted, a bare binary becomes the program.
func unpack(src, dst string) error {
	if strings.HasSuffix(Asset, ".zip") {
		return unzip(src, dst)
	}
	if err := os.MkdirAll(dst, 0o755); err != nil {
		return err
	}
	if err := os.Chmod(src, 0o755); err != nil {
		return err
	}
	return os.Rename(src, filepath.Join(dst, exeName))
}

// unzip extracts src into dst, refusing paths that would leave dst.
func unzip(src, dst string) error {
	r, err := zip.OpenReader(src)
	if err != nil {
		return err
	}
	defer r.Close()
	var total int64
	for _, f := range r.File {
		name := strings.ReplaceAll(f.Name, "\\", "/")
		if !fs.ValidPath(strings.TrimSuffix(name, "/")) {
			return fmt.Errorf("érvénytelen útvonal a csomagban: %q", f.Name)
		}
		target := filepath.Join(dst, filepath.FromSlash(name))
		if f.FileInfo().IsDir() {
			if err := os.MkdirAll(target, 0o755); err != nil {
				return err
			}
			continue
		}
		total += int64(f.UncompressedSize64)
		if total > maxUnpacked {
			return errors.New("a csomag túl nagy")
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			return err
		}
		if err := extract(f, target); err != nil {
			return err
		}
	}
	if _, err := os.Stat(filepath.Join(dst, exeName)); err != nil {
		return errors.New("a csomagban nincs " + exeName)
	}
	return nil
}

func extract(f *zip.File, target string) error {
	rc, err := f.Open()
	if err != nil {
		return err
	}
	defer rc.Close()
	out, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, io.LimitReader(rc, maxUnpacked))
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	return err
}

// Staged reports whether Prepare left a package ready to swap in.
func Staged(install string) bool {
	_, err := os.Stat(filepath.Join(stageDir(install), exeName))
	return err == nil
}

// marker is <install>\update\pending.json: the swap that is still on probation.
type marker struct {
	From    string    `json:"from"`
	To      string    `json:"to"`
	Started time.Time `json:"started"`
	Starts  int       `json:"starts"`
	Files   []moved   `json:"files"`
}

type moved struct {
	Path   string `json:"path"`    // relative to the install folder
	HadOld bool   `json:"had_old"` // an older copy waits in update\backup
}

func readMarker(install string) (*marker, error) {
	b, err := os.ReadFile(markerPath(install))
	if err != nil {
		return nil, err
	}
	var m marker
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

func writeMarker(install string, m *marker) error {
	b, _ := json.MarshalIndent(m, "", "  ")
	tmp := markerPath(install) + ".tmp"
	if err := os.WriteFile(tmp, b, 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, markerPath(install))
}

// Swap backs up the database and the program files and moves the staged package into place. It runs after
// the server has stopped. On failure everything it moved is put back.
func Swap(install, data, from, to string) error {
	if !Staged(install) {
		return errors.New("nincs előkészített frissítés")
	}
	bk := backupDir(install)
	if err := os.RemoveAll(bk); err != nil {
		return fmt.Errorf("a régi mentés nem törölhető: %w", err)
	}
	if err := os.MkdirAll(filepath.Join(bk, "db"), 0o755); err != nil {
		return err
	}
	dbs, _ := filepath.Glob(filepath.Join(data, "kinora.db*"))
	for _, p := range dbs {
		if err := copyFile(p, filepath.Join(bk, "db", filepath.Base(p))); err != nil {
			return fmt.Errorf("az adatbázis mentése nem sikerült: %w", err)
		}
	}
	var rels []string
	stage := stageDir(install)
	err := filepath.WalkDir(stage, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, err := filepath.Rel(stage, p)
		rels = append(rels, rel)
		return err
	})
	if err != nil {
		return err
	}
	m := &marker{From: from, To: to, Started: time.Now().UTC()}
	for _, rel := range rels {
		dest := filepath.Join(install, rel)
		mv := moved{Path: filepath.ToSlash(rel)}
		if _, err := os.Lstat(dest); err == nil {
			err := os.MkdirAll(filepath.Dir(filepath.Join(bk, rel)), 0o755)
			if err == nil {
				err = os.Rename(dest, filepath.Join(bk, rel))
			}
			if err != nil {
				putBack(install, m.Files)
				return fmt.Errorf("%s nem cserélhető: %w", rel, err)
			}
			mv.HadOld = true
		}
		m.Files = append(m.Files, mv) // before the move: putBack must also undo a half-done step
		err := os.MkdirAll(filepath.Dir(dest), 0o755)
		if err == nil {
			err = os.Rename(filepath.Join(stage, rel), dest)
		}
		if err != nil {
			putBack(install, m.Files)
			return fmt.Errorf("%s nem másolható a helyére: %w", rel, err)
		}
	}
	if err := writeMarker(install, m); err != nil {
		putBack(install, m.Files)
		return err
	}
	os.RemoveAll(stage)
	Log(install, "Mentés kész: "+bk)
	return nil
}

// putBack restores the program files listed in files from update\backup. A file it cannot delete (the
// running exe) is moved to update\trash, which the next start clears.
func putBack(install string, files []moved) error {
	var first error
	trash := filepath.Join(updateDir(install), "trash", time.Now().Format("20060102150405"))
	for i := len(files) - 1; i >= 0; i-- {
		rel := filepath.FromSlash(files[i].Path)
		dest := filepath.Join(install, rel)
		if _, err := os.Lstat(dest); err == nil {
			if err := os.Remove(dest); err != nil {
				os.MkdirAll(filepath.Dir(filepath.Join(trash, rel)), 0o755)
				if err := os.Rename(dest, filepath.Join(trash, rel)); err != nil && first == nil {
					first = err
				}
			}
		}
		if files[i].HadOld {
			if err := os.Rename(filepath.Join(backupDir(install), rel), dest); err != nil && first == nil {
				first = err
			}
		}
	}
	return first
}

// restoreDB puts the database copies of update\backup\db back. The server must not have it open.
func restoreDB(install, data string) error {
	saved, _ := filepath.Glob(filepath.Join(backupDir(install), "db", "kinora.db*"))
	if len(saved) == 0 {
		return nil // there was no database before the update
	}
	cur, _ := filepath.Glob(filepath.Join(data, "kinora.db*"))
	for _, p := range cur {
		if err := os.Remove(p); err != nil {
			return err
		}
	}
	for _, p := range saved {
		if err := copyFile(p, filepath.Join(data, filepath.Base(p))); err != nil {
			return err
		}
	}
	return nil
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	_, err = io.Copy(out, in)
	if cerr := out.Close(); err == nil {
		err = cerr
	}
	return err
}

// Guard runs at every service start, before the database is opened. It reports whether the process must
// exit right away (it has just put the previous version back, which the service manager starts instead), and
// whether this start is on probation (then Confirm must follow within ProbationTime).
func Guard(install, data, running string) (exit, probation bool) {
	os.RemoveAll(filepath.Join(updateDir(install), "trash"))
	m, err := readMarker(install)
	if err != nil {
		if !errors.Is(err, fs.ErrNotExist) {
			os.Remove(markerPath(install)) // unreadable: nothing sensible to roll back to
		}
		return false, false
	}
	if !SameVersion(running, m.To) {
		// not the version that was swapped in (put back by hand, or reinstalled): no probation
		os.Remove(markerPath(install))
		return false, false
	}
	m.Starts++
	if m.Starts < maxStarts && time.Since(m.Started) < rollbackAge {
		if writeMarker(install, m) != nil {
			return false, false
		}
		return false, true
	}
	Log(install, fmt.Sprintf("HIBA: a(z) %s nem indult el rendben – visszaállás erre: %s", m.To, m.From))
	err = putBack(install, m.Files)
	if err == nil {
		err = restoreDB(install, data)
	}
	if err != nil {
		Log(install, "HIBA: a visszaállás nem sikerült: "+err.Error())
		os.Remove(markerPath(install))
		return false, false // keep running what is there rather than loop
	}
	os.Remove(markerPath(install))
	Log(install, "Visszaállítva: "+m.From)
	return true, false
}

// Pending reports whether a swapped-in version is still on probation.
func Pending(install string) bool {
	_, err := os.Stat(markerPath(install))
	return err == nil
}

// Confirm ends the probation: the new version serves.
func Confirm(install string) {
	m, err := readMarker(install)
	if err != nil {
		return
	}
	os.Remove(markerPath(install))
	Log(install, "Sikeres frissítés: kinora "+m.To)
}
