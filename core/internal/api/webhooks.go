package api

// v2.2 customer webhooks (M19) and the workspace audit log (M20).

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

// routesWebhooks are mounted in the authenticated /v1 group.
func (s *Server) routesWebhooks(r chi.Router) {
	r.Get("/webhooks/event-types", s.webhookEventTypes)
	r.Get("/webhooks", s.listWebhooks)
	r.Post("/webhooks", s.createWebhook)
	r.Get("/webhooks/deliveries/{delivery_id}", s.getWebhookDelivery)
	r.Post("/webhooks/deliveries/{delivery_id}/redeliver", s.redeliverWebhook)
	r.Get("/webhooks/{id}", s.getWebhook)
	r.Patch("/webhooks/{id}", s.patchWebhook)
	r.Delete("/webhooks/{id}", s.deleteWebhook)
	r.Post("/webhooks/{id}/rotate-secret", s.rotateWebhookSecret)
	r.Post("/webhooks/{id}/test", s.testWebhook)
	r.Get("/webhooks/{id}/deliveries", s.listWebhookDeliveries)
	r.Get("/workspaces/current/audit/export", s.exportAudit)
}

func (s *Server) webhookEventTypes(w http.ResponseWriter, r *http.Request) {
	list(w, s.M.WebhookEventCatalog())
}

