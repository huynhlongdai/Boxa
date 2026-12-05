package manager

// v2.2 transactional email (M19): one place that renders every customer mail
// (verify, reset, welcome, invites, low balance, credit used up, payment
// received, automatic top-up failed, webhook endpoint disabled) from the i18n
// catalog in the recipient's language, and one transport chosen by
// BOXMES_MAIL_PROVIDER:
//
//   smtp   (default) the SMTP server of settings.notify; without one the
//          message is logged so a self-hosted operator can copy the link
//   resend the Resend HTTP API (BOXMES_RESEND_API_KEY, BOXMES_MAIL_FROM)
//   hook   POST a signed JSON message to BOXMES_MAIL_HOOK_URL so the operator
//          sends it with their own system (Postmark/SES templates, CRM…)
//
// Language: the user's locale (PATCH /v1/auth/me, set from Accept-Language at
// sign-up) → the request's Accept-Language → BOXMES_MAIL_LOCALE → en.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	"boxmes/core/internal/i18n"
	"boxmes/core/internal/model"
	"boxmes/core/internal/notify"
	"boxmes/core/internal/secret"
)

// MailConfig is the transactional email transport.
type MailConfig struct {
	Provider   string // smtp | resend | hook ("" = hook when HookURL, resend when ResendKey, else smtp)
	From       string // BOXMES_MAIL_FROM (resend; smtp uses settings.notify.smtp.from)
	ResendKey  string // BOXMES_RESEND_API_KEY
	ResendURL  string // tests; default https://api.resend.com/emails
	HookURL    string // BOXMES_MAIL_HOOK_URL
	HookSecret string // BOXMES_MAIL_HOOK_SECRET: signs X-Boxmes-Signature like customer webhooks
	Locale     string // BOXMES_MAIL_LOCALE: default language (en)
}

// MailFromEnv reads BOXMES_MAIL_*.
func MailFromEnv() MailConfig {
	return MailConfig{
		Provider:   strings.ToLower(strings.TrimSpace(os.Getenv("BOXMES_MAIL_PROVIDER"))),
		From:       strings.TrimSpace(os.Getenv("BOXMES_MAIL_FROM")),
		ResendKey:  strings.TrimSpace(os.Getenv("BOXMES_RESEND_API_KEY")),
		HookURL:    strings.TrimSpace(os.Getenv("BOXMES_MAIL_HOOK_URL")),
		HookSecret: strings.TrimSpace(os.Getenv("BOXMES_MAIL_HOOK_SECRET")),
		Locale:     i18n.Normalize(os.Getenv("BOXMES_MAIL_LOCALE")),
	}
}

func (c *MailConfig) defaults() {
	if c.Provider == "" {
		switch {
		case c.HookURL != "":
			c.Provider = "hook"
		case c.ResendKey != "":
			c.Provider = "resend"
		default:
			c.Provider = "smtp"
		}
	}
	if c.ResendURL == "" {
		c.ResendURL = "https://api.resend.com/emails"
	}
	if c.Locale == "" {
		c.Locale = "en"
	}
}

// Transactional mail kinds (catalog keys mail.<kind>.subject / mail.<kind>.body).
const (
	MailVerify           = "verify"
	MailReset            = "reset"
	MailWelcome          = "welcome"
	MailWorkspaceInvite  = "workspace_invite"
	MailPlatformInvite   = "platform_invite"
	MailLowBalance       = "low_balance"
	MailPaymentRequired  = "payment_required"
	MailPaymentReceived  = "payment_received"
	MailPaymentFailed    = "payment_failed"
	MailWebhookDisabled  = "webhook_disabled"
	MailWorkspaceSuspend = "workspace_suspended"
	MailWaitlistJoined   = "waitlist_joined" // v2.4 (M17)
	mailNotice           = "notice"          // free text (operator notices)
)

// MailKinds lists the transactional kinds (docs, hook consumers).
var MailKinds = []string{MailVerify, MailReset, MailWelcome, MailWorkspaceInvite, MailPlatformInvite, MailLowBalance,
	MailPaymentRequired, MailPaymentReceived, MailPaymentFailed, MailWebhookDisabled, MailWorkspaceSuspend, MailWaitlistJoined}

// mailMsg is one rendered message.
type mailMsg struct {
	Kind    string
	To      string
	Locale  string
	Subject string
	Text    string
}

// mailLocale picks the language of a mail to u (nil = an address without account).
func (m *Manager) mailLocale(ctx context.Context, u *model.User) string {
	if u != nil && i18n.Supported(u.Locale) {
		return u.Locale
	}
	if l, ok := i18n.Lookup(ctx); ok {
		return l
	}
	return m.Cfg.Mail.Locale
}

// mailTx renders kind in loc and sends it. subj are the subject's fmt
// arguments, body the body's.
func (m *Manager) mailTx(ctx context.Context, to, loc, kind string, subj []any, body ...any) {
	if to == "" {
		return
	}
	if !i18n.Supported(loc) {
		loc = m.Cfg.Mail.Locale
	}
	msg := mailMsg{Kind: kind, To: to, Locale: loc,
		Subject: i18n.T(loc, "mail."+kind+".subject", subj...),
		Text:    i18n.T(loc, "mail."+kind+".body", body...) + i18n.T(loc, "mail.footer")}
	m.sendMsg(ctx, msg)
}

