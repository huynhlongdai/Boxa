// Package livecheck tests real sandbox provider accounts end to end with
// their own keys (v2.3 run path, `boxmes-core sandbox-check`): validate the
// key, read what the API tells about usage, check the template, create one
// tiny sandbox, run `echo ok`, write + read a file, measure latency, then
// destroy the sandbox — always, also when a step fails or the run is
// interrupted (unless Keep). Nothing it prints or returns contains a key:
// accounts are identified by a sha256 fingerprint and every provider
// message is scrubbed of the credential values before it is kept.
package livecheck

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"boxmes/core/internal/sandbox"
)

// Account is one provider key to test.
type Account struct {
	Provider    string       `json:"provider"`
	ID          string       `json:"account_id"` // pa_… (db) or env:<VAR> (env)
	Label       string       `json:"label"`
	Source      string       `json:"source"` // env | db | db+env
	Fingerprint string       `json:"key_fingerprint"`
	Enabled     bool         `json:"enabled"`
	Cred        sandbox.Cred `json:"-"`
}

// Options of a run.
type Options struct {
	Keep          bool          // leave the sandbox running (prints its id)
	DryRun        bool          // no provider call at all
	Template      string        // template / snapshot to create from ("" = provider default)
	CreateTimeout time.Duration // create → running (default 3 min)
	StepTimeout   time.Duration // validate / exec / file / delete (default 60 s)
}

// Step statuses.
const (
	Pass = "pass"
	Fail = "fail"
	Skip = "skip"
)

// Step is one check.
type Step struct {
	Name   string `json:"name"`
	Status string `json:"status"`
	MS     int64  `json:"ms"`
	Detail string `json:"detail,omitempty"`
}

// Result statuses.
const (
	ResultPass    = "PASS"
	ResultFail    = "FAIL"
	ResultPartial = "PARTIAL" // key works, the sandbox round trip cannot run here (dial-only provider)
	ResultSkip    = "SKIP"
	ResultDry     = "DRY-RUN"
)

// Result of one account.
type Result struct {
	Account
	Status     string `json:"status"`
	Reason     string `json:"reason,omitempty"`
	Template   string `json:"template,omitempty"`
	Size       string `json:"size,omitempty"`
	SandboxID  string `json:"sandbox_id,omitempty"`
	Kept       bool   `json:"kept,omitempty"`
	Steps      []Step `json:"steps"`
	ValidateMS int64  `json:"validate_ms"`
	CreateMS   int64  `json:"create_ms"`
	ExecMS     int64  `json:"exec_ms"`
	FileMS     int64  `json:"file_ms"`
	DeleteMS   int64  `json:"delete_ms"`
	TotalMS    int64  `json:"total_ms"`
}

// KeyFingerprint identifies a key without revealing any part of it.
func KeyFingerprint(tok string) string {
	if tok == "" {
		return ""
	}
	h := sha256.Sum256([]byte(tok))
	return "sha256:" + hex.EncodeToString(h[:])[:12]
}

var labelRe = regexp.MustCompile(`^[A-Za-z0-9_]{1,32}$`)

// FromEnv finds the sandbox provider keys in the environment the same way
// boxmes-core does at startup: the provider's env vars (E2B_API_KEY,
// DAYTONA_API_KEY + DAYTONA_ORGANIZATION_ID, …) are the default account and
// <FIRST_VAR>__<LABEL> (two underscores) adds a labeled account whose
// optional parts fall back to the unlabeled variables.
func FromEnv(drivers []sandbox.Driver, environ []string) []Account {
	env := map[string]string{}
	for _, kv := range environ {
		if k, v, ok := strings.Cut(kv, "="); ok {
			env[k] = v
		}
	}
	var out []Account
	for _, d := range drivers {
		info := d.Info()
		if len(info.EnvVars) == 0 {
			continue
		}
		p := sandbox.AsProvider(d)
		if tok := p.TokenFromEnv(func(k string) string { return env[k] }); tok != "" {
			c := sandbox.ParseCred(tok)
			out = append(out, Account{Provider: info.ID, ID: "env:" + info.EnvVars[0], Label: "default (env)", Source: "env", Enabled: true,
				Fingerprint: KeyFingerprint(c.Token()), Cred: c})
		}
		var labels []string
		for k, v := range env {
			if l, ok := strings.CutPrefix(k, info.EnvVars[0]+"__"); ok && strings.TrimSpace(v) != "" && labelRe.MatchString(l) {
				labels = append(labels, l)
			}
		}
		sort.Strings(labels)
		for _, label := range labels {
			get := func(k string) string {
				if v := env[k+"__"+label]; v != "" {
					return v
				}
				if k == info.EnvVars[0] {
					return ""
				}
				return env[k]
			}
			tok := p.TokenFromEnv(get)
			if tok == "" {
				continue
			}
			c := sandbox.ParseCred(tok)
			out = append(out, Account{Provider: info.ID, ID: "env:" + info.EnvVars[0] + "__" + label, Label: label + " (env)", Source: "env", Enabled: true,
				Fingerprint: KeyFingerprint(c.Token()), Cred: c})
		}
	}
	return out
}

