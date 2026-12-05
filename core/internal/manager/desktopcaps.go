package manager

// v2.5 desktop capability. The desktop (Xvfb + window manager + x11vnc) is
// installed on first start with apt/apk/dnf, which needs root or
// passwordless sudo. Some sandboxes have neither (Prized: the default user
// is not root and has no sudo), so the start used to fail late with a raw
// PROVIDER_FAILED. Now:
//   - every box reports capabilities.desktop {supported, reason, source}:
//     from the provider (sandbox Capabilities.Root) until the running box is
//     probed, then from the probe (Xvfb/x11vnc present? root/sudo? package
//     manager?), so the dashboard knows before anyone clicks;
//   - POST /v1/boxes/{id}/desktop probes first and answers 422
//     DESKTOP_UNSUPPORTED (localized, with the providers of this deployment
//     that can run a desktop) instead of trying to install;
//   - in-box script failures are localized messages, not raw script output.

import (
	"context"
	"sort"
	"strconv"
	"strings"
	"time"

	"boxmes/core/internal/model"
)

// desktopProbeTTL is how long a probe result is reused (status polls).
const desktopProbeTTL = 5 * time.Minute

type desktopCapCache struct {
	fs model.FeatureSupport
	at time.Time
}

// desktopProbe reports what the desktop start needs: x=1 when Xvfb + x11vnc
// (or Xvnc) are in the image or a VNC server already listens on the port,
// root/sudo, and the first package manager.
func desktopProbe(vport int) string {
	return "VPORT=" + strconv.Itoa(vport) + "\n" + `hp=$(printf '%04X' "$VPORT")
X=0; if command -v Xvnc >/dev/null 2>&1 || { command -v Xvfb >/dev/null 2>&1 && command -v x11vnc >/dev/null 2>&1; } || grep -qi ":$hp [0-9A-F:]* 0A " /proc/net/tcp /proc/net/tcp6 2>/dev/null; then X=1; fi
R=0; [ "$(id -u 2>/dev/null)" = 0 ] && R=1
S=0; if [ "$R" = 0 ] && command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then S=1; fi
PM=""; for p in apt-get apk dnf; do if command -v "$p" >/dev/null 2>&1; then PM="$p"; break; fi; done
echo "x=$X"; echo "root=$R"; echo "sudo=$S"; echo "pm=$PM"`
}

// desktopFromProbe turns probe output into a verdict.
func desktopFromProbe(kv map[string]string, installOff bool) model.FeatureSupport {
	fs := model.FeatureSupport{Source: "probe"}
	switch {
	case kv["x"] == "1":
		fs.Supported, fs.Reason = true, model.DesktopReasonPreinstall
	case installOff:
		fs.Reason = model.DesktopReasonInstallOff
	case kv["root"] != "1" && kv["sudo"] != "1":
		fs.Reason = model.DesktopReasonNoRoot
	case kv["pm"] == "":
		fs.Reason = model.DesktopReasonNoPkgMgr
	default:
		fs.Supported, fs.Reason = true, model.DesktopReasonInstallable
	}
	return fs
}

// staticDesktopSupport is the verdict from the provider alone (no probe).
func (m *Manager) staticDesktopSupport(b *model.Box) *model.FeatureSupport {
	if b.Provider == "" && b.HostID == "" {
		return nil // not placed yet
	}
	fs := &model.FeatureSupport{Supported: true, Source: "provider"}
	if sp, ok := m.sandboxProv(b.Provider); ok {
		switch sp.Info().Caps.Root {
		case "none":
			fs.Supported, fs.Reason = false, model.DesktopReasonNoRoot
		case "root", "sudo":
			fs.Reason = model.DesktopReasonInstallable
		}
		return fs
	}
	fs.Reason = model.DesktopReasonInstallable // servers and pool hosts: boxd runs as root
	return fs
}

