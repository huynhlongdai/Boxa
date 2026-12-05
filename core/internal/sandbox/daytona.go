package sandbox

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/url"
	"strings"
	"sync"
)

// Daytona is the Daytona driver: control plane https://app.daytona.io/api
// (Bearer API key; openapi.json), toolbox at {toolboxProxyUrl}/{sandboxId}
// (toolbox-openapi.json: /process/execute, /files/download, /files/upload-v2).
type Daytona struct {
	h    *httpClient
	base string
	info Info
	mu   sync.Mutex
	tb   map[string]string
}

type daytonaSandbox struct {
	ID              string  `json:"id"`
	State           string  `json:"state"`
	Target          string  `json:"target"`
	Snapshot        string  `json:"snapshot"`
	ToolboxProxyURL string  `json:"toolboxProxyUrl"`
	CPU             float64 `json:"cpu"`
	Memory          float64 `json:"memory"`
	ErrorReason     string  `json:"errorReason"`
}

// NewDaytona returns the driver (base "" = https://app.daytona.io/api).
func NewDaytona(c *http.Client, base string) *Daytona {
	d := &Daytona{h: newHTTP(c), base: strings.TrimRight(orStr(base, "https://app.daytona.io/api"), "/"), tb: map[string]string{}}
	d.info = Info{ID: "daytona", Name: "Daytona", Tier: "T2", Adapter: "native", Verification: VerifiedDocs,
		VerifiedNote: "From Daytona's published OpenAPI (docs/openapi.json, docs/toolbox-openapi.json); toolbox URL = toolboxProxyUrl + '/' + sandboxId as in the official TS SDK. Re-checked 2026-11-29 against the live spec https://app.daytona.io/api-json: base https://app.daytona.io/api, Authorization: Bearer <key>, optional X-Daytona-Organization-ID; create sends no cpu/memory/disk (refused next to a snapshot: the snapshot sets the size); GET /snapshots is page/limit paginated {items,total,page,totalPages}, GET /sandbox is cursor paginated {items,nextCursor}.",
		Docs:         "https://www.daytona.io/docs/en/tools/api/", Website: "https://www.daytona.io", Initials: "DT", Color: "#0f62fe",
		// Root sudo: the default image runs as `daytona` with passwordless sudo.
		Caps:    Capabilities{Background: true, Pause: true, Snapshot: true, Fork: true, Ports: true, PTY: true, Files: true, GPU: true, BootMS: 1000, MaxCPU: 4, MaxRAMMB: 8192, Isolation: "container", Root: "sudo"},
		Pricing: Pricing{CPUSecond: 0.000014, GBSecond: 0.0000045, DiskGBSecond: 0.00000003, Source: "https://www.daytona.io/pricing", Confidence: "estimated", Note: "published per-second rates (pricing page renders client-side; not re-fetched)"},
		// Daytona sizes a sandbox through its snapshot and answers 400 "Cannot
		// specify Sandbox resources when using a snapshot" when cpu/memory/disk
		// come with one (custom resources need an image build). The sizes are
		// Daytona's shared snapshots (docs: daytona.io/docs/sandboxes).
		Sizes: []Size{{SKU: "daytona-small", CPU: 1, RAMMB: 1024, DiskGB: 3}, {SKU: "daytona-medium", CPU: 2, RAMMB: 4096, DiskGB: 8},
			{SKU: "daytona-large", CPU: 4, RAMMB: 8192, DiskGB: 10}},
		Regions:   []Region{{ID: "us", Name: "United States"}, {ID: "eu", Name: "Europe"}},
		Templates: []string{"daytona-small", "daytona-medium", "daytona-large"}, WorkDir: "/home/daytona",
		Credentials: []CredField{{Name: "token", Label: "API key", Secret: true, Hint: "dtn_…"},
			{Name: "organization_id", Label: "Organization ID", Optional: true}},
		EnvVars: []string{"DAYTONA_API_KEY", "DAYTONA_ORGANIZATION_ID"}}
	return d
}

func (d *Daytona) Info() Info { return d.info }

func (d *Daytona) api(c Cred) string { return strings.TrimRight(c.Get("base_url", d.base), "/") }

func (d *Daytona) hdr(c Cred) map[string]string {
	h := map[string]string{"Authorization": "Bearer " + c.Token()}
	if o := c["organization_id"]; o != "" {
		h["X-Daytona-Organization-ID"] = o
	}
	return h
}

func (d *Daytona) Validate(ctx context.Context, c Cred) error {
	var out json.RawMessage // {items, nextCursor} (current API) or an array (older)
	return d.h.do(ctx, "GET", d.api(c)+"/sandbox?limit=1", d.hdr(c), nil, &out)
}

