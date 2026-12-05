package e2e

// v2.5 desktop capability: capabilities.desktop on every box, capability on
// GET /boxes/{id}/desktop, and 422 DESKTOP_UNSUPPORTED (localized, with
// alternatives and no "fails over / retry" advice) instead of a raw
// PROVIDER_FAILED when Xvfb + x11vnc cannot be installed.

import (
	"encoding/json"
	"os/exec"
	"strings"
	"testing"
	"time"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/sandbox"
)

func TestDesktopCapability(t *testing.T) {
	for _, bin := range []string{"Xvfb", "Xvnc"} {
		if _, err := exec.LookPath(bin); err == nil {
			t.Skip(bin + " is installed on this machine: the box would report a preinstalled desktop")
		}
	}
	vncPort := freePort(t)
	// installs off + no Xvfb on the machine → the local box cannot run a desktop
	e := setupReg(t, sandbox.DefaultRegistry(nil), func(c *manager.Config) {
		c.VNCPort = vncPort
		c.BrowserInstall = "off"
	}, 1)
	ag, _ := e.agentClient("desk-caps", 0)
	var b model.Box
	e.must(ag, "POST", "/boxes", map[string]any{"template": "base", "slug": "nodesk", "lifecycle": "session"}, &b)
	waitStatus(t, e.m, b.ID, model.StatusRunning, 20*time.Second)

	// before any probe: from the provider (local pool host → installable)
	var b0 model.Box
	e.must(ag, "GET", "/boxes/"+b.ID, nil, &b0)
	if b0.Capabilities == nil || b0.Capabilities.Desktop == nil || !b0.Capabilities.Desktop.Supported || b0.Capabilities.Desktop.Source != "provider" {
		t.Fatalf("capabilities before probe: %+v", b0.Capabilities)
	}

	// GET desktop probes the running box
	var st manager.DesktopState
	e.must(ag, "GET", "/boxes/"+b.ID+"/desktop", nil, &st)
	c := st.Capability
	if c == nil || c.Supported || c.Reason != model.DesktopReasonInstallOff || c.Source != "probe" {
		t.Fatalf("desktop capability %+v", c)
	}
	if len(c.Alternatives) != 0 {
		// local is the box's own provider and is excluded; no other provider is connected here
		t.Fatalf("alternatives %v", c.Alternatives)
	}
	var b1 model.Box
	e.must(ag, "GET", "/boxes/"+b.ID, nil, &b1)
	if d := b1.Capabilities.Desktop; d.Supported || d.Reason != model.DesktopReasonInstallOff || d.Source != "probe" || d.Alternatives != nil {
		t.Fatalf("box capabilities after probe %+v", d)
	}

	// POST → 422 DESKTOP_UNSUPPORTED, localized, no fail-over advice
	ag.Lang = "vi"
	code, body, err := ag.Do(e.ctx, "POST", "/boxes/"+b.ID+"/desktop", map[string]any{})
	if err != nil {
		t.Fatal(err)
	}
	var out struct {
		Error model.APIError `json:"error"`
	}
	json.Unmarshal(body, &out)
	ae := out.Error
	if code != 422 || ae.Code != model.ErrDesktopUnsupported {
		t.Fatalf("POST desktop %d %s", code, body)
	}
	if !strings.Contains(ae.Message, "không chạy được desktop") || !strings.Contains(ae.Hint, "template image") || strings.Contains(ae.Hint, "Use a") {
		t.Fatalf("not localized: %s", body)
	}
	for _, n := range ae.Next {
		if strings.Contains(n, "fails over") || strings.Contains(n, "retry_after") {
			t.Fatalf("irrelevant next %q", n)
		}
	}
	if ae.RetryAfterS != nil && *ae.RetryAfterS > 0 {
		t.Fatalf("retry_after_s %d", *ae.RetryAfterS)
	}
	if ae.Details["reason"] != model.DesktopReasonInstallOff || ae.Details["feature"] != "desktop" {
		t.Fatalf("details %+v", ae.Details)
	}
	// no viewer ticket left behind
	var tks struct {
		Items []map[string]any `json:"items"`
	}
	ag.Lang = ""
	e.must(ag, "GET", "/boxes/"+b.ID+"/tickets", nil, &tks)
	for _, tk := range tks.Items {
		if tk["purpose"] == model.PurposeVNC && tk["revoked_at"] == nil {
			t.Fatalf("ticket left: %+v", tk)
		}
	}

	// a VNC server that already listens (image with its own desktop) → supported again
	rfb := &fakeRFB{}
	rfb.serve(t, vncPort)
	var ds manager.DesktopSession
	e.must(ag, "POST", "/boxes/"+b.ID+"/desktop", map[string]any{"view_only": true}, &ds)
	if !ds.Running {
		t.Fatalf("desktop %+v", ds)
	}
	var b2 model.Box
	e.must(ag, "GET", "/boxes/"+b.ID, nil, &b2)
	if d := b2.Capabilities.Desktop; !d.Supported || d.Reason != model.DesktopReasonPreinstall {
		t.Fatalf("after VNC appeared %+v", d)
	}

	// provider verdicts before a probe
	for prov, want := range map[string]bool{"prized": false, "e2b": true, "daytona": true, "hetzner": true} {
		fs := e.m.DesktopSupport(&model.Box{ID: "box_static_" + prov, Provider: prov, HostID: "host_x"})
		if fs == nil || fs.Supported != want || fs.Source != "provider" {
			t.Fatalf("%s: %+v", prov, fs)
		}
	}
	if fs := e.m.DesktopSupport(&model.Box{ID: "box_unplaced"}); fs != nil {
		t.Fatalf("unplaced box %+v", fs)
	}
	var errs struct {
		Items []struct {
			Code       string `json:"code"`
			HTTPStatus int    `json:"http_status"`
		} `json:"items"`
	}
	e.must(ag, "GET", "/errors", nil, &errs)
	found := false
	for _, x := range errs.Items {
		if x.Code == model.ErrDesktopUnsupported && x.HTTPStatus == 422 {
			found = true
		}
	}
	if !found {
		t.Fatalf("/v1/errors lacks DESKTOP_UNSUPPORTED: %+v", errs.Items)
	}
}
