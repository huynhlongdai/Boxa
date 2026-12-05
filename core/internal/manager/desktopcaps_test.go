package manager

import (
	"strings"
	"testing"

	"boxmes/core/internal/i18n"
	"boxmes/core/internal/model"
)

func TestDesktopFromProbe(t *testing.T) {
	cases := []struct {
		kv     map[string]string
		off    bool
		ok     bool
		reason string
	}{
		{map[string]string{"x": "1", "root": "0", "sudo": "0"}, true, true, model.DesktopReasonPreinstall},
		{map[string]string{"x": "0", "root": "0", "sudo": "0", "pm": "apt-get"}, false, false, model.DesktopReasonNoRoot},
		{map[string]string{"x": "0", "root": "0", "sudo": "1", "pm": ""}, false, false, model.DesktopReasonNoPkgMgr},
		{map[string]string{"x": "0", "root": "1", "pm": "apk"}, false, true, model.DesktopReasonInstallable},
		{map[string]string{"x": "0", "root": "1", "pm": "apk"}, true, false, model.DesktopReasonInstallOff},
	}
	for i, c := range cases {
		fs := desktopFromProbe(c.kv, c.off)
		if fs.Supported != c.ok || fs.Reason != c.reason || fs.Source != "probe" {
			t.Errorf("case %d: %+v", i, fs)
		}
	}
}

// The Prized failure of 2026-12-05: raw English script output as the
// message and "Boxmes already fails over" as the next step.
func TestAddonErrorLocalized(t *testing.T) {
	e := addonError(map[string]string{"error": "could not install Xvfb + x11vnc (needs apt/apk/dnf with root or sudo)"}, 3, "")
	f, args := e.Format()
	if f != "could not install Xvfb + x11vnc in the box" || len(args) != 0 {
		t.Fatalf("format %q %v", f, args)
	}
	if got := i18n.Msg("vi", f, args...); !strings.Contains(got, "Không cài được Xvfb") {
		t.Fatalf("vi %q", got)
	}
	if d, _ := e.Details["detail"].(string); !strings.Contains(d, "needs apt/apk/dnf") {
		t.Fatalf("detail %+v", e.Details)
	}
	if len(e.Next) != 1 || strings.Contains(e.Next[0], "fails over") {
		t.Fatalf("next %v", e.Next)
	}
	if e2 := addonError(map[string]string{}, 7, "boom"); !strings.Contains(e2.Message, "exited 7") || e2.Details["detail"] != "boom" {
		t.Fatalf("exit %+v", e2)
	}
	if !desktopInstallFailed(map[string]string{"error": "could not install Xvfb + x11vnc (needs apt/apk/dnf with root or sudo)"}) || desktopInstallFailed(map[string]string{"error": "Xvfb did not start"}) {
		t.Fatal("desktopInstallFailed")
	}
}
