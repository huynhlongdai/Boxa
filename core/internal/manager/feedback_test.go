package manager

import (
	"testing"
	"unicode/utf8"

	"boxmes/core/internal/model"
)

func TestFeedbackMode(t *testing.T) {
	for in, want := range map[string]string{"": FeedbackModeAdmin, "admin": FeedbackModeAdmin, "weird": FeedbackModeAdmin, "ALL": FeedbackModeAll, "on": FeedbackModeAll, "off": FeedbackModeOff, "0": FeedbackModeOff} {
		m := &Manager{Cfg: Config{Feedback: in}}
		if got := m.FeedbackMode(); got != want {
			t.Errorf("%q: %s, want %s", in, got, want)
		}
	}
	key := &model.APIKey{ID: "key_x"}
	user := &Principal{Key: key, UserID: "usr_1"}
	plat := &Principal{Key: key, UserID: "usr_0", Platform: true}
	cases := []struct {
		mode       string
		user, plat bool
	}{{"", false, true}, {"all", true, true}, {"off", false, false}}
	for _, c := range cases {
		m := &Manager{Cfg: Config{Feedback: c.mode}}
		if m.FeedbackEnabled(user) != c.user || m.FeedbackEnabled(plat) != c.plat || m.FeedbackEnabled(nil) || m.FeedbackEnabled(&Principal{}) {
			t.Errorf("mode %q", c.mode)
		}
	}
}

func TestClipRunes(t *testing.T) {
	s := "Lỗi hiển thị"
	for n := 0; n <= len(s)+2; n++ {
		got := clipRunes(s, n)
		if len(got) > n || !utf8.ValidString(got) {
			t.Fatalf("n=%d got %q", n, got)
		}
	}
}

func TestSniffImage(t *testing.T) {
	if _, err := sniffImage([]byte("hello")); err == nil {
		t.Fatal("text accepted")
	}
	if mt, err := sniffImage([]byte("\xff\xd8\xff\xe0\x00\x10JFIF\x00")); err != nil || mt != "image/jpeg" {
		t.Fatal(mt, err)
	}
	if mt, err := sniffImage([]byte("RIFF\x00\x00\x00\x00WEBPVP8 ")); err != nil || mt != "image/webp" {
		t.Fatal(mt, err)
	}
}
