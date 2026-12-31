// Package hostmon samples the machine Kinora runs on: processor, memory, graphics card, network,
// disk load and free space. The admin's playback page shows it.
//
// Jellyfin problem it addresses: when a film stalls, nothing in the server says whether the
// processor, the network or a busy disk is behind it. Everything here is best effort: a value the
// system does not give (most of them outside Linux, a graphics card seen from a container) is left
// out of the snapshot instead of being shown as zero.
package hostmon

import (
	"context"
	"runtime"
	"sort"
	"sync"
	"time"
)

// Every is the time between two samples.
const Every = 5 * time.Second

// The temp disk's history: one value for each five minutes of the last hour.
const (
	BucketLen = 5 * time.Minute
	Buckets   = 12
)

// Folder is a place Kinora reads or writes: the temp files, the database, a library folder.
type Folder struct {
	Role string // "temp", "data" or "library"
	Name string // the library's name, "" for the others
	Path string
}

// CPU is the processor load since the previous sample.
type CPU struct {
	Percent float64  `json:"percent"`
	Cores   int      `json:"cores"`
	TempC   *float64 `json:"temp_c,omitempty"`
}

// Memory is in bytes. Used leaves out the file cache, which the system gives back when needed.
type Memory struct {
	Used  uint64 `json:"used"`
	Total uint64 `json:"total"`
}

// GPU is the graphics card load, where the driver tells it.
type GPU struct {
	Percent float64  `json:"percent"`
	TempC   *float64 `json:"temp_c,omitempty"`
}

// Net is the traffic of the network interface that leads out, in bytes per second.
type Net struct {
	Out float64 `json:"out"`
	In  float64 `json:"in"`
}

// Disk is one file system with everything Kinora keeps on it.
type Disk struct {
	Role  string   `json:"role"` // the most telling role on it: temp, library, data
	Roles []string `json:"roles"`
	Names []string `json:"names,omitempty"`
	Path  string   `json:"path"`
	Free  uint64   `json:"free"`
	Total uint64   `json:"total"`
	Busy  *float64 `json:"busy,omitempty"` // percent of the time the drive had work to do
}

// Point is one bucket of the temp disk's history. Busy is nil when nothing was measured in it.
type Point struct {
	At   int64    `json:"at"`
	Busy *float64 `json:"busy"`
}

// Snapshot is the latest state. Missing parts are nil.
type Snapshot struct {
	At      int64   `json:"at"`
	CPU     *CPU    `json:"cpu,omitempty"`
	Memory  *Memory `json:"memory,omitempty"`
	GPU     *GPU    `json:"gpu,omitempty"`
	Net     *Net    `json:"net,omitempty"`
	Disks   []Disk  `json:"disks"`
	History []Point `json:"temp_history,omitempty"`
}

// counters are the raw, ever growing numbers of one reading.
type counters struct {
	at       time.Time
	cpuBusy  uint64
	cpuTotal uint64
	netOut   uint64
	netIn    uint64
	hasNet   bool
	diskMs   map[string]uint64 // device → milliseconds spent working
}

type space struct {
	id          string // file system
	free, total uint64
}

type bucket struct {
	start time.Time
	sum   float64
	n     int
}

// Monitor samples in the background and hands out the latest snapshot.
type Monitor struct {
	folders func() []Folder

	mu      sync.Mutex
	snap    Snapshot
	prev    counters
	buckets []bucket
	spaces  map[string]space
	asking  map[string]bool // paths whose statfs has not answered (a hung network share)
	spaceAt time.Time
	used    time.Time // when somebody last looked

	// replaced by tests
	read     func() counters
	statPath func(string) (space, bool)
	device   func(string) string
}

// New makes a monitor; folders is asked again for every sample, so new libraries show up by themselves.
func New(folders func() []Folder) *Monitor {
	return &Monitor{folders: folders, spaces: map[string]space{}, asking: map[string]bool{},
		read: readCounters, statPath: statSpace, device: deviceOf, snap: Snapshot{Disks: []Disk{}}}
}

// Run samples until ctx ends.
func (m *Monitor) Run(ctx context.Context) {
	m.Sample()
	t := time.NewTicker(Every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			m.Sample()
		}
	}
}

// Snapshot returns the latest sample.
func (m *Monitor) Snapshot() Snapshot {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.used = time.Now()
	s := m.snap
	s.Disks = append([]Disk{}, s.Disks...)
	s.History = m.history(time.Now())
	return s
}

// TempBusy is the temp disk's load in the latest sample.
func (m *Monitor) TempBusy() (float64, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, d := range m.snap.Disks {
		if hasRole(d, "temp") && d.Busy != nil {
			return *d.Busy, true
		}
	}
	return 0, false
}

func hasRole(d Disk, role string) bool {
	for _, r := range d.Roles {
		if r == role {
			return true
		}
	}
	return false
}

