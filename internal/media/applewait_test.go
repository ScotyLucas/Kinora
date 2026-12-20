package media

import (
	"context"
	"testing"
	"time"
)

const (
	appleTVUA = "AppleCoreMedia/1.0.0.23K54 (Apple TV; U; CPU OS 27_2 like Mac OS X; hu_hu)"
	macUA     = "AppleCoreMedia/1.0.0.25C56 (Macintosh; U; Intel Mac OS X 27_2; hu_hu)"
	iPhoneUA  = "AppleCoreMedia/1.0.0.24C71 (iPhone; U; CPU OS 27_2 like Mac OS X; hu_hu)"
)

// A copy session's playlist request from AVPlayer on Apple TV waits for ffmpeg; others do not.
func TestAwaitForAppleTV(t *testing.T) {
	waits := func(s *Session, ua string) bool {
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		start := time.Now()
		s.AwaitForAppleTV(ctx, ua)
		return time.Since(start) >= 40*time.Millisecond
	}
	running := func(enc string) *Session { return &Session{Encoder: enc, done: make(chan struct{})} }

	if !waits(running("copy"), appleTVUA) {
		t.Error("Apple TV did not wait for a running remux")
	}
	// The Mac and iPhone start at once with the growing playlist, like the browser.
	for _, ua := range []string{macUA, iPhoneUA, "Mozilla/5.0 (Macintosh) Chrome/131.0"} {
		if waits(running("copy"), ua) {
			t.Errorf("%q waited for a running remux", ua)
		}
	}
	if waits(running("libx264"), appleTVUA) {
		t.Error("Apple TV waited for a transcode")
	}

	s := running("copy")
	go func() { time.Sleep(10 * time.Millisecond); close(s.done) }()
	start := time.Now()
	s.AwaitForAppleTV(context.Background(), appleTVUA)
	if d := time.Since(start); d > time.Second {
		t.Errorf("Apple TV kept waiting after ffmpeg finished: %v", d)
	}
}
