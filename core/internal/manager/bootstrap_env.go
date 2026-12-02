package manager

// v2.3 run path: settings a fresh self-hosted install can take from the
// environment (.env / docker compose) so it works without clicking through
// the dashboard first — the first platform admin user and the Telegram
// alert channel. Nothing here overrides a value the dashboard already set
// unless the variable is present.

import (
	"context"
	"fmt"
	"strings"
)

// BootstrapAdminFromEnv creates the first user (who becomes platform admin
// and owner of the default workspace, as for the first sign-up) from
// BOXMES_BOOTSTRAP_ADMIN_EMAIL / BOXMES_BOOTSTRAP_ADMIN_PASSWORD (+ optional
// BOXMES_BOOTSTRAP_ADMIN_NAME). It does nothing once any user exists, so the
// variables can stay in .env. Returns a log line ("" = nothing done).
func (m *Manager) BootstrapAdminFromEnv(ctx context.Context, getenv func(string) string) (string, error) {
	email := strings.TrimSpace(getenv("BOXMES_BOOTSTRAP_ADMIN_EMAIL"))
	pw := getenv("BOXMES_BOOTSTRAP_ADMIN_PASSWORD")
	if email == "" && pw == "" {
		return "", nil
	}
	if email == "" || pw == "" {
		return "", fmt.Errorf("set both BOXMES_BOOTSTRAP_ADMIN_EMAIL and BOXMES_BOOTSTRAP_ADMIN_PASSWORD (or neither)")
	}
	users, err := m.Store.ListUsers(ctx)
	if err != nil {
		return "", err
	}
	if len(users) > 0 {
		return "", nil
	}
	res, err := m.Signup(ctx, SignupInput{Email: email, Password: pw, Name: strings.TrimSpace(getenv("BOXMES_BOOTSTRAP_ADMIN_NAME"))}, ClientInfo{UserAgent: "bootstrap-env"})
	if err != nil {
		return "", err
	}
	_ = res
	return "bootstrap admin user " + email + " created (platform admin); sign in on the dashboard with it", nil
}

// ConfigureNotifyFromEnv applies the notification variables:
//
//	BOXMES_TELEGRAM_BOT_TOKEN  bot token (stored encrypted as a system secret)
//	BOXMES_TELEGRAM_CHAT_ID    chat / channel id the alerts go to
//	BOXMES_NOTIFY_EVENTS       comma list replacing settings.notify.events
//	BOXMES_NOTIFY_INFRA=1      make sure infra_alert + infra_digest are on
//	                           (installs created before v2.2 lack them)
//
// New installs already have every event on, infra_alert / infra_digest
// included (model.DefaultSettings). Returns the names it applied.
func (m *Manager) ConfigureNotifyFromEnv(ctx context.Context, getenv func(string) string) ([]string, error) {
	var applied []string
	if t := strings.TrimSpace(getenv("BOXMES_TELEGRAM_BOT_TOKEN")); t != "" {
		if cur, ok := m.systemSecret(ctx, sysSecretTelegram); !ok || cur != t {
			if err := m.putSystemSecret(ctx, sysSecretTelegram, t); err != nil {
				return applied, err
			}
		}
		applied = append(applied, "BOXMES_TELEGRAM_BOT_TOKEN")
	}
	s := m.Settings(ctx)
	changed := false
	if c := strings.TrimSpace(getenv("BOXMES_TELEGRAM_CHAT_ID")); c != "" {
		if s.Notify.TelegramChatID != c {
			s.Notify.TelegramChatID, changed = c, true
		}
		applied = append(applied, "BOXMES_TELEGRAM_CHAT_ID")
	}
	if v := strings.TrimSpace(getenv("BOXMES_NOTIFY_EVENTS")); v != "" {
		evs := []string{}
		for _, e := range strings.Split(v, ",") {
			e = strings.TrimSpace(e)
			if e == "" {
				continue
			}
			if !contains(m.notifyEvents(), e) {
				return applied, fmt.Errorf("BOXMES_NOTIFY_EVENTS: unknown event %q (known: %s)", e, strings.Join(m.notifyEvents(), ","))
			}
			if !contains(evs, e) {
				evs = append(evs, e)
			}
		}
		s.Notify.Events, changed = evs, true
		applied = append(applied, "BOXMES_NOTIFY_EVENTS")
	}
	if b := strings.ToLower(strings.TrimSpace(getenv("BOXMES_NOTIFY_INFRA"))); b == "1" || b == "true" || b == "on" || b == "yes" {
		for _, e := range []string{"infra_alert", "infra_digest"} {
			if !contains(s.Notify.Events, e) {
				s.Notify.Events, changed = append(s.Notify.Events, e), true
			}
		}
		applied = append(applied, "BOXMES_NOTIFY_INFRA")
	}
	if changed {
		if err := m.Store.PutKV(ctx, "settings", s); err != nil {
			return applied, err
		}
	}
	return applied, nil
}
