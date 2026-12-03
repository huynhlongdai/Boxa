package api

// v2.4 in-app feedback inbox (temporary dev tool): the dashboard widget posts
// reports; platform admins triage and export them.

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"boxmes/core/internal/manager"
	"boxmes/core/internal/model"
	"boxmes/core/internal/store"
)

// routesFeedback are mounted in the authenticated /v1 group.
func (s *Server) routesFeedback(r chi.Router) {
	r.Post("/feedback", s.submitFeedback)
}

// routesFeedbackAdmin are mounted inside /v1/admin (adminOnly).
func (s *Server) routesFeedbackAdmin(r chi.Router) {
	r.Get("/feedback", s.listFeedback)
	r.Get("/feedback/export", s.exportFeedback)
	r.Get("/feedback/{id}", s.getFeedback)
	r.Patch("/feedback/{id}", s.patchFeedback)
	r.Get("/feedback/{id}/images/{n}", s.feedbackImage)
}

func (s *Server) submitFeedback(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, manager.FeedbackMaxBodyBytes)
	var in manager.FeedbackInput
	ct, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if ct == "multipart/form-data" {
		if err := r.ParseMultipartForm(manager.FeedbackMaxBodyBytes); err != nil {
			writeErr(w, r, feedbackBodyErr(err))
			return
		}
		f := r.MultipartForm
		get := func(k string) string {
			if v := f.Value[k]; len(v) > 0 {
				return v[0]
			}
			return ""
		}
		in.Kind, in.Title, in.Body = get("kind"), get("title"), get("body")
		if c := strings.TrimSpace(get("context")); c != "" {
			in.Context = json.RawMessage(c)
		}
		files := append(f.File["images"], f.File["image"]...)
		if len(files) > manager.FeedbackMaxImages {
			writeErr(w, r, model.E(model.ErrInvalid, "at most %d images per report", manager.FeedbackMaxImages))
			return
		}
		for _, fh := range files {
			fd, err := fh.Open()
			if err != nil {
				writeErr(w, r, model.E(model.ErrInvalid, "cannot read body"))
				return
			}
			b, err := io.ReadAll(io.LimitReader(fd, manager.FeedbackMaxImageBytes+1))
			fd.Close()
			if err != nil {
				writeErr(w, r, model.E(model.ErrInvalid, "cannot read body"))
				return
			}
			in.AddImage(b)
		}
	} else {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			writeErr(w, r, feedbackBodyErr(err))
			return
		}
		if err := json.Unmarshal(body, &in); err != nil {
			writeErr(w, r, model.EH(model.ErrInvalid, "Send a JSON body matching the API contract.", "invalid JSON: %v", err))
			return
		}
	}
	v, err := s.M.SubmitFeedback(r.Context(), pr(r), in)
	reply(w, r, 201, v, err)
}

func feedbackBodyErr(err error) error {
	var mbe *http.MaxBytesError
	if errors.As(err, &mbe) {
		return model.EH(model.ErrInvalid, "Send at most 3 compressed images (JPEG or WebP).", "feedback request is larger than %d MB", manager.FeedbackMaxBodyBytes>>20)
	}
	return model.E(model.ErrInvalid, "cannot read body")
}

func feedbackFilter(r *http.Request) store.FeedbackFilter {
	q := r.URL.Query()
	return store.FeedbackFilter{Status: q.Get("status"), Since: parseTime(q.Get("since"), false), Limit: qint(r, "limit"), Offset: qint(r, "offset")}
}

func (s *Server) listFeedback(w http.ResponseWriter, r *http.Request) {
	l, err := s.M.ListFeedback(r.Context(), pr(r), feedbackFilter(r))
	if err != nil {
		writeErr(w, r, err)
		return
	}
	list(w, l)
}

func (s *Server) exportFeedback(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.ExportFeedback(r.Context(), pr(r), feedbackFilter(r))
	reply(w, r, 200, v, err)
}

func (s *Server) getFeedback(w http.ResponseWriter, r *http.Request) {
	v, err := s.M.GetFeedback(r.Context(), pr(r), chi.URLParam(r, "id"))
	reply(w, r, 200, v, err)
}

