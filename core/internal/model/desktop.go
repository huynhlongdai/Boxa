package model

// v2.5 desktop capability: whether a box can run the on-demand desktop
// (Xvfb + window manager + x11vnc), known before anyone clicks "start".

// ErrDesktopUnsupported (HTTP 422): the box cannot run a desktop — no
// Xvfb/x11vnc in its image and no root/sudo or package manager to install
// them (e.g. Prized sandboxes). Not retryable as-is: use a box on a provider
// or template that has one.
const ErrDesktopUnsupported = "DESKTOP_UNSUPPORTED"

// Desktop capability reasons (FeatureSupport.Reason).
const (
	DesktopReasonNoRoot      = "no_root"            // no root and no passwordless sudo, no Xvfb/x11vnc preinstalled
	DesktopReasonNoPkgMgr    = "no_package_manager" // root/sudo but no apt-get / apk / dnf, no Xvfb/x11vnc preinstalled
	DesktopReasonInstallOff  = "install_off"        // BOXMES_BROWSER_INSTALL=off and no Xvfb/x11vnc in the image
	DesktopReasonPreinstall  = "preinstalled"       // supported: Xvfb + x11vnc (or Xvnc) found in the image
	DesktopReasonInstallable = "installable"        // supported: root/sudo + a package manager, installed on first start
)

// FeatureSupport says whether a box can run an on-demand feature.
type FeatureSupport struct {
	Supported bool `json:"supported"`
	// Reason is a stable code (see DesktopReason*); empty when not known.
	Reason string `json:"reason,omitempty"`
	// Source: provider (from the provider/template, before the box is
	// probed) | probe (checked inside the running box).
	Source string `json:"source,omitempty"`
	// Alternatives (only on GET /v1/boxes/{id}/desktop and the error) lists
	// providers of this deployment whose boxes can run a desktop.
	Alternatives []string `json:"alternatives,omitempty"`
}

// BoxCapabilities (v2.5) says up front which on-demand features a box can
// run (filled on read, not stored).
type BoxCapabilities struct {
	Desktop *FeatureSupport `json:"desktop,omitempty"`
}
