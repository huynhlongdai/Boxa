package model

import "time"

// v2.2 trust & safety (M18).

// ErrEmailUnverified: the workspace owner has not verified the email address
// yet (BOXMES_TRUST=on refuses new boxes until then).
const ErrEmailUnverified = "EMAIL_UNVERIFIED"

// Abuse report kinds, sources and statuses.
const (
	AbuseMining   = "mining"    // sustained full CPU (crypto mining suspect)
	AbusePortScan = "port_scan" // many outbound connection attempts
	AbuseSMTP     = "smtp"      // outbound mail / spam
	AbusePhishing = "phishing"  // public URL serving phishing / malware
	AbuseMalware  = "malware"
	AbuseOther    = "other"

	AbuseSourceDetector = "detector" // core's own heuristics
	AbuseSourcePublic   = "public"   // POST /v1/abuse/reports (the abuse@ form)
	AbuseSourceAdmin    = "admin"    // a platform admin (kill switch, manual)

	AbuseOpen      = "open"
	AbuseActioned  = "actioned"
	AbuseDismissed = "dismissed"
)

// AbuseKinds lists the accepted report kinds.
var AbuseKinds = []string{AbuseMining, AbusePortScan, AbuseSMTP, AbusePhishing, AbuseMalware, AbuseOther}

// ValidAbuseKind reports an accepted kind.
func ValidAbuseKind(k string) bool {
	for _, x := range AbuseKinds {
		if x == k {
			return true
		}
	}
	return false
}

// AbuseReport is one entry of the abuse review queue.
type AbuseReport struct {
	ID          string         `json:"id"`
	WorkspaceID string         `json:"workspace_id,omitempty"`
	BoxID       string         `json:"box_id,omitempty"`
	BoxSlug     string         `json:"box_slug,omitempty"`
	Kind        string         `json:"kind"`
	Source      string         `json:"source"` // detector | public | admin
	Status      string         `json:"status"` // open | actioned | dismissed
	Summary     string         `json:"summary"`
	Detail      string         `json:"detail,omitempty"`
	URL         string         `json:"url,omitempty"`            // reported public URL
	Reporter    string         `json:"reporter_email,omitempty"` // public reports
	ReporterIP  string         `json:"reporter_ip_hash,omitempty"`
	Evidence    map[string]any `json:"evidence,omitempty"`
	AutoActions []string       `json:"auto_actions,omitempty"` // what core already did (box_slept, workspace_suspended)
	DedupeKey   string         `json:"-"`
	CreatedAt   time.Time      `json:"created_at"`
	ResolvedAt  *time.Time     `json:"resolved_at,omitempty"`
	ResolvedBy  string         `json:"resolved_by,omitempty"`
	Resolution  string         `json:"resolution,omitempty"` // action taken on resolve
	Note        string         `json:"note,omitempty"`
}
