package main

// `boxmes-core sandbox-check`: live test of every configured sandbox
// provider account with its own key (v2.3 run path). Accounts come from the
// environment (same variables core reads, incl. <VAR>__<LABEL>) and from
// core's database (accounts added in the dashboard; read-only, needs the
// master key). See core/README.md §24.

import (
	"bufio"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"text/tabwriter"
	"time"

	"boxmes/core/internal/envcompat"
	"boxmes/core/internal/model"
	"boxmes/core/internal/sandbox"
	"boxmes/core/internal/sandbox/livecheck"
	"boxmes/core/internal/secret"
	"boxmes/core/internal/store"
)

func sandboxCheck(args []string) int {
	fs := flag.NewFlagSet("sandbox-check", flag.ContinueOnError)
	provs := fs.String("provider", "", "only these providers (comma separated ids: e2b,daytona,novita,…)")
	accts := fs.String("account", "", "only these accounts (comma separated: account id, env:<VAR>, label, or key fingerprint)")
	keep := fs.Bool("keep", false, "do not delete the test sandbox (its id is printed; delete it yourself)")
	dry := fs.Bool("dry-run", false, "list the accounts and the planned steps; no provider call")
	source := fs.String("source", "all", "where accounts come from: env | db | all")
	tpl := fs.String("template", "", "template / snapshot to create from (default: the provider's default / smallest size)")
	envFile := fs.String("env-file", "", "load KEY=VALUE lines from this file first (existing env wins), e.g. ../.env")
	asJSON := fs.Bool("json", false, "print JSON instead of a table")
	par := fs.Int("parallel", 4, "accounts tested at once")
	createTO := fs.Duration("create-timeout", 3*time.Minute, "max create → running")
	includeDisabled := fs.Bool("include-disabled", false, "also test accounts disabled in the dashboard")
	fs.Usage = func() {
		fmt.Fprintln(fs.Output(), "usage: boxmes-core sandbox-check [--provider e2b,daytona] [--account id|label] [--keep] [--dry-run] [--source env|db|all] [--env-file .env] [--json]")
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return 2
	}
	if *envFile != "" {
		if err := loadEnvFile(*envFile); err != nil {
			fmt.Fprintln(os.Stderr, "env-file:", err)
			return 2
		}
	}
	envcompat.Apply()
	drivers := sandbox.Drivers(nil)
	byID := map[string]sandbox.Driver{}
	for _, d := range drivers {
		byID[d.Info().ID] = d
	}
	var list []livecheck.Account
	var notes []string
	if *source == "env" || *source == "all" {
		list = append(list, livecheck.FromEnv(drivers, os.Environ())...)
	}
	if *source == "db" || *source == "all" {
		fromDB, note := accountsFromDB(drivers)
		if note != "" {
			notes = append(notes, note)
		}
		list = mergeAccounts(fromDB, list)
	}
	list = filterAccounts(list, *provs, *accts, *includeDisabled)
	for _, n := range notes {
		fmt.Fprintln(os.Stderr, "note:", n)
	}
	if len(list) == 0 {
		fmt.Fprintln(os.Stderr, "no sandbox provider account found (set E2B_API_KEY, DAYTONA_API_KEY, NOVITA_API_KEY, … in .env, or add accounts in the dashboard and run with access to the data dir)")
		return 1
	}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	opt := livecheck.Options{Keep: *keep, DryRun: *dry, Template: *tpl, CreateTimeout: *createTO}
	results := make([]livecheck.Result, len(list))
	if *par < 1 {
		*par = 1
	}
	sem := make(chan struct{}, *par)
	var wg sync.WaitGroup
	for i, a := range list {
		d := byID[a.Provider]
		wg.Add(1)
		go func(i int, a livecheck.Account) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			if !a.Enabled && !*dry {
				results[i] = livecheck.Result{Account: a, Status: livecheck.ResultSkip, Reason: "account disabled (use --include-disabled)"}
				return
			}
			if !*asJSON && !*dry {
				fmt.Fprintf(os.Stderr, "… %s %s (%s)\n", a.Provider, a.Label, a.Fingerprint)
			}
			results[i] = livecheck.Run(ctx, d, a, opt)
		}(i, a)
	}
	wg.Wait()
	if *asJSON {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		enc.Encode(map[string]any{"results": results})
	} else {
		printTable(results, *dry)
	}
	for _, r := range results {
		if r.Status == livecheck.ResultFail {
			return 1
		}
	}
	return 0
}

