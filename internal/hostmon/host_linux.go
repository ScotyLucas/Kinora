package hostmon

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

func text(p string) string {
	b, _ := os.ReadFile(p)
	return strings.TrimSpace(string(b))
}

func readCounters() counters {
	c := counters{at: time.Now(), diskMs: parseDiskstats(text("/proc/diskstats"))}
	c.cpuBusy, c.cpuTotal, _ = parseStat(text("/proc/stat"))
	c.netOut, c.netIn, c.hasNet = parseNetDev(text("/proc/net/dev"), parseRoute(text("/proc/net/route")))
	return c
}

func readMemory() *Memory { return parseMeminfo(text("/proc/meminfo")) }

// readCPUTemp asks the sensor of the processor package (Intel, AMD, ARM boards).
func readCPUTemp() *float64 {
	dirs, _ := filepath.Glob("/sys/class/hwmon/hwmon*")
	for _, d := range dirs {
		switch text(filepath.Join(d, "name")) {
		case "coretemp", "k10temp", "zenpower", "cpu_thermal":
			if n, err := strconv.ParseFloat(text(filepath.Join(d, "temp1_input")), 64); err == nil && n > 0 {
				n /= 1000
				return &n
			}
		}
	}
	return nil
}

// readGPU: AMD cards tell their load in /sys, NVIDIA through nvidia-smi. Intel's needs rights a
// container does not have, so there is no value for it.
func readGPU() *GPU {
	cards, _ := filepath.Glob("/sys/class/drm/card*/device/gpu_busy_percent")
	for _, f := range cards {
		if n, err := strconv.ParseFloat(text(f), 64); err == nil {
			return &GPU{Percent: pct(n)}
		}
	}
	bin, err := exec.LookPath("nvidia-smi")
	if err != nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, bin, "--query-gpu=utilization.gpu,temperature.gpu", "--format=csv,noheader,nounits").Output()
	if err != nil {
		return nil
	}
	return parseNvidia(string(out))
}

// deviceOf finds the /proc/diskstats entry behind a path. Btrfs and other file systems with a made-up
// device number are found through the mount's source; a network share has no drive here ("").
func deviceOf(p string) string {
	m, ok := mountOf(parseMountinfo(text("/proc/self/mountinfo")), p)
	if !ok {
		return ""
	}
	if !strings.HasPrefix(m.dev, "0:") {
		return m.dev
	}
	if !strings.HasPrefix(m.source, "/dev/") {
		return ""
	}
	name := filepath.Base(m.source)
	names, _ := filepath.Glob("/sys/block/dm-*/dm/name")
	for _, f := range names {
		if text(f) == name {
			return filepath.Base(filepath.Dir(filepath.Dir(f)))
		}
	}
	return name
}
