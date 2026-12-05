package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
	"time"
)

// TestGrowthMigrationKeepsData builds a v2.4-before-growth database
// (migrations up to 009), inserts a user, an invite code and a waitlist
// entry, then opens it normally so 010_growth runs: every row survives with
// empty growth columns.
func TestGrowthMigrationKeepsData(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "pre010.db")
	raw, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	legacy := &SQL{db: raw, dialect: "sqlite"}
	if err := legacy.migrateUpTo(ctx, "009_feedback.sql"); err != nil {
		t.Fatal(err)
	}
	now := FmtTime(time.Now())
	for _, q := range []struct {
		q    string
		args []any
	}{
		{"INSERT INTO users(id, email, password_hash, email_verified, platform_admin, created_at, doc) VALUES(?,?,?,?,?,?,?)",
			[]any{"usr_old", "old@example.com", "h", 1, 1, now, `{"id":"usr_old","email":"old@example.com","password_hash":"h","platform_admin":true}`}},
		{"INSERT INTO invite_codes(id, code, max_uses, uses, expires_at, note, created_by, created_at) VALUES(?,?,?,?,?,?,?,?)",
			[]any{"inv_jcqjr9zakueb", "BOXMES-OLD1", 5, 2, "", "old", "admin", now}},
		{"INSERT INTO waitlist(id, email, note, created_at) VALUES(?,?,?,?)", []any{"wl_w@example.com", "w@example.com", "hi", now}},
	} {
		if err := legacy.exec(ctx, q.q, q.args...); err != nil {
			t.Fatal(err)
		}
	}
	raw.Close()
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if v := s.SchemaVersion(ctx); v != "010_growth.sql" {
		t.Fatalf("schema %q", v)
	}
	if u, err := s.GetUser(ctx, "usr_old"); err != nil || u.Email != "old@example.com" || !u.PlatformAdmin || u.ReferredBy != "" {
		t.Fatalf("user %+v %v", u, err)
	}
	if c, err := s.GetInviteCode(ctx, "BOXMES-OLD1"); err != nil || c.ID != "inv_jcqjr9zakueb" || c.Uses != 2 || c.MaxUses != 5 || c.Campaign != "" || c.Channel != "" {
		t.Fatalf("invite %+v %v", c, err)
	}
	if l, err := s.ListWaitlist(ctx); err != nil || len(l) != 1 || l[0].Note != "hi" || l[0].RefCode != "" {
		t.Fatalf("waitlist %v %v", l, err)
	}
	// referral codes: one per user, a taken code answers ""
	if c, err := s.PutReferralCode(ctx, "usr_old", "RAAAAAA", time.Now()); err != nil || c != "RAAAAAA" {
		t.Fatalf("put code %q %v", c, err)
	}
	if c, _ := s.PutReferralCode(ctx, "usr_old", "RBBBBBB", time.Now()); c != "RAAAAAA" {
		t.Fatalf("second code %q", c)
	}
	if c, err := s.PutReferralCode(ctx, "usr_x", "RAAAAAA", time.Now()); err != nil || c != "" {
		t.Fatalf("taken code %q %v", c, err)
	}
	if !s.RefCodeExists(ctx, "RAAAAAA") || s.RefCodeExists(ctx, "RZZZZZZ") {
		t.Fatal("RefCodeExists")
	}
}

func TestCanonEmail(t *testing.T) {
	for in, want := range map[string]string{
		"A.B+x@Gmail.com":     "ab@gmail.com",
		"ab@googlemail.com":   "ab@gmail.com",
		"a.b+tag@example.com": "a.b@example.com",
		"plain@example.com":   "plain@example.com",
	} {
		if got := CanonEmail(in); got != want {
			t.Errorf("%s: %s want %s", in, got, want)
		}
	}
}
