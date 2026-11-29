package sandbox

// M29-S: per-account templates and the error mapping sandbox accounts rely
// on (recorded-style: httptest servers answer like E2B / Daytona).

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"boxmes/core/internal/model"
	"boxmes/core/internal/provhealth"
)

func TestE2BListTemplatesPerKey(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/templates" {
			http.NotFound(w, r)
			return
		}
		switch r.Header.Get("X-API-Key") {
		case "key-a":
			w.Write([]byte(`[{"templateID":"rki5dems9wqfm4r03t7g","aliases":["base"],"names":["e2b/base"]}]`))
		case "key-b":
			w.Write([]byte(`[{"templateID":"abc123","aliases":["agent"],"names":["proj-b/agent"]},{"templateID":"rki5dems9wqfm4r03t7g","aliases":["base"]}]`))
		default:
			w.WriteHeader(401)
			w.Write([]byte(`{"code":401,"message":"Invalid API key"}`))
		}
	}))
	defer srv.Close()
	d := NewE2B(srv.Client(), srv.URL)
	a, err := d.ListTemplates(context.Background(), Cred{"token": "key-a"})
	if err != nil || strings.Join(a, ",") != "rki5dems9wqfm4r03t7g,base,e2b/base" {
		t.Fatalf("key a: %v %v", a, err)
	}
	b, err := d.ListTemplates(context.Background(), Cred{"token": "key-b"})
	if err != nil || !contains(b, "agent") || !contains(b, "proj-b/agent") || !contains(b, "abc123") {
		t.Fatalf("key b: %v %v", b, err)
	}
	if _, err := d.ListTemplates(context.Background(), Cred{"token": "nope"}); provhealth.Classify(err) != provhealth.ClassAuth {
		t.Fatalf("bad key: %v", err)
	}
}

func TestDaytonaListSnapshots(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/snapshots" || r.Header.Get("Authorization") != "Bearer dtn_x" {
			w.WriteHeader(403)
			return
		}
		w.Write([]byte(`{"items":[{"id":"s1","name":"py-agent","state":"active"},{"id":"s2","name":"building-one","state":"building"}]}`))
	}))
	defer srv.Close()
	d := NewDaytona(srv.Client(), srv.URL)
	l, err := d.ListTemplates(context.Background(), Cred{"token": "dtn_x"})
	if err != nil || strings.Join(l, ",") != "py-agent,s1" {
		t.Fatalf("snapshots %v %v", l, err)
	}
}

func TestSandboxErrorMapping(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/conc":
			w.Header().Set("Retry-After", "7")
			w.WriteHeader(429)
			w.Write([]byte(`{"code":429,"message":"You have reached the maximum number of concurrent E2B sandboxes (20)"}`))
		case "/daytona-limit":
			w.WriteHeader(429)
			w.Write([]byte(`{"code":"LIMIT_EXCEEDED","message":"organization limit reached","limit":"max_concurrent_vms","current":100,"max":100}`))
		case "/rate":
			w.Header().Set("Retry-After", "42")
			w.WriteHeader(429)
			w.Write([]byte(`{"code":"RATE_LIMITED","message":"request rate limit exceeded"}`))
		case "/tpl":
			w.WriteHeader(404)
			w.Write([]byte(`{"code":404,"message":"template 'my-agent' not found"}`))
		case "/gone":
			w.WriteHeader(404)
			w.Write([]byte(`{"code":404,"message":"sandbox xyz not found"}`))
		}
	}))
	defer srv.Close()
	h := newHTTP(srv.Client())
	get := func(p string) error {
		return wrapErr("E2B", h.do(context.Background(), "GET", srv.URL+p, nil, nil, nil))
	}

	err := get("/conc")
	if provhealth.Classify(err) != provhealth.ClassQuota || retry(err) != 7 {
		t.Fatalf("concurrency 429: %v (%s, retry %d)", err, provhealth.Classify(err), retry(err))
	}
	if err := get("/daytona-limit"); provhealth.Classify(err) != provhealth.ClassQuota {
		t.Fatalf("daytona LIMIT_EXCEEDED: %v", err)
	}
	err = get("/rate")
	if provhealth.Classify(err) != provhealth.ClassRateLimit || retry(err) != 42 {
		t.Fatalf("rate 429: %v retry %d", err, retry(err))
	}
	if err := get("/tpl"); !IsTemplateMissing(err) {
		t.Fatalf("template 404 not recognised: %v", err)
	}
	if err := get("/gone"); IsTemplateMissing(err) {
		t.Fatalf("a missing sandbox is not a missing template: %v", err)
	}
	if !GlobalTemplate(Info{Sizes: []Size{{SKU: "base"}}}, "base") || !GlobalTemplate(Info{}, "team/x") || GlobalTemplate(Info{}, "mine") {
		t.Fatal("GlobalTemplate")
	}
}

