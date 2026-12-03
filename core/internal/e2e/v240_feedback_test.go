package e2e

// v2.4 in-app feedback inbox: who may send (BOXMES_FEEDBACK admin | all |
// off, surfaced as /v1/auth/me feedback), JSON + base64 and multipart
// uploads, validation (kind, title, image count/size/type, context), admin
// list / filters / paging / detail / image bytes / status + note / export,
// non-admin refusal, and the per-user hourly rate limit.

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"testing"

	"boxmes/core/internal/manager"
)

func tinyPNG(t *testing.T, c uint8) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, 4, 4))
	for x := 0; x < 4; x++ {
		img.Set(x, x, color.RGBA{c, 0, 0, 255})
	}
	var b bytes.Buffer
	if err := png.Encode(&b, img); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func multipartFeedback(t *testing.T, base, token string, fields map[string]string, files [][]byte) (int, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	for k, v := range fields {
		mw.WriteField(k, v)
	}
	for i, f := range files {
		fw, _ := mw.CreateFormFile("images", "shot"+string(rune('a'+i))+".png")
		fw.Write(f)
	}
	mw.Close()
	req, _ := http.NewRequest("POST", base+"/v1/feedback", &buf)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	out := map[string]any{}
	json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func TestV240Feedback(t *testing.T) {
	mb := &mailbox{}
	e := setupWith(t, func(c *manager.Config) { c.Mailer = mb.send; c.SignupMode = manager.SignupOpen }, 0)
	u := e.srv.URL
	const admin = "bx_admin_e2e"

	st, root := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"})
	if st != 201 {
		t.Fatalf("root %d %v", st, root)
	}
	rootTok := root["token"].(string)
	st, al := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "alice@example.com", "password": "password123", "workspace": "Alice Co"})
	if st != 201 {
		t.Fatalf("alice %d %v", st, al)
	}
	aTok := al["token"].(string)

	// default mode = admin: the widget is on for the platform admin only
	if _, me := call(t, u, "GET", "/v1/auth/me", rootTok, nil); me["feedback"] != true {
		t.Fatalf("root me %v", me)
	}
	if _, me := call(t, u, "GET", "/v1/auth/me", aTok, nil); me["feedback"] != false {
		t.Fatalf("alice me %v", me)
	}
	if st, v := call(t, u, "POST", "/v1/feedback", aTok, map[string]any{"title": "x"}); st != 403 || errCode(v) != "POLICY_DENIED" {
		t.Fatalf("alice denied %d %v", st, v)
	}
	if st, _ := call(t, u, "POST", "/v1/feedback", "", map[string]any{"title": "x"}); st != 401 {
		t.Fatalf("anonymous %d", st)
	}

	// JSON + base64 (data: URL accepted)
	img1 := tinyPNG(t, 200)
	ctxObj := map[string]any{"url": "https://boxs.tech/boxes", "viewport": "1280x720", "console_errors": []string{"TypeError: x"}}
	st, r1 := call(t, u, "POST", "/v1/feedback", rootTok, map[string]any{
		"kind": "bug", "title": "Nút Tạo box không phản hồi", "body": "Bấm nhiều lần không thấy gì", "context": ctxObj,
		"images": []map[string]any{{"data": "data:image/png;base64," + base64.StdEncoding.EncodeToString(img1)}},
	})
	if st != 201 || r1["status"] != "new" || r1["images"].(float64) != 1 || !strings.HasPrefix(r1["id"].(string), "fb_") {
		t.Fatalf("submit json %d %v", st, r1)
	}
	id1 := r1["id"].(string)

	// multipart, two files, title from the first line of the body
	st, r2 := multipartFeedback(t, u, rootTok, map[string]string{"kind": "idea", "body": "Thêm bộ lọc\nchi tiết hơn", "context": `{"route":"/costs"}`}, [][]byte{tinyPNG(t, 10), tinyPNG(t, 20)})
	if st != 201 || r2["images"].(float64) != 2 {
		t.Fatalf("submit multipart %d %v", st, r2)
	}
	id2 := r2["id"].(string)

	// validation
	bad := []map[string]any{
		{"kind": "rant", "title": "x"},
		{"kind": "bug"},
		{"title": "x", "context": []int{1}},
		{"title": "x", "images": []map[string]any{{"data": base64.StdEncoding.EncodeToString([]byte("not an image at all"))}}},
		{"title": "x", "images": []map[string]any{{"data": "!!!"}}},
		{"title": "x", "images": []map[string]any{{"data": base64.StdEncoding.EncodeToString(img1)}, {"data": base64.StdEncoding.EncodeToString(img1)}, {"data": base64.StdEncoding.EncodeToString(img1)}, {"data": base64.StdEncoding.EncodeToString(img1)}}},
		{"title": "x", "images": []map[string]any{{"data": base64.StdEncoding.EncodeToString(append(append([]byte{}, img1...), make([]byte, manager.FeedbackMaxImageBytes)...))}}},
	}
	for i, b := range bad {
		if st, v := call(t, u, "POST", "/v1/feedback", rootTok, b); st != 400 || errCode(v) != "INVALID" {
			t.Fatalf("bad %d: %d %v", i, st, v)
		}
	}
	if st, v := multipartFeedback(t, u, rootTok, map[string]string{"title": "x"}, [][]byte{img1, img1, img1, img1}); st != 400 {
		t.Fatalf("multipart 4 images %d %v", st, v)
	}

	// admin inbox
	if st, _ := call(t, u, "GET", "/v1/admin/feedback", aTok, nil); st != 401 {
		t.Fatalf("alice admin list %d", st)
	}
	st, l := call(t, u, "GET", "/v1/admin/feedback", admin, nil)
	its := items(t, l)
	if st != 200 || len(its) != 2 || its[0]["id"] != id2 || its[1]["id"] != id1 {
		t.Fatalf("list %d %v", st, l)
	}
	if its[1]["user_email"] != "root@example.com" || its[1]["kind"] != "bug" || len(its[1]["images"].([]any)) != 1 {
		t.Fatalf("list item %v", its[1])
	}
	if its[0]["title"] != "Thêm bộ lọc" {
		t.Fatalf("title fallback %v", its[0]["title"])
	}
	if _, has := its[1]["images"].([]any)[0].(map[string]any)["data"]; has {
		t.Fatal("list must not carry image bytes")
	}
	if _, l := call(t, u, "GET", "/v1/admin/feedback?limit=1&offset=1", admin, nil); len(items(t, l)) != 1 || items(t, l)[0]["id"] != id1 {
		t.Fatalf("paging %v", l)
	}
	if st, _ := call(t, u, "GET", "/v1/admin/feedback?status=bogus", admin, nil); st != 400 {
		t.Fatalf("bad status filter %d", st)
	}
	if _, l := call(t, u, "GET", "/v1/admin/feedback?since=2999-01-01", admin, nil); len(items(t, l)) != 0 {
		t.Fatalf("since %v", l)
	}
	st, d := call(t, u, "GET", "/v1/admin/feedback/"+id1, rootTok, nil) // platform admin session works too
	if st != 200 || d["context"].(map[string]any)["viewport"] != "1280x720" || d["body"] != "Bấm nhiều lần không thấy gì" {
		t.Fatalf("detail %d %v", st, d)
	}
	if st, _ := call(t, u, "GET", "/v1/admin/feedback/fb_nope", admin, nil); st != 404 {
		t.Fatalf("missing %d", st)
	}

	// image bytes
	req, _ := http.NewRequest("GET", u+"/v1/admin/feedback/"+id1+"/images/1", nil)
	req.Header.Set("Authorization", "Bearer "+admin)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 200 || resp.Header.Get("Content-Type") != "image/png" || !bytes.Equal(got, img1) {
		t.Fatalf("image %d %s %d bytes", resp.StatusCode, resp.Header.Get("Content-Type"), len(got))
	}
	for _, p := range []string{"/images/2", "/images/0", "/images/x"} {
		if st, _ := call(t, u, "GET", "/v1/admin/feedback/"+id1+p, admin, nil); st != 404 && st != 400 {
			t.Fatalf("image %s %d", p, st)
		}
	}

	// status + note
	st, pv := call(t, u, "PATCH", "/v1/admin/feedback/"+id1, admin, map[string]any{"status": "in_progress", "note": "Đang sửa ở commit tới"})
	if st != 200 || pv["status"] != "in_progress" || pv["note"] != "Đang sửa ở commit tới" {
		t.Fatalf("patch %d %v", st, pv)
	}
	if st, _ := call(t, u, "PATCH", "/v1/admin/feedback/"+id1, admin, map[string]any{"status": "closed"}); st != 400 {
		t.Fatalf("patch bad status %d", st)
	}
	if st, _ := call(t, u, "PATCH", "/v1/admin/feedback/"+id1, admin, map[string]any{}); st != 400 {
		t.Fatalf("patch empty %d", st)
	}
	if st, _ := call(t, u, "PATCH", "/v1/admin/feedback/"+id1, aTok, map[string]any{"status": "done"}); st != 401 {
		t.Fatalf("alice patch %d", st)
	}
	call(t, u, "PATCH", "/v1/admin/feedback/"+id1, admin, map[string]any{"status": "done"})
	if _, l := call(t, u, "GET", "/v1/admin/feedback?status=done", admin, nil); len(items(t, l)) != 1 || items(t, l)[0]["note"] != "Đang sửa ở commit tới" {
		t.Fatalf("done filter %v", l)
	}
	if _, l := call(t, u, "GET", "/v1/admin/feedback?status=new", admin, nil); len(items(t, l)) != 1 || items(t, l)[0]["id"] != id2 {
		t.Fatalf("new filter %v", l)
	}

	// export with base64 images
	st, ex := call(t, u, "GET", "/v1/admin/feedback/export", admin, nil)
	if st != 200 || ex["count"].(float64) != 2 {
		t.Fatalf("export %d %v", st, ex)
	}
	nImgs := 0
	for _, it := range ex["items"].([]any) {
		for _, im := range it.(map[string]any)["images"].([]any) {
			b, err := base64.StdEncoding.DecodeString(im.(map[string]any)["data"].(string))
			if err != nil || !bytes.HasPrefix(b, []byte("\x89PNG")) {
				t.Fatalf("export image %v", err)
			}
			nImgs++
		}
	}
	if nImgs != 3 {
		t.Fatalf("export images %d", nImgs)
	}

	// rate limit: 30 an hour per caller (the admin key counts as one caller)
	for i := 0; i < manager.FeedbackPerHour; i++ {
		if st, v := call(t, u, "POST", "/v1/feedback", admin, map[string]any{"title": "spam"}); st != 201 {
			t.Fatalf("burst %d: %d %v", i, st, v)
		}
	}
	if st, v := call(t, u, "POST", "/v1/feedback", admin, map[string]any{"title": "spam"}); st != 429 || errCode(v) != "RATE_LIMITED" {
		t.Fatalf("rate limit %d %v", st, v)
	}
	// another caller is not affected
	if st, _ := call(t, u, "POST", "/v1/feedback", rootTok, map[string]any{"title": "still ok"}); st != 201 {
		t.Fatalf("root after key burst %d", st)
	}
}

