package store

// v2.4 in-app feedback inbox: reports and their images (bytes in
// feedback_images, never in the row or its JSON).

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"boxmes/core/internal/model"
)

// FeedbackStore is the feedback part of Store.
type FeedbackStore interface {
	// PutFeedback inserts or updates a report (images are not touched).
	PutFeedback(ctx context.Context, f *model.Feedback) error
	// PutFeedbackImage stores image n (1-based) of a report.
	PutFeedbackImage(ctx context.Context, id string, n int, mime string, data []byte) error
	GetFeedback(ctx context.Context, id string) (*model.Feedback, error)
	ListFeedback(ctx context.Context, f FeedbackFilter) ([]*model.Feedback, error)
	GetFeedbackImage(ctx context.Context, id string, n int) (mime string, data []byte, err error)
}

// FeedbackFilter narrows ListFeedback (newest first).
type FeedbackFilter struct {
	Status string
	Since  time.Time // created at or after
	Limit  int       // default 50, max 500
	Offset int
}

const feedbackCols = "id, workspace_id, user_id, kind, title, body, context, status, note, created_at, updated_at"

func (s *SQL) PutFeedback(ctx context.Context, f *model.Feedback) error {
	now := time.Now().UTC()
	if f.CreatedAt.IsZero() {
		f.CreatedAt = now
	}
	if f.UpdatedAt.IsZero() {
		f.UpdatedAt = f.CreatedAt
	}
	ctxJSON := string(f.Context)
	if ctxJSON == "" {
		ctxJSON = "{}"
	}
	q := `INSERT INTO feedback (` + feedbackCols + `) VALUES (?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, title=excluded.title, body=excluded.body, context=excluded.context,
status=excluded.status, note=excluded.note, updated_at=excluded.updated_at`
	_, err := s.db.ExecContext(ctx, s.rebind(q), f.ID, f.WorkspaceID, f.UserID, f.Kind, f.Title, f.Body, ctxJSON, f.Status, f.Note, FmtTime(f.CreatedAt), FmtTime(f.UpdatedAt))
	return err
}

func (s *SQL) PutFeedbackImage(ctx context.Context, id string, n int, mime string, data []byte) error {
	q := `INSERT INTO feedback_images (feedback_id, n, mime, size, data) VALUES (?,?,?,?,?)
ON CONFLICT(feedback_id, n) DO UPDATE SET mime=excluded.mime, size=excluded.size, data=excluded.data`
	_, err := s.db.ExecContext(ctx, s.rebind(q), id, n, mime, len(data), data)
	return err
}

func scanFeedback(sc interface{ Scan(...any) error }) (*model.Feedback, error) {
	var f model.Feedback
	var ctxJSON, created, updated string
	if err := sc.Scan(&f.ID, &f.WorkspaceID, &f.UserID, &f.Kind, &f.Title, &f.Body, &ctxJSON, &f.Status, &f.Note, &created, &updated); err != nil {
		return nil, err
	}
	if ctxJSON != "" && ctxJSON != "{}" {
		f.Context = []byte(ctxJSON)
	}
	f.CreatedAt, f.UpdatedAt = parseTime(created), parseTime(updated)
	f.Images = []model.FeedbackImage{}
	return &f, nil
}

// feedbackImages fills the image metadata of the given reports.
func (s *SQL) feedbackImages(ctx context.Context, l []*model.Feedback) error {
	if len(l) == 0 {
		return nil
	}
	by := map[string]*model.Feedback{}
	ph := make([]string, 0, len(l))
	args := make([]any, 0, len(l))
	for _, f := range l {
		by[f.ID] = f
		ph = append(ph, "?")
		args = append(args, f.ID)
	}
	rows, err := s.db.QueryContext(ctx, s.rebind("SELECT feedback_id, n, mime, size FROM feedback_images WHERE feedback_id IN ("+strings.Join(ph, ",")+") ORDER BY feedback_id, n"), args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var im model.FeedbackImage
		if err := rows.Scan(&id, &im.N, &im.Mime, &im.Size); err != nil {
			return err
		}
		if f := by[id]; f != nil {
			f.Images = append(f.Images, im)
		}
	}
	return rows.Err()
}

func (s *SQL) GetFeedback(ctx context.Context, id string) (*model.Feedback, error) {
	f, err := scanFeedback(s.db.QueryRowContext(ctx, s.rebind("SELECT "+feedbackCols+" FROM feedback WHERE id=?"), id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, model.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	if err := s.feedbackImages(ctx, []*model.Feedback{f}); err != nil {
		return nil, err
	}
	return f, nil
}

func (s *SQL) ListFeedback(ctx context.Context, ff FeedbackFilter) ([]*model.Feedback, error) {
	var where []string
	var args []any
	if ff.Status != "" {
		where, args = append(where, "status=?"), append(args, ff.Status)
	}
	if !ff.Since.IsZero() {
		where, args = append(where, "created_at>=?"), append(args, FmtTime(ff.Since))
	}
	if ff.Limit <= 0 || ff.Limit > 500 {
		ff.Limit = 50
	}
	if ff.Offset < 0 {
		ff.Offset = 0
	}
	q := "SELECT " + feedbackCols + " FROM feedback"
	if len(where) > 0 {
		q += " WHERE " + strings.Join(where, " AND ")
	}
	q += fmt.Sprintf(" ORDER BY created_at DESC, id DESC LIMIT %d OFFSET %d", ff.Limit, ff.Offset)
	rows, err := s.db.QueryContext(ctx, s.rebind(q), args...)
	if err != nil {
		return nil, err
	}
	out := []*model.Feedback{}
	for rows.Next() {
		f, err := scanFeedback(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		out = append(out, f)
	}
	err = rows.Err()
	rows.Close() // SQLite runs on one connection: close before the image query
	if err != nil {
		return nil, err
	}
	return out, s.feedbackImages(ctx, out)
}

func (s *SQL) GetFeedbackImage(ctx context.Context, id string, n int) (string, []byte, error) {
	var mime string
	var data []byte
	err := s.db.QueryRowContext(ctx, s.rebind("SELECT mime, data FROM feedback_images WHERE feedback_id=? AND n=?"), id, n).Scan(&mime, &data)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil, model.ErrNoRows
	}
	return mime, data, err
}
