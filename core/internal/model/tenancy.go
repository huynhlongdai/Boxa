package model

import "time"

// Tenancy entities (v2 multi-tenant). Hash fields are never serialised to
// API clients; the store keeps them in indexed columns.

const (
	// Workspace roles (v2.0, docs/boxmes-ui-spec-v2.md §19). RoleMember is
	// the pre-v2.0 name of a non-owner member; it is read as developer.
	RoleOwner     = "owner"
	RoleAdmin     = "admin"
	RoleDeveloper = "developer"
	RoleBilling   = "billing"
	RoleViewer    = "viewer"
	RoleAuditor   = "auditor"
	RoleMember    = "member"

	TokenPurposeVerify = "verify"
	TokenPurposeReset  = "reset"
	// TokenPurposeVerifyCode is the 6-digit code mailed next to the verify
	// link (fix review1, 2026-12-05); its hash is bound to the user id.
	TokenPurposeVerifyCode = "verify_code"

	DefaultWorkspaceID   = "ws_default"
	DefaultWorkspaceName = "default"
	DefaultMaxBoxes      = 5
	DefaultMaxTTLHours   = 12
)

type User struct {
	ID            string    `json:"id"`
	Email         string    `json:"email"`
	Name          string    `json:"name,omitempty"`
	PasswordHash  string    `json:"-"`
	EmailVerified bool      `json:"email_verified"`
	PlatformAdmin bool      `json:"platform_admin"`
	CreatedAt     time.Time `json:"created_at"`
	// Locale (v2.2) is the language of transactional email (vi|en|zh|ja):
	// set from Accept-Language at sign-up, PATCH /v1/auth/me changes it.
	Locale string `json:"locale,omitempty"`
	// ReferredBy (v2.4, M17) is the id of the user whose referral code this
	// account signed up with ("" = none).
	ReferredBy string `json:"referred_by,omitempty"`
}

type Workspace struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	OwnerUserID string    `json:"owner_user_id"`
	MaxBoxes    int       `json:"max_boxes"`
	MaxTTLHours int       `json:"max_ttl_hours"`
	CreatedAt   time.Time `json:"created_at"`
	// v2.0: plan (free|pro|team|unlimited) + per-workspace quota overrides.
	// Empty plan = the instance default (BOXMES_DEFAULT_PLAN, free).
	Plan      string          `json:"plan,omitempty"`
	Overrides *QuotaOverrides `json:"quota_overrides,omitempty"`
	Status    string          `json:"status,omitempty"` // active (default) | suspended
	CreatedBy string          `json:"created_by,omitempty"`
	// v2.2 (M18): why and when the kill switch suspended the workspace.
	SuspendedReason string     `json:"suspended_reason,omitempty"`
	SuspendedAt     *time.Time `json:"suspended_at,omitempty"`
	SuspendedBy     string     `json:"suspended_by,omitempty"`
}

// ValidRole reports a workspace role name (owner, admin, developer, billing, viewer, auditor).
func ValidRole(r string) bool {
	switch r {
	case RoleOwner, RoleAdmin, RoleDeveloper, RoleBilling, RoleViewer, RoleAuditor:
		return true
	}
	return false
}

// NormRole maps the pre-v2.0 "member" role to developer.
func NormRole(r string) string {
	if r == RoleMember {
		return RoleDeveloper
	}
	return r
}

// WorkspaceInvite invites an email into a workspace with a role (token link,
// 7 days). TokenHash never leaves the store.
type WorkspaceInvite struct {
	ID          string     `json:"id"`
	WorkspaceID string     `json:"workspace_id"`
	Email       string     `json:"email"`
	Role        string     `json:"role"`
	InvitedBy   string     `json:"invited_by"`
	TokenHash   string     `json:"-"`
	ExpiresAt   time.Time  `json:"expires_at"`
	AcceptedAt  *time.Time `json:"accepted_at"`
	AcceptedBy  string     `json:"accepted_by,omitempty"`
	CreatedAt   time.Time  `json:"created_at"`
}

type Membership struct {
	ID          string    `json:"id"`
	WorkspaceID string    `json:"workspace_id"`
	UserID      string    `json:"user_id"`
	Role        string    `json:"role"` // owner|member
	CreatedAt   time.Time `json:"created_at"`
}

