package api

// v2.2 trust & safety (M18): public abuse form, kill switch, abuse report
// queue for platform admins.

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

// routesTrustPublic are mounted in /v1 without auth.
func (s *Server) routesTrustPublic(r chi.Router) {
	r.Post("/abuse/reports", s.submitAbuse)
}

// routesTrustAdmin are mounted inside /v1/admin (adminOnly).
func (s *Server) routesTrustAdmin(r chi.Router) {
	r.Post("/workspaces/{id}/suspend", s.suspendWorkspace)
	r.Post("/workspaces/{id}/unsuspend", s.unsuspendWorkspace)
	r.Get("/abuse/reports", s.listAbuse)
	r.Get("/abuse/reports/{id}", s.getAbuse)
	r.Post("/abuse/reports/{id}/resolve", s.resolveAbuse)
}

func (s *Server) submitAbuse(w http.ResponseWriter, r *http.Request) {
	var in manager.AbuseReportInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.SubmitAbuseReport(r.Context(), in, clientInfo(r))
	reply(w, r, 202, v, err)
}

func (s *Server) suspendWorkspace(w http.ResponseWriter, r *http.Request) {
	var in manager.SuspendInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.SuspendWorkspace(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 200, v, err)
}

func (s *Server) unsuspendWorkspace(w http.ResponseWriter, r *http.Request) {
	var in manager.UnsuspendInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.UnsuspendWorkspace(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 200, v, err)
}

func (s *Server) listAbuse(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	l, err := s.M.ListAbuseReports(r.Context(), pr(r), store.AbuseFilter{Status: q.Get("status"), WorkspaceID: q.Get("workspace_id"), Limit: qint(r, "limit")})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	list(w, l)
}

func (s *Server) getAbuse(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.GetAbuseReport(r.Context(), pr(r), chi.URLParam(r, "id"))
	reply(w, r, 200, v, err)
}

func (s *Server) resolveAbuse(w http.ResponseWriter, r *http.Request) {
	var in manager.ResolveAbuseInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.ResolveAbuseReport(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 200, v, err)
}

const trustDesc = "v2.2 (M18 trust & safety)."

var abuseP = param{"id", "path", "string", "Abuse report id (abr_…)", true}

func init() {
	ops = append(ops,
		op{Method: "POST", Path: "/v1/abuse/reports", Summary: "Report abuse of a box or public URL (phishing, malware, spam, mining, port scans)", Tag: "trust", NoAuth: true, Status: 202,
			Req: manager.AbuseReportInput{}, Resp: manager.AbuseReceipt{},
			Desc: trustDesc + " No auth (the abuse@ form). kind: " + strings.Join(model.AbuseKinds, " | ") + ". Give url (a gateway URL is matched to its box) or box_id, and detail. Rate limited per IP (10 an hour). The answer never says whether a box matched."},
		op{Method: "POST", Path: "/v1/admin/workspaces/{id}/suspend", Summary: "Kill switch: suspend a workspace and sleep its running boxes (platform admin)", Tag: "admin",
			Req: manager.SuspendInput{}, Resp: manager.SuspendResult{}, Params: []param{wsP},
			Desc: trustDesc + " reason is required. A suspended workspace cannot create or wake boxes and its members may only read. keep_boxes leaves running boxes alone; report_id marks that abuse report actioned; the owner is mailed unless notify_owner is false."},
		op{Method: "POST", Path: "/v1/admin/workspaces/{id}/unsuspend", Summary: "Lift the kill switch (boxes stay asleep until woken) (platform admin)", Tag: "admin",
			Req: manager.UnsuspendInput{}, Resp: model.Workspace{}, Params: []param{wsP}, Desc: trustDesc},
		op{Method: "GET", Path: "/v1/admin/abuse/reports", Summary: "Abuse report queue: detector findings, public reports, admin actions (platform admin)", Tag: "admin",
			Resp: model.AbuseReport{}, List: true,
			Params: []param{qp("status", "string", "open | actioned | dismissed"), qp("workspace_id", "string", "ws_…"), qp("limit", "integer", "default 200, max 1000")},
			Desc:   trustDesc + " Newest first. The detector (BOXMES_TRUST=on) opens a mining report when a box holds BOXMES_TRUST_CPU_PCT of its vCPUs for BOXMES_TRUST_CPU_MINUTES; in an untrusted workspace it also sleeps the box and suspends the workspace (auto_actions)."},
		op{Method: "GET", Path: "/v1/admin/abuse/reports/{id}", Summary: "One abuse report (platform admin)", Tag: "admin", Resp: model.AbuseReport{}, Params: []param{abuseP}, Desc: trustDesc},
		op{Method: "POST", Path: "/v1/admin/abuse/reports/{id}/resolve", Summary: "Close an abuse report: dismiss, noted, sleep_box, terminate_box or suspend_workspace (platform admin)", Tag: "admin",
			Req: manager.ResolveAbuseInput{}, Resp: model.AbuseReport{}, Params: []param{abuseP}, Desc: trustDesc + " Only open reports can be resolved."},
	)
}
