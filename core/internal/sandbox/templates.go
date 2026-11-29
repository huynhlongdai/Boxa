package sandbox

// M29-S: templates (E2B, Novita) and snapshots (Daytona) belong to one
// provider account (E2B project, Novita team, Daytona project). Core keeps
// a per-account availability list so a box built from template X is only
// placed on an account that has X. TemplateLister lets core sync that list
// from the provider API; drivers without it rely on the account's manual
// list and on "template not found" answers learned at create time.

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
)

// TemplateLister lists the templates (or snapshots) the credential's
// account can create sandboxes from: the account's own plus the public ones
// the provider returns.
type TemplateLister interface {
	ListTemplates(ctx context.Context, c Cred) ([]string, error)
}

// GlobalTemplate reports whether a template reference works from any
// account of the provider: a namespaced public template ("team-slug/name",
// E2B) or one of the provider's built-in sizes (e.g. E2B / Novita "base").
func GlobalTemplate(info Info, ref string) bool {
	if strings.Contains(ref, "/") {
		return true
	}
	for _, z := range info.Sizes {
		if z.SKU == ref {
			return true
		}
	}
	return false
}

// ListTemplates (E2B, Novita): GET /templates answers the account's
// templates with their id and aliases/names.
func (d *E2B) ListTemplates(ctx context.Context, c Cred) ([]string, error) {
	var raw json.RawMessage
	if err := d.h.do(ctx, "GET", d.api(c, "")+"/templates", d.hdr(c), nil, &raw); err != nil {
		return nil, wrapErr(d.info.Name, err)
	}
	var l []struct {
		TemplateID  string   `json:"templateID"`
		Aliases     []string `json:"aliases"`
		Names       []string `json:"names"`
		BuildStatus string   `json:"buildStatus"` // building | waiting | ready | error (e2b-dev/infra spec/openapi.yml)
	}
	if err := json.Unmarshal(raw, &l); err != nil {
		var page struct {
			Templates json.RawMessage `json:"templates"`
		}
		if json.Unmarshal(raw, &page) != nil || json.Unmarshal(page.Templates, &l) != nil {
			return nil, err
		}
	}
	var out []string
	for _, t := range l {
		if st := strings.ToLower(t.BuildStatus); st == "error" || st == "failed" {
			continue // a template whose last build failed cannot start a sandbox
		}
		out = append(out, t.TemplateID)
		out = append(out, t.Aliases...)
		for _, n := range t.Names { // "team-slug/name" (and the short name works inside the team)
			out = append(out, n)
			if i := strings.LastIndex(n, "/"); i >= 0 {
				out = append(out, n[i+1:])
			}
		}
	}
	return dedupe(out), nil
}

// ListTemplates (Daytona): snapshots the key can create sandboxes from.
// Checked against Daytona's live OpenAPI (https://app.daytona.io/api-json,
// 2026-11-29): GET /api/snapshots?page=&limit= (limit ≤ 200) answers
// PaginatedSnapshots {items, total, page, totalPages}; SnapshotState is
// building | pending | pulling | snapshotting | active | inactive | error |
// build_failed | removing, and only "active" can start a sandbox. Items with
// general=true are Daytona's shared snapshots (usable from every org). A
// plain JSON array (older API / mocks) is still accepted.
func (d *Daytona) ListTemplates(ctx context.Context, c Cred) ([]string, error) {
	type snap struct {
		ID      string `json:"id"`
		Name    string `json:"name"`
		State   string `json:"state"`
		General bool   `json:"general"`
	}
	var out []string
	for page := 1; page <= 20; page++ {
		var raw json.RawMessage
		if err := d.h.do(ctx, "GET", fmt.Sprintf("%s/snapshots?page=%d&limit=200", d.api(c), page), d.hdr(c), nil, &raw); err != nil {
			return nil, wrapErr(d.info.Name, err)
		}
		var l []snap
		pages := 1
		if err := json.Unmarshal(raw, &l); err != nil {
			var pg struct {
				Items      []snap `json:"items"`
				TotalPages int    `json:"totalPages"`
			}
			if err := json.Unmarshal(raw, &pg); err != nil {
				return nil, err
			}
			l, pages = pg.Items, pg.TotalPages
		}
		for _, s := range l {
			if st := strings.ToLower(s.State); st != "" && st != "active" && st != "ready" {
				continue // building / pulling / error snapshots cannot start a sandbox
			}
			out = append(out, s.Name, s.ID)
		}
		if len(l) == 0 || page >= pages {
			break
		}
	}
	return dedupe(out), nil
}

func dedupe(l []string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, x := range l {
		x = strings.TrimSpace(x)
		if x == "" || seen[x] {
			continue
		}
		seen[x] = true
		out = append(out, x)
	}
	return out
}