func (s *Server) patchFeedback(w http.ResponseWriter, r *http.Request) {
	var in manager.FeedbackPatch
	if err := decode(r, &in); err != nil {
		writeErr(w, r, err)
		return
	}
	v, err := s.M.PatchFeedback(r.Context(), pr(r), chi.URLParam(r, "id"), in)
	reply(w, r, 200, v, err)
}

func (s *Server) feedbackImage(w http.ResponseWriter, r *http.Request) {
	n, err := strconv.Atoi(chi.URLParam(r, "n"))
	if err != nil || n < 1 {
		writeErr(w, r, model.E(model.ErrInvalid, "image number must be 1, 2 or 3"))
		return
	}
	mt, b, err := s.M.FeedbackImage(r.Context(), pr(r), chi.URLParam(r, "id"), n)
	if err != nil {
		writeErr(w, r, err)
		return
	}
	w.Header().Set("Content-Type", mt)
	w.Header().Set("Content-Length", strconv.Itoa(len(b)))
	w.Header().Set("Cache-Control", "private, max-age=3600")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Write(b)
}

const feedbackDesc = "v2.4 in-app feedback inbox (temporary developer tool)."

var feedbackP = param{"id", "path", "string", "Feedback id (fb_…)", true}

func init() {
	ops = append(ops,
		op{Method: "POST", Path: "/v1/feedback", Summary: "Send a bug report, idea or request from the in-app widget", Tag: "feedback", Status: 201,
			Req: manager.FeedbackInput{}, Resp: manager.FeedbackReceipt{},
			Desc: feedbackDesc + " Needs a signed-in session or key, and feedback enabled for the caller (BOXMES_FEEDBACK: admin = platform admins only (default), all = everyone, off; GET /v1/auth/me returns feedback:true when on). JSON with base64 images (a data: URL is accepted) or multipart/form-data (fields kind, title, body, context as a JSON string; files images). kind: bug | idea | request. At most 3 images (JPEG, PNG, WebP or GIF, 2 MB each), 10 MB per request, context ≤ 64 KB; 30 reports per user an hour."},
		op{Method: "GET", Path: "/v1/admin/feedback", Summary: "Feedback inbox, newest first (platform admin)", Tag: "admin", Resp: model.Feedback{}, List: true,
			Params: []param{qp("status", "string", "new | in_progress | done"), qp("since", "string", "RFC 3339 time or YYYY-MM-DD: created at or after"), qp("limit", "integer", "default 50, max 500"), qp("offset", "integer", "skip this many (paging)")},
			Desc:   feedbackDesc + " Image bytes are not included: images lists {n, mime, size}; fetch each with GET /v1/admin/feedback/{id}/images/{n}."},
		op{Method: "GET", Path: "/v1/admin/feedback/export", Summary: "Export feedback with images as base64 (back up before a redeploy) (platform admin)", Tag: "admin", Resp: manager.FeedbackExport{},
			Params: []param{qp("status", "string", "new | in_progress | done"), qp("since", "string", "RFC 3339 time or YYYY-MM-DD"), qp("limit", "integer", "default and max 500"), qp("offset", "integer", "skip this many")},
			Desc:   feedbackDesc + " The hosted SQLite is wiped on deploy: pull this (scripts/feedback-pull.sh) before every redeploy."},
		op{Method: "GET", Path: "/v1/admin/feedback/{id}", Summary: "One feedback report (platform admin)", Tag: "admin", Resp: model.Feedback{}, Params: []param{feedbackP}, Desc: feedbackDesc},
		op{Method: "PATCH", Path: "/v1/admin/feedback/{id}", Summary: "Set a feedback report's status and/or reply note (platform admin)", Tag: "admin",
			Req: manager.FeedbackPatch{}, Resp: model.Feedback{}, Params: []param{feedbackP}, Desc: feedbackDesc + " status: new | in_progress | done."},
		op{Method: "GET", Path: "/v1/admin/feedback/{id}/images/{n}", Summary: "Image n (1-based) of a feedback report (platform admin)", Tag: "admin", Content: "image/*",
			Params: []param{feedbackP, {"n", "path", "integer", "image number, 1-3", true}}, Desc: feedbackDesc},
	)
}
