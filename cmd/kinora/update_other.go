//go:build !windows

package main

// Self-update of a native Linux or macOS install (systemd service or a plain binary): the dashboard's "update
// now" button. internal/selfupdate stages and swaps the files; this file guards the start after a swap and
// restarts by executing the program again in the same process, which works under systemd and in a terminal.

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"syscall"
	"time"

	"github.com/ScotyLucas/kinora/internal/dockerupdate"
	"github.com/ScotyLucas/kinora/internal/selfupdate"
	"github.com/ScotyLucas/kinora/internal/server"
)

// startSelfUpdate turns the update on when this process may replace its own program, and puts a failed update
// back before anything opens the database. It may not return: a rollback restarts into the previous version.
func startSelfUpdate(cfg server.Config, log *slog.Logger) {
	if inDocker() {
		if selfupdate.Semver(server.Version) != "" && os.Getenv("KINORA_SELF_UPDATE") != "0" {
			go dockerupdate.Detect(context.Background(), log) // the image is updated, with the Docker socket
		}
		return
	}
	exe := updatableExe()
	if exe == "" {
		return
	}
	selfupdate.EnableExe(exe)
	install := filepath.Dir(exe)
	exit, probation := selfupdate.Guard(install, cfg.DataDir, server.Version)
	if exit {
		log.Error("the update did not start properly – previous version restored, restarting")
		reexec(install, log)
	}
	if probation {
		log.Info("new version on probation after the update", "version", server.Version)
		go func() {
			time.Sleep(selfupdate.ProbationTime)
			if selfupdate.Pending(install) {
				log.Error("the new version did not start serving in time, restarting")
				reexec(install, log)
			}
		}()
	}
}

// finishSelfUpdate runs after the server stopped for an update: it swaps the staged release in and restarts.
func finishSelfUpdate(cfg server.Config, log *slog.Logger) {
	install := selfupdate.InstallDir()
	to := selfupdate.StagedTag()
	if err := selfupdate.Swap(install, cfg.DataDir, server.Version, to); err != nil {
		selfupdate.Log(install, "HIBA: "+err.Error())
		log.Error("update swap failed, restarting the current version", "err", err)
	} else {
		log.Info("update swapped in, restarting", "to", to)
	}
	reexec(install, log)
}

// retryOnProbation runs when the server stopped with an error. A version still on probation after an update
// starts again, so the guard counts the failed start and on the third puts the previous version back – also
// without a service manager that would restart it.
func retryOnProbation(log *slog.Logger) {
	install := selfupdate.InstallDir()
	if install == "" || !selfupdate.Pending(install) {
		return
	}
	log.Error("the new version stopped while on probation, starting again")
	time.Sleep(2 * time.Second)
	reexec(install, log)
}

// updatableExe is the running program when the dashboard may replace it: a release build, not in a container
// (there the image is updated, see internal/dockerupdate), in a folder this user can write.
func updatableExe() string {
	if selfupdate.Semver(server.Version) == "" || os.Getenv("KINORA_SELF_UPDATE") == "0" {
		return ""
	}
	exe, err := os.Executable()
	if err == nil {
		exe, err = filepath.EvalSymlinks(exe)
	}
	if err != nil {
		return ""
	}
	f, err := os.CreateTemp(filepath.Dir(exe), ".kinora-write-test-*")
	if err != nil {
		return "" // e.g. /usr/local/bin owned by root: update the way it was installed
	}
	f.Close()
	os.Remove(f.Name())
	return exe
}

func inDocker() bool {
	if os.Getenv("KINORA_INSTALL") == "docker" {
		return true
	}
	_, err := os.Stat("/.dockerenv")
	return err == nil
}

// reexec replaces this process with the program now in the install folder (the new one after a swap, the old
// one after a rollback). The process id stays, so systemd sees no stop; if exec fails, the exit lets systemd's
// Restart= start it again.
func reexec(install string, log *slog.Logger) {
	exe := selfupdate.Exe(install)
	err := syscall.Exec(exe, append([]string{exe}, os.Args[1:]...), os.Environ())
	log.Error("restart failed", "exe", exe, "err", err)
	os.Exit(3)
}
