package model

import (
	"encoding/json"
	"time"
)

// v2.2 customer webhooks (M19): a workspace registers HTTPS endpoints and
// picks event types; core signs every delivery (X-Boxmes-Signature:
// t=<unix>,v1=<hex HMAC-SHA256 of "<t>.<body>">), retries with exponential
// backoff for about 24 h, keeps a delivery log and disables an endpoint that
// keeps failing.

// Webhook delivery statuses.
const (
	DeliveryPending   = "pending"   // queued, first attempt not made yet
	DeliveryRetrying  = "retrying"  // an attempt failed, another one is scheduled
	DeliverySucceeded = "succeeded" // 2xx answer
	DeliveryFailed    = "failed"    // every attempt failed (or the endpoint was disabled / deleted)
)

// WebhookTestEvent is the event type of POST /v1/webhooks/{id}/test.
const WebhookTestEvent = "webhook.test"

// WebhookEventType is one entry of the public event catalog.
type WebhookEventType struct {
	Type        string `json:"type"`
	Group       string `json:"group"` // box | job | budget | billing | quota | abuse | workspace | approval
	Description string `json:"description"`
}

// WebhookEventTypes is the catalog customers can subscribe to. The
// "source" event types core records internally are mapped onto these in
// manager/webhooks.go (e.g. box.requested → box.created).
var WebhookEventTypes = []WebhookEventType{
	{"box.created", "box", "A box was requested (placement starts)."},
	{"box.running", "box", "A box is running (first start, wake or restore)."},
	{"box.sleeping", "box", "A box went to sleep (idle, TTL, budget, billing, abuse or by request)."},
	{"box.terminated", "box", "A box was deleted; data.cost_usd is its total cost."},
	{"box.failed", "box", "A box failed to provision or crashed."},
	{"job.finished", "job", "A background job ended (data.status: done | failed | timeout | canceled)."},
	{"budget.threshold", "budget", "An agent or the workspace used 80% of a budget (an approval was opened)."},
	{"approval.created", "approval", "Something waits for a human decision (budget, service stop, billing grace…)."},
	{"billing.low_balance", "billing", "The credit balance fell below the alert threshold."},
	{"billing.payment_required", "billing", "The credit balance reached zero: boxes sleep and new boxes are refused."},
	{"billing.restored", "billing", "A top-up brought the balance back above zero."},
	{"billing.topup", "billing", "Credit was added (checkout, auto top-up or subscription renewal)."},
	{"billing.auto_topup_failed", "billing", "An automatic top-up could not be charged."},
	{"quota.exceeded", "quota", "A request was refused because a plan quota is used up (data.quota, limit, used)."},
	{"abuse.detected", "abuse", "The abuse detector flagged a box of the workspace (data.kind, auto_actions)."},
	{"workspace.suspended", "workspace", "The workspace was suspended by the operator (kill switch)."},
	{"workspace.unsuspended", "workspace", "The suspension was lifted."},
}

// IsWebhookEventType reports whether t is in the catalog ("*" and
// "<group>.*" wildcards are accepted too).
func IsWebhookEventType(t string) bool {
	if t == "*" {
		return true
	}
	for _, x := range WebhookEventTypes {
		if x.Type == t || x.Group+".*" == t {
			return true
		}
	}
	return false
}

// WebhookEndpoint is one registered URL of a workspace.
type WebhookEndpoint struct {
	ID          string   `json:"id"`
	WorkspaceID string   `json:"workspace_id"`
	URL         string   `json:"url"`
	Description string   `json:"description,omitempty"`
	Events      []string `json:"events"` // catalog types, "<group>.*" or "*"
	Enabled     bool     `json:"enabled"`
	// DisabledReason is set when core turned the endpoint off (auto_disabled
	// after repeated failures) or a member paused it (paused).
	DisabledReason string `json:"disabled_reason,omitempty"`
	SecretPreview  string `json:"secret_preview"` // whsec_…last4
	SecretEnc      string `json:"-"`
	// During 24 h after a rotation deliveries carry both signatures.
	PrevSecretEnc   string     `json:"-"`
	PrevSecretUntil *time.Time `json:"previous_secret_expires_at,omitempty"`
	// ConsecutiveFailures counts deliveries that failed for good in a row
	// (reset by any success).
	ConsecutiveFailures int        `json:"consecutive_failures"`
	LastDeliveryAt      *time.Time `json:"last_delivery_at,omitempty"`
	LastStatus          string     `json:"last_status,omitempty"` // succeeded | failed (last attempt)
	LastSuccessAt       *time.Time `json:"last_success_at,omitempty"`
	CreatedBy           string     `json:"created_by,omitempty"`
	CreatedAt           time.Time  `json:"created_at"`
	UpdatedAt           time.Time  `json:"updated_at"`
}

// Subscribed reports whether the endpoint wants event type t.
func (w *WebhookEndpoint) Subscribed(t string) bool {
	for _, e := range w.Events {
		if e == "*" || e == t {
			return true
		}
		if n := len(e); n > 2 && e[n-2:] == ".*" && len(t) > n-2 && t[:n-1] == e[:n-1] {
			return true
		}
	}
	return false
}

// WebhookAttempt is one HTTP try of a delivery.
type WebhookAttempt struct {
	At           time.Time `json:"at"`
	StatusCode   int       `json:"status_code,omitempty"`
	DurationMS   int64     `json:"duration_ms"`
	Error        string    `json:"error,omitempty"`
	ResponseBody string    `json:"response_body,omitempty"` // first 1 KiB
}

// WebhookDelivery is one event sent (or to be sent) to one endpoint.
type WebhookDelivery struct {
	ID            string           `json:"id"`
	EndpointID    string           `json:"endpoint_id"`
	WorkspaceID   string           `json:"workspace_id"`
	EventID       string           `json:"event_id"`
	EventType     string           `json:"event_type"`
	Payload       json.RawMessage  `json:"payload"`
	Status        string           `json:"status"`
	Attempts      []WebhookAttempt `json:"attempts"`
	NextAttemptAt *time.Time       `json:"next_attempt_at,omitempty"`
	Test          bool             `json:"test,omitempty"`
	RedeliveryOf  string           `json:"redelivery_of,omitempty"`
	CreatedAt     time.Time        `json:"created_at"`
	UpdatedAt     time.Time        `json:"updated_at"`
}
