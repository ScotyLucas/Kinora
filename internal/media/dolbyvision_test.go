package media

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/ScotyLucas/kinora/internal/store"
)

func TestDecideDolbyVision(t *testing.T) {
	dv := item("mp4", "hevc", "eac3", 15_000_000)
	dv.HDR = "Dolby Vision"

	// No DV decoder, no HDR: tone mapped transcode, with a warning about profile 5 colours.
	d := Decide(dv, PlaybackRequest{Caps: apple}, nil, 0, true)
	if d.Mode != "transcode" || !d.ToneMap || d.DolbyVision || !strings.Contains(strings.Join(d.Reasons, "|"), "5-ös profil") {
		t.Fatalf("DV source, no DV client → tone-mapped transcode, got %+v", d)
	}

	// A DV decoder (Apple TV, recent iPhones): remuxed with the DV signalling kept, never direct,
	// even though the mp4 container and HEVC would allow it.
	caps := apple
	caps.DolbyVision = true
	d = Decide(dv, PlaybackRequest{Caps: caps}, nil, 0, true)
	if d.Mode != "remux" || !d.VideoCopy || !d.DolbyVision || !d.FMP4 || d.ToneMap {
		t.Fatalf("DV source on a DV client → DV remux, got %+v", d)
	}
	a := strings.Join(BuildHLSArgs(HLSSpec{Item: &store.Item{Path: "/x.mp4", VideoCodec: "hevc"}, Decision: d}, "/tmp/s"), " ")
	for _, want := range []string{"-c:v copy", "-tag:v dvh1 -strict unofficial", "-hls_segment_type fmp4"} {
		if !strings.Contains(a, want) {
			t.Fatalf("missing %q in %s", want, a)
		}
	}
	if strings.Contains(a, "hvc1") {
		t.Fatalf("DV remux must not use hvc1: %s", a)
	}

	// The DV capability is no HDR10 capability.
	hdr10 := item("mp4", "hevc", "eac3", 15_000_000)
	hdr10.HDR = "HDR10"
	if d := Decide(hdr10, PlaybackRequest{Caps: caps}, nil, 0, true); d.Mode != "transcode" || !d.ToneMap {
		t.Fatalf("HDR10 source on a DV-only client → tone-mapped transcode, got %+v", d)
	}

	// A client that reports HDR keeps direct play of DV files, as before.
	caps.HDR = true
	if d := Decide(dv, PlaybackRequest{Caps: caps}, nil, 0, true); d.Mode != "direct" {
		t.Fatalf("HDR+DV client → direct, got %+v", d)
	}

	// A forced transcode (quality menu) still tone maps.
	caps.HDR = false
	if d := Decide(dv, PlaybackRequest{Caps: caps, Force: "transcode"}, nil, 0, true); d.Mode != "transcode" || !d.ToneMap || d.DolbyVision {
		t.Fatalf("forced transcode of DV → tone mapped, got %+v", d)
	}
}

func TestToneMapFilters(t *testing.T) {
	tagged := strings.Join(ToneMapFilters(""), ",")
	if !strings.HasPrefix(tagged, "zscale=t=linear:p=bt709:npl=100,") || strings.Contains(tagged, "setparams") {
		t.Fatalf("tagged source uses its own tags: %s", tagged)
	}
	untagged := strings.Join(ToneMapFilters("smpte2084"), ",")
	if !strings.HasPrefix(untagged, "setparams=color_trc=smpte2084:color_primaries=bt2020:colorspace=bt2020nc,zscale=t=linear:p=bt709:npl=100,") {
		t.Fatalf("untagged source needs explicit input: %s", untagged)
	}
	enc := AllEncoders[len(AllEncoders)-1]
	if f := enc.Filter(EncodeOpts{ToneMap: true, ToneMapIn: "smpte2084"}); !strings.Contains(f, "setparams=color_trc=smpte2084") {
		t.Fatalf("encoder filter drops the input hint: %s", f)
	}
	sp := HLSSpec{Item: &store.Item{Path: "/x.mp4", VideoCodec: "hevc"}, Encoder: enc, ToneMapIn: "smpte2084",
		Decision: Decision{Mode: "transcode", ToneMap: true, Bitrate: 8_000_000, Width: 1920, AudioIdx: -1}}
	if a := strings.Join(BuildHLSArgs(sp, "/tmp/s"), " "); !strings.Contains(a, "setparams=color_trc=smpte2084") {
		t.Fatalf("HLS args drop the input hint: %s", a)
	}

	for transfer, want := range map[string]string{"smpte2084": "", "arib-std-b67": "", "": "smpte2084", "unknown": "smpte2084"} {
		if got := toneMapInputFor(transfer); got != want {
			t.Errorf("toneMapInputFor(%q)=%q want %q", transfer, got, want)
		}
	}
	if got := ToneMapInput(context.Background(), "/nonexistent", "HDR10"); got != "" {
		t.Fatalf("only Dolby Vision files are probed, got %q", got)
	}
}