// scrub removes every credential value of c from s.
func scrub(c sandbox.Cred, s string) string {
	for _, v := range c {
		if len(v) >= 6 {
			s = strings.ReplaceAll(s, v, "***")
		}
	}
	if len(s) > 300 {
		s = s[:300] + "…"
	}
	return s
}

func errText(c sandbox.Cred, err error) string {
	if err == nil {
		return ""
	}
	return scrub(c, strings.TrimSpace(err.Error()))
}

func randHex(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// pickSize is the smallest size the account offers (its own templates for
// E2B / Novita, else the provider's catalog).
func pickSize(d sandbox.Driver, c sandbox.Cred) sandbox.Size {
	sizes := d.Info().Sizes
	if sz, ok := d.(sandbox.Sizer); ok {
		if l := sz.SizesFor(c); len(l) > 0 {
			sizes = l
		}
	}
	if len(sizes) == 0 {
		return sandbox.Size{CPU: 1, RAMMB: 1024}
	}
	best := sizes[0]
	for _, z := range sizes[1:] {
		if z.CPU*100000+float64(z.RAMMB) < best.CPU*100000+float64(best.RAMMB) {
			best = z
		}
	}
	return best
}

// Plan describes what Run would do (dry run).
func Plan(d sandbox.Driver, a Account, o Options) Result {
	r := Result{Account: a, Status: ResultDry}
	info := d.Info()
	z := pickSize(d, a.Cred)
	r.Size = z.SKU
	r.Template = templateFor(d, a.Cred, o, z)
	add := func(name, detail string) { r.Steps = append(r.Steps, Step{Name: name, Status: Skip, Detail: detail}) }
	add("validate", "Validate(key)")
	if _, ok := d.(sandbox.Lister); ok {
		add("usage", "List → running sandboxes")
	} else {
		add("usage", "provider has no list API")
	}
	if _, ok := d.(sandbox.TemplateLister); ok {
		add("templates", "ListTemplates → check "+orStr(r.Template, "(provider default snapshot)"))
	} else {
		add("templates", "provider has no template API")
	}
	if info.DialOnly {
		add("create", "dial-only provider: sandbox round trip needs core with a public URL (box up)")
		r.Reason = "dry run (dial-only: validate only)"
		return r
	}
	add("create", fmt.Sprintf("create %s (%s, %.4g vCPU / %d MB) and wait running", orStr(r.Template, "(provider default)"), orDash(z.SKU), z.CPU, z.RAMMB))
	add("exec", "echo ok")
	add("file", "write + read "+workFile(info))
	if o.Keep {
		add("delete", "--keep: sandbox left running")
	} else {
		add("delete", "always (also on failure / Ctrl-C)")
	}
	r.Reason = "dry run: no provider call made"
	return r
}

func orStr(s, d string) string {
	if s == "" {
		return d
	}
	return s
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

func workFile(info sandbox.Info) string {
	wd := strings.TrimRight(info.WorkDir, "/")
	if wd == "" {
		wd = "/tmp"
	}
	return wd + "/.mgr-check.txt"
}

func templateFor(d sandbox.Driver, c sandbox.Cred, o Options, z sandbox.Size) string {
	if o.Template != "" {
		return o.Template
	}
	info := d.Info()
	if _, ok := d.(sandbox.Sizer); ok && z.SKU != "" { // E2B / Novita: the size is the template
		return z.SKU
	}
	return info.DefaultTemplate
}

// Run tests one account. ctx cancellation stops the steps; the sandbox is
// still deleted with a fresh context.
func Run(ctx context.Context, d sandbox.Driver, a Account, o Options) (r Result) {
	if o.CreateTimeout <= 0 {
		o.CreateTimeout = 3 * time.Minute
	}
	if o.StepTimeout <= 0 {
		o.StepTimeout = 60 * time.Second
	}
	start := time.Now()
	r = Result{Account: a}
	defer func() { r.TotalMS = time.Since(start).Milliseconds() }()
	if o.DryRun {
		return Plan(d, a, o)
	}
	info := d.Info()
	c := a.Cred
	step := func(name string, fn func(ctx context.Context) (string, error), timeout time.Duration) (Step, bool) {
		sctx, cancel := context.WithTimeout(ctx, timeout)
		defer cancel()
		t0 := time.Now()
		detail, err := fn(sctx)
		s := Step{Name: name, Status: Pass, MS: time.Since(t0).Milliseconds(), Detail: scrub(c, detail)}
		if err != nil {
			s.Status, s.Detail = Fail, errText(c, err)
		}
		r.Steps = append(r.Steps, s)
		return s, err == nil
	}
	fail := func(s Step) Result {
		r.Status = ResultFail
		r.Reason = s.Name + ": " + s.Detail
		return r
	}
	skip := func(name, why string) { r.Steps = append(r.Steps, Step{Name: name, Status: Skip, Detail: why}) }

	// 1. key
	s, ok := step("validate", func(ctx context.Context) (string, error) { return "key accepted", d.Validate(ctx, c) }, o.StepTimeout)
	r.ValidateMS = s.MS
	if !ok {
		return fail(s)
	}
	// 2. usage (no sandbox provider exposes balance / limits in a form core reads yet)
	if l, ok := d.(sandbox.Lister); ok {
		step("usage", func(ctx context.Context) (string, error) {
			sbs, err := l.List(ctx, c)
			if err != nil {
				return "", err
			}
			run, paused := 0, 0
			for _, sb := range sbs {
				switch sb.State {
				case sandbox.StateRunning, sandbox.StateStarting:
					run++
				case sandbox.StatePaused:
					paused++
				}
			}
			return fmt.Sprintf("%d sandboxes listed (%d running, %d paused); balance/limits: not readable via this provider's API — enter them on the account", len(sbs), run, paused), nil
		}, o.StepTimeout) // a failed list is reported but does not stop the run
	} else {
		skip("usage", "provider has no list API; balance/limits: enter them on the account")
	}
	// 3. template
	z := pickSize(d, c)
	r.Size = z.SKU
	tpl := templateFor(d, c, o, z)
	r.Template = tpl
	if tl, ok := d.(sandbox.TemplateLister); ok {
		s, ok := step("templates", func(ctx context.Context) (string, error) {
			l, err := tl.ListTemplates(ctx, c)
			if err != nil {
				return "", err
			}
			if tpl == "" {
				return fmt.Sprintf("%d templates (provider default used)", len(l)), nil
			}
			for _, t := range l {
				if t == tpl {
					return fmt.Sprintf("%s found (%d templates)", tpl, len(l)), nil
				}
			}
			if sandbox.GlobalTemplate(info, tpl) {
				return fmt.Sprintf("%s is a built-in/public template (not in the account list of %d)", tpl, len(l)), nil
			}
			return "", fmt.Errorf("template %q is not in this account (%d listed: %s) — build/sync it in this account or pass --template", tpl, len(l), strings.Join(firstN(l, 8), ", "))
		}, o.StepTimeout)
		if !ok {
			return fail(s)
		}
	} else {
		skip("templates", "provider has no template API (default template "+orDash(tpl)+")")
	}
	if info.DialOnly {
		skip("create", "dial-only provider: each box is a service running boxd that dials core; test it with core + BOXMES_PUBLIC_URL (box up)")
		r.Status, r.Reason = ResultPartial, "key OK; sandbox round trip not possible without core (dial-only)"
		return r
	}
	// 4. create (+ always delete)
	name := sandbox.NamePrefix + "check-" + randHex(4)
	spec := sandbox.Spec{Name: name, Template: tpl, SKU: z.SKU, CPU: z.CPU, RAMMB: z.RAMMB, DiskGB: z.DiskGB, TimeoutS: 600,
		Labels: sandbox.ManagedLabels("check-" + name[len(sandbox.NamePrefix)+6:])}
	var id string
	defer func() {
		if id == "" {
			return
		}
		r.SandboxID = id
		if o.Keep {
			r.Kept = true
			skip("delete", "--keep: sandbox "+id+" left running — delete it in the provider console")
			return
		}
		dctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		t0 := time.Now()
		err := d.Delete(dctx, c, id)
		if err != nil { // one retry: a sandbox still booting can refuse the first delete
			time.Sleep(3 * time.Second)
			err = d.Delete(dctx, c, id)
		}
		st := Step{Name: "delete", Status: Pass, MS: time.Since(t0).Milliseconds(), Detail: "deleted"}
		if err != nil {
			st.Status, st.Detail = Fail, errText(c, err)+" — DELETE "+id+" BY HAND in the provider console"
			r.Status = ResultFail
			if r.Reason == "" {
				r.Reason = "delete: " + st.Detail
			}
		}
		r.DeleteMS = st.MS
		r.Steps = append(r.Steps, st)
	}()
	s, ok = step("create", func(ctx context.Context) (string, error) {
		sb, err := d.Create(ctx, c, spec)
		if err != nil {
			return "", err
		}
		id = sb.ID
		if sb.State != sandbox.StateRunning {
			if _, err := sandbox.WaitRunning(ctx, d, c, sb.ID, o.CreateTimeout); err != nil {
				return "", err
			}
		}
		return "sandbox " + sb.ID + " running", nil
	}, o.CreateTimeout+30*time.Second)
	r.CreateMS = s.MS
	if !ok {
		return fail(s)
	}
	// 5. exec (a fresh sandbox can need a moment before its daemon answers)
	s, ok = step("exec", func(ctx context.Context) (string, error) {
		var last error
		for i := 0; i < 4; i++ {
			res, err := d.Exec(ctx, c, id, sandbox.ExecRequest{Command: "echo ok", TimeoutS: 30})
			if err == nil {
				out := strings.TrimSpace(res.Stdout)
				if res.ExitCode == 0 && strings.HasSuffix(out, "ok") {
					return "echo ok → ok", nil
				}
				return "", fmt.Errorf("unexpected exec result: exit %d, stdout %q, stderr %q", res.ExitCode, trim(out, 80), trim(res.Stderr, 120))
			}
			last = err
			select {
			case <-ctx.Done():
				return "", last
			case <-time.After(time.Duration(i+1) * time.Second):
			}
		}
		return "", last
	}, o.StepTimeout)
	r.ExecMS = s.MS
	if !ok {
		return fail(s)
	}
	// 6. file round trip
	path := workFile(info)
	want := "boxmes-check-" + randHex(8)
	s, ok = step("file", func(ctx context.Context) (string, error) {
		got := ""
		if f, ok := d.(sandbox.Filer); ok {
			if err := f.PutFile(ctx, c, id, path, []byte(want)); err != nil {
				return "", fmt.Errorf("put %s: %w", path, err)
			}
			b, err := f.GetFile(ctx, c, id, path)
			if err != nil {
				return "", fmt.Errorf("get %s: %w", path, err)
			}
			got = string(b)
		} else {
			res, err := d.Exec(ctx, c, id, sandbox.ExecRequest{Command: "printf %s '" + want + "' > '" + path + "' && cat '" + path + "'", TimeoutS: 30})
			if err != nil {
				return "", err
			}
			got = res.Stdout
		}
		if strings.TrimSpace(got) != want {
			return "", fmt.Errorf("read back %q, wrote %q", trim(got, 60), want)
		}
		return "wrote + read " + path, nil
	}, o.StepTimeout)
	r.FileMS = s.MS
	if !ok {
		return fail(s)
	}
	r.Status = ResultPass
	return r
}

func trim(s string, n int) string {
	if len(s) > n {
		return s[:n] + "…"
	}
	return s
}

func firstN(l []string, n int) []string {
	if len(l) > n {
		return append(append([]string{}, l[:n]...), "…")
	}
	return l
}
