#!/usr/bin/env bash
# feedback-pull.sh — tải góp ý / báo lỗi từ widget trong app (Boxmes v2.4) về máy để agent dev xử lý.
#
# Dùng:
#   BOXMES_GW_URL=https://gw.boxs.tech BOXMES_ADMIN_KEY=... scripts/feedback-pull.sh [thư-mục]
#
# Biến môi trường:
#   BOXMES_GW_URL     URL core (gateway), có hoặc không có /v1. Bắt buộc. (BOXMES_URL cũng được.)
#   BOXMES_ADMIN_KEY  admin key của core (hoặc token bxs_ của admin nền tảng). Bắt buộc. Không bao giờ in ra.
#   FEEDBACK_STATUS   new (mặc định) | in_progress | done | all
#   FEEDBACK_SINCE    chỉ lấy báo cáo tạo từ thời điểm này (RFC 3339 hoặc YYYY-MM-DD)
#   FEEDBACK_MARK     nếu đặt (vd in_progress): sau khi tải xong, đổi trạng thái các báo cáo vừa tải sang giá trị này
#
# Kết quả (mặc định ./feedback-inbox, đã gitignore):
#   export-<thời điểm>.json        bản export nguyên vẹn (kèm ảnh base64) — bản sao lưu trước khi redeploy
#   <fb_id>/report.json            báo cáo không kèm byte ảnh (kind, title, body, context, status, note…)
#   <fb_id>/report.md              bản đọc nhanh cho agent
#   <fb_id>/image-<n>.<webp|jpg|png|gif>
#   INDEX.md                       danh sách báo cáo đã tải
set -euo pipefail

BASE="${BOXMES_GW_URL:-${BOXMES_URL:-}}"
KEY="${BOXMES_ADMIN_KEY:-}"
OUT="${1:-./feedback-inbox}"
STATUS="${FEEDBACK_STATUS:-new}"
SINCE="${FEEDBACK_SINCE:-}"
MARK="${FEEDBACK_MARK:-}"

if [ -z "$BASE" ] || [ -z "$KEY" ]; then
  echo "cần BOXMES_GW_URL và BOXMES_ADMIN_KEY (xem đầu file)" >&2
  exit 2
fi
BASE="${BASE%/}"
BASE="${BASE%/v1}"
command -v python3 >/dev/null || { echo "cần python3" >&2; exit 2; }

q=""
[ "$STATUS" != "all" ] && q="status=$STATUS"
[ -n "$SINCE" ] && q="${q:+$q&}since=$SINCE"
mkdir -p "$OUT"
ts="$(date -u +%Y%m%dT%H%M%SZ)"
raw="$OUT/export-$ts.json"

# Key đi qua header từ stdin của curl (-H @-) để không lộ trên dòng lệnh / ps.
code=$(printf 'Authorization: Bearer %s\n' "$KEY" | curl -sS -o "$raw" -w '%{http_code}' -H @- "$BASE/v1/admin/feedback/export${q:+?$q}")
if [ "$code" != 200 ]; then
  echo "export lỗi HTTP $code: $(head -c 300 "$raw")" >&2
  rm -f "$raw"
  exit 1
fi

ids=$(python3 - "$raw" "$OUT" <<'PY'
import base64, json, os, sys
raw, out = sys.argv[1], sys.argv[2]
d = json.load(open(raw))
ext = {"image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif"}
rows = []
for it in d.get("items", []):
    fid = it["id"]
    folder = os.path.join(out, fid)
    os.makedirs(folder, exist_ok=True)
    files = []
    for im in it.get("images", []):
        data = im.pop("data", "")
        if not data:
            continue
        fn = f"image-{im['n']}.{ext.get(im.get('mime'), 'bin')}"
        with open(os.path.join(folder, fn), "wb") as f:
            f.write(base64.b64decode(data))
        files.append(fn)
    with open(os.path.join(folder, "report.json"), "w") as f:
        json.dump(it, f, ensure_ascii=False, indent=2)
    ctx = it.get("context") or {}
    md = [f"# [{it['kind']}] {it['title']}", "",
          f"- id: `{fid}` · status: **{it['status']}** · created: {it['created_at']}",
          f"- from: {it.get('user_email') or it.get('user_id') or '-'} · workspace: {it.get('workspace_id') or '-'}",
          f"- page: {ctx.get('url') or ctx.get('route') or '-'} · viewport: {ctx.get('viewport') or '-'} · locale: {ctx.get('locale') or '-'} · commit: {ctx.get('commit') or '-'}",
          f"- user agent: {ctx.get('user_agent') or '-'}"]
    if it.get("note"):
        md.append(f"- reply note: {it['note']}")
    md += ["", "## Description", "", it.get("body") or "(none)", ""]
    if files:
        md += ["## Images", ""] + [f"![{fn}]({fn})" for fn in files] + [""]
    ce = ctx.get("console_errors") or []
    if ce:
        md += [f"## Console errors ({len(ce)})", "", "```"] + [f"{e.get('t','')} {e.get('msg','')}" for e in ce] + ["```", ""]
    ff = ctx.get("failed_fetches") or []
    if ff:
        md += [f"## Failed requests ({len(ff)})", "", "```"] + [f"{e.get('t','')} {e.get('status')} {e.get('method')} {e.get('url')} {e.get('error') or ''}" for e in ff] + ["```", ""]
    with open(os.path.join(folder, "report.md"), "w") as f:
        f.write("\n".join(md))
    rows.append(f"| {it['created_at'][:16]} | {it['status']} | {it['kind']} | [{it['title']}]({fid}/report.md) | {len(files)} |")
    print(fid)
idx = os.path.join(out, "INDEX.md")
head = "| created (UTC) | status | kind | title | images |\n|---|---|---|---|---|\n"
old = []
if os.path.exists(idx):
    old = [l for l in open(idx).read().splitlines()[2:] if l.startswith("|") and not any(r.split("](")[1].split("/")[0] in l for r in rows)]
with open(idx, "w") as f:
    f.write(head + "\n".join(rows + old) + "\n")
print(f"{len(rows)} report(s) → {out}", file=sys.stderr)
PY
)

if [ -n "$MARK" ] && [ -n "$ids" ]; then
  for id in $ids; do
    c=$(printf 'Authorization: Bearer %s\n' "$KEY" | curl -sS -o /dev/null -w '%{http_code}' -X PATCH -H @- -H 'Content-Type: application/json' \
      -d "{\"status\":\"$MARK\"}" "$BASE/v1/admin/feedback/$id")
    [ "$c" = 200 ] && echo "  $id → $MARK" || echo "  $id: đổi trạng thái lỗi HTTP $c" >&2
  done
fi
echo "export: $raw"
