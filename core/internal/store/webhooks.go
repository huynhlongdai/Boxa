package store

// v2.2 customer webhooks (M19) and workspace audit retention (M20).

import (
	"context"
	"fmt"
	"strings"
	"time"

	"boxmes/core/internal/model"
)

// Webhooks is the webhook part of Store.
type Webhooks interface {
	PutWebhookEndpoint(ctx context.Context, w *model.WebhookEndpoint) error
	GetWebhookEndpoint(ctx context.Context, id string) (*model.WebhookEndpoint, error)
	// ListWebhookEndpoints: ws "" = every workspace; enabledOnly skips paused / disabled ones.
	ListWebhookEndpoints(ctx context.Context, ws string, enabledOnly bool) ([]*model.WebhookEndpoint, error)
	DeleteWebhookEndpoint(ctx context.Context, id string) error

	PutWebhookDelivery(ctx context.Context, d *model.WebhookDelivery) error
	GetWebhookDelivery(ctx context.Context, id string) (*model.WebhookDelivery, error)
	ListWebhookDeliveries(ctx context.Context, f DeliveryFilter) ([]*model.WebhookDelivery, error)
	// DueWebhookDeliveries: pending / retrying deliveries whose next attempt is at or before now.
	DueWebhookDeliveries(ctx context.Context, now time.Time, limit int) ([]*model.WebhookDelivery, error)
	PruneWebhookDeliveries(ctx context.Context, before time.Time) (int64, error)

	// PruneEvents deletes events of one workspace older than before (audit retention).
	PruneEvents(ctx context.Context, ws string, before time.Time) (int64, error)
}

// DeliveryFilter narrows ListWebhookDeliveries.
type DeliveryFilter struct {
	WorkspaceID string
	EndpointID  string
	Status      string
	EventType   string
	Limit       int
}

// webhookDoc keeps the sealed secrets in the stored doc (hidden from JSON output).
type webhookDoc struct {
	model.WebhookEndpoint
	Sec  string `json:"secret_enc,omitempty"`
	Prev string `json:"prev_secret_enc,omitempty"`
}

func unWebhook(d *webhookDoc, err error) (*model.WebhookEndpoint, error) {
	if err != nil {
		return nil, err
	}
	w := d.WebhookEndpoint
	w.SecretEnc, w.PrevSecretEnc = d.Sec, d.Prev
	return &w, nil
}

func (s *SQL) PutWebhookEndpoint(ctx context.Context, w *model.WebhookEndpoint) error {
	if w.CreatedAt.IsZero() {
		w.CreatedAt = time.Now().UTC()
	}
	return s.putDoc(ctx, "webhook_endpoints", w.ID, w.CreatedAt, map[string]any{"workspace_id": w.WorkspaceID, "enabled": b2i(w.Enabled)},
		webhookDoc{*w, w.SecretEnc, w.PrevSecretEnc})
}

func (s *SQL) GetWebhookEndpoint(ctx context.Context, id string) (*model.WebhookEndpoint, error) {
	return unWebhook(getDoc[webhookDoc](ctx, s, "webhook_endpoints", "id=?", id))
}

func (s *SQL) ListWebhookEndpoints(ctx context.Context, ws string, enabledOnly bool) ([]*model.WebhookEndpoint, error) {
	var where []string
	var args []any
	if ws != "" {
		where, args = append(where, "workspace_id=?"), append(args, ws)
	}
	if enabledOnly {
		where = append(where, "enabled=1")
	}
	l, err := listDocs[webhookDoc](ctx, s, "webhook_endpoints", strings.Join(where, " AND "), "created_at", args...)
	if err != nil {
		return nil, err
	}
	out := make([]*model.WebhookEndpoint, 0, len(l))
	for _, d := range l {
		w, _ := unWebhook(d, nil)
		out = append(out, w)
	}
	return out, nil
}

func (s *SQL) DeleteWebhookEndpoint(ctx context.Context, id string) error {
	return s.exec(ctx, "DELETE FROM webhook_endpoints WHERE id=?", id)
}

func (s *SQL) PutWebhookDelivery(ctx context.Context, d *model.WebhookDelivery) error {
	if d.CreatedAt.IsZero() {
		d.CreatedAt = time.Now().UTC()
	}
	next := ""
	if d.NextAttemptAt != nil && (d.Status == model.DeliveryPending || d.Status == model.DeliveryRetrying) {
		next = FmtTime(*d.NextAttemptAt)
	}
	return s.putDoc(ctx, "webhook_deliveries", d.ID, d.CreatedAt, map[string]any{
		"endpoint_id": d.EndpointID, "workspace_id": d.WorkspaceID, "event_type": d.EventType, "status": d.Status, "next_attempt_at": next,
	}, d)
}

func (s *SQL) GetWebhookDelivery(ctx context.Context, id string) (*model.WebhookDelivery, error) {
	return getDoc[model.WebhookDelivery](ctx, s, "webhook_deliveries", "id=?", id)
}

func (s *SQL) ListWebhookDeliveries(ctx context.Context, f DeliveryFilter) ([]*model.WebhookDelivery, error) {
	var where []string
	var args []any
	add := func(c string, v any) { where, args = append(where, c), append(args, v) }
	if f.WorkspaceID != "" {
		add("workspace_id=?", f.WorkspaceID)
	}
	if f.EndpointID != "" {
		add("endpoint_id=?", f.EndpointID)
	}
	if f.Status != "" {
		add("status=?", f.Status)
	}
	if f.EventType != "" {
		add("event_type=?", f.EventType)
	}
	if f.Limit <= 0 || f.Limit > 1000 {
		f.Limit = 100
	}
	return listDocs[model.WebhookDelivery](ctx, s, "webhook_deliveries", strings.Join(where, " AND "), fmt.Sprintf("created_at DESC LIMIT %d", f.Limit), args...)
}

func (s *SQL) DueWebhookDeliveries(ctx context.Context, now time.Time, limit int) ([]*model.WebhookDelivery, error) {
	if limit <= 0 {
		limit = 50
	}
	return listDocs[model.WebhookDelivery](ctx, s, "webhook_deliveries", "status IN (?,?) AND next_attempt_at<>'' AND next_attempt_at<=?",
		fmt.Sprintf("next_attempt_at LIMIT %d", limit), model.DeliveryPending, model.DeliveryRetrying, FmtTime(now))
}

func (s *SQL) PruneWebhookDeliveries(ctx context.Context, before time.Time) (int64, error) {
	res, err := s.db.ExecContext(ctx, s.rebind("DELETE FROM webhook_deliveries WHERE created_at<? AND status IN (?,?)"),
		FmtTime(before), model.DeliverySucceeded, model.DeliveryFailed)
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

func (s *SQL) PruneEvents(ctx context.Context, ws string, before time.Time) (int64, error) {
	if ws == "" {
		return 0, fmt.Errorf("prune events: workspace required")
	}
	res, err := s.db.ExecContext(ctx, s.rebind("DELETE FROM events WHERE workspace_id=? AND ts<?"), ws, FmtTime(before))
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}
