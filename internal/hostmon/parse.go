package hostmon

import (
	"path"
	"strconv"
	"strings"
)

// The parsers of the Linux /proc files. They take the text, so they are tested on every system.

// parseStat reads the first line of /proc/stat: busy and total ticks of all cores.
func parseStat(s string) (busy, total uint64, ok bool) {
	line, _, _ := strings.Cut(s, "\n")
	f := strings.Fields(line)
	if len(f) < 5 || f[0] != "cpu" {
		return 0, 0, false
	}
	var idle uint64
	for i, v := range f[1:] {
		if i >= 8 { // guest time is already inside user time
			break
		}
		n, err := strconv.ParseUint(v, 10, 64)
		if err != nil {
			return 0, 0, false
		}
		total += n
		if i == 3 || i == 4 { // idle, iowait
			idle += n
		}
	}
	return total - idle, total, true
}

// parseMeminfo reads /proc/meminfo.
func parseMeminfo(s string) *Memory {
	kb := map[string]uint64{}
	for _, l := range strings.Split(s, "\n") {
		k, v, found := strings.Cut(l, ":")
		if !found {
			continue
		}
		if f := strings.Fields(v); len(f) > 0 {
			kb[k], _ = strconv.ParseUint(f[0], 10, 64)
		}
	}
	total, avail := kb["MemTotal"], kb["MemAvailable"]
	if total == 0 || avail == 0 || avail > total {
		return nil
	}
	return &Memory{Used: (total - avail) * 1024, Total: total * 1024}
}

// parseDiskstats reads /proc/diskstats: device name and "major:minor" → milliseconds with work in progress.
func parseDiskstats(s string) map[string]uint64 {
	out := map[string]uint64{}
	for _, l := range strings.Split(s, "\n") {
		f := strings.Fields(l)
		if len(f) < 13 {
			continue
		}
		if ms, err := strconv.ParseUint(f[12], 10, 64); err == nil {
			out[f[2]] = ms
			out[f[0]+":"+f[1]] = ms
		}
	}
	return out
}

// parseRoute returns the interfaces of the default route from /proc/net/route.
func parseRoute(s string) map[string]bool {
	out := map[string]bool{}
	for _, l := range strings.Split(s, "\n") {
		if f := strings.Fields(l); len(f) > 2 && f[1] == "00000000" {
			out[f[0]] = true
		}
	}
	return out
}

// parseNetDev sums /proc/net/dev over the given interfaces, or over all but loopback when none is given.
func parseNetDev(s string, only map[string]bool) (out, in uint64, ok bool) {
	for _, l := range strings.Split(s, "\n") {
		name, rest, found := strings.Cut(l, ":")
		name = strings.TrimSpace(name)
		if !found || name == "lo" || (len(only) > 0 && !only[name]) {
			continue
		}
		f := strings.Fields(rest)
		if len(f) < 9 {
			continue
		}
		rx, err1 := strconv.ParseUint(f[0], 10, 64)
		tx, err2 := strconv.ParseUint(f[8], 10, 64)
		if err1 == nil && err2 == nil {
			in, out, ok = in+rx, out+tx, true
		}
	}
	return out, in, ok
}

type mount struct{ point, dev, source string }

// parseMountinfo reads /proc/self/mountinfo.
func parseMountinfo(s string) []mount {
	var out []mount
	for _, l := range strings.Split(s, "\n") {
		left, right, found := strings.Cut(l, " - ")
		lf, rf := strings.Fields(left), strings.Fields(right)
		if !found || len(lf) < 5 || len(rf) < 2 {
			continue
		}
		out = append(out, mount{point: strings.ReplaceAll(lf[4], `\040`, " "), dev: lf[2], source: rf[1]})
	}
	return out
}

// mountOf is the mount a path lives on: the longest mount point above it, the later one of two equal.
func mountOf(ms []mount, p string) (mount, bool) {
	var best mount
	found := false
	p = path.Clean(p)
	for _, m := range ms {
		if m.point == p || m.point == "/" || strings.HasPrefix(p, m.point+"/") {
			if !found || len(m.point) >= len(best.point) {
				best, found = m, true
			}
		}
	}
	return best, found
}

// parseNvidia reads "41, 52" (percent, °C) of nvidia-smi; of several cards the busiest counts.
func parseNvidia(s string) *GPU {
	var out *GPU
	for _, l := range strings.Split(strings.TrimSpace(s), "\n") {
		a, b, _ := strings.Cut(l, ",")
		p, err := strconv.ParseFloat(strings.TrimSpace(a), 64)
		if err != nil || (out != nil && out.Percent >= p) {
			continue
		}
		out = &GPU{Percent: pct(p)}
		if t, err := strconv.ParseFloat(strings.TrimSpace(b), 64); err == nil {
			out.TempC = &t
		}
	}
	return out
}
