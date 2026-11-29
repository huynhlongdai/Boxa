package livecheck

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"boxmes/core/internal/sandbox"
)

// daytonaMock answers like Daytona's control plane + toolbox (shapes from
// https://app.daytona.io/api-json, 2026-11-29).
type daytonaMock struct {
	mu       sync.Mutex
	srv      *httptest.Server
	created  []string
	deleted  []string
	files    map[string]string
	execFail bool
	key      string
}

func newDaytonaMock(t *testing.T) *daytonaMock {
	m := &daytonaMock{files: map[string]string{}, key: "dtn_secret_key_123"}
	m.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		m.mu.Lock()
		defer m.mu.Unlock()
		if r.Header.Get("Authorization") != "Bearer "+m.key {
			w.WriteHeader(401)
			io.WriteString(w, `{"statusCode":401,"message":"Invalid API key dtn_secret_key_123"}`)
			return
		}
		p := r.URL.Path
		switch {
		case p == "/api/sandbox" && r.Method == "GET":
			io.WriteString(w, `{"items":[],"nextCursor":null}`)
		case p == "/api/snapshots":
			io.WriteString(w, `{"items":[{"id":"s1","name":"daytonaio/sandbox:0.4.3","state":"active","general":true}],"total":1,"page":1,"totalPages":1}`)
		case p == "/api/sandbox" && r.Method == "POST":
			var body map[string]any
			json.NewDecoder(r.Body).Decode(&body)
			if body["labels"].(map[string]any)["managed"] != "1" {
				t.Errorf("missing managed label: %v", body)
			}
			id := "sb" + string(rune('a'+len(m.created)))
			m.created = append(m.created, id)
			json.NewEncoder(w).Encode(map[string]any{"id": id, "state": "creating", "toolboxProxyUrl": m.srv.URL + "/tb"})
		case strings.HasPrefix(p, "/api/sandbox/") && r.Method == "GET":
			id := strings.TrimPrefix(p, "/api/sandbox/")
			json.NewEncoder(w).Encode(map[string]any{"id": id, "state": "started", "toolboxProxyUrl": m.srv.URL + "/tb"})
		case strings.HasPrefix(p, "/api/sandbox/") && r.Method == "DELETE":
			m.deleted = append(m.deleted, strings.TrimPrefix(p, "/api/sandbox/"))
			io.WriteString(w, `{}`)
		case strings.HasSuffix(p, "/process/execute"):
			if m.execFail {
				w.WriteHeader(500)
				io.WriteString(w, `{"message":"toolbox down"}`)
				return
			}
			io.WriteString(w, `{"exitCode":0,"result":"ok\n"}`)
		case strings.HasSuffix(p, "/files/upload-v2"):
			r.ParseMultipartForm(1 << 20)
			f, _, _ := r.FormFile("file")
			b, _ := io.ReadAll(f)
			m.files[r.URL.Query().Get("path")] = string(b)
		case strings.HasSuffix(p, "/files/download"):
			io.WriteString(w, m.files[r.URL.Query().Get("path")])
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(m.srv.Close)
	return m
}

func (m *daytonaMock) account(key string) Account {
	c := sandbox.Cred{"token": key, "base_url": m.srv.URL + "/api"}
	return Account{Provider: "daytona", ID: "pa_x", Label: "x", Enabled: true, Fingerprint: KeyFingerprint(key), Cred: c}
}

func TestRunPassAndCleanup(t *testing.T) {
	m := newDaytonaMock(t)
	d := sandbox.NewDaytona(m.srv.Client(), "")
	r := Run(context.Background(), d, m.account(m.key), Options{})
	if r.Status != ResultPass {
		t.Fatalf("status %s: %s %+v", r.Status, r.Reason, r.Steps)
	}
	if len(m.created) != 1 || len(m.deleted) != 1 || m.created[0] != m.deleted[0] {
		t.Fatalf("created %v deleted %v", m.created, m.deleted)
	}
	names := []string{}
	for _, s := range r.Steps {
		names = append(names, s.Name+":"+s.Status)
	}
	if strings.Join(names, ",") != "validate:pass,usage:pass,templates:pass,create:pass,exec:pass,file:pass,delete:pass" {
		t.Fatalf("steps %v", names)
	}
}

func TestRunFailStillDeletes(t *testing.T) {
	m := newDaytonaMock(t)
	m.execFail = true
	d := sandbox.NewDaytona(m.srv.Client(), "")
	r := Run(context.Background(), d, m.account(m.key), Options{})
	if r.Status != ResultFail || !strings.HasPrefix(r.Reason, "exec:") {
		t.Fatalf("want exec failure, got %s %s", r.Status, r.Reason)
	}
	if len(m.deleted) != 1 {
		t.Fatalf("sandbox not cleaned up after a failure: %v", m.deleted)
	}
}

func TestRunKeep(t *testing.T) {
	m := newDaytonaMock(t)
	d := sandbox.NewDaytona(m.srv.Client(), "")
	r := Run(context.Background(), d, m.account(m.key), Options{Keep: true})
	if r.Status != ResultPass || !r.Kept || r.SandboxID == "" || len(m.deleted) != 0 {
		t.Fatalf("keep: %+v deleted %v", r, m.deleted)
	}
}

func TestRunBadKeyNeverLeaksKey(t *testing.T) {
	m := newDaytonaMock(t)
	d := sandbox.NewDaytona(m.srv.Client(), "")
	// the provider echoes the real key in its message: the result must not
	m.key = "dtn_secret_key_123"
	a := m.account("dtn_wrong_key_456")
	m.mu.Lock()
	m.key = "dtn_other_value_789"
	m.mu.Unlock()
	a.Cred["token"] = "dtn_secret_key_123" // the echoed value is the key in use
	r := Run(context.Background(), d, a, Options{})
	b, _ := json.Marshal(r)
	if r.Status != ResultFail || strings.Contains(string(b), "dtn_secret_key_123") || len(m.created) != 0 {
		t.Fatalf("bad key: %s", b)
	}
}

func TestDryRunMakesNoCall(t *testing.T) {
	m := newDaytonaMock(t)
	m.srv.Close() // any call would fail
	d := sandbox.NewDaytona(nil, "")
	r := Run(context.Background(), d, m.account(m.key), Options{DryRun: true})
	if r.Status != ResultDry || len(r.Steps) != 7 {
		t.Fatalf("dry: %+v", r)
	}
}

func TestFromEnvLabels(t *testing.T) {
	ds := sandbox.Drivers(nil)
	l := FromEnv(ds, []string{"E2B_API_KEY=e2b_a", "E2B_API_KEY__BACKUP=e2b_b", "DAYTONA_API_KEY__EU=dtn_c", "DAYTONA_ORGANIZATION_ID=org1", "E2B_API_KEY__bad-label=x"})
	got := map[string]Account{}
	for _, a := range l {
		got[a.ID] = a
	}
	if len(l) != 3 || got["env:E2B_API_KEY"].Cred.Token() != "e2b_a" || got["env:E2B_API_KEY__BACKUP"].Cred.Token() != "e2b_b" {
		t.Fatalf("%+v", l)
	}
	if a := got["env:DAYTONA_API_KEY__EU"]; a.Cred.Token() != "dtn_c" || a.Cred["organization_id"] != "org1" {
		t.Fatalf("labeled account falls back to the unlabeled optional var: %+v", a.Cred)
	}
	for _, a := range l {
		if strings.Contains(a.Fingerprint, a.Cred.Token()) {
			t.Fatal("fingerprint reveals the key")
		}
	}
}
