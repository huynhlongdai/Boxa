package manager

// v2.2 workspace audit log (M20 P0): the events table is append-only (no API
// edits or deletes; only the retention job removes rows older than the plan's
// audit_retention_days). The workspace view adds who (actor kind + label),
// the caller IP, the target object and the outcome, with filters, a cursor
// and CSV / NDJSON export.

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"io"
	"strings"
	"time"

	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

// AuditEntry is one row of GET /v1/workspaces/current/audit (an event plus
// derived fields; every pre-v2.2 event field is still there).
type AuditEntry struct {
	*model.Event
	ActorKind  string       `json:"actor_kind"`            // user | key | agent | admin | system | other
	ActorLabel string       `json:"actor_label,omitempty"` // email, key name, agent name
	Target     *AuditTarget `json:"target,omitempty"`
	Outcome    string       `json:"outcome"` // success | failure
}

// AuditTarget is the object an event is about.
type AuditTarget struct {
	Kind string `json:"kind"` // box | agent | webhook | approval | abuse_report | member | key
	ID   string `json:"id"`
}

// AuditFilter is the query of the audit endpoints.
type AuditFilter struct {
	store.EventFilter
	ActorKind string
}

// AuditPage is the list envelope with a cursor.
type AuditPage = model.List[*AuditEntry]

// AuditActorKinds lists accepted actor_kind filters.
var AuditActorKinds = []string{"user", "key", "agent", "admin", "system", "other"}

func actorKind(a string) string {
	switch {
	case strings.HasPrefix(a, "user:"):
		return "user"
	case strings.HasPrefix(a, "key:"):
		return "key"
	case strings.HasPrefix(a, "agent:"):
		return "agent"
	case a == "admin":
		return "admin"
	case a == "system" || a == "job" || a == "billing" || a == "trust" || a == "webhooks" || a == "reaper" || a == "scheduler":
		return "system"
	}
	return "other"
}

func auditOutcome(t string) string {
	if strings.Contains(t, "fail") || strings.HasSuffix(t, ".exceeded") || strings.HasSuffix(t, ".payment_required") || strings.HasSuffix(t, ".invalid") {
		return "failure"
	}
	return "success"
}

func auditTarget(e *model.Event) *AuditTarget {
	if e.BoxID != nil && *e.BoxID != "" {
		return &AuditTarget{"box", *e.BoxID}
	}
	for _, k := range []struct{ key, kind string }{{"endpoint_id", "webhook"}, {"approval_id", "approval"}, {"report_id", "abuse_report"}, {"key_id", "key"}, {"user_id", "member"}} {
		if v, ok := e.Data[k.key].(string); ok && v != "" {
			return &AuditTarget{k.kind, v}
		}
	}
	if e.AgentID != nil && *e.AgentID != "" {
		return &AuditTarget{"agent", *e.AgentID}
	}
	return nil
}

// auditLabels resolves actor labels once per call.
type auditLabels struct {
	m     *Manager
	ctx   context.Context
	cache map[string]string
}

func (l *auditLabels) label(actor string) string {
	if v, ok := l.cache[actor]; ok {
		return v
	}
	v := ""
	kind, id, _ := strings.Cut(actor, ":")
	switch kind {
	case "user":
		if u, err := l.m.Store.GetUser(l.ctx, id); err == nil {
			v = u.Email
		}
	case "key":
		if k, err := l.m.Store.GetKey(l.ctx, id); err == nil {
			v = k.Name
			if v == "" {
				v = k.Prefix
			}
		}
	case "agent":
		if a, err := l.m.Store.GetAgent(l.ctx, id); err == nil {
			v = a.Name
		}
	}
	l.cache[actor] = v
	return v
}

func (m *Manager) auditRows(ctx context.Context, p *Principal, f AuditFilter) ([]*AuditEntry, error) {
	if err := p.Can(PermAudit); err != nil {
		return nil, err
	}
	ws, err := p.TargetWS()
	if err != nil {
		return nil, err
	}
	f.WorkspaceID = ws
	if f.ActorKind != "" {
		switch f.ActorKind {
		case "user", "key", "agent":
			f.ActorPrefix = f.ActorKind + ":"
		case "admin", "system":
			f.Actor = f.ActorKind
		case "other":
		default:
			return nil, model.EH(model.ErrInvalid, "Use user, key, agent, admin, system or other.", "unknown actor_kind %q", f.ActorKind)
		}
	}
	es, err := m.Store.ListEvents(ctx, f.EventFilter)
	if err != nil {
		return nil, err
	}
	lb := &auditLabels{m: m, ctx: ctx, cache: map[string]string{}}
	out := make([]*AuditEntry, 0, len(es))
	for _, e := range es {
		k := actorKind(e.Actor)
		if f.ActorKind == "other" && k != "other" {
			continue
		}
		out = append(out, &AuditEntry{Event: e, ActorKind: k, ActorLabel: lb.label(e.Actor), Target: auditTarget(e), Outcome: auditOutcome(e.Type)})
	}
	return out, nil
}