// mailUser sends kind to a user in the user's language.
func (m *Manager) mailUser(ctx context.Context, u *model.User, kind string, subj []any, body ...any) {
	if u == nil || u.Email == "" {
		return
	}
	m.mailTx(ctx, u.Email, m.mailLocale(ctx, u), kind, subj, body...)
}

// mailWorkspaceOwner sends kind to the owner of workspace w.
func (m *Manager) mailWorkspaceOwner(ctx context.Context, w *model.Workspace, kind string, subj []any, body ...any) {
	if w == nil || w.OwnerUserID == "" {
		return
	}
	if u, err := m.Store.GetUser(ctx, w.OwnerUserID); err == nil {
		m.mailUser(ctx, u, kind, subj, body...)
	}
}

// sendMail sends a free-text message (operator notices, kept for callers
// that render their own text).
func (m *Manager) sendMail(ctx context.Context, to, subject, body string) {
	m.sendMsg(ctx, mailMsg{Kind: mailNotice, To: to, Locale: m.Cfg.Mail.Locale, Subject: subject, Text: body})
}

func (m *Manager) mailConfigured(ctx context.Context) bool {
	if m.Cfg.Mailer != nil {
		return true
	}
	switch m.Cfg.Mail.Provider {
	case "hook":
		return m.Cfg.Mail.HookURL != ""
	case "resend":
		return m.Cfg.Mail.ResendKey != "" && m.Cfg.Mail.From != ""
	}
	s := m.Settings(ctx).Notify.SMTP
	return s.Host != "" && s.From != ""
}

// sendMsg uses Config.Mailer (tests), else the configured transport. It never
// blocks the caller on the network.
func (m *Manager) sendMsg(ctx context.Context, msg mailMsg) {
	msg.Subject = "[Boxmes] " + msg.Subject
	if m.Cfg.Mailer != nil {
		if err := m.Cfg.Mailer(ctx, msg.To, msg.Subject, msg.Text); err != nil {
			log.Printf("mail to %s failed: %v", msg.To, err)
		}
		return
	}
	var send func(context.Context) error
	switch m.Cfg.Mail.Provider {
	case "hook":
		send = func(c context.Context) error { return m.mailHook(c, msg) }
	case "resend":
		send = func(c context.Context) error { return m.mailResend(c, msg) }
	default:
		s := m.Settings(ctx).Notify.SMTP
		cfg := notify.SMTP{Host: s.Host, Port: s.Port, Username: s.Username, From: s.From, TLS: s.TLS}
		if !cfg.Configured() {
			log.Printf("mail (SMTP not configured) to %s: %s\n%s", msg.To, msg.Subject, msg.Text)
			return
		}
		cfg.Password, _ = m.systemSecret(ctx, sysSecretSMTP)
		send = func(c context.Context) error { return cfg.Send(c, []string{msg.To}, msg.Subject, msg.Text) }
	}
	go func() {
		c, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := send(c); err != nil {
			log.Printf("mail %s to %s via %s failed: %v", msg.Kind, msg.To, m.Cfg.Mail.Provider, err)
		}
	}()
}

var mailHTTP = &http.Client{Timeout: 20 * time.Second}

func (m *Manager) mailResend(ctx context.Context, msg mailMsg) error {
	body, _ := json.Marshal(map[string]any{"from": m.Cfg.Mail.From, "to": []string{msg.To}, "subject": msg.Subject, "text": msg.Text,
		"tags": []map[string]string{{"name": "kind", "value": msg.Kind}}})
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, m.Cfg.Mail.ResendURL, bytes.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+m.Cfg.Mail.ResendKey)
	req.Header.Set("Content-Type", "application/json")
	return doMailHTTP(req)
}

// MailHookMessage is the JSON body POSTed to BOXMES_MAIL_HOOK_URL.
type MailHookMessage struct {
	ID        string    `json:"id"`
	Kind      string    `json:"kind"`
	To        string    `json:"to"`
	Locale    string    `json:"locale"`
	Subject   string    `json:"subject"`
	Text      string    `json:"text"`
	CreatedAt time.Time `json:"created_at"`
}

func (m *Manager) mailHook(ctx context.Context, msg mailMsg) error {
	hm := MailHookMessage{ID: secret.ID("mail"), Kind: msg.Kind, To: msg.To, Locale: msg.Locale, Subject: msg.Subject, Text: msg.Text, CreatedAt: time.Now().UTC()}
	body, _ := json.Marshal(hm)
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, m.Cfg.Mail.HookURL, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", webhookUA)
	req.Header.Set("X-Boxmes-Event", "mail."+msg.Kind)
	if m.Cfg.Mail.HookSecret != "" {
		ts := time.Now().Unix()
		req.Header.Set("X-Boxmes-Timestamp", fmt.Sprint(ts))
		req.Header.Set("X-Boxmes-Signature", fmt.Sprintf("t=%d,v1=%s", ts, SignWebhook(m.Cfg.Mail.HookSecret, ts, body)))
	}
	return doMailHTTP(req)
}

func doMailHTTP(req *http.Request) error {
	res, err := mailHTTP.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(res.Body, 512))
	if res.StatusCode/100 != 2 {
		return fmt.Errorf("HTTP %d: %s", res.StatusCode, strings.TrimSpace(string(b)))
	}
	return nil
}