// Sample takes one reading.
func (m *Monitor) Sample() {
	folders := m.folders()
	c := m.read()
	m.refreshSpaces(folders, c.at)
	mem := readMemory()
	m.mu.Lock()
	watched := time.Since(m.used) < time.Minute
	p := m.prev
	m.mu.Unlock()
	var gpu *GPU
	if watched { // may start a program (nvidia-smi), so only while the page is open
		gpu = readGPU()
	}

	snap := Snapshot{At: c.at.Unix(), Memory: mem, GPU: gpu}
	secs := c.at.Sub(p.at).Seconds()
	fresh := !p.at.IsZero() && secs > 0
	if fresh && c.cpuTotal > p.cpuTotal && c.cpuBusy >= p.cpuBusy {
		snap.CPU = &CPU{Percent: pct(float64(c.cpuBusy-p.cpuBusy) / float64(c.cpuTotal-p.cpuTotal) * 100), Cores: runtime.NumCPU(), TempC: readCPUTemp()}
	}
	if fresh && c.hasNet && p.hasNet && c.netOut >= p.netOut && c.netIn >= p.netIn {
		snap.Net = &Net{Out: float64(c.netOut-p.netOut) / secs, In: float64(c.netIn-p.netIn) / secs}
	}
	busy := func(path string) *float64 {
		dev := m.device(path)
		now, ok1 := c.diskMs[dev]
		was, ok2 := p.diskMs[dev]
		if dev == "" || !fresh || !ok1 || !ok2 || now < was {
			return nil
		}
		v := pct(float64(now-was) / (secs * 1000) * 100)
		return &v
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	snap.Disks = m.disks(folders, busy)
	m.prev, m.snap = c, snap
	for _, d := range snap.Disks {
		if hasRole(d, "temp") && d.Busy != nil {
			m.remember(c.at, *d.Busy)
		}
	}
}

func pct(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 100 {
		return 100
	}
	return v
}

// disks groups the folders by file system: two libraries on one drive are one row.
func (m *Monitor) disks(folders []Folder, busy func(string) *float64) []Disk {
	out := []Disk{}
	at := map[string]int{}
	for _, f := range folders {
		sp, ok := m.spaces[f.Path]
		if !ok || sp.total == 0 {
			continue
		}
		i, seen := at[sp.id]
		if !seen {
			i = len(out)
			at[sp.id] = i
			out = append(out, Disk{Role: f.Role, Path: f.Path, Free: sp.free, Total: sp.total, Busy: busy(f.Path)})
		}
		d := &out[i]
		if !hasRole(*d, f.Role) {
			d.Roles = append(d.Roles, f.Role)
		}
		if f.Name != "" && !contains(d.Names, f.Name) {
			d.Names = append(d.Names, f.Name)
		}
	}
	sort.SliceStable(out, func(a, b int) bool { return roleOrder[out[a].Role] < roleOrder[out[b].Role] })
	return out
}

var roleOrder = map[string]int{"temp": 0, "library": 1, "data": 2}

func contains(l []string, v string) bool {
	for _, x := range l {
		if x == v {
			return true
		}
	}
	return false
}

// refreshSpaces asks for the free space twice a minute. A network share that went away can hold the call for
// minutes, so each path has its own goroutine and is not asked again until it answers.
func (m *Monitor) refreshSpaces(folders []Folder, now time.Time) {
	m.mu.Lock()
	due := now.Sub(m.spaceAt) >= 30*time.Second
	if due {
		m.spaceAt = now
	}
	var ask []string
	for _, f := range folders {
		_, known := m.spaces[f.Path]
		if (due || !known) && !m.asking[f.Path] && f.Path != "" {
			m.asking[f.Path] = true
			ask = append(ask, f.Path)
		}
	}
	m.mu.Unlock()
	if len(ask) == 0 {
		return
	}
	var wg sync.WaitGroup
	for _, p := range ask {
		wg.Add(1)
		go func(p string) {
			defer wg.Done()
			sp, ok := m.statPath(p)
			m.mu.Lock()
			defer m.mu.Unlock()
			delete(m.asking, p)
			if ok {
				m.spaces[p] = sp
			} else {
				delete(m.spaces, p)
			}
		}(p)
	}
	done := make(chan struct{})
	go func() { wg.Wait(); close(done) }()
	select {
	case <-done:
	case <-time.After(time.Second):
	}
}

// remember adds a temp disk value to its five-minute bucket.
func (m *Monitor) remember(at time.Time, v float64) {
	start := at.Truncate(BucketLen)
	if n := len(m.buckets); n == 0 || !m.buckets[n-1].start.Equal(start) {
		m.buckets = append(m.buckets, bucket{start: start})
		if len(m.buckets) > Buckets {
			m.buckets = m.buckets[len(m.buckets)-Buckets:]
		}
	}
	b := &m.buckets[len(m.buckets)-1]
	b.sum += v
	b.n++
}

// history is the last hour, oldest first; buckets without a measurement have no value.
func (m *Monitor) history(now time.Time) []Point {
	if len(m.buckets) == 0 {
		return nil
	}
	last := now.Truncate(BucketLen)
	out := make([]Point, 0, Buckets)
	for i := Buckets - 1; i >= 0; i-- {
		at := last.Add(-time.Duration(i) * BucketLen)
		p := Point{At: at.Unix()}
		for _, b := range m.buckets {
			if b.start.Equal(at) && b.n > 0 {
				v := b.sum / float64(b.n)
				p.Busy = &v
			}
		}
		out = append(out, p)
	}
	return out
}