// TestToneMapInputProfile5 probes a real Dolby Vision profile 5 file when KINORA_DV5_SAMPLE names one.
func TestErrorLinesSkipRepeat(t *testing.T) {
	out := "[Parsed_zscale_1 @ 0x1] code 3074: no path between colorspaces\n    Last message repeated 25 times\n" +
		"[vf#0:0 @ 0x2] Error while filtering: Generic error in an external library\n" +
		"[vost#0:0/hevc_vaapi @ 0x3] Could not open encoder before EOF\n"
	if got := errorSummary(out); !strings.HasPrefix(got, "[Parsed_zscale_1 @ 0x1] code 3074") {
		t.Fatalf("root cause lost: %s", got)
	}
}

func TestToneMapInputProfile5(t *testing.T) {
	p := os.Getenv("KINORA_DV5_SAMPLE")
	if p == "" {
		t.Skip("KINORA_DV5_SAMPLE not set")
	}
	if got := ToneMapInput(context.Background(), p, "Dolby Vision"); got != "smpte2084" {
		t.Fatalf("profile 5 sample: got %q", got)
	}
	if src, ok := ProbeSource(context.Background(), p); !ok || src.DVProfile != 5 {
		t.Fatalf("profile 5 sample: ProbeSource = %+v %v", src, ok)
	}
	// an HDR client without a DV decoder gets it tone mapped, the profile read from the file
	it := &store.Item{Path: p, Container: "mp4", VideoCodec: "hevc", HDR: "Dolby Vision"}
	if d := Decide(it, PlaybackRequest{Caps: Caps{Video: []string{"hevc"}, Containers: []string{"mp4"}, HDR: true}}, nil, 0, true); !d.ToneMap {
		t.Fatalf("profile 5 sample on HDR client: %+v", d)
	}
}

// TestInterlacedOddSizeTranscode encodes an interlaced source with an odd width through the real
// CPU filter chain: libx264 refuses odd sizes, and the probe has to see the field order.
func TestInterlacedOddSizeTranscode(t *testing.T) {
	if _, err := exec.LookPath(FFmpeg); err != nil {
		t.Skip("no ffmpeg")
	}
	dir := t.TempDir()
	src := filepath.Join(dir, "interlaced.mkv")
	if out, err := exec.Command(FFmpeg, "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=722x962:rate=25:duration=1",
		"-vf", "interlace,format=yuv444p,crop=721:479:0:0", "-c:v", "ffv1", src).CombinedOutput(); err != nil {
		t.Skipf("cannot make interlaced sample: %v %s", err, out)
	}
	info, ok := ProbeSource(context.Background(), src)
	if !ok || !info.Interlaced {
		t.Fatalf("ProbeSource = %+v %v", info, ok)
	}
	var x264 Encoder
	for _, e := range AllEncoders {
		if e.Name == "libx264" {
			x264 = e
		}
	}
	for _, w := range []int{0, 1280} {
		o := EncodeOpts{Width: w, Deinterlace: true, Bitrate: 1_000_000}
		args := append([]string{"-v", "error", "-i", src, "-vf", x264.Filter(o)}, x264.Args(o)...)
		args = append(args, "-f", "null", "-")
		if out, err := exec.Command(FFmpeg, args...).CombinedOutput(); err != nil {
			t.Fatalf("width %d: %v %s", w, err, out)
		}
	}
}