var daytonaStates = map[string]string{"started": StateRunning, "creating": StateStarting, "starting": StateStarting, "restoring": StateStarting,
	"pulling_snapshot": StateStarting, "pending_build": StateStarting, "building_snapshot": StateStarting, "resuming": StateStarting, "forking": StateStarting,
	"stopped": StateStopped, "stopping": StateStopped, "archived": StateStopped, "archiving": StateStopped, "paused": StatePaused, "pausing": StatePaused,
	"error": StateError, "build_failed": StateError, "destroyed": StateDeleted, "destroying": StateDeleted}

func (d *Daytona) remember(s daytonaSandbox) *Sandbox {
	if s.ToolboxProxyURL != "" {
		d.mu.Lock()
		d.tb[s.ID] = strings.TrimRight(s.ToolboxProxyURL, "/") + "/" + s.ID
		d.mu.Unlock()
	}
	st := daytonaStates[s.State]
	if st == "" {
		st = StateUnknown
	}
	return &Sandbox{ID: s.ID, State: st, Region: s.Target, Template: s.Snapshot}
}

// daytonaSnapshot picks the snapshot of a create: the explicit template,
// else the shared snapshot of the size (SKU, or the smallest that fits
// CPU/RAM). "" = Daytona's default snapshot (1 vCPU / 1 GiB / 3 GiB, the
// same shape as daytona-small), which is what the smallest size sends.
func (d *Daytona) daytonaSnapshot(s Spec) string {
	if t := strings.TrimSpace(s.Template); t != "" && !strings.HasPrefix(t, "(") {
		return t
	}
	z := pickSize(d.info, s)
	if z.SKU == "" || z.SKU == d.info.Sizes[0].SKU {
		return ""
	}
	return z.SKU
}

func (d *Daytona) Create(ctx context.Context, c Cred, s Spec) (*Sandbox, error) {
	// no cpu / memory / disk: Daytona refuses resources next to a snapshot
	// (400 "Cannot specify Sandbox resources when using a snapshot"); the
	// snapshot decides the size.
	body := map[string]any{"autoStopInterval": 0}
	if s.Name != "" {
		body["name"] = s.Name
	}
	if snap := d.daytonaSnapshot(s); snap != "" {
		body["snapshot"] = snap
	}
	if s.Region != "" {
		body["target"] = s.Region
	}
	if len(s.Env) > 0 {
		body["env"] = s.Env
	}
	if len(s.Labels) > 0 {
		body["labels"] = s.Labels
	}
	if s.TimeoutS > 0 {
		body["ttlMinutes"] = (s.TimeoutS + 59) / 60
	}
	var out daytonaSandbox
	if err := d.h.do(ctx, "POST", d.api(c)+"/sandbox", d.hdr(c), body, &out); err != nil {
		return nil, err
	}
	if out.ID == "" {
		return nil, fmt.Errorf("create answered without id")
	}
	return d.remember(out), nil
}

func (d *Daytona) Get(ctx context.Context, c Cred, id string) (*Sandbox, error) {
	var out daytonaSandbox
	if err := d.h.do(ctx, "GET", d.api(c)+"/sandbox/"+url.PathEscape(id), d.hdr(c), nil, &out); err != nil {
		if he, ok := err.(*HTTPError); ok && he.Status == 404 {
			return &Sandbox{ID: id, State: StateDeleted}, nil
		}
		return nil, err
	}
	return d.remember(out), nil
}

func (d *Daytona) Delete(ctx context.Context, c Cred, id string) error {
	return d.h.do(ctx, "DELETE", d.api(c)+"/sandbox/"+url.PathEscape(id), d.hdr(c), nil, nil)
}

func (d *Daytona) post(ctx context.Context, c Cred, id, verb string, body, out any) error {
	return d.h.do(ctx, "POST", d.api(c)+"/sandbox/"+url.PathEscape(id)+"/"+verb, d.hdr(c), body, out)
}

func (d *Daytona) Pause(ctx context.Context, c Cred, id string) error {
	return d.post(ctx, c, id, "pause", nil, nil)
}
func (d *Daytona) Resume(ctx context.Context, c Cred, id string) error {
	return d.post(ctx, c, id, "start", nil, nil)
}
func (d *Daytona) Stop(ctx context.Context, c Cred, id string) error {
	return d.post(ctx, c, id, "stop", nil, nil)
}
func (d *Daytona) Start(ctx context.Context, c Cred, id string) error {
	return d.post(ctx, c, id, "start", nil, nil)
}

func (d *Daytona) Fork(ctx context.Context, c Cred, id string) (*Sandbox, error) {
	var out daytonaSandbox
	if err := d.post(ctx, c, id, "fork", map[string]any{}, &out); err != nil {
		return nil, err
	}
	return d.remember(out), nil
}

