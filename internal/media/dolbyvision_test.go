package media

import (
	"context"
	"os"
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
	if !strings.HasPrefix(tagged, "zscale=t=linear:npl=100,") || strings.Contains(tagged, "setparams") {
		t.Fatalf("tagged source uses its own tags: %s", tagged)
	}
	untagged := strings.Join(ToneMapFilters("smpte2084"), ",")
	if !strings.HasPrefix(untagged, "setparams=color_trc=smpte2084:color_primaries=bt2020:colorspace=bt2020nc,zscale=t=linear:npl=100,") {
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
}