func TestDecideDolbyVisionProfiles(t *testing.T) {
	hdrTV := Caps{Video: []string{"h264", "hevc"}, Audio: []string{"aac", "eac3"}, Containers: []string{"mp4", "mkv"}, HDR: true}
	dvItem := func(profile int) *store.Item {
		it := item("mkv", "hevc", "eac3", 20_000_000)
		it.HDR, it.DVProfile = "Dolby Vision", profile
		return it
	}
	// profile 5 on an HDR TV without a DV decoder: purple/green unless tone mapped
	if d := Decide(dvItem(5), PlaybackRequest{Caps: hdrTV}, nil, 0, true); d.Mode != "transcode" || !d.ToneMap {
		t.Fatalf("DV5 on HDR-only client: %+v", d)
	}
	// profile 8 on the same TV: its HDR10 base layer plays as it is
	if d := Decide(dvItem(8), PlaybackRequest{Caps: hdrTV}, nil, 0, true); d.Mode != "direct" {
		t.Fatalf("DV8 on HDR client: %+v", d)
	}
	// profile 5 on a DV client with HDR: direct as before
	dvTV := hdrTV
	dvTV.DolbyVision = true
	if d := Decide(dvItem(5), PlaybackRequest{Caps: dvTV}, nil, 0, true); d.Mode != "direct" {
		t.Fatalf("DV5 on DV client: %+v", d)
	}
	// profile 7 on an Apple DV client: no DV decoder for it, the HDR10 base layer is tone mapped
	appleDV := Caps{Video: []string{"h264", "hevc"}, Audio: []string{"aac", "eac3"}, Containers: []string{"mp4", "mov"}, DolbyVision: true}
	if d := Decide(dvItem(7), PlaybackRequest{Caps: appleDV}, nil, 0, true); d.Mode != "transcode" || !d.ToneMap || d.DolbyVision {
		t.Fatalf("DV7 on Apple DV client: %+v", d)
	}
	// profile 7 on an HDR client with DV: base layer remuxed with hvc1, not dvh1
	if d := Decide(dvItem(7), PlaybackRequest{Caps: Caps{Video: []string{"hevc"}, Audio: []string{"eac3"}, Containers: []string{"mp4"}, HDR: true, DolbyVision: true}}, nil, 0, true); d.Mode != "remux" || d.DolbyVision {
		t.Fatalf("DV7 on HDR+DV client: %+v", d)
	}
	// profile 8 on an Apple DV client: remuxed as Dolby Vision
	if d := Decide(dvItem(8), PlaybackRequest{Caps: appleDV}, nil, 0, true); d.Mode != "remux" || !d.DolbyVision {
		t.Fatalf("DV8 on Apple DV client: %+v", d)
	}
}

func TestParseSourceInfo(t *testing.T) {
	src, ok := parseSourceInfo([]byte(`{"streams":[{"field_order":"tt","side_data_list":[{"dv_profile":5}]}]}`))
	if !ok || src.DVProfile != 5 || !src.Interlaced || src.Transfer != "" {
		t.Fatalf("DV5 interlaced: %+v %v", src, ok)
	}
	src, ok = parseSourceInfo([]byte(`{"streams":[{"color_transfer":"smpte2084","field_order":"progressive"}]}`))
	if !ok || src.DVProfile != 0 || src.Interlaced || src.Transfer != "smpte2084" {
		t.Fatalf("HDR10 progressive: %+v %v", src, ok)
	}
	if _, ok := parseSourceInfo([]byte(`{"streams":[]}`)); ok {
		t.Fatal("no video stream must not be ok")
	}
}

func TestFilterDeinterlaceAndEvenSize(t *testing.T) {
	f := AllEncoders[0].Filter(EncodeOpts{Width: 1280, Deinterlace: true})
	if !strings.HasPrefix(f, "bwdif=mode=send_frame:deint=interlaced,") || !strings.Contains(f, "scale=w='trunc(min(1280,iw)/2)*2':h=-2") {
		t.Fatalf("filter = %q", f)
	}
	if f := AllEncoders[0].Filter(EncodeOpts{}); !strings.Contains(f, "scale=w='trunc(iw/2)*2':h='trunc(ih/2)*2'") {
		t.Fatalf("filter without width = %q", f)
	}
}

func TestToneMapSessionArgs(t *testing.T) {
	var vaapi Encoder
	for _, e := range AllEncoders {
		if e.Name == "h264_vaapi" {
			vaapi = e
		}
	}
	it := &store.Item{Path: "/m/x.mkv", VideoCodec: "hevc", HDR: "Dolby Vision", DVProfile: 5}
	sp := HLSSpec{Item: it, Encoder: vaapi, ToneMapIn: "smpte2084", HWDecode: downloadDecode["vaapi"],
		Decision: Decision{Mode: "transcode", ToneMap: true, Width: 1920, Bitrate: 8_000_000, AudioIdx: -1}}
	a := strings.Join(BuildHLSArgs(sp, t.TempDir()), " ")
	// decoded on the GPU into system memory, before the input
	if i, j := strings.Index(a, "-hwaccel vaapi -hwaccel_device va"), strings.Index(a, "-i /m/x.mkv"); i < 0 || i > j || strings.Contains(a, "-hwaccel_output_format") {
		t.Fatalf("hw decode args: %s", a)
	}
	// downscale before the tone mapping
	if i, j := strings.Index(a, "scale=w="), strings.Index(a, "zscale=t=linear"); i < 0 || j < 0 || i > j {
		t.Fatalf("scale must come before tone mapping: %s", a)
	}
}

