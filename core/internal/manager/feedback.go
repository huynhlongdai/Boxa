package manager

// v2.4 in-app feedback inbox (temporary dev tool). The dashboard widget posts
// a report (kind, title, notes, up to 3 images, client context); platform
// admins triage it in /admin/feedback; the developer agent pulls it with
// GET /v1/admin/feedback/export (scripts/feedback-pull.sh) before every
// redeploy, since the hosted SQLite is wiped on deploy.

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"boxmes/core/internal/model"
	"boxmes/core/internal/secret"
	"boxmes/core/internal/store"
)

// Feedback limits.
const (
	FeedbackMaxImages     = 3
	FeedbackMaxImageBytes = 2 << 20  // per image, decoded (the widget compresses to ≤ ~1.5 MB)
	FeedbackMaxBodyBytes  = 10 << 20 // whole request (multipart or JSON with base64)
	FeedbackMaxContext    = 64 << 10 // context JSON
	FeedbackPerHour       = 30       // reports per user (or key) per hour
)

// Feedback modes (BOXMES_FEEDBACK).
const (
	FeedbackModeAdmin = "admin"
	FeedbackModeAll   = "all"
	FeedbackModeOff   = "off"
)

// FeedbackMode is the configured mode (admin when unset or unknown).
func (m *Manager) FeedbackMode() string {
	switch strings.ToLower(strings.TrimSpace(m.Cfg.Feedback)) {
	case "all", "on", "everyone":
		return FeedbackModeAll
	case "off", "0", "false", "no", "none":
		return FeedbackModeOff
	}
	return FeedbackModeAdmin
}

// FeedbackEnabled reports whether this caller may send feedback.
func (m *Manager) FeedbackEnabled(p *Principal) bool {
	if p == nil || p.Key == nil {
		return false
	}
	switch m.FeedbackMode() {
	case FeedbackModeAll:
		return true
	case FeedbackModeAdmin:
		return p.Platform
	}
	return false
}

// FeedbackImageInput is one image: base64 data (a data: URL prefix is accepted).
type FeedbackImageInput struct {
	Mime string `json:"mime,omitempty"`
	Data string `json:"data"`
}

// FeedbackInput is POST /v1/feedback (JSON form; multipart sends the same
// fields plus image files).
type FeedbackInput struct {
	Kind    string               `json:"kind"` // bug | idea | request
	Title   string               `json:"title"`
	Body    string               `json:"body,omitempty"`
	Context json.RawMessage      `json:"context,omitempty"`
	Images  []FeedbackImageInput `json:"images,omitempty"`
	// raw holds decoded image bytes (multipart, or after decoding Images).
	raw [][]byte
}

// AddImage attaches decoded image bytes (multipart uploads).
func (in *FeedbackInput) AddImage(b []byte) { in.raw = append(in.raw, b) }

// FeedbackReceipt answers POST /v1/feedback.
type FeedbackReceipt struct {
	ID     string `json:"id"`
	Status string `json:"status"` // new
	Images int    `json:"images"`
}

// FeedbackPatch is PATCH /v1/admin/feedback/{id}.
type FeedbackPatch struct {
	Status *string `json:"status,omitempty"` // new | in_progress | done
	Note   *string `json:"note,omitempty"`
}

// FeedbackExport is GET /v1/admin/feedback/export.
type FeedbackExport struct {
	ExportedAt time.Time         `json:"exported_at"`
	Count      int               `json:"count"`
	Items      []*model.Feedback `json:"items"` // images carry base64 data
}

// feedbackCounters holds the per-user hourly counter of each manager.
var feedbackCounters sync.Map // *Manager → *ipCounter

func (m *Manager) feedbackCounter() *ipCounter {
	c, _ := feedbackCounters.LoadOrStore(m, &ipCounter{})
	return c.(*ipCounter)
}

// clipRunes cuts s to at most n bytes without splitting a UTF-8 rune.
func clipRunes(s string, n int) string {
	if len(s) <= n {
		return s
	}
	s = s[:n]
	for len(s) > 0 && !utf8.ValidString(s) {
		s = s[:len(s)-1]
	}
	return s
}

var feedbackMimes = map[string]bool{"image/jpeg": true, "image/png": true, "image/webp": true, "image/gif": true}

