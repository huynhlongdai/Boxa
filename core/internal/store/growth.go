package store

// v2.4 growth (M17): waitlist status tokens, personal referral codes,
// sign-up attribution and referral rewards (migration 010_growth.sql).

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"

	"boxmes/core/internal/model"
)

// Growth is the M17 part of Store.
type Growth interface {
	GetWaitlistByToken(ctx context.Context, hash string) (*model.WaitlistEntry, error)
	GetWaitlistByEmail(ctx context.Context, email string) (*model.WaitlistEntry, error)
	MarkWaitlistInvited(ctx context.Context, email string, at time.Time) error

	// GetReferralCode returns the user's code ("" + model.ErrNoRows when none).
	GetReferralCode(ctx context.Context, userID string) (string, error)
	// PutReferralCode stores code for userID unless the user already has one
	// or the code is taken; it answers the user's code either way.
	PutReferralCode(ctx context.Context, userID, code string, now time.Time) (string, error)
	ReferralCodeOwner(ctx context.Context, code string) (string, error)
	RefCodeExists(ctx context.Context, code string) bool

	GetAttribution(ctx context.Context, userID string) (*model.SignupAttribution, error)
	ListAttributions(ctx context.Context) ([]*model.SignupAttribution, error)
	// CountRefCodeUses counts sign-ups + waitlist entries per referral code.
	CountRefCodeUses(ctx context.Context) (map[string]int, error)

	// InsertReferralReward records the decision for a referee; false when one
	// was recorded before (one reward decision per referee, ever).
	InsertReferralReward(ctx context.Context, r *model.ReferralReward) (bool, error)
	UpdateReferralReward(ctx context.Context, r *model.ReferralReward) error
	ListReferralRewards(ctx context.Context, referrerID string) ([]*model.ReferralReward, error)
	CountReferralRewards(ctx context.Context, referrerID, status string) (int, error)

	// LastSessionByUser is the newest session start per user (retention).
	LastSessionByUser(ctx context.Context) (map[string]time.Time, error)
	// FirstBoxByWorkspace is the oldest box row (any state, terminated rows stay) per workspace.
	FirstBoxByWorkspace(ctx context.Context) (map[string]time.Time, error)
	// LastActivityByWorkspace is the newest event per workspace made by a user, key or agent.
	LastActivityByWorkspace(ctx context.Context) (map[string]time.Time, error)
	// SchemaVersion is the newest applied migration file name.
	SchemaVersion(ctx context.Context) string
}

// CanonEmail folds the address variants one mailbox can use: lower case,
// "+tag" dropped, and dots dropped for gmail.com / googlemail.com.
func CanonEmail(e string) string {
	e = normEmail(e)
	at := strings.LastIndex(e, "@")
	if at < 0 {
		return e
	}
	local, dom := e[:at], e[at+1:]
	if i := strings.Index(local, "+"); i >= 0 {
		local = local[:i]
	}
	if dom == "googlemail.com" {
		dom = "gmail.com"
	}
	if dom == "gmail.com" {
		local = strings.ReplaceAll(local, ".", "")
	}
	return local + "@" + dom
}

func (s *SQL) getWaitlistWhere(ctx context.Context, where string, arg any) (*model.WaitlistEntry, error) {
	e, err := scanWaitlist(s.db.QueryRowContext(ctx, s.rebind("SELECT "+waitlistCols+" FROM waitlist WHERE "+where), arg))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, model.ErrNoRows
	}
	return e, err
}

func (s *SQL) GetWaitlistByToken(ctx context.Context, hash string) (*model.WaitlistEntry, error) {
	if hash == "" {
		return nil, model.ErrNoRows
	}
	return s.getWaitlistWhere(ctx, "token_hash=? AND token_hash<>''", hash)
}

func (s *SQL) GetWaitlistByEmail(ctx context.Context, email string) (*model.WaitlistEntry, error) {
	return s.getWaitlistWhere(ctx, "email=?", normEmail(email))
}

func (s *SQL) MarkWaitlistInvited(ctx context.Context, email string, at time.Time) error {
	return s.exec(ctx, "UPDATE waitlist SET invited_at=? WHERE email=?", FmtTime(at), normEmail(email))
}

// ---- referral codes ----

func (s *SQL) GetReferralCode(ctx context.Context, userID string) (string, error) {
	var c string
	err := s.db.QueryRowContext(ctx, s.rebind("SELECT code FROM referral_codes WHERE user_id=?"), userID).Scan(&c)
	if errors.Is(err, sql.ErrNoRows) {
		return "", model.ErrNoRows
	}
	return c, err
}