func TestToneMapGPUScaleArgs(t *testing.T) {
	var vaapi Encoder
	for _, e := range AllEncoders {
		if e.Name == "h264_vaapi" {
			vaapi = e
		}
	}
	pl := gpuPipelines()
	var va gpuPipeline
	for _, p := range pl {
		if p.Name == "vaapi" {
			va = p
		}
	}
	tg := &GPUDecode{Name: "vaapi", Pre: va.pre("hevc"), scale: va.scale, down: va.down}
	it := &store.Item{Path: "/m/x.mkv", VideoCodec: "hevc", HDR: "Dolby Vision", DVProfile: 5}
	sp := HLSSpec{Item: it, Encoder: vaapi, ToneMapIn: "smpte2084", ToneMapGPU: tg, HWDecode: downloadDecode["vaapi"],
		Decision: Decision{Mode: "transcode", ToneMap: true, Width: 1920, Bitrate: 8_000_000, AudioIdx: -1}}
	a := strings.Join(BuildHLSArgs(sp, t.TempDir()), " ")
	want := "scale_vaapi=w='trunc(min(1920,iw)/2)*2':h='trunc(ow/a/2)*2':format=p010,hwdownload,format=p010le,setparams="
	if i, j := strings.Index(a, "-readrate 1.15 -readrate_initial_burst 30"), strings.Index(a, "-i /m/x.mkv"); i < 0 || i > j {
		t.Fatalf("tone-mapped sessions are throttled after a burst: %s", a)
	}
	if !strings.Contains(a, want) || !strings.Contains(a, "-hwaccel_output_format vaapi") {
		t.Fatalf("gpu scale args: %s", a)
	}
	if strings.Contains(a, "scale=w=") || strings.Count(a, "-init_hw_device") != 1 {
		t.Fatalf("no cpu scale and one device init expected: %s", a)
	}
	if !strings.HasSuffix(strings.Split(strings.Split(a, " -vf ")[1], " ")[0], "format=nv12,hwupload") {
		t.Fatalf("frames go back up for the encoder: %s", a)
	}
	// burn-in needs the full-size frames: no GPU scaling
	sub := 0
	sp.Decision.BurnSubIdx = &sub
	if a := strings.Join(BuildHLSArgs(sp, t.TempDir()), " "); strings.Contains(a, "scale_vaapi") {
		t.Fatalf("burn-in must not scale on the GPU: %s", a)
	}
}

// TestToneMapGPUScaleRun runs a tone-mapped session through the platform's GPU pipeline with a real
// ffmpeg that has zscale (KINORA_TONEMAP_FFMPEG) on a Dolby Vision 5 sample (KINORA_DV5_SAMPLE).
func TestToneMapGPUScaleRun(t *testing.T) {
	ff, sample := os.Getenv("KINORA_TONEMAP_FFMPEG"), os.Getenv("KINORA_DV5_SAMPLE")
	if ff == "" || sample == "" {
		t.Skip("KINORA_TONEMAP_FFMPEG / KINORA_DV5_SAMPLE not set")
	}
	var pl gpuPipeline
	for _, p := range gpuPipelines() {
		if p.GOOS == runtime.GOOS && p.down != nil {
			pl = p
		}
	}
	if pl.down == nil {
		t.Skip("no GPU pipeline for this OS")
	}
	enc := AllEncoders[len(AllEncoders)-1] // libx264: frames from system memory
	for _, e := range AllEncoders {
		if e.Name == "libx264" {
			enc = e
		}
	}
	it := &store.Item{Path: sample, VideoCodec: "hevc", HDR: "Dolby Vision", DVProfile: 5}
	sp := HLSSpec{Item: it, Encoder: enc, ToneMapIn: "smpte2084", ToneMapGPU: &GPUDecode{Name: pl.Name, Pre: pl.pre("hevc"), scale: pl.scale, down: pl.down},
		Decision: Decision{Mode: "transcode", ToneMap: true, Width: 1920, Bitrate: 8_000_000, AudioIdx: -1}}
	dir := t.TempDir()
	args := BuildHLSArgs(sp, dir)
	for i, a := range args {
		if a == "-i" {
			args = append(append(append([]string{}, args[:i]...), "-t", "8"), args[i:]...)
			break
		}
	}
	if out, err := exec.Command(ff, args...).CombinedOutput(); err != nil {
		t.Fatalf("%v %s\n%s", err, out, strings.Join(args, " "))
	}
	segs, _ := filepath.Glob(filepath.Join(dir, "seg*"))
	if len(segs) < 2 {
		t.Fatalf("segments: %v", segs)
	}
}
