package model

import (
	"encoding/json"
	"time"
)

// v2.4 in-app feedback inbox (temporary dev tool): bug reports, ideas and
// requests captured by the dashboard widget, pulled by the developer agent.

// Feedback kinds and statuses.
const (
	FeedbackBug     = "bug"     // Lỗi
	FeedbackIdea    = "idea"    // Góp ý
	FeedbackRequest = "request" // Bổ sung

	FeedbackNew        = "new"         // mới
	FeedbackInProgress = "in_progress" // đang xử lý
	FeedbackDone       = "done"        // xong
)

// FeedbackKinds lists the accepted kinds.
var FeedbackKinds = []string{FeedbackBug, FeedbackIdea, FeedbackRequest}

// FeedbackStatuses lists the accepted statuses.
var FeedbackStatuses = []string{FeedbackNew, FeedbackInProgress, FeedbackDone}

func inList(l []string, s string) bool {
	for _, x := range l {
		if x == s {
			return true
		}
	}
	return false
}

// ValidFeedbackKind reports an accepted kind.
func ValidFeedbackKind(k string) bool { return inList(FeedbackKinds, k) }

// ValidFeedbackStatus reports an accepted status.
func ValidFeedbackStatus(s string) bool { return inList(FeedbackStatuses, s) }

// FeedbackImage describes one attached image (bytes are served separately).
type FeedbackImage struct {
	N    int    `json:"n"` // 1-based index: GET /v1/admin/feedback/{id}/images/{n}
	Mime string `json:"mime"`
	Size int    `json:"size"`
	// Data is base64, only in GET /v1/admin/feedback/export.
	Data string `json:"data,omitempty"`
}

// Feedback is one report from the in-app widget.
type Feedback struct {
	ID          string          `json:"id"` // fb_…
	WorkspaceID string          `json:"workspace_id,omitempty"`
	UserID      string          `json:"user_id,omitempty"`
	UserEmail   string          `json:"user_email,omitempty"`
	Kind        string          `json:"kind"` // bug | idea | request
	Title       string          `json:"title"`
	Body        string          `json:"body,omitempty"`
	Context     json.RawMessage `json:"context,omitempty"` // url, route, viewport, user agent, locale, commit, console errors, failed fetches…
	Status      string          `json:"status"`            // new | in_progress | done
	Note        string          `json:"note,omitempty"`    // admin reply note
	Images      []FeedbackImage `json:"images"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
}
