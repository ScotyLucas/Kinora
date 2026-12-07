package jfcompat

import (
	"encoding/json"
	"testing"
)

func TestCapsDolbyVision(t *testing.T) {
	prof := func(ranges string) json.RawMessage {
		return json.RawMessage(`{"DirectPlayProfiles":[{"Type":"Video","Container":"mp4","VideoCodec":"hevc","AudioCodec":"aac"}],
			"CodecProfiles":[{"Type":"Video","Codec":"hevc","Conditions":[{"Property":"VideoRangeType","Value":"` + ranges + `"}]}]}`)
	}
	for _, tc := range []struct {
		ranges  string
		hdr, dv bool
	}{
		{"SDR", false, false},
		{"SDR|HDR10|HLG", true, false},
		{"SDR|HDR10|DOVIWithHDR10|DOVIWithHLG", true, false}, // base layer fallbacks only
		{"SDR|HDR10|DOVI|DOVIWithHDR10", true, true},
	} {
		c := capsFrom(prof(tc.ranges))
		if c.HDR != tc.hdr || c.DolbyVision != tc.dv {
			t.Errorf("%s: hdr=%v dv=%v, want %v %v", tc.ranges, c.HDR, c.DolbyVision, tc.hdr, tc.dv)
		}
	}
}
