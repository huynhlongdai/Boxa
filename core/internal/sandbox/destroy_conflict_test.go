package sandbox

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"
)

// v2.4: Daytona answers 409 "Sandbox state change in progress" to a DELETE
// that lands right after the sandbox was used; Destroy must retry instead of
// leaving the host ready (live, 2026-12-04, host_8fewp3k74v5z).
func TestDestroyRetriesStateConflict(t *testing.T) {
	old := destroyConflictWait
	destroyConflictWait = 900 * time.Millisecond
	defer func() { destroyConflictWait = old }()
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "DELETE" && r.URL.Path == "/api/sandbox/d1" {
			if calls.Add(1) < 3 {
				w.WriteHeader(409)
				w.Write([]byte(`{"statusCode":409,"error":"Conflict","message":"Sandbox state change in progress"}`))
				return
			}
			w.WriteHeader(200)
			return
		}
		w.WriteHeader(404)
	}))
	defer srv.Close()
	p := AsProvider(NewDaytona(nil, srv.URL+"/api"))
	if err := p.Destroy(context.Background(), "dtn", "d1"); err != nil {
		t.Fatalf("destroy: %v", err)
	}
	if calls.Load() != 3 {
		t.Fatalf("calls=%d want 3", calls.Load())
	}
}

func TestDestroyGivesUpOnLastingConflict(t *testing.T) {
	old := destroyConflictWait
	destroyConflictWait = 300 * time.Millisecond
	defer func() { destroyConflictWait = old }()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(409)
		w.Write([]byte(`{"message":"Sandbox state change in progress"}`))
	}))
	defer srv.Close()
	p := AsProvider(NewDaytona(nil, srv.URL+"/api"))
	if err := p.Destroy(context.Background(), "token=dtn", "d1"); err == nil {
		t.Fatal("want an error after the conflict outlasts the wait")
	}
}
