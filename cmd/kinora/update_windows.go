//go:build windows

package main

import (
	"log/slog"

	"github.com/ScotyLucas/kinora/internal/server"
)

// On Windows only the service updates itself (service_windows.go); a console run does not.
func startSelfUpdate(server.Config, *slog.Logger) {}

func finishSelfUpdate(server.Config, *slog.Logger) {}

func retryOnProbation(*slog.Logger) {}
