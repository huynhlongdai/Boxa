package manager

import (
	"context"
	"log"
	"sync"
	"time"

	"boxmes/core/internal/model"
	"boxmes/core/internal/provider"
)

// ConfigureProvidersFromEnv connects providers whose tokens are given by
// environment variables (HETZNER_TOKEN, VULTR_API_KEY, DIGITALOCEAN_TOKEN,
// CONTABO_CLIENT_ID/SECRET/API_USER/API_PASSWORD, NETCUP_REFRESH_TOKEN).
// The token is stored encrypted like a dashboard token and validated in the
// background. v2.2: an unlabeled env token is the provider's default account
// unless a dashboard token already holds it; then it becomes its own
// account pa_<provider>_env (env no longer overrides the dashboard).
// Labeled tokens (<VAR>__<LABEL>) are ConfigureProviderAccountsFromEnv.
func (m *Manager) ConfigureProvidersFromEnv(ctx context.Context, getenv func(string) string) []string {
	var ids []string
	for _, p := range m.Providers.All() {
		tok := provider.TokenFromEnv(p.ID(), getenv)
		if ef, ok := p.(interface {
			TokenFromEnv(func(string) string) string
		}); ok { // v1.4 sandbox providers
			tok = ef.TokenFromEnv(getenv)
		}
		if tok == "" {
			continue
		}
		if mp, err := m.Store.GetProvider(ctx, p.ID()); err == nil && mp.TokenEnc != "" && mp.TokenSource == "api" {
			if cur, err := m.Crypt.Open(mp.TokenEnc); err == nil && cur != tok {
				vars := envVarsOf(p)
				ref := p.ID()
				if len(vars) > 0 {
					ref = vars[0]
				}
				m.upsertEnvAccount(ctx, p, "pa_"+p.ID()+"_env", "env", ref, tok)
				ids = append(ids, p.ID())
				continue
			}
		}
		enc, err := m.Crypt.Seal(tok)
		if err != nil {
			continue
		}
		mp, err := m.Store.GetProvider(ctx, p.ID())
		if err != nil {
			mp = &model.Provider{ID: p.ID(), Name: p.Name(), Tier: p.Tier(), Implemented: p.Implemented()}
		}
		mp.TokenEnc, mp.Connected, mp.Error, mp.TokenSource = enc, true, nil, "env"
		m.Store.PutProvider(ctx, mp)
		m.syncDefaultAccount(ctx, sysPrincipal(), mp, tok)
		ids = append(ids, p.ID())
		go func(id string, prov provider.Provider) {
			c, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
			defer cancel()
			now := time.Now().UTC()
			mp, _ := m.Store.GetProvider(c, id)
			if mp == nil {
				return
			}
			mp.LastCheckAt = &now
			if err := prov.Validate(c, tok); err != nil {
				s := err.Error()
				mp.Error, mp.Connected = &s, false
				log.Printf("provider %s (env token): %v", id, err)
			}
			m.Store.PutProvider(c, mp)
			if mp.Connected {
				m.refreshLiveOffers(c, id)
			}
		}(p.ID(), p)
	}
	return ids
}

// ProviderRegions lists regions of a provider (live API when connected).
func (m *Manager) ProviderRegions(ctx context.Context, p *Principal, id string) ([]provider.Region, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	prov, ok := m.Providers.Get(id)
	if !ok {
		return nil, notFound("provider", id)
	}
	rg, ok := prov.(provider.Regioner)
	if !ok {
		return []provider.Region{}, nil
	}
	tok, _ := m.providerToken(ctx, id)
	rs, err := rg.Regions(ctx, tok)
	if rs == nil {
		rs = []provider.Region{}
	}
	return rs, err
}

// ServerListAccount is the per-account outcome of ProviderServers.
type ServerListAccount struct {
	AccountID string `json:"account_id"`
	Label     string `json:"label"`
	Count     int    `json:"count"`
	Error     string `json:"error,omitempty"`
}

