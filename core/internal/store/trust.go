package store

// v2.2 trust & safety (M18): abuse report queue.

import (
	"context"
	"fmt"
	"strings"
	"time"

	"boxmes/core/internal/model"
)

// Trust is the abuse-report part of Store.
type Trust interface {
	PutAbuseReport(ctx context.Context, r *model.AbuseReport) error
	GetAbuseReport(ctx context.Context, id string) (*model.AbuseReport, error)
	// OpenAbuseReport returns the open report with that dedupe key (detector
	// findings are reported once until resolved).
	OpenAbuseReport(ctx context.Context, dedupeKey string) (*model.AbuseReport, error)
	ListAbuseReports(ctx context.Context, f AbuseFilter) ([]*model.AbuseReport, error)
}

// AbuseFilter narrows ListAbuseReports.
type AbuseFilter struct {
	Status      string
	WorkspaceID string
	Limit       int
}

func (s *SQL) PutAbuseReport(ctx context.Context, r *model.AbuseReport) error {
	if r.CreatedAt.IsZero() {
		r.CreatedAt = time.Now().UTC()
	}
	return s.putDoc(ctx, "abuse_reports", r.ID, r.CreatedAt, map[string]any{"workspace_id": r.WorkspaceID, "box_id": r.BoxID, "status": r.Status, "dedupe_key": r.DedupeKey}, abuseDoc{*r, r.DedupeKey})
}

// abuseDoc keeps the dedupe key in the stored doc (it is hidden from JSON output).
type abuseDoc struct {
	model.AbuseReport
	Dedupe string `json:"dedupe_key,omitempty"`
}

func unAbuse(d *abuseDoc, err error) (*model.AbuseReport, error) {
	if err != nil {
		return nil, err
	}
	r := d.AbuseReport
	r.DedupeKey = d.Dedupe
	return &r, nil
}

func (s *SQL) GetAbuseReport(ctx context.Context, id string) (*model.AbuseReport, error) {
	return unAbuse(getDoc[abuseDoc](ctx, s, "abuse_reports", "id=?", id))
}

func (s *SQL) OpenAbuseReport(ctx context.Context, key string) (*model.AbuseReport, error) {
	if key == "" {
		return nil, model.ErrNoRows
	}
	return unAbuse(getDoc[abuseDoc](ctx, s, "abuse_reports", "dedupe_key=? AND status=?", key, model.AbuseOpen))
}

func (s *SQL) ListAbuseReports(ctx context.Context, f AbuseFilter) ([]*model.AbuseReport, error) {
	var where []string
	var args []any
	if f.Status != "" {
		where, args = append(where, "status=?"), append(args, f.Status)
	}
	if f.WorkspaceID != "" {
		where, args = append(where, "workspace_id=?"), append(args, f.WorkspaceID)
	}
	if f.Limit <= 0 || f.Limit > 1000 {
		f.Limit = 200
	}
	l, err := listDocs[abuseDoc](ctx, s, "abuse_reports", strings.Join(where, " AND "), fmt.Sprintf("created_at DESC LIMIT %d", f.Limit), args...)
	if err != nil {
		return nil, err
	}
	out := make([]*model.AbuseReport, 0, len(l))
	for _, d := range l {
		r, _ := unAbuse(d, nil)
		out = append(out, r)
	}
	return out, nil
}