// sniffImage returns the image MIME type of b (by content, not by claim).
func sniffImage(b []byte) (string, error) {
	if len(b) == 0 {
		return "", model.E(model.ErrInvalid, "image %d is empty", 0)
	}
	mt := http.DetectContentType(b)
	if i := strings.IndexByte(mt, ';'); i > 0 {
		mt = mt[:i]
	}
	if !feedbackMimes[mt] {
		return "", model.E(model.ErrInvalid, "images must be JPEG, PNG, WebP or GIF (got %s)", mt)
	}
	return mt, nil
}

// SubmitFeedback stores a report from the in-app widget.
func (m *Manager) SubmitFeedback(ctx context.Context, p *Principal, in FeedbackInput) (*FeedbackReceipt, error) {
	if p == nil || p.Key == nil {
		return nil, model.E(model.ErrUnauthorized, "missing API key")
	}
	if !m.FeedbackEnabled(p) {
		return nil, model.EH(model.ErrPolicyDenied, "The operator enables it with BOXMES_FEEDBACK=all (default: platform admins only).", "feedback is not enabled for this account")
	}
	kind := strings.ToLower(strings.TrimSpace(in.Kind))
	if kind == "" {
		kind = model.FeedbackBug
	}
	if !model.ValidFeedbackKind(kind) {
		return nil, model.E(model.ErrInvalid, "kind must be one of %s", strings.Join(model.FeedbackKinds, ", "))
	}
	title := strings.TrimSpace(in.Title)
	body := strings.TrimSpace(in.Body)
	if title == "" {
		// fall back to the first line of the description
		title = strings.TrimSpace(strings.SplitN(body, "\n", 2)[0])
	}
	if title == "" {
		return nil, model.E(model.ErrInvalid, "title is required")
	}
	var ctxJSON json.RawMessage
	if c := bytes.TrimSpace(in.Context); len(c) > 0 && string(c) != "null" {
		if len(c) > FeedbackMaxContext {
			return nil, model.E(model.ErrInvalid, "context is larger than %d KB", FeedbackMaxContext>>10)
		}
		var obj map[string]any
		if err := json.Unmarshal(c, &obj); err != nil {
			return nil, model.E(model.ErrInvalid, "context must be a JSON object")
		}
		ctxJSON = append(json.RawMessage{}, c...)
	}
	imgs := append([][]byte{}, in.raw...)
	for _, im := range in.Images {
		d := strings.TrimSpace(im.Data)
		if i := strings.Index(d, ";base64,"); strings.HasPrefix(d, "data:") && i > 0 {
			d = d[i+len(";base64,"):]
		}
		b, err := base64.StdEncoding.DecodeString(d)
		if err != nil {
			if b, err = base64.RawStdEncoding.DecodeString(d); err != nil {
				return nil, model.E(model.ErrInvalid, "image %d is not valid base64", len(imgs)+1)
			}
		}
		imgs = append(imgs, b)
	}
	if len(imgs) > FeedbackMaxImages {
		return nil, model.E(model.ErrInvalid, "at most %d images per report", FeedbackMaxImages)
	}
	mimes := make([]string, len(imgs))
	for i, b := range imgs {
		if len(b) > FeedbackMaxImageBytes {
			return nil, model.EH(model.ErrInvalid, "Compress the image (JPEG or WebP) and retry.", "image %d is larger than %d MB", i+1, FeedbackMaxImageBytes>>20)
		}
		if len(b) == 0 {
			return nil, model.E(model.ErrInvalid, "image %d is empty", i+1)
		}
		mt, err := sniffImage(b)
		if err != nil {
			return nil, err
		}
		mimes[i] = mt
	}
	who := p.UserID
	if who == "" {
		who = "key:" + p.Key.ID
	}
	now := time.Now()
	if c := m.feedbackCounter(); c.count(who, time.Hour, now, false) >= FeedbackPerHour {
		return nil, model.E(model.ErrRateLimited, "too many feedback reports (limit %d an hour)", FeedbackPerHour).WithRetry(3600)
	} else {
		c.count(who, time.Hour, now, true)
	}

	f := &model.Feedback{ID: secret.ID("fb"), WorkspaceID: p.WorkspaceID, UserID: p.UserID, Kind: kind,
		Title: clipRunes(title, 200), Body: clipRunes(body, 10000), Context: ctxJSON, Status: model.FeedbackNew}
	if err := m.Store.PutFeedback(ctx, f); err != nil {
		return nil, err
	}
	for i, b := range imgs {
		if err := m.Store.PutFeedbackImage(ctx, f.ID, i+1, mimes[i], b); err != nil {
			return nil, err
		}
	}
	m.EmitData(ctx, p.Actor(), "", "", "feedback.created", kind+": "+f.Title, nil, map[string]any{"feedback_id": f.ID, "kind": kind, "images": len(imgs), "workspace_id": f.WorkspaceID})
	return &FeedbackReceipt{ID: f.ID, Status: f.Status, Images: len(imgs)}, nil
}