// WorkspaceAuditPage is GET /v1/workspaces/current/audit: newest first,
// next_cursor = pass it as ?before= for the next page.
func (m *Manager) WorkspaceAuditPage(ctx context.Context, p *Principal, f AuditFilter) (*AuditPage, error) {
	if f.Limit <= 0 || f.Limit > 1000 {
		f.Limit = 200
	}
	f.Ascending = false
	rows, err := m.auditRows(ctx, p, f)
	if err != nil {
		return nil, err
	}
	pg := model.NewList(rows)
	if len(rows) == f.Limit {
		c := rows[len(rows)-1].ID
		pg.NextCursor = &c
	}
	return &pg, nil
}

// WorkspaceAudit keeps the pre-v2.2 signature (MCP, older callers).
func (m *Manager) WorkspaceAudit(ctx context.Context, p *Principal, f store.EventFilter) ([]*model.Event, error) {
	rows, err := m.auditRows(ctx, p, AuditFilter{EventFilter: f})
	if err != nil {
		return nil, err
	}
	out := make([]*model.Event, len(rows))
	for i, r := range rows {
		out[i] = r.Event
	}
	return out, nil
}

// ExportAudit loads the filtered audit log oldest first (max 50 000 rows)
// for an export and records audit.exported; WriteAuditExport writes it.
func (m *Manager) ExportAudit(ctx context.Context, p *Principal, f AuditFilter, format string) ([]*AuditEntry, error) {
	if format != "csv" && format != "ndjson" && format != "json" {
		return nil, model.EH(model.ErrInvalid, "Use format=csv or format=json.", "unknown export format %q", format)
	}
	f.Ascending = true
	if f.Limit <= 0 || f.Limit > 50000 {
		f.Limit = 50000
	}
	rows, err := m.auditRows(ctx, p, f)
	if err != nil {
		return nil, err
	}
	ws, _ := p.TargetWS()
	m.EmitWS(ctx, ws, p.Actor(), "", "", "audit.exported", "audit log exported ("+format+")", nil, map[string]any{"rows": len(rows), "format": format})
	return rows, nil
}

// WriteAuditExport writes rows as csv or ndjson.
func WriteAuditExport(w io.Writer, rows []*AuditEntry, format string) error {
	if format != "csv" {
		enc := json.NewEncoder(w)
		enc.SetEscapeHTML(false)
		for _, r := range rows {
			if err := enc.Encode(r); err != nil {
				return err
			}
		}
		return nil
	}
	cw := csv.NewWriter(w)
	cw.Write([]string{"id", "ts", "actor", "actor_kind", "actor_label", "ip", "type", "outcome", "target_kind", "target_id", "box_id", "agent_id", "message", "data"})
	for _, r := range rows {
		tk, ti := "", ""
		if r.Target != nil {
			tk, ti = r.Target.Kind, r.Target.ID
		}
		data := ""
		if len(r.Data) > 0 {
			b, _ := json.Marshal(r.Data)
			data = string(b)
		}
		cw.Write([]string{r.ID, r.TS.Format(time.RFC3339), r.Actor, r.ActorKind, r.ActorLabel, r.IP, r.Type, r.Outcome, tk, ti,
			deref(r.BoxID), deref(r.AgentID), r.Message, data})
	}
	cw.Flush()
	return cw.Error()
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// AuditRetentionTick deletes events older than each workspace's
// audit_retention_days (0 = keep forever; platform-wide events are kept).
func (m *Manager) AuditRetentionTick(ctx context.Context) error {
	wss, err := m.Store.ListWorkspaces(ctx)
	if err != nil {
		return err
	}
	now := time.Now().UTC()
	for _, w := range wss {
		q, _ := m.WorkspaceQuota(ctx, w.ID)
		if q.AuditRetentionDays <= 0 {
			continue
		}
		if _, err := m.Store.PruneEvents(ctx, w.ID, now.AddDate(0, 0, -q.AuditRetentionDays)); err != nil {
			return err
		}
	}
	return nil
}