func ms(v int64) string {
	if v <= 0 {
		return "-"
	}
	if v >= 10000 {
		return fmt.Sprintf("%.1fs", float64(v)/1000)
	}
	return fmt.Sprintf("%dms", v)
}

func printTable(rs []livecheck.Result, dry bool) {
	tw := tabwriter.NewWriter(os.Stdout, 0, 2, 2, ' ', 0)
	if dry {
		fmt.Fprintln(tw, "PROVIDER\tACCOUNT\tSOURCE\tKEY\tTEMPLATE\tPLAN")
		for _, r := range rs {
			var plan []string
			for _, s := range r.Steps {
				plan = append(plan, s.Name)
			}
			fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\n", r.Provider, r.Label, r.Source, r.Fingerprint, orDash(r.Template), strings.Join(plan, " → "))
		}
		tw.Flush()
		fmt.Println()
		for _, r := range rs {
			fmt.Printf("%s / %s:\n", r.Provider, r.Label)
			for _, s := range r.Steps {
				fmt.Printf("  - %-9s %s\n", s.Name, s.Detail)
			}
		}
		fmt.Printf("\n%d account(s); dry run — no provider was called, nothing was created.\n", len(rs))
		return
	}
	fmt.Fprintln(tw, "RESULT\tPROVIDER\tACCOUNT\tKEY\tVALIDATE\tCREATE\tEXEC\tFILE\tDELETE\tREASON")
	pass, fail := 0, 0
	for _, r := range rs {
		switch r.Status {
		case livecheck.ResultPass:
			pass++
		case livecheck.ResultFail:
			fail++
		}
		reason := r.Reason
		if r.Kept {
			reason = strings.TrimSpace(reason + " kept " + r.SandboxID)
		}
		fmt.Fprintf(tw, "%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n", r.Status, r.Provider, r.Label, r.Fingerprint, ms(r.ValidateMS), ms(r.CreateMS), ms(r.ExecMS), ms(r.FileMS), ms(r.DeleteMS), orDash(reason))
	}
	tw.Flush()
	fmt.Println()
	for _, r := range rs {
		if r.Status != livecheck.ResultFail && r.Status != livecheck.ResultPartial {
			continue
		}
		fmt.Printf("%s / %s (%s):\n", r.Provider, r.Label, r.Status)
		for _, s := range r.Steps {
			fmt.Printf("  %-4s %-9s %6s  %s\n", s.Status, s.Name, ms(s.MS), s.Detail)
		}
	}
	fmt.Printf("%d pass, %d fail, %d other — %d account(s)\n", pass, fail, len(rs)-pass-fail, len(rs))
}

func orDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}