func (s *SQL) putReferralCodeQ(ctx context.Context, q querier, userID, code string, now time.Time) (string, error) {
	var have string
	if err := q.QueryRowContext(ctx, s.rebind("SELECT code FROM referral_codes WHERE user_id=?"), userID).Scan(&have); err == nil {
		return have, nil
	}
	if _, err := q.ExecContext(ctx, s.rebind("INSERT INTO referral_codes(code, user_id, created_at) VALUES(?,?,?) ON CONFLICT DO NOTHING"), code, userID, FmtTime(now)); err != nil {
		return "", err
	}
	err := q.QueryRowContext(ctx, s.rebind("SELECT code FROM referral_codes WHERE user_id=?"), userID).Scan(&have)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil // code taken by someone else: the caller picks another
	}
	return have, err
}

func (s *SQL) PutReferralCode(ctx context.Context, userID, code string, now time.Time) (string, error) {
	return s.putReferralCodeQ(ctx, s.db, userID, code, now)
}

func (s *SQL) ReferralCodeOwner(ctx context.Context, code string) (string, error) {
	var u string
	err := s.db.QueryRowContext(ctx, s.rebind("SELECT user_id FROM referral_codes WHERE code=?"), strings.ToUpper(strings.TrimSpace(code))).Scan(&u)
	if errors.Is(err, sql.ErrNoRows) {
		return "", model.ErrNoRows
	}
	return u, err
}

// RefCodeExists reports a code used by a user or a waitlist entry.
func (s *SQL) RefCodeExists(ctx context.Context, code string) bool {
	var n int
	s.db.QueryRowContext(ctx, s.rebind("SELECT (SELECT COUNT(*) FROM referral_codes WHERE code=?) + (SELECT COUNT(*) FROM waitlist WHERE ref_code=?)"), code, code).Scan(&n)
	return n > 0
}

// ---- attribution ----

const attrCols = "user_id, invite_code_id, campaign, channel, utm_source, utm_medium, utm_campaign, ref_code, referred_by, ip_hash, waitlist_joined_at, created_at"

func scanAttr(sc interface{ Scan(...any) error }) (*model.SignupAttribution, error) {
	var a model.SignupAttribution
	var wl, created string
	if err := sc.Scan(&a.UserID, &a.InviteCodeID, &a.Campaign, &a.Channel, &a.UTMSource, &a.UTMMedium, &a.UTMCampaign, &a.RefCode, &a.ReferredBy, &a.IPHash, &wl, &created); err != nil {
		return nil, err
	}
	a.WaitlistJoinedAt = parseOptTime(wl)
	a.CreatedAt = parseTime(created)
	return &a, nil
}

func (s *SQL) putAttrQ(ctx context.Context, q querier, a *model.SignupAttribution) error {
	_, err := q.ExecContext(ctx, s.rebind("INSERT INTO signup_attribution("+attrCols+") VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING"),
		a.UserID, a.InviteCodeID, a.Campaign, a.Channel, a.UTMSource, a.UTMMedium, a.UTMCampaign, a.RefCode, a.ReferredBy, a.IPHash, fmtOptTime(a.WaitlistJoinedAt), FmtTime(a.CreatedAt))
	return err
}

func (s *SQL) GetAttribution(ctx context.Context, userID string) (*model.SignupAttribution, error) {
	a, err := scanAttr(s.db.QueryRowContext(ctx, s.rebind("SELECT "+attrCols+" FROM signup_attribution WHERE user_id=?"), userID))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, model.ErrNoRows
	}
	return a, err
}

