package hostmon

import (
	"testing"
	"time"
)

func TestParsers(t *testing.T) {
	busy, total, ok := parseStat("cpu  100 0 50 800 50 0 0 0 10 0\ncpu0 1 2 3 4\n")
	if !ok || busy != 150 || total != 1000 {
		t.Fatalf("stat: %d %d %v", busy, total, ok)
	}
	if _, _, ok := parseStat("nonsense"); ok {
		t.Fatal("nonsense parsed as /proc/stat")
	}
	m := parseMeminfo("MemTotal: 1000 kB\nMemFree: 1 kB\nMemAvailable: 600 kB\n")
	if m == nil || m.Total != 1000*1024 || m.Used != 400*1024 {
		t.Fatalf("meminfo: %+v", m)
	}
	if parseMeminfo("") != nil {
		t.Fatal("empty meminfo gave a value")
	}
	ds := parseDiskstats("   8  0 sda 1 2 3 4 5 6 7 8 9 4321 11\n 259 0 nvme0n1 1 2 3 4 5 6 7 8 9 77 11\n")
	if ds["sda"] != 4321 || ds["259:0"] != 77 {
		t.Fatalf("diskstats: %v", ds)
	}
	only := parseRoute("Iface\tDestination\tGateway\neth0\t00000000\t0101A8C0\ndocker0\t000011AC\t00000000\n")
	dev := "Inter-| Receive | Transmit\n lo: 9 0 0 0 0 0 0 0 9 0\n eth0: 10 0 0 0 0 0 0 0 20 0\n docker0: 5 0 0 0 0 0 0 0 5 0\n"
	if out, in, ok := parseNetDev(dev, only); !ok || out != 20 || in != 10 {
		t.Fatalf("net: %d %d %v", out, in, ok)
	}
	if out, _, _ := parseNetDev(dev, nil); out != 25 {
		t.Fatalf("net without a default route: %d", out)
	}
	ms := parseMountinfo("1 0 0:50 / / rw - overlay overlay rw\n2 1 8:1 /x /media rw shared:1 - ext4 /dev/sda1 rw\n3 1 0:41 / /media/my\\040films rw - btrfs /dev/md2 rw\n")
	if m, ok := mountOf(ms, "/media/tv"); !ok || m.dev != "8:1" {
		t.Fatalf("mount: %+v", m)
	}
	if m, _ := mountOf(ms, "/media/my films/a"); m.source != "/dev/md2" {
		t.Fatalf("mount with a space: %+v", m)
	}
	if m, _ := mountOf(ms, "/mediax"); m.source != "overlay" {
		t.Fatalf("a name that only starts the same: %+v", m)
	}
	if g := parseNvidia("12, 40\n41, 52\n"); g == nil || g.Percent != 41 || *g.TempC != 52 {
		t.Fatalf("nvidia: %+v", g)
	}
	if parseNvidia("N/A") != nil {
		t.Fatal("nvidia: N/A gave a value")
	}
}

func TestSample(t *testing.T) {
	folders := []Folder{{Role: "temp", Path: "/cache"}, {Role: "data", Path: "/config"}, {Role: "library", Name: "Filmek", Path: "/media"}, {Role: "library", Name: "Sorozatok", Path: "/media/tv"}, {Role: "library", Name: "Lecsatolt", Path: "/gone"}}
	m := New(func() []Folder { return folders })
	at := time.Now().Truncate(BucketLen).Add(time.Second)
	next := counters{at: at, cpuBusy: 100, cpuTotal: 1000, netOut: 1000, netIn: 0, hasNet: true, diskMs: map[string]uint64{"ssd": 1000, "hdd": 0}}
	m.read = func() counters { return next }
	m.device = func(p string) string {
		if p == "/cache" || p == "/config" {
			return "ssd"
		}
		return "hdd"
	}
	m.statPath = func(p string) (space, bool) {
		switch p {
		case "/cache", "/config":
			return space{id: "a", free: 10, total: 100}, true
		case "/gone":
			return space{}, false
		}
		return space{id: "b", free: 50, total: 200}, true
	}
	m.Sample()
	if s := m.Snapshot(); s.CPU != nil || s.Net != nil {
		t.Fatalf("one reading has no speed yet: %+v", s)
	}
	next = counters{at: at.Add(5 * time.Second), cpuBusy: 150, cpuTotal: 1200, netOut: 6000, netIn: 500, hasNet: true, diskMs: map[string]uint64{"ssd": 5900, "hdd": 0}}
	m.Sample()
	s := m.Snapshot()
	if s.CPU == nil || s.CPU.Percent != 25 || s.Net == nil || s.Net.Out != 1000 {
		t.Fatalf("cpu %+v net %+v", s.CPU, s.Net)
	}
	if len(s.Disks) != 2 {
		t.Fatalf("folders on one file system are one disk: %+v", s.Disks)
	}
	if d := s.Disks[0]; d.Role != "temp" || len(d.Roles) != 2 || d.Busy == nil || *d.Busy != 98 {
		t.Fatalf("temp disk: %+v", d)
	}
	if d := s.Disks[1]; len(d.Names) != 2 || d.Free != 50 {
		t.Fatalf("library disk: %+v", d)
	}
	if b, ok := m.TempBusy(); !ok || b != 98 {
		t.Fatalf("temp busy %v %v", b, ok)
	}
	if len(s.History) != Buckets || s.History[Buckets-1].Busy == nil || s.History[0].Busy != nil {
		t.Fatalf("history: %+v", s.History)
	}
}

func TestHistoryKeepsAnHour(t *testing.T) {
	m := New(func() []Folder { return nil })
	now := time.Now()
	for i := 20; i >= 0; i-- {
		m.remember(now.Add(-time.Duration(i)*BucketLen), float64(i))
	}
	h := m.history(now)
	if len(m.buckets) != Buckets || *h[Buckets-1].Busy != 0 || *h[0].Busy != 11 {
		t.Fatalf("%d buckets, %+v", len(m.buckets), h)
	}
}

func TestHungShare(t *testing.T) {
	m := New(func() []Folder { return []Folder{{Role: "library", Path: "/nfs"}} })
	hold := make(chan struct{})
	calls := make(chan string, 10)
	m.statPath = func(p string) (space, bool) { calls <- p; <-hold; return space{}, false }
	start := time.Now()
	m.Sample()
	m.Sample()
	if time.Since(start) > 3*time.Second {
		t.Fatal("a hung share held the sampler")
	}
	if len(calls) != 1 {
		t.Fatalf("a hung path was asked %d times", len(calls))
	}
	close(hold)
}

// The real readers must not fail on the machine that runs the tests, whatever it is.
func TestRealSample(t *testing.T) {
	m := New(func() []Folder { return []Folder{{Role: "temp", Path: t.TempDir()}} })
	m.Sample()
	s := m.Snapshot()
	if len(s.Disks) != 1 || s.Disks[0].Total == 0 {
		t.Fatalf("free space: %+v", s.Disks)
	}
}