func (s *Server) listWebhooks(w http.ResponseWriter, r *http.Request) {
	l, err := s.M.ListWebhooks(r.Context(), pr(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	list(w, l)
}

func (s *Server) createWebhook(w http.ResponseWriter, r *http.Request) {
	var in manager.WebhookInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.CreateWebhook(r.Context(), pr(r), in)
	reply(w, r, 201, v, err)
}

func (s *Server) getWebhook(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.GetWebhook(r.Context(), pr(r), chi.URLParam(r, "id"))
	reply(w, r, 200, v, err)
}

func (s *Server) patchWebhook(w http.ResponseWriter, r *http.Request) {
	var in manager.WebhookInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.PatchWebhook(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 200, v, err)
}

func (s *Server) deleteWebhook(w http.ResponseWriter, r *http.Request) {
	if err := s.M.DeleteWebhook(r.Context(), pr(r), chi.URLParam(r, "id")); err != nil {
		writeErr(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) rotateWebhookSecret(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.RotateWebhookSecret(r.Context(), pr(r), chi.URLParam(r, "id"))
	reply(w, r, 200, v, err)
}

func (s *Server) testWebhook(w http.ResponseWriter, r *http.Request) {
	var in manager.WebhookTestInput
	if r.ContentLength != 0 {
		if err := decode(r, &in); err != nil {
			writeErr(w, r, err)
			return
		}
	}
	v, err := s.M.TestWebhook(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 200, v, err)
}

func (s *Server) listWebhookDeliveries(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	l, err := s.M.ListWebhookDeliveries(r.Context(), pr(r), chi.URLParam(r, "id"),
		store.DeliveryFilter{Status: q.Get("status"), EventType: q.Get("event"), Limit: qint(r, "limit")})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	list(w, l)
}

func (s *Server) getWebhookDelivery(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.GetWebhookDelivery(r.Context(), pr(r), chi.URLParam(r, "delivery_id"))
	reply(w, r, 200, v, err)
}

func (s *Server) redeliverWebhook(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.RedeliverWebhook(r.Context(), pr(r), chi.URLParam(r, "delivery_id"))
	reply(w, r, 200, v, err)
}

// ---- audit (M20) ----

func auditFilter(r *http.Request) manager.AuditFilter {
	q := r.URL.Query()
	f := manager.AuditFilter{ActorKind: q.Get("actor_kind")}
	f.Actor, f.Type, f.BoxID, f.AgentID = q.Get("actor"), q.Get("type"), q.Get("box"), q.Get("agent")
	f.IP, f.Query, f.Before, f.Limit = q.Get("ip"), q.Get("q"), q.Get("before"), qint(r, "limit")
	f.From, f.To = parseTime(q.Get("from"), false), parseTime(q.Get("to"), true)
	if t := strings.TrimSpace(q.Get("types")); t != "" {
		for _, x := range strings.Split(t, ",") {
			if x = strings.TrimSpace(x); x != "" {
				f.Types = append(f.Types, x)
			}
		}
	}
	return f
}

func (s *Server) workspaceAudit(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.WorkspaceAuditPage(r.Context(), pr(r), auditFilter(r))
	reply(w, r, 200, v, err)
}

func (s *Server) exportAudit(w http.ResponseWriter, r *http.Request) {
	format := r.URL.Query().Get("format")
	if format == "" {
		format = "csv"
	}
	ct, ext := "text/csv; charset=utf-8", "csv"
	if format != "csv" {
		ct, ext = "application/x-ndjson", "ndjson"
	}
	rows, err := s.M.ExportAudit(r.Context(), pr(r), auditFilter(r), format)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Disposition", `attachment; filename="boxmes-audit.`+ext+`"`)
	manager.WriteAuditExport(w, rows, format)
}

const whDesc = "v2.2 (M19 customer webhooks). Needs webhooks:write (owner, admin; key scope webhooks:write)."

var (
	whP  = param{"id", "path", "string", "Webhook endpoint id (whk_…)", true}
	whdP = param{"delivery_id", "path", "string", "Delivery id (whd_…)", true}
)

func init() {
	auditParams := []param{qp("actor", "string", "exact actor (user:usr_…, key:key_…, agent:agt_…, admin, system)"),
		qp("actor_kind", "string", strings.Join(manager.AuditActorKinds, " | ")), qp("type", "string", "event type prefix (box., member., webhook.)"),
		qp("types", "string", "comma-separated exact event types"), qp("box", "string", "box id"), qp("agent", "string", "agent id"),
		qp("ip", "string", "caller IP"), qp("q", "string", "text in the message"), qp("from", "string", "RFC 3339 or YYYY-MM-DD (inclusive)"),
		qp("to", "string", "RFC 3339 or YYYY-MM-DD (inclusive day)")}
	ops = append(ops,
		op{Method: "GET", Path: "/v1/webhooks/event-types", Summary: "Event types a webhook endpoint can subscribe to", Tag: "webhooks", Resp: model.WebhookEventType{}, List: true,
			Desc: "v2.2 (M19). Subscribe with exact types, \"<group>.*\" or \"*\"."},
		op{Method: "GET", Path: "/v1/webhooks", Summary: "Webhook endpoints of the workspace", Tag: "webhooks", Resp: model.WebhookEndpoint{}, List: true, Desc: whDesc},
		op{Method: "POST", Path: "/v1/webhooks", Summary: "Register a webhook endpoint (the signing secret is shown once)", Tag: "webhooks", Status: 201,
			Req: manager.WebhookInput{}, Resp: manager.WebhookCreated{},
			Desc: whDesc + " url must be https:// and public (BOXMES_WEBHOOK_ALLOW_HTTP / _ALLOW_PRIVATE for self-host). events is required. Counts against the plan's max_webhooks. Each delivery is a POST with X-Boxmes-Event, X-Boxmes-Event-Id, X-Boxmes-Delivery, X-Boxmes-Timestamp and X-Boxmes-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, \"<t>.<raw body>\")>. 2xx = delivered; anything else retries for about 24 h (30s, 2m, 10m, 30m, 1h, 2h, 4h, 8h, 8h). 10 deliveries failed for good in a row, or one 410 Gone, disable the endpoint."},
		op{Method: "GET", Path: "/v1/webhooks/{id}", Summary: "One webhook endpoint with its delivery health", Tag: "webhooks", Resp: model.WebhookEndpoint{}, Params: []param{whP}, Desc: whDesc},
		op{Method: "PATCH", Path: "/v1/webhooks/{id}", Summary: "Change url, events, description; enabled=false pauses, enabled=true re-enables (and resets the failure count)", Tag: "webhooks",
			Req: manager.WebhookInput{}, Resp: model.WebhookEndpoint{}, Params: []param{whP}, Desc: whDesc},
		op{Method: "DELETE", Path: "/v1/webhooks/{id}", Summary: "Delete a webhook endpoint (queued deliveries fail)", Tag: "webhooks", Status: 204, Params: []param{whP}, Desc: whDesc},
		op{Method: "POST", Path: "/v1/webhooks/{id}/rotate-secret", Summary: "New signing secret; the previous one keeps signing as a second v1= for 24 h", Tag: "webhooks",
			Resp: manager.WebhookCreated{}, Params: []param{whP}, Desc: whDesc},
		op{Method: "POST", Path: "/v1/webhooks/{id}/test", Summary: "Send one signed sample event now and return the delivery (one attempt)", Tag: "webhooks",
			Req: manager.WebhookTestInput{}, Resp: model.WebhookDelivery{}, Params: []param{whP},
			Desc: whDesc + " event: a catalog type to imitate (default webhook.test). data.test is true. Works on a paused endpoint."},
		op{Method: "GET", Path: "/v1/webhooks/{id}/deliveries", Summary: "Delivery log of an endpoint (newest first, kept 30 days)", Tag: "webhooks",
			Resp: model.WebhookDelivery{}, List: true,
			Params: []param{whP, qp("status", "string", "pending | retrying | succeeded | failed"), qp("event", "string", "event type"), qp("limit", "integer", "default 100, max 1000")}, Desc: whDesc},
		op{Method: "GET", Path: "/v1/webhooks/deliveries/{delivery_id}", Summary: "One delivery with every attempt (status, duration, first 1 KiB of the answer)", Tag: "webhooks",
			Resp: model.WebhookDelivery{}, Params: []param{whdP}, Desc: whDesc},
		op{Method: "POST", Path: "/v1/webhooks/deliveries/{delivery_id}/redeliver", Summary: "Send a past delivery again now (same event id, new delivery id, one attempt)", Tag: "webhooks",
			Resp: model.WebhookDelivery{}, Params: []param{whdP}, Desc: whDesc},
		op{Method: "GET", Path: "/v1/workspaces/current/audit/export", Summary: "Export the workspace audit log as CSV or NDJSON (owner, admin, auditor)", Tag: "workspaces", Content: "text/csv",
			Params: append(auditParams, qp("format", "string", "csv (default) | json (NDJSON, one entry per line)")),
			Desc:   "v2.2 (M20). Oldest first, at most 50 000 rows; narrow with from/to. Records an audit.exported event."},
	)
}