// cachedDesktopSupport returns a fresh probe result, if any.
func (m *Manager) cachedDesktopSupport(boxID string) *model.FeatureSupport {
	m.acc.addons.mu.Lock()
	a := m.acc.addons.boxes[boxID] // peek: reading a box must not create add-on state
	m.acc.addons.mu.Unlock()
	if a == nil {
		return nil
	}
	if c := a.desktopCap.Load(); c != nil && time.Since(c.at) < desktopProbeTTL {
		fs := c.fs
		return &fs
	}
	return nil
}

func (m *Manager) rememberDesktopSupport(boxID string, fs model.FeatureSupport) {
	fs.Alternatives = nil
	m.addonsOf(boxID).desktopCap.Store(&desktopCapCache{fs: fs, at: time.Now()})
}

// DesktopSupport is capabilities.desktop of a box: the last probe, else the
// provider's verdict. Cheap (no I/O), so it is safe on every box read.
func (m *Manager) DesktopSupport(b *model.Box) *model.FeatureSupport {
	if fs := m.cachedDesktopSupport(b.ID); fs != nil {
		return fs
	}
	return m.staticDesktopSupport(b)
}

// probeDesktopSupport checks inside a running box (exec, so it also works on
// exec-only T3 sandboxes without the interactive link). On error it falls
// back to the provider's verdict.
func (m *Manager) probeDesktopSupport(ctx context.Context, b *model.Box, fresh bool) *model.FeatureSupport {
	if !fresh {
		if fs := m.cachedDesktopSupport(b.ID); fs != nil {
			return fs
		}
	}
	if b.Status != model.StatusRunning || b.HostID == "" {
		return m.staticDesktopSupport(b)
	}
	out, err := m.boxExec(ctx, b, desktopProbe(m.VNCPort()), 20)
	if err != nil || out.ExitCode != 0 {
		return m.staticDesktopSupport(b)
	}
	fs := desktopFromProbe(parseKV(out.StdoutTail), m.browserInstallMode() == "off")
	m.rememberDesktopSupport(b.ID, fs)
	return &fs
}

// desktopAlternatives lists the connected providers of this deployment whose
// boxes can run a desktop: servers / pool hosts (root) and sandbox providers
// whose default user is root or has passwordless sudo.
func (m *Manager) desktopAlternatives(ctx context.Context, except string) []string {
	ps, err := m.Store.ListProviders(ctx)
	if err != nil {
		return nil
	}
	out := []string{}
	for _, p := range ps {
		if !p.Connected || p.ID == except {
			continue
		}
		pr, ok := m.Providers.Get(p.ID)
		if !ok || !pr.Implemented() {
			continue
		}
		if sp, ok := m.sandboxProv(p.ID); ok {
			if r := sp.Info().Caps.Root; r != "root" && r != "sudo" {
				continue
			}
		}
		out = append(out, p.ID)
	}
	sort.Strings(out)
	return out
}

// desktopUnsupported is the 422 answer for a box that cannot run a desktop.
func (m *Manager) desktopUnsupported(ctx context.Context, b *model.Box, fs *model.FeatureSupport) error {
	var e *model.APIError
	switch fs.Reason {
	case model.DesktopReasonInstallOff:
		e = model.EH(model.ErrDesktopUnsupported, "Use a template image with xvfb + x11vnc preinstalled, or ask the operator to allow installs (BOXMES_BROWSER_INSTALL=auto).",
			"box %s cannot run a desktop: Xvfb + x11vnc are not in its image and installs are turned off", b.Slug)
	case model.DesktopReasonNoPkgMgr:
		e = model.EH(model.ErrDesktopUnsupported, "Create the box on a provider with a desktop (a VPS, or a sandbox with root/sudo such as E2B or Daytona), or use a template image with xvfb + x11vnc preinstalled. Terminal, files and ports of this box still work.",
			"box %s cannot run a desktop: it has no package manager (apt-get, apk, dnf) to install Xvfb + x11vnc", b.Slug)
	default:
		e = model.EH(model.ErrDesktopUnsupported, "Create the box on a provider with a desktop (a VPS, or a sandbox with root/sudo such as E2B or Daytona), or use a template image with xvfb + x11vnc preinstalled. Terminal, files and ports of this box still work.",
			"box %s cannot run a desktop: no root or sudo to install Xvfb + x11vnc, and its image has none", b.Slug)
	}
	alts := m.desktopAlternatives(ctx, b.Provider)
	e.Details = map[string]any{"feature": "desktop", "reason": fs.Reason, "source": fs.Source, "provider": b.Provider, "template": b.Template, "alternatives": alts}
	for i, p := range alts {
		if i == 2 {
			break
		}
		e.Next = append(e.Next, "box_up(provider=\""+p+"\", template=\""+b.Template+"\", ...)  # this provider can run a desktop")
	}
	e.Next = append(e.Next, "box_templates()  # or a template image with xvfb + x11vnc preinstalled")
	return e
}