func (d *Daytona) Snapshot(ctx context.Context, c Cred, id, name string) (string, error) {
	var out map[string]any
	if err := d.post(ctx, c, id, "snapshot", map[string]any{"name": name}, &out); err != nil {
		return "", err
	}
	return name, nil
}

func (d *Daytona) PreviewURL(ctx context.Context, c Cred, id string, port int) (string, error) {
	var out struct {
		URL string `json:"url"`
	}
	err := d.h.do(ctx, "GET", fmt.Sprintf("%s/sandbox/%s/ports/%d/preview-url", d.api(c), url.PathEscape(id), port), d.hdr(c), nil, &out)
	return out.URL, err
}

// List follows Daytona's cursor pagination (GET /api/sandbox → ListSandboxesResponse
// {items, nextCursor}, live OpenAPI 2026-11-29); a plain array is accepted too.
func (d *Daytona) List(ctx context.Context, c Cred) ([]Sandbox, error) {
	l := []Sandbox{}
	cursor := ""
	for page := 0; page < 20; page++ {
		u := d.api(c) + "/sandbox?limit=200"
		if cursor != "" {
			u += "&cursor=" + url.QueryEscape(cursor)
		}
		var raw json.RawMessage
		if err := d.h.do(ctx, "GET", u, d.hdr(c), nil, &raw); err != nil {
			return nil, err
		}
		var items []daytonaSandbox
		next := ""
		if err := json.Unmarshal(raw, &items); err != nil {
			var pg struct {
				Items      []daytonaSandbox `json:"items"`
				NextCursor *string          `json:"nextCursor"`
			}
			if err := json.Unmarshal(raw, &pg); err != nil {
				return nil, err
			}
			items = pg.Items
			if pg.NextCursor != nil {
				next = *pg.NextCursor
			}
		}
		for _, s := range items {
			l = append(l, *d.remember(s))
		}
		if next == "" || next == cursor || len(items) == 0 {
			break
		}
		cursor = next
	}
	return l, nil
}

func (d *Daytona) toolbox(ctx context.Context, c Cred, id string) (string, error) {
	d.mu.Lock()
	tb := d.tb[id]
	d.mu.Unlock()
	if tb != "" {
		return tb, nil
	}
	if _, err := d.Get(ctx, c, id); err != nil {
		return "", err
	}
	d.mu.Lock()
	tb = d.tb[id]
	d.mu.Unlock()
	if tb == "" {
		return "", fmt.Errorf("sandbox %s has no toolboxProxyUrl", id)
	}
	return tb, nil
}

// Exec uses the toolbox /process/execute (stdout and stderr come back merged
// in `result`).
func (d *Daytona) Exec(ctx context.Context, c Cred, id string, r ExecRequest) (*ExecResult, error) {
	tb, err := d.toolbox(ctx, c, id)
	if err != nil {
		return nil, err
	}
	t := r.TimeoutS
	if t <= 0 {
		t = 300
	}
	body := map[string]any{"command": "bash -lc " + shq(r.Command), "timeout": t}
	if r.Cwd != "" {
		body["cwd"] = r.Cwd
	}
	if len(r.Env) > 0 {
		body["envs"] = r.Env
	}
	var out struct {
		ExitCode int    `json:"exitCode"`
		Result   string `json:"result"`
	}
	if err := d.h.do(ctx, "POST", tb+"/process/execute", d.hdr(c), body, &out); err != nil {
		return nil, err
	}
	return &ExecResult{ExitCode: out.ExitCode, Stdout: out.Result}, nil
}

func (d *Daytona) PutFile(ctx context.Context, c Cred, id, path string, data []byte) error {
	tb, err := d.toolbox(ctx, c, id)
	if err != nil {
		return err
	}
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	fw, _ := mw.CreateFormFile("file", path)
	fw.Write(data)
	mw.Close()
	req, err := http.NewRequestWithContext(ctx, "POST", tb+"/files/upload-v2?path="+url.QueryEscape(path), &buf)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", mw.FormDataContentType())
	for k, v := range d.hdr(c) {
		req.Header.Set(k, v)
	}
	resp, err := d.h.c.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return httpErr(resp, string(b))
	}
	return nil
}

func (d *Daytona) GetFile(ctx context.Context, c Cred, id, path string) ([]byte, error) {
	tb, err := d.toolbox(ctx, c, id)
	if err != nil {
		return nil, err
	}
	var out []byte
	err = d.h.do(ctx, "GET", tb+"/files/download?path="+url.QueryEscape(path), d.hdr(c), nil, &out)
	return out, err
}