func (s *SQL) ListAttributions(ctx context.Context) ([]*model.SignupAttribution, error) {
	rows, err := s.db.QueryContext(ctx, "SELECT "+attrCols+" FROM signup_attribution ORDER BY created_at")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.SignupAttribution{}
	for rows.Next() {
		a, err := scanAttr(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *SQL) CountRefCodeUses(ctx context.Context) (map[string]int, error) {
	out := map[string]int{}
	for _, q := range []string{
		"SELECT ref_code, COUNT(*) FROM signup_attribution WHERE ref_code<>'' GROUP BY ref_code",
		"SELECT referred_code, COUNT(*) FROM waitlist WHERE referred_code<>'' GROUP BY referred_code",
	} {
		rows, err := s.db.QueryContext(ctx, q)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var c string
			var n int
			if err := rows.Scan(&c, &n); err != nil {
				rows.Close()
				return nil, err
			}
			out[c] += n
		}
		rows.Close()
	}
	return out, nil
}

// ---- rewards ----

const rewardCols = "id, referrer_user_id, referee_user_id, referrer_workspace_id, referee_workspace_id, status, reason, referrer_credits, referee_credits, created_at"

func (s *SQL) InsertReferralReward(ctx context.Context, r *model.ReferralReward) (bool, error) {
	res, err := s.db.ExecContext(ctx, s.rebind("INSERT INTO referral_rewards("+rewardCols+") VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING"),
		r.ID, r.ReferrerUserID, r.RefereeUserID, r.ReferrerWorkspaceID, r.RefereeWorkspaceID, r.Status, r.Reason, r.ReferrerCredits, r.RefereeCredits, FmtTime(r.CreatedAt))
	if err != nil {
		return false, err
	}
	n, _ := res.RowsAffected()
	return n == 1, nil
}

func (s *SQL) UpdateReferralReward(ctx context.Context, r *model.ReferralReward) error {
	return s.exec(ctx, "UPDATE referral_rewards SET status=?, reason=?, referrer_credits=?, referee_credits=?, referrer_workspace_id=? WHERE id=?",
		r.Status, r.Reason, r.ReferrerCredits, r.RefereeCredits, r.ReferrerWorkspaceID, r.ID)
}

func (s *SQL) ListReferralRewards(ctx context.Context, referrerID string) ([]*model.ReferralReward, error) {
	q, args := "SELECT "+rewardCols+" FROM referral_rewards", []any{}
	if referrerID != "" {
		q, args = q+" WHERE referrer_user_id=?", []any{referrerID}
	}
	rows, err := s.db.QueryContext(ctx, s.rebind(q+" ORDER BY created_at DESC"), args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []*model.ReferralReward{}
	for rows.Next() {
		var r model.ReferralReward
		var ts string
		if err := rows.Scan(&r.ID, &r.ReferrerUserID, &r.RefereeUserID, &r.ReferrerWorkspaceID, &r.RefereeWorkspaceID, &r.Status, &r.Reason, &r.ReferrerCredits, &r.RefereeCredits, &ts); err != nil {
			return nil, err
		}
		r.CreatedAt = parseTime(ts)
		out = append(out, &r)
	}
	return out, rows.Err()
}

func (s *SQL) CountReferralRewards(ctx context.Context, referrerID, status string) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, s.rebind("SELECT COUNT(*) FROM referral_rewards WHERE referrer_user_id=? AND status=?"), referrerID, status).Scan(&n)
	return n, err
}

// ---- funnel helpers ----

func (s *SQL) timeMap(ctx context.Context, out map[string]time.Time, min bool, q string) error {
	rows, err := s.db.QueryContext(ctx, q)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var k, ts sql.NullString
		if err := rows.Scan(&k, &ts); err != nil {
			return err
		}
		if !k.Valid || k.String == "" || !ts.Valid {
			continue
		}
		t := parseTime(ts.String)
		if old, ok := out[k.String]; !ok || (min && t.Before(old)) || (!min && t.After(old)) {
			out[k.String] = t
		}
	}
	return rows.Err()
}

func (s *SQL) LastSessionByUser(ctx context.Context) (map[string]time.Time, error) {
	out := map[string]time.Time{}
	return out, s.timeMap(ctx, out, false, "SELECT user_id, MAX(created_at) FROM sessions GROUP BY user_id")
}

func (s *SQL) FirstBoxByWorkspace(ctx context.Context) (map[string]time.Time, error) {
	out := map[string]time.Time{}
	return out, s.timeMap(ctx, out, true, "SELECT workspace_id, MIN(created_at) FROM boxes GROUP BY workspace_id")
}

func (s *SQL) LastActivityByWorkspace(ctx context.Context) (map[string]time.Time, error) {
	out := map[string]time.Time{}
	return out, s.timeMap(ctx, out, false, "SELECT workspace_id, MAX(ts) FROM events WHERE actor LIKE 'user:%' OR actor LIKE 'key:%' OR actor LIKE 'agent:%' GROUP BY workspace_id")
}

func (s *SQL) SchemaVersion(ctx context.Context) string {
	var v string
	s.db.QueryRowContext(ctx, "SELECT MAX(version) FROM schema_migrations").Scan(&v)
	return v
}