// userEmails fills UserEmail from the users table (best effort, cached per call).
func (m *Manager) feedbackEmails(ctx context.Context, l []*model.Feedback) {
	seen := map[string]string{}
	for _, f := range l {
		if f.UserID == "" {
			continue
		}
		e, ok := seen[f.UserID]
		if !ok {
			if u, err := m.Store.GetUser(ctx, f.UserID); err == nil {
				e = u.Email
			}
			seen[f.UserID] = e
		}
		f.UserEmail = e
	}
}

// ListFeedback is GET /v1/admin/feedback (platform admin).
func (m *Manager) ListFeedback(ctx context.Context, p *Principal, f store.FeedbackFilter) ([]*model.Feedback, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	if f.Status != "" && !model.ValidFeedbackStatus(f.Status) {
		return nil, model.E(model.ErrInvalid, "status must be one of %s", strings.Join(model.FeedbackStatuses, ", "))
	}
	l, err := m.Store.ListFeedback(ctx, f)
	if err != nil {
		return nil, err
	}
	m.feedbackEmails(ctx, l)
	return l, nil
}

// GetFeedback is GET /v1/admin/feedback/{id} (platform admin).
func (m *Manager) GetFeedback(ctx context.Context, p *Principal, id string) (*model.Feedback, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	f, err := m.Store.GetFeedback(ctx, id)
	if err != nil {
		return nil, notFound("feedback", id)
	}
	m.feedbackEmails(ctx, []*model.Feedback{f})
	return f, nil
}

// FeedbackImage is GET /v1/admin/feedback/{id}/images/{n} (platform admin).
func (m *Manager) FeedbackImage(ctx context.Context, p *Principal, id string, n int) (string, []byte, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return "", nil, err
	}
	mt, b, err := m.Store.GetFeedbackImage(ctx, id, n)
	if err != nil {
		return "", nil, model.E(model.ErrNotFound, "feedback %s has no image %d", id, n)
	}
	return mt, b, nil
}

// PatchFeedback is PATCH /v1/admin/feedback/{id}: status and/or reply note.
func (m *Manager) PatchFeedback(ctx context.Context, p *Principal, id string, in FeedbackPatch) (*model.Feedback, error) {
	f, err := m.GetFeedback(ctx, p, id)
	if err != nil {
		return nil, err
	}
	if in.Status == nil && in.Note == nil {
		return nil, model.E(model.ErrInvalid, "give status and/or note")
	}
	if in.Status != nil {
		st := strings.ToLower(strings.TrimSpace(*in.Status))
		if !model.ValidFeedbackStatus(st) {
			return nil, model.E(model.ErrInvalid, "status must be one of %s", strings.Join(model.FeedbackStatuses, ", "))
		}
		f.Status = st
	}
	if in.Note != nil {
		f.Note = clipRunes(strings.TrimSpace(*in.Note), 4000)
	}
	f.UpdatedAt = time.Now().UTC()
	if err := m.Store.PutFeedback(ctx, f); err != nil {
		return nil, err
	}
	m.EmitData(ctx, p.Actor(), "", "", "feedback.updated", f.ID+" → "+f.Status, nil, map[string]any{"feedback_id": f.ID, "status": f.Status})
	return f, nil
}

// ExportFeedback is GET /v1/admin/feedback/export: every matching report
// with its images as base64 (back up before a redeploy wipes the database).
func (m *Manager) ExportFeedback(ctx context.Context, p *Principal, f store.FeedbackFilter) (*FeedbackExport, error) {
	if f.Limit <= 0 || f.Limit > 500 {
		f.Limit = 500
	}
	l, err := m.ListFeedback(ctx, p, f)
	if err != nil {
		return nil, err
	}
	for _, fb := range l {
		for i := range fb.Images {
			if _, b, err := m.Store.GetFeedbackImage(ctx, fb.ID, fb.Images[i].N); err == nil {
				fb.Images[i].Data = base64.StdEncoding.EncodeToString(b)
			}
		}
	}
	return &FeedbackExport{ExportedAt: time.Now().UTC(), Count: len(l), Items: l}, nil
}