// desktopInstallFailed reports whether a desktop start failed because
// Xvfb/x11vnc are missing and could not be installed.
func desktopInstallFailed(kv map[string]string) bool {
	e := kv["error"]
	return strings.HasPrefix(e, "could not install Xvfb") || strings.HasPrefix(e, "no Xvfb/x11vnc")
}

// addonError turns a failed in-box script into a localized API error (the
// script's own English output goes to details.detail, not the message).
func addonError(kv map[string]string, code int, stderr string) *model.APIError {
	const hint = "Check that the box can install packages (apt with root/sudo, or npx), or install chromium / xvfb x11vnc in the box image."
	msg := kv["error"]
	var e *model.APIError
	switch {
	case msg == "":
		e = model.EH(model.ErrProviderFailed, hint, "the in-box script exited %d", code)
	case strings.HasPrefix(msg, "could not install Xvfb"):
		e = model.EH(model.ErrProviderFailed, hint, "could not install Xvfb + x11vnc in the box")
	case strings.HasPrefix(msg, "no Xvfb/x11vnc"):
		e = model.EH(model.ErrProviderFailed, hint, "Xvfb + x11vnc are not in the box and installs are turned off")
	case strings.HasPrefix(msg, "Xvfb did not start"):
		e = model.EH(model.ErrProviderFailed, hint, "Xvfb did not start in the box")
	case strings.HasPrefix(msg, "VNC server did not start"):
		e = model.EH(model.ErrProviderFailed, hint, "the VNC server did not start in the box")
	case strings.HasPrefix(msg, "no Chromium/Chrome"):
		e = model.EH(model.ErrProviderFailed, hint, "Chromium is not in the box and installs are turned off")
	case strings.HasPrefix(msg, "could not install Chromium"):
		e = model.EH(model.ErrProviderFailed, hint, "could not install Chromium in the box")
	case strings.HasPrefix(msg, "Chromium installed but system libraries are missing"):
		e = model.EH(model.ErrProviderFailed, hint, "Chromium is installed but system libraries are missing and there is no root/sudo to install them")
	case strings.HasPrefix(msg, "browser did not start"):
		e = model.EH(model.ErrProviderFailed, hint, "the browser did not start in the box")
	default:
		e = model.EH(model.ErrProviderFailed, hint, "%s", msg)
	}
	detail := strings.TrimSpace(kv["detail"])
	if msg != "" {
		detail = strings.TrimSpace(msg + " " + detail)
	} else if s := strings.TrimSpace(stderr); s != "" {
		detail = s
	}
	if detail != "" {
		e.Details = map[string]any{"detail": trunc200(detail)}
	}
	// not a provider outage: failing over or waiting does not help
	e.Next = []string{"box_exec(box_id=<id>, command=\"tail -20 ${TMPDIR:-/tmp}/.bx-access/install.log\")  # see why"}
	return e
}