type Session struct {
	ID          string    `json:"id"`
	TokenHash   string    `json:"-"`
	UserID      string    `json:"user_id"`
	WorkspaceID string    `json:"workspace_id"`
	ExpiresAt   time.Time `json:"expires_at"`
	CreatedAt   time.Time `json:"created_at"`
	UserAgent   string    `json:"user_agent,omitempty"`
	IP          string    `json:"ip,omitempty"`
}

type InviteCode struct {
	ID        string     `json:"id"`
	Code      string     `json:"code"`
	MaxUses   int        `json:"max_uses"`
	Uses      int        `json:"uses"`
	ExpiresAt *time.Time `json:"expires_at"`
	Note      string     `json:"note"`
	CreatedBy string     `json:"created_by"`
	CreatedAt time.Time  `json:"created_at"`
	// v2.4 (M17): growth attribution of every sign-up made with this code.
	Campaign string `json:"campaign"`
	Channel  string `json:"channel"`
}

type InviteRedemption struct {
	ID           string    `json:"id"`
	InviteCodeID string    `json:"invite_code_id"`
	UserID       string    `json:"user_id"`
	CreatedAt    time.Time `json:"created_at"`
}

type WaitlistEntry struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Note      string    `json:"note"`
	CreatedAt time.Time `json:"created_at"`
	// v2.4 (M17)
	TokenHash    string     `json:"-"`                       // GET /v1/waitlist/me?token=
	RefCode      string     `json:"ref_code,omitempty"`      // the entry's own share code (becomes the user's referral code)
	ReferredCode string     `json:"referred_code,omitempty"` // the code that brought this entry
	UTMSource    string     `json:"utm_source,omitempty"`
	UTMMedium    string     `json:"utm_medium,omitempty"`
	UTMCampaign  string     `json:"utm_campaign,omitempty"`
	InvitedAt    *time.Time `json:"invited_at,omitempty"`
	Referrals    int        `json:"referrals"` // filled by the manager: entries + sign-ups with ref = RefCode
	Position     int        `json:"position,omitempty"`
}

// SignupAttribution (v2.4, M17) is where an account came from: the invite
// code (and its campaign / channel), UTM parameters, the referral code and
// its owner, the hashed sign-up IP and the waitlist join time.
type SignupAttribution struct {
	UserID           string     `json:"user_id"`
	InviteCodeID     string     `json:"invite_code_id,omitempty"`
	Campaign         string     `json:"campaign,omitempty"`
	Channel          string     `json:"channel,omitempty"`
	UTMSource        string     `json:"utm_source,omitempty"`
	UTMMedium        string     `json:"utm_medium,omitempty"`
	UTMCampaign      string     `json:"utm_campaign,omitempty"`
	RefCode          string     `json:"ref_code,omitempty"`
	ReferredBy       string     `json:"referred_by,omitempty"`
	IPHash           string     `json:"-"`
	WaitlistJoinedAt *time.Time `json:"waitlist_joined_at,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

// Referral reward states (v2.4, M17).
const (
	RewardGranted  = "granted"
	RewardRejected = "rejected" // anti-abuse: self referral, same IP, disposable email
	RewardCapped   = "capped"   // the referrer reached the per-referrer cap
)

// ReferralReward is decided once per referee, at its first completed top-up.
type ReferralReward struct {
	ID                  string    `json:"id"`
	ReferrerUserID      string    `json:"referrer_user_id"`
	RefereeUserID       string    `json:"referee_user_id"`
	ReferrerWorkspaceID string    `json:"referrer_workspace_id,omitempty"`
	RefereeWorkspaceID  string    `json:"referee_workspace_id,omitempty"`
	Status              string    `json:"status"`
	Reason              string    `json:"reason,omitempty"`
	ReferrerCredits     int64     `json:"referrer_credits"`
	RefereeCredits      int64     `json:"referee_credits"`
	CreatedAt           time.Time `json:"created_at"`
}

type PasswordToken struct {
	ID        string     `json:"id"`
	UserID    string     `json:"user_id"`
	Purpose   string     `json:"purpose"` // verify|reset
	TokenHash string     `json:"-"`
	ExpiresAt time.Time  `json:"expires_at"`
	UsedAt    *time.Time `json:"used_at"`
	CreatedAt time.Time  `json:"created_at"`
}