func TestV240FeedbackModes(t *testing.T) {
	for _, mode := range []string{"all", "off"} {
		t.Run(mode, func(t *testing.T) {
			e := setupWith(t, func(c *manager.Config) { c.SignupMode = manager.SignupOpen; c.Feedback = mode }, 0)
			u := e.srv.URL
			_, root := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "root@example.com", "password": "rootrootroot"})
			_, al := call(t, u, "POST", "/v1/auth/signup", "", map[string]any{"email": "alice@example.com", "password": "password123", "workspace": "A"})
			on := mode == "all"
			for _, tok := range []string{root["token"].(string), al["token"].(string)} {
				_, me := call(t, u, "GET", "/v1/auth/me", tok, nil)
				if me["feedback"] != on {
					t.Fatalf("me feedback %v", me["feedback"])
				}
				st, v := call(t, u, "POST", "/v1/feedback", tok, map[string]any{"kind": "request", "title": "Bổ sung xuất CSV"})
				if (on && st != 201) || (!on && st != 403) {
					t.Fatalf("submit %d %v", st, v)
				}
			}
			if on {
				_, l := call(t, u, "GET", "/v1/admin/feedback", "bx_admin_e2e", nil)
				its := items(t, l)
				if len(its) != 2 || its[0]["workspace_id"] == "" || its[0]["workspace_id"] == its[1]["workspace_id"] {
					t.Fatalf("workspaces %v", its)
				}
			}
		})
	}
}