// accountsFromDB reads core's provider accounts (read-only). It never
// creates a database or a master key: without both it returns a note.
func accountsFromDB(drivers []sandbox.Driver) ([]livecheck.Account, string) {
	dataDir := env("BOXMES_DATA_DIR", "./data")
	dsn := os.Getenv("DATABASE_URL")
	if dsn == "" {
		f := filepath.Join(dataDir, "boxmes.db")
		if _, err := os.Stat(f); err != nil {
			return nil, "no database at " + f + " (accounts added in the dashboard are not included; set BOXMES_DATA_DIR / DATABASE_URL)"
		}
		dsn = f
	}
	mk := os.Getenv("BOXMES_MASTER_KEY")
	if mk == "" {
		b, err := os.ReadFile(filepath.Join(dataDir, "master.key"))
		if err != nil {
			return nil, "database found but no master key (BOXMES_MASTER_KEY or " + filepath.Join(dataDir, "master.key") + "): dashboard accounts skipped"
		}
		mk = strings.TrimSpace(string(b))
	}
	crypt, err := secret.New(mk)
	if err != nil {
		return nil, "master key: " + err.Error()
	}
	st, err := store.Open(dsn)
	if err != nil {
		return nil, "open database: " + err.Error()
	}
	defer st.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	var out []livecheck.Account
	bad := 0
	for _, d := range drivers {
		id := d.Info().ID
		accts, err := st.ListProviderAccounts(ctx, id)
		if err != nil {
			continue
		}
		for _, a := range accts {
			if a.Status == model.AccountArchived {
				continue
			}
			enc := a.CredentialEnc
			if strings.HasPrefix(a.CredentialRef, "provider:") {
				if mp, err := st.GetProvider(ctx, id); err == nil {
					enc = mp.TokenEnc
				}
			}
			if enc == "" {
				continue
			}
			tok, err := crypt.Open(enc)
			if err != nil {
				bad++
				continue
			}
			c := sandbox.ParseCred(tok)
			src := "db"
			if a.CredentialSource == "env" {
				src = "db+env"
			}
			out = append(out, livecheck.Account{Provider: id, ID: a.ID, Label: a.Label, Source: src, Enabled: a.Enabled,
				Fingerprint: livecheck.KeyFingerprint(c.Token()), Cred: c})
		}
	}
	if bad > 0 {
		return out, fmt.Sprintf("%d account key(s) could not be decrypted with this master key", bad)
	}
	return out, ""
}

// mergeAccounts keeps one entry per provider × key: the database account
// (real id and label) wins over the same key found in the environment.
func mergeAccounts(db, envs []livecheck.Account) []livecheck.Account {
	seen := map[string]bool{}
	out := []livecheck.Account{}
	for _, a := range db {
		seen[a.Provider+"|"+a.Fingerprint] = true
		out = append(out, a)
	}
	for _, a := range envs {
		if !seen[a.Provider+"|"+a.Fingerprint] {
			seen[a.Provider+"|"+a.Fingerprint] = true
			out = append(out, a)
		}
	}
	return out
}

func splitSet(s string) map[string]bool {
	m := map[string]bool{}
	for _, x := range strings.Split(s, ",") {
		if x = strings.TrimSpace(x); x != "" {
			m[strings.ToLower(x)] = true
		}
	}
	return m
}

func filterAccounts(l []livecheck.Account, provs, accts string, includeDisabled bool) []livecheck.Account {
	ps, as := splitSet(provs), splitSet(accts)
	out := []livecheck.Account{}
	for _, a := range l {
		if len(ps) > 0 && !ps[strings.ToLower(a.Provider)] {
			continue
		}
		if len(as) > 0 && !as[strings.ToLower(a.ID)] && !as[strings.ToLower(a.Label)] && !as[strings.ToLower(strings.TrimSuffix(a.Label, " (env)"))] && !as[strings.ToLower(a.Fingerprint)] {
			continue
		}
		if len(as) > 0 || includeDisabled { // naming an account selects it even when disabled
			a.Enabled = true
		}
		out = append(out, a)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Provider != out[j].Provider {
			return out[i].Provider < out[j].Provider
		}
		return out[i].Label < out[j].Label
	})
	return out
}

// loadEnvFile sets KEY=VALUE lines (# comments, optional quotes, optional
// "export ") that are not already in the environment.
func loadEnvFile(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k, v = strings.TrimSpace(k), strings.TrimSpace(v)
		if len(v) >= 2 && (v[0] == '"' && v[len(v)-1] == '"' || v[0] == '\'' && v[len(v)-1] == '\'') {
			v = v[1 : len(v)-1]
		}
		if _, set := os.LookupEnv(k); !set {
			os.Setenv(k, v)
		}
	}
	return sc.Err()
}