// ServerList is GET /v1/providers/{id}/servers.
type ServerList struct {
	Items    []provider.Server   `json:"items"`
	Accounts []ServerListAccount `json:"accounts"`
}

// ProviderServers lists the servers / sandboxes at the provider with the
// key of every usable account (v2.3, M29-S §13.7 #1; before it only the
// primary key was asked, so sandboxes of other accounts were invisible to
// the orphan hunt). Rows are tagged with the account and the Boxmes host
// owning them; a ref listed by several keys of one project appears once
// (account_ids). An account whose list fails is reported in accounts[]
// and the others still answer; only when every account fails is it an error.
func (m *Manager) ProviderServers(ctx context.Context, p *Principal, id string) (*ServerList, error) {
	if err := p.Require(model.ScopeAdmin); err != nil {
		return nil, err
	}
	prov, ok := m.Providers.Get(id)
	if !ok {
		return nil, notFound("provider", id)
	}
	out := &ServerList{Items: []provider.Server{}, Accounts: []ServerListAccount{}}
	ls, ok := prov.(provider.Lister)
	if !ok {
		return out, nil
	}
	type job struct {
		a   *model.ProviderAccount
		tok string
	}
	var jobs []job
	for _, a := range m.listAccounts(ctx, id) {
		if a.Status == model.AccountArchived || !a.Enabled {
			continue
		}
		tok, err := m.credentialFor(ctx, a)
		if err != nil || tok == "" {
			continue
		}
		jobs = append(jobs, job{a, tok})
	}
	if len(jobs) == 0 { // legacy: a provider token without accounts
		tok, err := m.providerToken(ctx, id)
		if err != nil {
			return nil, err
		}
		jobs = append(jobs, job{&model.ProviderAccount{ID: model.DefaultAccountID(id), Label: "default", Provider: id}, tok})
	}
	type res struct {
		ss  []provider.Server
		err error
	}
	results := make([]res, len(jobs))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 4)
	for i, j := range jobs {
		wg.Add(1)
		go func(i int, j job) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			cctx, cancel := context.WithTimeout(ctx, 45*time.Second)
			defer cancel()
			ss, err := ls.List(cctx, j.tok)
			results[i] = res{ss, err}
		}(i, j)
	}
	wg.Wait()
	owner := map[string]string{} // provider ref → live host id
	if hosts, err := m.Store.ListHosts(ctx); err == nil {
		for _, h := range hosts {
			if h.Provider == id && h.ProviderRef != "" && h.Status != "deleted" {
				owner[h.ProviderRef] = h.ID
			}
		}
	}
	idx := map[string]int{}
	var firstErr error
	for i, j := range jobs {
		r := results[i]
		row := ServerListAccount{AccountID: j.a.ID, Label: j.a.Label, Count: len(r.ss)}
		if r.err != nil {
			row.Error = r.err.Error()
			if firstErr == nil {
				firstErr = r.err
			}
		}
		out.Accounts = append(out.Accounts, row)
		for _, sv := range r.ss {
			if k, seen := idx[sv.Ref]; seen && sv.Ref != "" {
				out.Items[k].AccountIDs = append(out.Items[k].AccountIDs, j.a.ID)
				continue
			}
			sv.AccountID, sv.AccountLabel, sv.AccountIDs = j.a.ID, j.a.Label, []string{j.a.ID}
			if hid := owner[sv.Ref]; hid != "" {
				sv.HostID = hid
			} else {
				sv.Untracked = true
			}
			idx[sv.Ref] = len(out.Items)
			out.Items = append(out.Items, sv)
		}
	}
	if firstErr != nil && len(out.Items) == 0 && allFailed(out.Accounts) {
		return nil, firstErr
	}
	return out, nil
}

func allFailed(l []ServerListAccount) bool {
	for _, a := range l {
		if a.Error == "" {
			return false
		}
	}
	return len(l) > 0
}

// ProviderChain returns the scheduler burst fallback chain.
func (m *Manager) ProviderChain() []string { return m.chain() }