func retry(err error) int {
	if ae, ok := err.(*model.APIError); ok && ae.RetryAfterS != nil {
		return *ae.RetryAfterS
	}
	return 0
}

func contains(l []string, x string) bool {
	for _, y := range l {
		if y == x {
			return true
		}
	}
	return false
}

// Shapes from Daytona's live OpenAPI (https://app.daytona.io/api-json,
// 2026-11-29): GET /api/snapshots is page/limit paginated
// (PaginatedSnapshots {items,total,page,totalPages}); GET /api/sandbox is
// cursor paginated (ListSandboxesResponse {items,nextCursor}).
func TestDaytonaLiveSpecPagination(t *testing.T) {
	var snapPages, sbxPages []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer dtn_x" {
			w.WriteHeader(401)
			w.Write([]byte(`{"statusCode":401,"message":"Unauthorized"}`))
			return
		}
		switch r.URL.Path {
		case "/api/snapshots":
			snapPages = append(snapPages, r.URL.Query().Get("page")+"/"+r.URL.Query().Get("limit"))
			if r.URL.Query().Get("page") == "1" {
				w.Write([]byte(`{"items":[{"id":"s1","name":"py-agent","state":"active","general":false},{"id":"s2","name":"half","state":"pulling"}],"total":4,"page":1,"totalPages":2}`))
			} else {
				w.Write([]byte(`{"items":[{"id":"s3","name":"daytonaio/sandbox:0.4.3","state":"active","general":true},{"id":"s4","name":"broken","state":"build_failed"}],"total":4,"page":2,"totalPages":2}`))
			}
		case "/api/sandbox":
			sbxPages = append(sbxPages, r.URL.Query().Get("cursor"))
			if r.URL.Query().Get("cursor") == "" {
				w.Write([]byte(`{"items":[{"id":"a","state":"started","target":"us","snapshot":"py-agent","toolboxProxyUrl":"https://proxy.app.daytona.io/toolbox"}],"nextCursor":"c2"}`))
			} else {
				w.Write([]byte(`{"items":[{"id":"b","state":"paused","target":"eu"}],"nextCursor":null}`))
			}
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()
	d := NewDaytona(srv.Client(), srv.URL+"/api")
	c := Cred{"token": "dtn_x"}
	l, err := d.ListTemplates(context.Background(), c)
	if err != nil || strings.Join(l, ",") != "py-agent,s1,daytonaio/sandbox:0.4.3,s3" {
		t.Fatalf("snapshots %v %v", l, err)
	}
	if strings.Join(snapPages, ",") != "1/200,2/200" {
		t.Fatalf("snapshot pages %v", snapPages)
	}
	sb, err := d.List(context.Background(), c)
	if err != nil || len(sb) != 2 || sb[0].ID != "a" || sb[0].State != StateRunning || sb[1].State != StatePaused {
		t.Fatalf("list %+v %v", sb, err)
	}
	if strings.Join(sbxPages, ",") != ",c2" {
		t.Fatalf("sandbox cursors %v", sbxPages)
	}
	if err := d.Validate(context.Background(), c); err != nil {
		t.Fatalf("validate on {items,nextCursor}: %v", err)
	}
	if _, err := d.ListTemplates(context.Background(), Cred{"token": "bad"}); provhealth.Classify(err) != provhealth.ClassAuth {
		t.Fatalf("bad key: %v", err)
	}
}

func TestE2BListTemplatesSkipsFailedBuilds(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`[{"templateID":"t1","aliases":["ok"],"buildStatus":"ready"},{"templateID":"t2","aliases":["bad"],"buildStatus":"error"}]`))
	}))
	defer srv.Close()
	l, err := NewE2B(srv.Client(), srv.URL).ListTemplates(context.Background(), Cred{"token": "k"})
	if err != nil || strings.Join(l, ",") != "t1,ok" {
		t.Fatalf("%v %v", l, err)
	}
}
