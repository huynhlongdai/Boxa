package api

// v2.1 billing (M15): wallet, checkout, auto top-up, transactions,
// invoices, customer portal, the provider webhook (no auth, signature
// verified) and the admin credit grant.

import (
	"io"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"boxmes/core/internal/billing"
	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

// routesBillingPublic are mounted in /v1 without auth.
func (s *Server) routesBillingPublic(r chi.Router) {
	r.Post("/billing/webhooks/polar", s.billingWebhook("polar"))
}

// routesBilling need a key or session.
func (s *Server) routesBilling(r chi.Router) {
	r.Get("/billing", s.getBilling)
	r.Post("/billing/checkout", s.billingCheckout)
	r.Put("/billing/auto-topup", s.billingAutoTopup)
	r.Get("/billing/transactions", s.billingTransactions)
	r.Get("/billing/invoices", s.billingInvoices)
	r.Post("/billing/portal", s.billingPortal)
}

// routesBillingAdmin are mounted inside /v1/admin (adminOnly).
func (s *Server) routesBillingAdmin(r chi.Router) {
	r.Post("/workspaces/{id}/credits", s.adminCredits)
}

// rateGroup is the endpoint group of a request for the per-workspace rate
// limit (M16).
func rateGroup(r *http.Request) string {
	p := strings.TrimPrefix(r.URL.Path, "/v1")
	switch {
	case p == "/mcp" || p == "/a2a":
		return "agent"
	case strings.HasPrefix(p, "/billing"):
		return "billing"
	case r.Method == http.MethodPost && (p == "/boxes" || strings.HasSuffix(p, "/fork") || strings.HasSuffix(p, "/clone") || strings.HasSuffix(p, "/restore")):
		return "boxes:create"
	case strings.Contains(p, "/exec") || strings.Contains(p, "/files") || strings.HasSuffix(p, "/grep") || strings.HasPrefix(p, "/jobs") || strings.HasPrefix(p, "/logs"):
		return "exec"
	case r.Method == http.MethodGet || r.Method == http.MethodHead:
		return "read"
	}
	return "write"
}

func (s *Server) getBilling(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.Billing(r.Context(), pr(r))
	reply(w, r, 200, v, err)
}

func (s *Server) billingCheckout(w http.ResponseWriter, r *http.Request) {
	var in manager.CheckoutInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.Checkout(r.Context(), pr(r), in)
	reply(w, r, 201, v, err)
}

func (s *Server) billingAutoTopup(w http.ResponseWriter, r *http.Request) {
	var in manager.AutoTopupInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.PutAutoTopup(r.Context(), pr(r), in)
	reply(w, r, 200, v, err)
}

func (s *Server) billingTransactions(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	l, err := s.M.Transactions(r.Context(), pr(r), store.CreditTxFilter{Type: q.Get("type"), From: parseTime(q.Get("from"), false), To: parseTime(q.Get("to"), true), Limit: qint(r, "limit")})
	if err != nil {
		writeErr(w, r, err)
		return
	}
	list(w, l)
}

func (s *Server) billingInvoices(w http.ResponseWriter, r *http.Request) {
	l, err := s.M.Invoices(r.Context(), pr(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	list(w, l)
}

func (s *Server) billingPortal(w http.ResponseWriter, r *http.Request) {
	var in manager.PortalInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.Portal(r.Context(), pr(r), in)
	reply(w, r, 200, v, err)
}

func (s *Server) billingWebhook(provider string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			writeErr(w, r, model.E(model.ErrInvalid, "cannot read body"))
			return
		}
		v, err := s.M.BillingWebhook(r.Context(), provider, r.Header, body)
		reply(w, r, 200, v, err)
	}
}

func (s *Server) adminCredits(w http.ResponseWriter, r *http.Request) {
	var in manager.AdminCreditInput
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	if in.Key == "" {
		in.Key = r.Header.Get("Idempotency-Key")
	}
	v, err := s.M.AdminCredit(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 201, v, err)
}

const billingDesc = "v2.1 (M15). 1 credit = $0.01. Off unless BOXMES_BILLING=on; workspaces on the unlimited plan are never billed. Reads need the view permission (viewer included); writes need billing:write (owner, admin, billing role; workspace key scope billing:write)."

var wsP = param{"id", "path", "string", "Workspace id (ws_…)", true}

func init() {
	ops = append(ops,
		op{Method: "GET", Path: "/v1/billing", Summary: "Wallet of the workspace: balance, free credit, auto top-up, low-balance / payment-required state, burn rate and runway, top-up tier, packs, plan prices, sale prices", Tag: "billing",
			Resp: manager.BillingView{}, Desc: billingDesc + " With billing off: {enabled:false, plan, packs, plans, prices, tier}."},
		op{Method: "POST", Path: "/v1/billing/checkout", Summary: "Start a hosted checkout for a credit pack (5/20/50/100/500 USD) or a plan (pro, team)", Tag: "billing", Status: 201,
			Req: manager.CheckoutInput{}, Resp: manager.CheckoutView{},
			Desc: billingDesc + " Redirect the user to url. Credit lands when the provider's order.paid webhook arrives (1 credit per US cent paid before tax; plans: their included credit). The fake provider (BOXMES_BILLING_PROVIDER=fake) completes at once: status succeeded and billing holds the new wallet."},
		op{Method: "PUT", Path: "/v1/billing/auto-topup", Summary: "Auto top-up (charge the saved payment method below a threshold) and the low-balance alert threshold", Tag: "billing",
			Req: manager.AutoTopupInput{}, Resp: manager.BillingView{},
			Desc: billingDesc + " amount_usd ≥ 5 when enabled. Polar charges off-session (needs a first checkout and the organization feature off_session_charges_enabled); a failed attempt is retried after 1 h and reported in auto_topup.last_error."},
		op{Method: "GET", Path: "/v1/billing/transactions", Summary: "Credit history: top-ups, usage debits, grants, refunds, adjustments, expiries (newest first)", Tag: "billing",
			Resp: model.CreditTx{}, List: true,
			Params: []param{qp("type", "string", strings.Join(model.TxTypes, " | ")), qp("from", "string", "RFC 3339 or YYYY-MM-DD"), qp("to", "string", "RFC 3339 or YYYY-MM-DD (inclusive day)"), qp("limit", "integer", "default 100, max 1000")},
			Desc:   billingDesc},
		op{Method: "GET", Path: "/v1/billing/invoices", Summary: "Invoices issued by the payment provider (merchant of record) with their PDF URL when available", Tag: "billing",
			Resp: model.Invoice{}, List: true, Desc: billingDesc},
		op{Method: "POST", Path: "/v1/billing/portal", Summary: "Link to the payment provider's customer portal (payment methods, receipts, subscription)", Tag: "billing",
			Req: manager.PortalInput{}, Resp: billing.PortalSession{}, Desc: billingDesc + " 404 until the workspace paid once (no customer at the provider yet)."},
		op{Method: "POST", Path: "/v1/billing/webhooks/polar", Summary: "Polar webhook (Standard Webhooks signature, de-duplicated by webhook-id)", Tag: "billing", NoAuth: true,
			Resp: manager.WebhookResult{},
			Desc: "No auth: the webhook-signature header is verified with BOXMES_POLAR_WEBHOOK_SECRET (±5 min timestamp tolerance); a bad signature is 403. Events: order.paid (credit), order.refunded / order.updated (refund, invoice), subscription.active|created|uncanceled (plan) and subscription.revoked (back to the default plan); others are acknowledged and ignored. A replayed event answers {duplicate:true} and changes nothing. 404 while billing is off."},
		op{Method: "POST", Path: "/v1/admin/workspaces/{id}/credits", Summary: "Grant or deduct credit (platform admin)", Tag: "admin", Status: 201,
			Req: manager.AdminCreditInput{}, Resp: model.CreditTx{}, Params: []param{wsP},
			Desc: "amount_usd > 0 → grant (optional expires_in_days; spent before paid credit), < 0 → adjust; type topup records an offline payment (counts toward the top-up tier). reason is required. idempotency_key (or the Idempotency-Key header) makes a retry a no-op."},
	)
}
