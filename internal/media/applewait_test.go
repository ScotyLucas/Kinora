package media

import (
	"context"
	"testing"
	"time"
)

const avPlayerUA = "AppleCoreMedia/1.0.0.23K54 (Apple TV; U; CPU OS 27_2 like Mac OS X; hu_hu)"

// A copy session's playlist request from AVPlayer waits for ffmpeg; others do not.
func TestAwaitForApple(t *testing.T) {
	waits := func(s *Session, ua string) bool {
		ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
		defer cancel()
		start := time.Now()
		s.AwaitForApple(ctx, ua)
		return time.Since(start) >= 40*time.Millisecond
	}
	running := func(enc string) *Session { return &Session{Encoder: enc, done: make(chan struct{})} }

	if !waits(running("copy"), avPlayerUA) {
		t.Error("AVPlayer did not wait for a running remux")
	}
	if waits(running("copy"), "Mozilla/5.0 (Macintosh) Chrome/131.0") {
		t.Error("a browser waited for a running remux")
	}
	if waits(running("libx264"), avPlayerUA) {
		t.Error("AVPlayer waited for a transcode")
	}

	s := running("copy")
	go func() { time.Sleep(10 * time.Millisecond); close(s.done) }()
	start := time.Now()
	s.AwaitForApple(context.Background(), avPlayerUA)
	if d := time.Since(start); d > time.Second {
		t.Errorf("AVPlayer kept waiting after ffmpeg finished: %v", d)
	}
}
