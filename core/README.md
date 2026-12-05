# Boxmes core — backend (Go)

> Agent tiếp nhận dự án: đọc `../AGENTS.md` và `../docs/handoff/` (trạng thái, kế hoạch, lịch sử, ý tưởng) trước.

Boxmes là hạ tầng cloud cá nhân: cấp **box** (sandbox Linux) cho AI agent trên VPS rẻ của nhiều nhà cung cấp, chọn chỗ rẻ nhất đạt yêu cầu, tự ngủ/dọn dẹp và giữ ngân sách. Thư mục này chứa toàn bộ backend: `boxmes-core` (control plane), `boxd` (host agent), `box` (CLI + MCP stdio). Dashboard nằm ở `../web` và gọi đúng hợp đồng `docs/api-contract-v1.md`.

## 1. Kiến trúc

```
 Agent (Claude Code, OpenAI Agents, n8n, Hark…)
   │  MCP (HTTP /mcp hoặc stdio `box mcp`) · REST /v1 · CLI `box`
   ▼
 ┌──────────────────────── boxmes-core ────────────────────────┐
 │ Gateway: API key + scope, idempotency, rate limit, SSE,   │
 │          WebSocket terminal, MCP, ingress box URL          │
 │ Box Manager (state machine) · Scheduler v1 · Reaper 30s    │
 │ Budget & Ledger (mỗi phút) · Approvals · Price feed 6h     │
 │ Secrets (AES-256-GCM) · Templates/box.yaml · Audit events  │
 │ Store: SQLite (mặc định) | Postgres (DATABASE_URL)         │
 └───────────────▲────────────────────────────┬──────────────┘
                 │ WebSocket dial-OUT (wss)    │ Provider adapters (BPI)
                 │ exec/file/PTY/metrics/http  │ hetzner · vultr · digitalocean · contabo · netcup · local
 ┌───────────────┴──────────┐                 ▼
 │ boxd trên mỗi host       │     battleships.dev (giá + capability mở)
 │ driver incus | local     │
 │ output shaper, logs, PTY │
 └──────────────────────────┘
```

Điểm chính theo spec v0.3:

- **boxd gọi ra (dial-out)** tới core qua WebSocket (`/v1/hosts/connect`), host không cần mở cổng. Một kết nối multiplex RPC (exec, file, grep, observe, snapshot, PTY, HTTP ingress) + metrics mỗi 10 giây.
- **Bootstrap token**: host mới (cloud-init) nhận một token dùng một lần. Lần kết nối đầu, core đổi nó lấy host token riêng (lưu hash) và boxd ghi vào `host.json`. Riêng máy tự đăng ký (install.sh/dev) thì dùng `BOXMES_BOOTSTRAP_TOKEN` chung.
- **Provider chỉ lo vòng đời host** (create/destroy/status, sleep/wake/snapshot nếu có). Mọi thao tác trong box đều đi qua boxd, nên hành vi ở mọi provider giống nhau.

### Vòng đời box

`requested → placing → provisioning → running ⇄ sleeping → (snapshotting) → terminated`; lỗi thì `failed` sau tối đa 2 lần thử lại (mỗi lần thử loại host vừa lỗi). Mỗi chuyển trạng thái đều ghi event, phát SSE `box.updated` và lưu `placement_reason`.

- `task`: hết TTL thì terminate.
- `session`: rảnh quá `idle_minutes` thì sleep; gọi exec/file/terminal sẽ tự wake.
- `service`: chạy liên tục. Khi vượt ngân sách thì tạo mục "Cần anh" (`service_stop`) chứ không tự dừng.

### Scheduler v1 (M4)

- Ứng viên gồm host pool đang kết nối, còn RAM/CPU (CPU overcommit 4x, dùng được 90% RAM, disk thin 2x), và các offer từ price feed hoặc API provider đã kết nối.
- Host pool có chi phí biên ≈ 0 khi tải sau khi đặt box dưới 80%; vượt 80% thì bị phạt theo mức quá tải.
- Burst: `price_hour × max(giờ_dự_kiến, min_billing) + setup`, có áp trần giá tháng. Giờ dự kiến: task = TTL, session = 4h, service = 730h.
- Chọn chi phí thấp nhất; nếu hoà thì ưu tiên pool. Lý do chọn và các phương án thay thế được ghi vào `placement_reason`.
- **Không tự thuê máy** trừ khi đặt `BOXMES_AUTO_BURST=true`. Mặc định, khi hết chỗ core trả lỗi `NO_CAPACITY` và tạo mục duyệt `pool_expand` kèm offer rẻ nhất.
- Chi phí ghi vào ledger: box pool = giá giờ của host × cpu_box/cpu_host; box burst = giá host chia đều cho số box trên host đó.

### Reaper (30 giây) & ngân sách

- Reaper:
  - session rảnh → sleep;
  - task quá TTL → terminate;
  - box mồ côi (agent không gọi > 24h, trừ service) → snapshot rồi terminate;
  - host burst trống > 10 phút → destroy tại provider;
  - host mất tunnel > 2 phút → `down` và tạo mục duyệt `host_down`.
- Ledger: mỗi phút ghi một dòng `compute` cho từng box tính tiền. Box pool chỉ tính khi đang chạy; box burst tính cả khi ngủ.
- Ngưỡng 80% ngân sách ngày/tháng (theo agent và toàn hệ thống) → tạo mục duyệt `budget`.
- Ngưỡng 100%: session → sleep; task → snapshot rồi sleep; service → tạo mục duyệt. Box mới và lệnh wake bị chặn với lỗi `BUDGET_EXCEEDED`. Duyệt mục `budget` = cho phép vượt trong kỳ đó.
- Overview tính: chi hôm nay/tháng, số box chạy/ngủ, `saved_vs_247_usd`, chi phí 7 ngày theo agent, top 5 box tốn nhất. Có thêm `GET /costs.csv` và gợi ý tiết kiệm `GET /costs/suggestions`.

### Output shaper (M7)

`exec` chỉ trả `stdout_tail`/`stderr_tail` (mặc định 60 dòng, tối đa 16KB mỗi luồng), cờ `truncated`, `files_changed` (file trong /work, /memory đổi trong lúc chạy) và `tokens_saved` ≈ (byte bị cắt)/4. Output lớn hơn 8KB hoặc bị cắt thì log đầy đủ được lưu trên host và trả `log_id` (đọc qua `GET /v1/logs/:id`). Lệnh dài dùng `async: true` → `job_id`, rồi gọi `GET /v1/jobs/:id?wait=30`.

## 2. Cấu trúc mã

```
cmd/boxmes-core   server (env → manager + api)
cmd/boxd        host agent (incus | local)
cmd/box         CLI + `box mcp` (stdio)
internal/api        REST/SSE/WS terminal/MCP HTTP/ingress (chi)
internal/manager    box lifecycle, scheduler, reaper, ledger/budget, approvals, providers, secrets, templates
internal/store      Store interface + SQL dùng chung SQLite/Postgres, migrations embed
internal/hostlink   tunnel core⇄boxd (Peer RPC + Hub)
internal/boxd       agent, driver incus/local, output shaper, metrics
internal/provider   BPI + hetzner, vultr, local, stub; cloud-init template
internal/pricefeed  battleships.dev (index + providers/<id>.json)
internal/mcp        MCP server (JSON-RPC 2.0): 18 tool (tools.go = nguồn duy nhất cho /v1/tools), resources, prompts; dùng chung HTTP và stdio
internal/i18n       catalog vi/en/zh/ja (embed JSON) cho lỗi, AGENTS.md, snippet, llms.txt, prompt
internal/agentkit   22 loại agent (GET /agent-kinds) + bộ sinh snippet
internal/boxyaml    parse/validate box.yaml (lỗi có số dòng), template dựng sẵn
deploy/             install.sh, systemd, Caddyfile, cloud-init, docker-compose
scripts/e2e.sh      e2e với binary thật
```

## 3. Chạy local (không cần Docker/Incus/Postgres)

Yêu cầu Go 1.27+ (module khai `go 1.27.3`).

```bash
go build -o bin/ ./cmd/...

# Terminal 1 — core (SQLite ở ./data, admin key cố định cho dev)
BOXMES_DATA_DIR=./data BOXMES_ADMIN_KEY=bx_admin_dev BOXMES_BOOTSTRAP_TOKEN=dev-boot ./bin/boxmes-core

# Terminal 2 — boxd với driver local (mỗi box là 1 thư mục, KHÔNG cô lập — chỉ để dev)
BOXD_CORE_URL=http://127.0.0.1:8080 BOXD_TOKEN=dev-boot BOXD_DRIVER=local BOXD_STATE_DIR=./boxd-state ./bin/boxd

# Terminal 3 — tạo agent + key rồi dùng CLI
export BOXMES_URL=http://127.0.0.1:8080
curl -s -XPOST $BOXMES_URL/v1/agents -H "Authorization: Bearer bx_admin_dev" -d '{"name":"coder","kind":"claude-code","budget_day_usd":2}'
export BOXMES_API_KEY=$(curl -s -XPOST $BOXMES_URL/v1/keys -H "Authorization: Bearer bx_admin_dev" -d '{"agent_id":"coder"}' | jq -r .key)
./bin/box up --template python --lifecycle session --slug demo
./bin/box exec demo -- 'echo hi && ls'
echo "print(1)" | ./bin/box write demo /work/a.py
./bin/box read demo /work/a.py
./bin/box exec demo --async -- 'sleep 5; echo xong'      # → job_id
./bin/box sleep demo && ./bin/box wake demo && ./bin/box snapshot demo
./bin/box cost && ./bin/box down demo
```

Nếu không đặt `BOXMES_ADMIN_KEY`, lần chạy đầu core tự sinh admin key và **in ra stdout đúng một lần**.

Kết nối agent qua MCP:

```bash
# Claude Code — HTTP
claude mcp add --transport http boxmes http://127.0.0.1:8080/mcp --header "Authorization: Bearer $BOXMES_API_KEY"
# hoặc stdio
BOXMES_URL=http://127.0.0.1:8080 BOXMES_API_KEY=... claude mcp add boxmes -- box mcp
```

`GET /v1/agents/:id/snippet?kind=<kind>&lang=<vi|en|zh|ja>` sinh sẵn đoạn cấu hình cho 22 loại agent (xem `GET /v1/agent-kinds` và mục 8).

### Kiểm thử

```bash
go vet ./... && go test ./...      # unit + e2e in-process (core + boxd local + WS terminal + MCP + ingress)
./scripts/e2e.sh                   # e2e với binary thật + CLI (cần curl, jq, python3)
make dist                          # binary tĩnh linux amd64/arm64 vào dist/
```

## 4. Deploy lên 1 host Hetzner (core + boxd + Incus cùng máy)

1. Tạo server Hetzner Cloud chạy Ubuntu 24.04 (CX22/CPX21 là đủ khởi đầu). Firewall chỉ mở 22, 80, 443.
2. Trên máy dev: `make dist`, rồi `scp -r dist deploy root@<IP>:/root/boxmes/`.
3. Trên server: `cd /root/boxmes && HOST_PRICE_MONTH=4.59 ACME_EMAIL=anh@email bash deploy/install.sh`. Nếu đã có domain thì thêm `BASE_DOMAIN=example.com`.
   - Script cài `incus` (`incus admin init --minimal`), `caddy`, copy binary, sinh `BOXMES_MASTER_KEY`, admin key và bootstrap token vào `/etc/boxmes/core.env` và `/etc/boxd.env` (quyền 600), rồi bật `boxmes-core`, `boxd`, `caddy`.
   - Core nghe ở `127.0.0.1:8080`. Caddy cấp HTTPS cho `core-<ip>.sslip.io` (hoặc `core.<BASE_DOMAIN>`) và cấp cert theo yêu cầu cho URL box (`<slug>-<ip>.sslip.io`, hoặc `<slug>.box.<BASE_DOMAIN>`). Mỗi lần cấp cert, Caddy hỏi core qua `/v1/internal/tls-ask`.
   - boxd trên cùng máy nối tới `http://127.0.0.1:8080` và tự đăng ký thành host pool, giá lấy từ `HOST_PRICE_MONTH`.
4. Mở dashboard hoặc API bằng admin key được in ra. Vào **Hạ tầng → Provider → Hetzner**, dán API token (Read & Write); core kiểm tra token rồi mã hoá AES-GCM khi lưu.
5. Thêm host khi cần: `POST /v1/hosts {"provider":"hetzner","sku":"cx22","region":"fsn1"}`. Core tạo server với cloud-init (`deploy/cloud-init.yaml.tmpl`): cài incus, tải `boxd` từ `https://<core>/dl/boxd-linux-<arch>`, rồi dial-out về core bằng bootstrap token dùng một lần. Lệnh này **tốn tiền thật**.

Backup: thư mục `/var/lib/boxmes` (SQLite + master key). Nếu dùng Postgres, đặt `DATABASE_URL` và backup DB hằng ngày.

## 5. Biến môi trường

### boxmes-core

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `BOXMES_ADDR` | `:8080` | địa chỉ lắng nghe (production: `127.0.0.1:8080` sau Caddy) |
| `BOXMES_DATA_DIR` | `./data` | SQLite + `master.key` |
| `DATABASE_URL` | `<data>/boxmes.db` | `postgres://…` để dùng Postgres (pgx) |
| `BOXMES_MASTER_KEY` | tự sinh vào `master.key` | khoá mã hoá secrets và token provider |
| `BOXMES_ADMIN_KEY` | — | admin key cố định; không đặt thì tự sinh và in một lần |
| `BOXMES_ADMIN_KEY_FILE` | — | ghi admin key tự sinh ra file này |
| `BOXMES_GATEWAY_DOMAIN` | — | v1.8: URL box host-based `https://<key>-<port>.<domain>/` (cần DNS wildcard + TLS trỏ về core, xem `deploy/cloudflare-tunnel`); thắng `settings.gateway.domain` |
| `BOXMES_PROVIDER_PREVIEW` | `auto` | v1.8: `auto` (private khi gateway truy cập được từ Internet) / `private` / `public` — sandbox E2B/Novita có từ chối truy cập thẳng URL preview hay không |
| `BOXMES_GATEWAY_RESERVED` | — | v1.8: thêm subdomain dành riêng (phân cách bằng dấu phẩy), không bao giờ trỏ vào box |
| `BOXMES_PUBLIC_URL` | — | URL https của core để boxd/cloud-init gọi về (bắt buộc khi tạo host qua provider) |
| `BASE_DOMAIN` | `sslip.io` | domain cho URL box |
| `BOXMES_BOOTSTRAP_TOKEN` | — | token chung cho boxd tự đăng ký (install.sh/dev) |
| `BOXMES_AUTO_BURST` | `false` | cho scheduler tự thuê host theo giờ |
| `BOXMES_LOCAL_PRICE_MONTH` | `0` | giá/tháng của host tự đăng ký (phân bổ chi phí) |
| `BOXMES_LEDGER_INTERVAL` | `1m` | chu kỳ ghi ledger |
| `BOXMES_REAPER_INTERVAL` | `30s` | chu kỳ reaper |
| `BOXMES_PRICE_FEED` | on | `off` để tắt |
| `BOXMES_PRICE_FEED_URL` | `https://battleships.dev` | nguồn giá |
| `BOXMES_PRICE_FEED_PROVIDERS` | `hetzner-cloud,vultr,contabo,netcup,digitalocean` | allowlist |
| `BOXMES_PRICE_FEED_INTERVAL` | `6h` | chu kỳ cập nhật giá |
| `BOXMES_DIST_DIR` | — | thư mục phục vụ `/dl/boxd-linux-<arch>` |
| `BOXMES_DISABLE_TUNNEL` | `false` | `1` = tắt bước cuối của chuỗi URL công khai (cloudflared quick tunnel trong sandbox); tương đương `settings.disable_tunnel` |
| `BOXMES_INGRESS_ASSUME_PUBLIC` | `false` | `1` = coi `BOXMES_PUBLIC_URL` là truy cập được từ Internet dù tên/IP trông như nội bộ (vd. sau NAT có port-forward) |
| `BOXMES_BOXD_URL` | `<public>/dl/boxd` | URL tải boxd cho cloud-init |
| `BOXMES_SETUP_COST_USD` | `0.002` | chi phí khởi tạo cộng vào báo giá burst |
| `BOXMES_ORPHAN_AFTER` | `24h` | ngưỡng box mồ côi |
| `BOXMES_BURST_EMPTY_AFTER` | `10m` | host burst trống thì huỷ |
| `BOXMES_HOST_DOWN_AFTER` | `2m` | mất tunnel thì đánh dấu down |
| `BOXMES_CREATE_WAIT` | `120s` | `POST /boxes` chờ tối đa (dùng `?wait=false` để trả ngay) |
| `BOXMES_CORS_ORIGINS` | `*` | CORS cho dashboard |
| `HETZNER_TOKEN` · `VULTR_API_KEY` · `DIGITALOCEAN_TOKEN` · `NETCUP_REFRESH_TOKEN` | — | v1.2: kết nối provider lúc khởi động (token mã hoá vào DB, `token_source=env`) |
| `CONTABO_CLIENT_ID` · `CONTABO_CLIENT_SECRET` · `CONTABO_API_USER` · `CONTABO_API_PASSWORD` | — | v1.2: thông tin OAuth Contabo (đủ 4 biến mới kết nối) |
| `BOXMES_PROVIDER_CHAIN` | `hetzner,vultr,digitalocean,contabo,netcup` | v1.2: thứ tự dự phòng burst của scheduler |
| `BOXMES_S3_PROVIDER` · `BOXMES_S3_ENDPOINT` · `BOXMES_S3_REGION` · `BOXMES_S3_BUCKET` · `BOXMES_S3_PREFIX` · `BOXMES_S3_ACCESS_KEY_ID` · `BOXMES_S3_SECRET_ACCESS_KEY` | — (no prefix; keys under `snapshots/`) | v1.2: lưu snapshot lên R2/B2/S3; đặt bằng env thì dashboard chỉ xem được |

### boxd

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `BOXD_CORE_URL` | `http://localhost:8080` | URL core (http(s) hoặc ws(s)) |
| `BOXD_TOKEN` | — | bootstrap token (dùng một lần, hoặc token chung) |
| `BOXD_DRIVER` | `incus` nếu có, không thì `local` | `incus` hoặc `local` |
| `BOXD_STATE_DIR` | `./boxd-state` | `host.json` (host token), logs |
| `BOXD_ROOT` | `<state>/root` | thư mục box của driver local |
| `BOXD_PROVIDER` / `BOXD_REGION` / `BOXD_IP` | `local` / — / — | khai báo host; IP dùng cho URL sslip.io |
| `BOXD_MEMORY_ROOT` | `/var/lib/boxd/memory` | volume `/memory` theo agent (incus) |
| `BOXD_SNAPSHOT_EXPORT_DIR` | — | nếu đặt thì snapshot incus được export thêm ra tar.gz |
| `BOXD_LOCAL_ULIMIT_MEM` | — | `1` để áp `ulimit -v` theo RAM (driver local) |
| `BOXD_EGRESS_MODE` | `acl` | v1.2 (incus): `acl` = Incus network ACL trên NIC của box, `nft` = bảng nftables `inet boxmes_<box>` trên host |

### box (CLI)

`BOXMES_URL` (mặc định `http://localhost:8080`), `BOXMES_API_KEY`.

## 6. Bảo mật

- API key lưu dạng SHA-256. Key admin có scope `admin`; key agent có `box:create, box:exec, box:file, snapshot, secret:use` và chỉ thấy box của agent mình.
- Secrets và token provider được mã hoá AES-256-GCM bằng `BOXMES_MASTER_KEY`. API chỉ trả tên secret. Giá trị được tiêm làm biến môi trường **ở mỗi lần exec**, không ghi vào cấu hình container.
- Container Incus chạy không đặc quyền (`security.privileged=false`), có giới hạn `limits.cpu`/`limits.memory`/`root size`/`limits.processes`.
- URL box mặc định được bảo vệ bằng token (`?boxmes_token=` → cookie).
- `POST /emergency-stop {"confirm":"DUNG"}` cho mọi box đang chạy đi ngủ.

## 7. Trạng thái (v0.1.0)

**Đã làm và đã chạy test:** REST theo hợp đồng v1, SSE, WebSocket terminal (PTY), MCP HTTP + stdio (12 tool), API key/scope/idempotency/rate limit, state machine + retry, scheduler v1, reaper, ledger/budget/approvals/overview/CSV/gợi ý, price feed battleships (đã chạy với dữ liệu thật: 727 offer, 5 provider), secrets, templates + box.yaml, settings/quotas/admin/audit, boxd dial-out + driver local, ingress box URL qua tunnel, kiểm tra token Hetzner/Vultr (gọi API thật, token sai → 401).

**Đã viết nhưng chưa kiểm chứng được ở sandbox:**
- driver `incus` (đã test argv với runner giả);
- tạo/xoá server Hetzner/Vultr (đã test với server HTTP giả);
- cloud-init, install.sh, Caddy on-demand TLS;
- Postgres (SQL portable, chưa chạy với Postgres thật).

**Stub / chưa làm:**
- headscale mesh, GPU;
- `memory_mb` của agent chưa đo;
- ingress chỉ hỗ trợ HTTP có buffer, không hỗ trợ WebSocket/streaming.

## 8. v1.1 — hỗ trợ agent tối đa & đa ngôn ngữ

Theo `docs/api-contract-v1.md` mục "v1.1 additions".

**Đa ngôn ngữ (vi, en, zh, ja).** Mọi request có thể gửi `Accept-Language` (hoặc `?lang=`); mặc định API là `en`. `code` lỗi không bao giờ đổi, `message` + `hint` được dịch. Catalog nằm ở `internal/i18n/catalog/<locale>.json` (embed): `msg`/`hint` dùng chính chuỗi format tiếng Anh làm khoá (gettext), nên code vẫn viết `model.E(code, "box %s offline", id)`; `text` là các chuỗi có khoá (snippet, llms.txt, prompt MCP, AGENTS.md). Test `TestCatalogComplete` quét toàn bộ mã nguồn và fail nếu có thông báo lỗi chưa dịch hoặc sai verb `%`. Settings có `locale` (mặc định `vi`, dùng làm ngôn ngữ dự phòng cho AGENTS.md); agent có `locale` riêng (`PATCH /agents/:id {"locale":"ja"}`). CLI/stdio MCP đọc `BOXMES_LANG` (hoặc `LANG`).

**Lỗi cho agent.** Envelope thêm `retry_after_s` (NO_CAPACITY 60, PROVIDER_FAILED 30, RATE_LIMITED theo bucket, INTERNAL 5; kèm header `Retry-After`) và `docs_url` → `GET /v1/errors#CODE` (catalog lỗi đã dịch, không cần auth).

**Khám phá (không cần auth).** `GET /v1/openapi.json` (OpenAPI 3.1; schema sinh bằng reflection từ struct Go, test `TestOpenAPICoversRoutes` đi qua mọi route chi), `GET /llms.txt`, `GET /llms-full.txt` (định dạng llmstxt.org, phần giới thiệu dịch theo ngôn ngữ), `GET /.well-known/mcp.json` (server card), `GET /.well-known/agent.json` (A2A agent card 0.3), `GET /v1/tools?format=openai|anthropic|gemini|mcp`, `GET /v1/agent-kinds`.

**Endpoint mới.**
- `POST /v1/quote` — chạy thử placement + giá cho một spec (cùng body với tạo box hoặc `{yaml}`), không tạo gì, không tạo approval: `{available, provider, region, cost_per_hour, expected_hours, expected_total_usd, placement_reason, alternatives[], within_budget}`.
- `POST /v1/boxes/:id/exec-batch` `{commands:[string|{command,cwd,timeout_s}], stop_on_error (mặc định true), cwd, timeout_s, tail_lines}` → `{ok, results[], completed, stopped_at, tokens_saved}` (tối đa 50 lệnh).
- `GET /v1/jobs/:id?wait=30` — long-poll (tối đa 60s).
- `POST /v1/boxes/:id/restore` `{snapshot_id?}` — đưa /work + /memory về snapshot (mặc định bản mới nhất; snapshot phải nằm trên cùng host). `POST /v1/boxes/:id/fork` `{snapshot_id?, slug?}` → box mới từ snapshot (nếu box chưa có snapshot thì tự chụp). Driver local: untar; incus: `incus snapshot restore` / `incus copy src/snap dst` (dự phòng `incus import` từ tarball export).
- `GET /v1/boxes/:id/yaml` → `{yaml, source: request|generated}` (lưu yaml gốc lúc tạo; box tạo bằng JSON thì sinh yaml tương đương).
- Phản hồi `box_up`/`exec`/`fork`/`quote`/`exec-batch` có `next: ["box_exec(box_id=…, command=…)", …]`. Event `box.exec` có `data: {exit_code, duration_ms, tokens_saved, log_id, truncated}` (migration `002_event_data.sql`).

**MCP.** 18 tool: thêm `box_quote`, `box_exec_batch`, `box_fork`, `box_restore`, `box_logs` (theo log_id có tail/grep, hoặc liệt kê exec gần đây của box), `box_templates`; tool có annotations (readOnly/destructive/idempotent). Resources: `boxmes://box/{id}`, `boxmes://box/{id}/file/{path}`, `boxmes://box/{id}/logs`, `boxmes://log/{log_id}` (+ `resources/templates/list`). Prompts: `debug-failing-command`, `start-project`, `cost-review` (dịch theo Accept-Language).

**AGENTS.md** trong mỗi box (`/AGENTS.md`) được viết theo ngôn ngữ của agent: danh tính, ngân sách, quy tắc vòng đời, /work, /memory, danh sách tool, cách gọi Boxmes (MCP/REST/discovery), mẹo tiết kiệm token. Template: `internal/i18n/agentsmd/<locale>.md.tmpl`.

**22 loại agent + snippet.** claude-code, codex-cli, gemini-cli, cursor, windsurf, cline (MCP config đúng định dạng từng công cụ), openai-agents, langchain, langgraph, crewai, autogen, pydantic-ai, llamaindex (Python), vercel-ai-sdk, mastra (TypeScript), n8n, dify, flowise, make, zapier (JSON node/HTTP), hark, custom (curl). Snippet đọc key từ `BOXMES_API_KEY`; phản hồi thêm `file` (đường dẫn file cấu hình) và `notes` (đã dịch, ghi rõ chỗ định dạng có thể khác theo phiên bản).

**CLI mới:** `box quote …`, `box batch <box> -- cmd1 ;; cmd2`, `box restore <box> [snap]`, `box fork <box> [snap] [--slug]`, `box yaml <box>`.

**SDK:** `../sdk/python` (gói `boxmes`) và `../sdk/typescript` (`@boxmes/sdk`) — xem README từng gói.

## 9. v1.2 — thêm provider, snapshot lên R2/B2, thông báo, egress, A2A

Theo `docs/api-contract-v1.md` mục "v1.2 additions". Mọi thứ dưới đây đã có test với server giả (httptest) — **chưa gọi API thật** của DigitalOcean/Contabo/netcup/R2/B2/Telegram/SMTP.

**Provider mới (`internal/provider`).** Cùng interface với Hetzner/Vultr: `Create/Delete/Status/ValidateToken` + `Regions` + `List` (server do Boxmes tạo, theo tag/nickname), giá lấy từ price feed.
- **DigitalOcean**: `/v2/droplets` (tag trung tính `managed`, `mgr-host-<id>`), cloud-init qua `user_data`, size `s-*`, region `sgp1/fra1/…`.
- **Contabo**: OAuth2 password grant (token cache tới khi hết hạn), `POST /v1/compute/instances` với `x-request-id`, tìm image Ubuntu theo tên; token có dạng `client_id:client_secret:api_user:api_password` hoặc JSON. Lưu ý: Contabo tính tiền theo tháng nên chỉ hợp làm pool.
- **netcup (SCP REST)**: không có API đặt mua server — Boxmes *nhận* server dự phòng đã đặt sẵn có nickname `mgr-spare-*` (tên cũ `boxa-spare-*` vẫn được nhận), cài lại image kèm cloud-init và đổi nickname thành `mgr-<host>`; xoá = trả về `mgr-spare-*` (không huỷ hợp đồng). Token = refresh token SCP (đổi lấy access token qua Keycloak).
- **Chuỗi dự phòng**: pool hiện có → burst theo `BOXMES_PROVIDER_CHAIN` (mặc định Hetzner → Vultr → DigitalOcean → Contabo → netcup), chỉ dùng provider đã kết nối và nằm trong policy của agent. Tạo host lỗi thì loại provider đó (`provider:<id>`) và thử provider kế tiếp. `GET /v1/providers` trả thêm `implemented`, `chain_rank`, `token_source`; `GET /v1/providers/:id/regions`, `GET /v1/providers/:id/servers`.

**Snapshot lên object storage (`internal/objstore`, `manager/storage.go`, `boxd/objsync.go`).** Client S3 tự viết (SigV4 + presigned URL, không thêm dependency) cho R2/B2/S3/MinIO. Core ký URL `PUT` lúc snapshot và `GET` lúc restore/fork rồi gửi cho boxd; boxd stream tar.gz thẳng lên/xuống bucket, **secret không bao giờ rời core**. Snapshot có `storage: local|s3`, `remote_url`, `upload_error`. Có bản trên bucket thì restore/fork chạy được ở **host bất kỳ** (trước đây phải cùng host). Retention: `reaper.keep_snapshots` (theo box) + `reaper.snapshot_retention_days`; reaper xoá cả object trên bucket. Không cấu hình (hoặc upload lỗi) → giữ hành vi cũ, snapshot nằm tại host. Cấu hình: env `BOXMES_S3_*` hoặc `PUT /v1/storage {provider, endpoint, region, bucket, prefix, access_key_id, secret_access_key}` (secret lưu trong kho secret mã hoá với tên dành riêng `BOXMES_SYS_*`, ẩn khỏi `GET /secrets`); `POST /v1/storage/test` ghi/đọc/xoá một object thử. Test chỉ dùng S3 giả chạy trong process (`objstore.NewFake`, có kiểm chữ ký).

**Thông báo (`internal/notify`, `manager/notify.go`).** Telegram `sendMessage` (HTML) và email SMTP (STARTTLS / TLS / none, PLAIN auth). Sự kiện: `daily_report` (giờ + múi giờ trong settings), `budget` (80% và 100% ngân sách ngày của agent, tổng tháng), `approval` (mục "Cần anh" mới), `emergency_stop`, `box_failed`, `host_down`. Nội dung dịch theo `settings.locale`. Bot token và mật khẩu SMTP lưu trong kho secret mã hoá (`BOXMES_SYS_TELEGRAM_BOT_TOKEN`, `BOXMES_SYS_SMTP_PASSWORD`), API chỉ trả `has_*`. `GET/PUT /v1/notify`, `POST /v1/notify/test {channel: telegram|email|all, kind: test|daily_report}`; 30 lần gửi gần nhất nằm trong `recent`.

**Egress allowlist (`internal/egress`, `boxd/egress.go`).** Khai báo theo box: `egress: {allow: [...], deny_by_default}` (JSON, box.yaml dạng map hoặc list, tham số `egress` của tool MCP `box_up`), sửa sau bằng `PUT /v1/boxes/:id/egress`. Mục hợp lệ: tên miền, `*.wildcard`, IPv4/IPv6, CIDR, kèm `:port` tuỳ chọn. Thứ tự áp dụng: box → `policy.egress_allowlist` của agent (là trần: box không được xin ngoài danh sách agent → `POLICY_DENIED`) → `settings.egress_deny_by_default`. boxd (incus) phân giải tên miền thành IP và áp **Incus network ACL** (mặc định) hoặc bảng **nftables** riêng cho box, luôn cho phép DNS tới resolver; rule được sinh thuần (có unit test). Driver local **không thực thi** — box trả `egress.enforced=false` kèm `warning` rõ ràng và chỉ xuất `BOXMES_EGRESS_ALLOW` cho tool tự tuân thủ. Box hiển thị `egress {allow, deny_by_default, source, enforced, mode, rules, warning, applied_at}`.

**A2A JSON-RPC (`internal/api/a2a.go`).** `POST /a2a` (cùng Bearer key): `message/send` (= `tasks/send`), `message/stream` (= `tasks/sendSubscribe`, SSE), `tasks/get`, `tasks/cancel`, `tasks/resubscribe`. Text part = lệnh + `metadata.box_id` (hoặc data part `{box_id, command, cwd?, timeout_s?}`) → job exec async, **task id = job id**; data part `{tool, arguments}` gọi bất kỳ tool nào trong 18 tool (chạy đồng bộ). Trạng thái job → A2A: `queued→submitted`, `running→working`, `done→completed`, `failed→failed`, `canceled→canceled`. `tasks/cancel` = `POST /v1/jobs/:id/cancel` (kill lệnh trên host). Agent card (`/.well-known/agent.json`) giờ có `url: <base>/a2a`, `preferredTransport: JSONRPC`, `capabilities.streaming: true`, skill `exec` + 18 tool.

**Kiểm thử v1.2.** `go test ./...` (thêm `internal/{objstore,notify,egress}`, `provider/more_providers_test.go`, `boxd/egress_test.go`, `e2e/v12_test.go`: snapshot qua S3 giả giữa 2 host + retention, egress, Telegram giả, A2A send/get/cancel/stream, chuỗi provider) và `scripts/e2e.sh` (thêm mục v1.2).



## 10. v1.4 — provider Sandbox API (T2 / T3)

Ngoài VPS/VM thô (T1), Boxmes thuê được sandbox của các dịch vụ "Sandbox API". Mỗi box chạy trong **một sandbox riêng**, tính tiền **theo giây**, và sandbox bị xoá khi box kết thúc. Hợp với task ngắn, code không tin cậy, hoặc việc cần fork nhanh.

**Hai cách chạy (`sandbox_mode`, theo provider hoặc `BOXMES_SANDBOX_MODE`).**
- **T2 – dial-in:** core chạy `boxd --dial` trong sandbox bằng bootstrap token dùng một lần, boxd gọi ngược về core qua `BOXMES_PUBLIC_URL` và đăng ký như một host bình thường (đủ terminal, snapshot, egress). Cần sandbox giữ được tiến trình nền và core có URL công khai.
- **T3 – shim:** core trả lời các RPC của boxd bằng exec/file API của provider (`internal/sandbox/shim.go`). Không cần URL công khai, nhưng không có terminal hay luật egress. Snapshot T3 là tarball `/work`+`/memory` do core giữ (`internal/sandbox/shimsnap.go`), xem mục 11.
- `auto` (mặc định) chọn T2 khi provider là T2, giữ được tiến trình nền và `BOXMES_PUBLIC_URL` đã đặt, ngược lại thì T3.

**Adapter.** Có hai loại adapter, đều nằm trong `internal/sandbox`. Loại *native* viết bằng Go. Loại *YAML* là adapter khai báo: route HTTP, cách xác thực, đường dẫn JSON, ánh xạ trạng thái. Adapter YAML dựng sẵn nằm trong `builtin/*.yaml`; muốn thêm thì bỏ file vào `BOXMES_SANDBOX_ADAPTERS_DIR`. Trước khi nạp, kiểm tra file bằng `POST /v1/sandbox/adapters/lint` (admin key) hoặc màn hình **Hạ tầng → Sandbox API → Adapter YAML tuỳ chỉnh**.

### Bảng provider

**T1 – VPS / VM** (boxd + Incus, một host chạy nhiều box, tính theo giờ hoặc tháng):

| Provider | Kết nối | Mức xác minh | Ghi chú |
|---|---|---|---|
| Hetzner Cloud (`hetzner`) | `HETZNER_TOKEN` | **live**: kiểm tra token gọi API thật (token sai → 401) | giá live qua API + battleships.dev |
| Vultr (`vultr`) | `VULTR_API_KEY` | **live**: kiểm tra token gọi API thật | giá live qua API + battleships.dev |
| DigitalOcean (`digitalocean`) | `DIGITALOCEAN_TOKEN` | docs (test bằng server giả) | |
| Contabo (`contabo`) | `CONTABO_CLIENT_ID` · `CONTABO_CLIENT_SECRET` · `CONTABO_API_USER` · `CONTABO_API_PASSWORD` | docs (test bằng server giả) | trả theo tháng |
| netcup (`netcup`) | `NETCUP_REFRESH_TOKEN` | docs (test bằng server giả) | trả theo tháng |
| Máy cục bộ (`local`) | boxd + bootstrap token | — | tự đăng ký, không cần token |

**T2 / T3 – Sandbox API** (một sandbox cho mỗi box, tính theo giây; giá "từ" là size rẻ nhất quy ra giờ):

| Provider | Tier | Adapter | Mức xác minh | Isolation | Boot | Capability | Sống tối đa | Giá từ | Biến môi trường |
|---|---|---|---|---|---|---|---|---|---|
| boxd.sh (`boxdsh`) | T2 | native | docs | microvm | 300 ms | fork, pause, cổng | không giới hạn | $0.0614/giờ | `BOXDSH_API_KEY`, `BOXDSH_ORG` |
| Prized Sandboxes (`prized`) | T2 | native | **live** (đã chạy thật toàn bộ vòng đời, free tier) | microvm | 4000 ms | fork, pause | 7 ngày | $0.0660/giờ | `PRIZED_API_KEY` |
| Daytona (`daytona`) | T2 | native | docs | container | 1000 ms | fork, pause, cổng, GPU | không giới hạn | $0.0669/giờ (ước tính) | `DAYTONA_API_KEY`, `DAYTONA_ORGANIZATION_ID` |
| Novita Sandbox (`novita`) | T2 | native | **live** (tạo/exec/file/xoá chạy thật ở us-phx-1; pause và luồng boxmes-core chưa chạy vì hết số dư) | microvm | 600 ms | pause, cổng | 4 giờ | $0.0763/giờ | `NOVITA_API_KEY`, `NOVITA_TEMPLATES` |
| E2B (`e2b`) | T2 | native | **live** (đã chạy thật toàn bộ vòng đời + box up/exec/down qua boxmes-core, gói Hobby) | microvm | 400 ms | fork, pause, cổng | 24 giờ | $0.1089/giờ | `E2B_API_KEY`, `E2B_TEMPLATES` |
| Runloop (`runloop`) | T2 | yaml | docs | microvm | 2000 ms | pause, cổng | không giới hạn | $0.0792/giờ | `RUNLOOP_API_KEY` |
| Blaxel (`blaxel`) | T2 | yaml | docs | microvm | 25 ms | pause, cổng | không giới hạn | $0.0828/giờ | `BL_API_KEY`, `BL_WORKSPACE` |
| Upstash Box (`upstash-box`) | T3 | yaml | mã nguồn SDK | container | 1500 ms | pause, cổng | không giới hạn | $0.0828/giờ (ước tính) | `UPSTASH_BOX_API_KEY` |
| Agent 37 (`agent37`) | T2 | yaml | docs | gvisor | 5000 ms | fork, pause, cổng | không giới hạn | $0.0832/giờ (ước tính) | `AGENT37_API_KEY` |
| boat (`boat`) | T2 | yaml | docs | vm | 3000 ms | fork, pause, cổng | không giới hạn | $0.1656/giờ (ước tính) | `BOAT_API_KEY` |
| Vercel Sandbox (`vercel`) | T2 | yaml | docs | microvm | 1500 ms | fork, cổng | 5 giờ | $0.1706/giờ (ước tính) | `VERCEL_TOKEN`, `VERCEL_PROJECT_ID`, `VERCEL_TEAM_ID` |
| Render (`render`) | T2 (chỉ dial) | native | docs | container | ~90 s (kéo image + deploy) | cổng (onrender.com, 1 cổng) | không giới hạn | $0 (free) / $0.0096/giờ (0.5c-512mb) | `RENDER_API_KEY`, `RENDER_OWNER_ID`, `RENDER_AGENT_IMAGE`, `RENDER_DISK_GB` |

Mức xác minh: **live** = đã gọi API thật bằng key thật (chỉ các lệnh đọc, không tốn tiền); **docs** = route và trường lấy từ tài liệu/OpenAPI chính thức, chạy với server giả; **mã nguồn SDK** = provider không công bố REST, adapter đọc từ SDK chính thức. "Ước tính" nghĩa là provider không công bố đơn giá theo giây, nên Boxmes dùng giá ước tính. Daytona và Upstash Box chạy container chung kernel, nên bị loại khi `untrusted=true`.

**Chưa tích hợp:**

| Provider | Lý do |
|---|---|
| Modal | Chỉ có SDK Python/JS chạy trên gRPC riêng của Modal, không có REST công khai để core gọi. |
| Cloudflare Sandbox | Chạy trong Worker của chính người dùng (Durable Object + SDK), không có control plane REST dạng dịch vụ. |
| Koyeb | Sandbox còn ở giai đoạn public preview, tạo qua SDK/CLI, exec qua WebSocket stream; chưa có REST ổn định. |
| zipbox | Bản này chưa xác minh API và đơn giá. Có thể thêm bằng adapter YAML tuỳ chỉnh. |

### API v1.4
- `GET /v1/sandbox/providers` → `{items:[{id, name, tier, adapter, verification, verified_note, docs, initials, color, capabilities:{background, pause, snapshot, fork, ports, pty, files, gpu, boot_ms, max_lifetime_s, max_cpu, max_ram_mb, isolation}, pricing:{cpu_second, gb_second, disk_gb_second, flat_second, source, confidence}, sizes, regions, credentials, env_vars, mode, connected, usable, blocked?, health, from_usd_h, chain_rank?}]}`.
- `POST /v1/sandbox/adapters/lint {yaml}` (admin) → `{ok, error?, info?}`.
- `GET /v1/providers` có thêm `group: vps|sandbox`, `adapter: api|self|native|yaml`, `verification`, `docs`. `GET /v1/catalog` có thêm `tier: T1|T2|T3` và `group`; offer sandbox có `min_billing_minutes=0`.
- `PUT /v1/providers/:id/prefs` nhận thêm `sandbox_mode: auto|dial|shim`. Credential nhiều trường gửi dạng JSON trong `token`, ví dụ `{"token":"…","project_id":"…"}`.
- `POST /v1/recommend` và `requirements` nhận thêm `fork`; `isolation` có thêm giá trị `sandbox`. Phương án sandbox có `kind=sandbox` cùng `tier, fork, pause, ports, gpu, max_lifetime_h, boot_ms, verification, strong_isolation`. Lý do bị loại do capability: thiếu fork, không pause được (box lâu dài), quá thời gian sống tối đa, không có URL công khai, hoặc container chung kernel với code không tin cậy (luật này áp dụng cả khi `isolation=sandbox`).
- Host sandbox có `billing=sandbox` và `driver=sandbox` (T2) hoặc `shim` (T3). Host bị huỷ cùng box của nó.

### Biến môi trường v1.4

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `BOXMES_SANDBOX_ADAPTERS_DIR` | — | thư mục chứa adapter YAML bổ sung (`*.yaml`) |
| `BOXMES_SANDBOX_MODE` | `auto` | `auto` / `dial` / `shim` cho mọi provider sandbox (prefs của từng provider được ưu tiên hơn) |
| `BOXMES_AUTO_SANDBOX` | tắt | cho `box_up` tự thuê sandbox mà không cần duyệt (tính theo giây, xoá cùng box) |
| `BOXMES_PROVIDER_CHAIN` | chuỗi T1 rồi tới chuỗi sandbox | thứ tự dự phòng (mặc định sandbox: e2b, daytona, novita, prized, boxdsh, blaxel, boat, agent37, vercel, upstash-box, render; Runloop bị bỏ khỏi chuỗi từ v2.3 vì đã ngừng dịch vụ) |
| `E2B_API_KEY`, `DAYTONA_API_KEY`, `PRIZED_API_KEY`, … | — | kết nối provider sandbox lúc khởi động (xem cột "Biến môi trường") |

**Kiểm thử v1.4.** `go test ./...` gồm `sandbox/native_test.go` (httptest cho từng adapter native), `yaml_shim_test.go` (engine YAML + shim), `selector/sandbox_test.go`, `e2e/v14_test.go` (failover sang shim T3, boxd dial-in T2, dọn dẹp). Test live cho Prized là tuỳ chọn: chỉ đọc `BOXMES_LIVE_PRIZED=1 PRIZED_API_KEY=…`; tạo sandbox thật (vài giây, free tier) `BOXMES_LIVE_PRIZED_CREATE=1 PRIZED_API_KEY=… go test ./internal/sandbox -run PrizedLive`; end to end qua boxmes-core `PRIZED_API_KEY=… scripts/live-prized.sh` (shim T3; thêm `PRIZED_MODE=dial BOXMES_PUBLIC_URL=https://… BOXMES_DIST_DIR=…` cho T2, ví dụ qua cloudflared quick tunnel). Script luôn xoá sandbox nhãn `managed=1` khi kết thúc. E2B / Novita tương tự: `BOXMES_LIVE_E2B_CREATE=1 E2B_API_KEY=… go test ./internal/sandbox -run E2BLive` (hoặc `BOXMES_LIVE_NOVITA_CREATE=1 NOVITA_API_KEY=… … -run NovitaLive`), end to end `E2B_API_KEY=… scripts/live-e2b.sh` / `NOVITA_API_KEY=… scripts/live-novita.sh`. Danh sách sandbox của E2B trễ vài giây sau khi tạo/xoá, nên script kiểm tra bằng `GET /sandboxes/{id}`. Mọi thứ gửi tới provider (tên, nhãn/metadata `managed`/`mgr-host`, User-Agent) đều trung tính, không chứa tên sản phẩm. `scripts/e2e.sh` có mục v1.4: một adapter YAML trỏ tới `scripts/fake-sandbox.py` (sandbox REST chỉ exec, chạy trên localhost). Mục này kiểm tra lint, kết nối, recommend, tạo box trên host sandbox (shim T3), exec, và sandbox bị xoá khi box kết thúc.

## 11. Deploy app trên sandbox (URL công khai, sleep, snapshot, clone)

Agent dùng box sandbox để chạy web app thật: `box up` → `git clone` + cài đặt → chạy server ở `0.0.0.0:<port>` → lấy URL công khai từ Boxmes.

- **URL công khai của port.** `GET /v1/boxes/:id/ports` liệt kê từng port `{port, url, kind, public, note, caveats}`; `POST /v1/boxes/:id/ports {port}` mở thêm port cho box đang chạy. CLI `box url <box> [port]`, MCP tool `box_url {box_id, port?}`. `url` của box là URL của port đầu tiên trong `ports`. Boxmes đi theo chuỗi dự phòng, dừng ở bước đầu tiên dùng được:
  1. `provider-preview` — host preview của provider: E2B `https://<port>-<sandboxID>.e2b.app`, Novita `https://<port>-<sandboxID>.<domain>` (vd. `us-phx-1.sandbox.novita.ai`, không cần traffic token), Daytona theo API preview. Khi box ngủ URL trả 502 cho tới khi wake.
  2. `ingress` — core phục vụ port ở `<BOXMES_PUBLIC_URL>/x/<key>-<port>/` (`key` là HMAC theo box, không đoán được) và chuyển từng request qua ingress Proxy sẵn có. Box T2 đã có boxd dial-in nên không cần gì thêm; box T3 (shim) được core thả một agent nhỏ (`boxd ingress`, tải từ `<public>/dl/boxd-linux-<arch>`, cần `BOXMES_DIST_DIR`) gọi ra `/v1/ingress/connect`. Điều kiện: `BOXMES_PUBLIC_URL` đã đặt và trông như địa chỉ Internet (không phải localhost/`.local`/IP nội bộ; ép bằng `BOXMES_INGRESS_ASSUME_PUBLIC=1`) **và** agent kết nối được từ trong sandbox trong 25 s. Hạn chế: URL có tiền tố đường dẫn nên app phải dùng link tương đối; chỉ HTTP, đệm qua core (không WebSocket/streaming, body tối đa 32 MB); request đầu tiên vào box đang ngủ sẽ đánh thức box.
  3. `tunnel` — Cloudflare quick tunnel chạy trong sandbox (cloudflared tải khi cần, miễn phí, không cần tài khoản) → `https://<random>.trycloudflare.com/`. Hạn chế: không cam kết uptime; URL đổi nếu tunnel phải khởi động lại (vd. wake làm mất tiến trình); request đầu có thể chậm vài giây. Tắt bằng `settings.disable_tunnel` hoặc `BOXMES_DISABLE_TUNNEL=1`.
  4. `none` — không có URL; `note` giải thích, `caveats` ghi lý do từng bước bị bỏ qua.
  Sau khi wake, core dựng lại exposure (khởi động lại agent / kiểm tra lại tunnel, URL mới nếu phải chạy lại); `box down` gỡ hết. Mọi thứ gửi vào sandbox dùng tên trung tính (thư mục `.boxd`, `boxd ingress`, `cloudflared`).
- **Sleep / wake.** `box sleep` = pause của provider, `box wake` = resume (shim T3 và host T2). Idle sleep của reaper (`idle_minutes`) dùng cùng đường này. Đo live: tiến trình app và file còn nguyên sau khi wake, URL phục vụ lại ngay.
- **Snapshot T3.** Shim tar `work memory AGENTS.md` trong sandbox, kéo về core (`$BOXMES_DATA_DIR/snapshots/<snap>.tar.gz`, `location=local://…`, tối đa 64 MB; lớn hơn cần object storage, khi đó sandbox tự upload lên URL presign). Restore đẩy tarball lên và giải nén thay `/work` + `/memory` (giữ AGENTS.md của box). Snapshot của shim restore được vào box sandbox khác; `box fork` từ snapshot T3 tạo một sandbox mới cùng provider. Retention xoá cả file tarball ở core.
- **Clone box sandbox.** Provider có fork gốc (E2B, Prized): `POST /boxes/:id/clone` gọi fork của provider (bộ nhớ + đĩa, tiến trình đang chạy cũng được nhân bản), rồi đăng ký sandbox con thành host T3 mới. Provider không có fork (Novita): snapshot → sandbox mới → restore (file được nhân bản, tiến trình phải chạy lại). Box T2 dial-in chưa clone được (trả gợi ý dùng `sandbox_mode=shim`).
- **Sửa lỗi.** Host đã xoá không còn bị "sống lại": `destroyHost` ghi trạng thái `deleted` trước khi đóng tunnel, `HostDisconnected` bỏ qua host đã xoá, và boxd của host đã xoá không đăng ký lại được (trước đây boxd kết nối lại ngay sau khi bị đóng có thể ghi đè host thành `ready`).

Kết quả live 2026-10-27 (`scripts/live-deploy.sh`, repo `heroku/node-js-sample`, Express trên cổng 8000):

| | E2B | Novita | Prized |
|---|---|---|---|
| box up | 0.44 s | 0.69 s | 4.2 s |
| clone + `npm install` | 3.0 s | 3.0 s | 3.7 s |
| URL công khai → 200 "Hello World!" | có, 0.14 s | có, 0.2 s | không có preview → tunnel / ingress (bảng dưới) |
| sleep (pause) / wake (resume) | 0.19 s / 0.17 s | 0.77 s / 0.21 s | 0.34 s / 0.30 s |
| tiến trình + file sau wake | còn | còn | file còn |
| idle sleep (`idle_minutes=1`) | 65 s | 65 s | — |
| snapshot / restore (0.7 MB) | 0.26 s / 0.14 s | 0.78 s / 0.44 s | 0.32 s / 0.79 s |
| fork snapshot → sandbox mới | 0.56 s | 1.2 s | — |
| clone | 1.8 s, fork gốc, app chạy ngay | 1.6 s, qua snapshot, chạy lại app | 1.2 s, fork gốc |

Chạy: `E2B_API_KEY=… scripts/live-deploy.sh`, `SANDBOX_PROVIDER=novita NOVITA_API_KEY=… scripts/live-deploy.sh` (`SKIP_FORK=1`, `SKIP_IDLE=1` để ít sandbox / nhanh hơn). Script tạo tối đa 2 sandbox cùng lúc, có watchdog xoá mọi sandbox `managed=1` sau 280 s, và kiểm tra provider không còn sandbox nào. Test không cần mạng: `e2e/deploy_test.go` (provider giả có/không fork: URL preview, ports, sleep→pause, snapshot/restore, fork, clone, dọn dẹp) và `TestShimT3` (snapshot/restore/fork của shim).

Chạy lại sau khi đổi tên (2026-10-27, `live-deploy.sh`): E2B box up 0.44 s, npm install 5.0 s, URL → 200 0.17 s, sleep/wake 0.16/0.19 s, idle sleep 63 s, snapshot/restore 0.31/0.17 s, fork 0.44 s, clone 1.7 s (tiến trình còn); Novita box up 0.58 s, install 4.8 s, URL → 200 0.20 s, sleep/wake 0.59/0.18 s, idle sleep 64 s, snapshot/restore 0.60/0.45 s, fork 1.3 s, clone 1.6 s (chạy lại app). Không lỗi.

**URL công khai trên Prized (không có preview)** — `scripts/live-publicurl.sh` (2026-10-27, `heroku/node-js-sample`, cổng 8000):

| | `MODE=tunnel` (không đặt `BOXMES_PUBLIC_URL`) | `MODE=ingress` (core lộ ra qua cloudflared quick tunnel làm `BOXMES_PUBLIC_URL`) |
|---|---|---|
| kind / URL | `tunnel`, `https://<random>.trycloudflare.com/` | `ingress`, `<public>/x/<key>-8000/` |
| box up / clone + `npm install` | 4.3 s / 3.6 s | 4.1 s / 3.4 s |
| `GET /ports` lần đầu (dựng exposure) | 7.9 s (tải cloudflared + chờ URL) | 0.53 s (tải agent + kết nối) |
| curl từ ngoài → 200 "Hello World!" | 0.11 s (sau đó 0.08 s) | 0.23 s (sau đó 0.11 s) |
| URL khi box ngủ | 502 | 200 — request đầu đánh thức box |
| sleep / wake | 0.26 s / 0.29 s | 0.31 s / 0.19 s |
| sau wake | tiến trình còn, `GET /ports` 7.2 s, URL giữ nguyên, 200 sau 0.08 s | tiến trình còn, `GET /ports` 9 ms, URL giữ nguyên, 200 sau 0.10 s |
| box down → URL chết | 0.05 s (tunnel còn trả lời vài giây khi Prized đang xoá, rồi 530) | 0.1 s → 404 ngay |

Chạy: `PRIZED_API_KEY=… scripts/live-publicurl.sh` (tunnel) hoặc `MODE=ingress PRIZED_API_KEY=… scripts/live-publicurl.sh` (cần `cloudflared` trong PATH; script tự build `boxd-linux-amd64/arm64` vào `BOXMES_DIST_DIR`). Một sandbox, watchdog 280 s. Test không cần mạng: `e2e/publicurl_test.go` (agent boxd thật tải từ `/dl`, cloudflared giả).


## 12. Đổi tên Boxa → Boxaz

Sản phẩm đổi tên thành **Boxaz**: binary `boxaz-core` (trước là `boxa-core`), biến môi trường `BOXAZ_*`, systemd `boxaz-core.service`, module Go `boxaz/core`, SDK `boxaz` (Python) / `Boxaz` (TypeScript). Lớp tương thích giữ cấu hình cũ chạy được:

- `BOXA_*` vẫn được đọc khi `BOXAZ_*` cùng tên chưa đặt (tên mới luôn thắng); core in một dòng cảnh báo deprecated lúc khởi động. Dashboard (`next.config.ts`) và SDK làm tương tự với `BOXA_*` / `NEXT_PUBLIC_BOXA_*`.
- Dữ liệu cũ: `<data>/boxa.db` được dùng nếu chưa có `boxaz.db`; `/var/lib/boxa/memory`, container `boxa-*`, file `.boxa.json` của driver local, secret hệ thống `BOXA_SYS_*`, cookie `boxa_key` / `boxa_locale`, tham số ingress `boxa_token` / cookie `boxa_t` vẫn được nhận.
- SDK: `import boxa` (Python) và `Boxa`, `BoxaError`… (TypeScript) là alias deprecated.
- Mọi thứ provider nhìn thấy (tên `mgr-*`, nhãn `managed`/`mgr-host`, User-Agent `sandbox-client/1`) vẫn trung tính, không chứa tên sản phẩm.

## 13. v1.7 — app được giám sát, URL Boxmes đánh thức box, URL token

Mục tiêu: agent deploy web app một lần rồi quên — app tự chạy lại, URL không đổi, box ngủ khi rảnh và thức khi có người truy cập.

- **App supervisor.** `PUT /v1/boxes/:id/app {repo?, ref?, install?, start, port?, ready?: {http|tcp}, restart?: always|on-failure|never, env?, workdir?, backoff_max_s?}` khai báo app; Boxmes clone repo (nếu có), chạy `install` một lần cho mỗi spec, chạy `start` (nhận `$PORT`), restart khi crash với backoff (trần mặc định 30 s), chạy lại sau wake / restore / clone và chỉ cho traffic qua gateway khi app sẵn sàng (HTTP status < 500 ở `ready.http`, mặc định TCP trên `port`). Box T1/T2 dùng supervisor trong boxd; box T3 (exec-only) dùng script `setsid` trong sandbox (`status.supervisor = boxd | script`). `GET /app` → `{spec, status: {state, ready, pid, restarts, last_exit, started_at, ready_at, message, supervisor}}`, `POST /app/restart`, `DELETE /app`, `GET /app/logs?offset=&max=` (ring buffer + file; `?follow=1` stream SSE event `log {data, offset, truncated}`). CLI `box app set|status|restart|logs [-f]|rm`, MCP `box_app_set`, `box_app_status`, `box_app_logs`.
- **Gateway URL theo box + port.** Mỗi port đã mở có `gateway_url` cố định: `<BOXMES_PUBLIC_URL>/x/<key>-<port>/`, hoặc `https://<key>-<port>.<BOXMES_GATEWAY_DOMAIN>/` khi đặt `BOXMES_GATEWAY_DOMAIN` (không còn tiền tố đường dẫn). Gateway chuyển thẳng WebSocket, SSE và body chunked (không đệm) qua link stream của box hoặc host preview của provider (chỉ HTTP/1.1).
- **Wake on request.** Request vào box đang ngủ đánh thức box, giữ request tối đa `settings.wake.hold_s` (mặc định 10 s, hoặc `BOXMES_WAKE_HOLD`), chờ app sẵn sàng rồi trả lời; hết thời gian thì trả trang "waking" (trình duyệt) hoặc 503 + `Retry-After` (`settings.wake.retry_after_s`, mặc định 5). HEAD, bot, link preview và health probe (`/healthz`, `/robots.txt`…) không đánh thức box trừ khi `settings.wake.wake_on_probes=true`. Tắt theo box: `PATCH /v1/boxes/:id {wake_on_request: false}`.
- **URL token.** `POST /v1/boxes/:id/ports/:port/tokens {ttl_s?, label?, private?}` cấp token `bxt_…` chỉ cho box + port đó (mặc định 1 ngày, 60 s … 30 ngày), trả giá trị một lần kèm `url` (`gateway_url?token=…`) và chuyển port sang `access=token`. Token gửi qua `?token=` (đổi sang cookie, 302), `Authorization: Bearer` hoặc `X-Boxmes-Token`; `?token=` của chính app (không có tiền tố `bxt_`) được giữ nguyên. `GET …/tokens` liệt kê (không có giá trị), `DELETE …/tokens/:token_id` thu hồi ngay, `PUT /v1/boxes/:id/ports/:port {access: public|token}`. CLI `box url <box> <port> --token [--ttl 1h]`, MCP `box_url_token`. Không bao giờ chia sẻ credential của provider.
  - **Lưu ý:** token chỉ bảo vệ URL Boxmes. Port ở chế độ token không còn được Boxmes trả URL preview của provider, nhưng trên provider có host preview riêng (E2B, Novita, Daytona) URL preview đó **vẫn truy cập được tại provider** với bất kỳ ai biết sandbox id (`https://<port>-<sandboxID>.e2b.app`…). Đừng dựa vào token để giữ bí mật trên các provider này; với dữ liệu nhạy cảm hãy để app tự xác thực hoặc dùng provider không có inbound HTTP (Prized, đi qua ingress của Boxmes).
- **Capability lifecycle.** `GET /v1/capabilities` → mỗi provider `{provider, group, memory_pause, wake_on_http_native, wake_via_gateway, fork, inbound_http, max_runtime, note}` (E2B / Novita / Prized theo tài liệu và đo live, sandbox khác lấy từ capability của adapter, host VPS: sleep dừng container nên app chạy lại khi wake).
- **Dashboard.** Tab **Port & app** ở trang box: URL Boxmes từng port (copy / mở), bật tắt token, cấp token (thời hạn + nhãn, hiện giá trị một lần), danh sách + thu hồi token, công tắc wake on request, badge capability của provider, trạng thái app (spec, state, restarts, ready) với nút restart và log theo dõi trực tiếp (SSE). Có dữ liệu giả lập khi `BOXMES_MOCK=1`; chuỗi đủ 4 ngôn ngữ.
- **Sửa lỗi trong đợt live.** Transport tới host preview chỉ dùng HTTP/1.1 (ALPN h2 làm hỏng WebSocket upgrade), bỏ các header CDN đầu vào trước khi chuyển tiếp, và fork gốc không còn mang theo ingress agent / tunnel của box nguồn.

Kết quả live 2026-10-27 (`scripts/live-app.sh`, repo `heroku/node-js-sample`, `node index.js` trên cổng 8000, core lộ ra Internet qua cloudflared quick tunnel làm `BOXMES_PUBLIC_URL`):

| | Prized | E2B |
|---|---|---|
| sleep → request vào URL Boxmes → 200 (wake on request) | 426 ms | 432 ms |
| kill app → supervisor restart → ready | 1.7 s | 1.6 s |
| restore snapshot → app ready | 2.0 s | 1.5 s |
| clone → app của bản clone ready | 1.7 s | 1.7 s |
| URL token: không token / Bearer / `?token=` / sau thu hồi | 401 / 200 / 302 / 401 | 401 / 200 / 302 / 401 |

Chạy: `PROVIDERS="prized e2b" PRIZED_API_KEY=… E2B_API_KEY=… scripts/live-app.sh` (cần `cloudflared`). Mỗi provider tối đa 2 sandbox cùng lúc (box + clone), watchdog xoá mọi sandbox `managed=1` sau 280 s, cuối cùng kiểm tra provider không còn sandbox nào. Test không cần mạng: `e2e/v17_test.go` (gateway, wake, token, app), `boxd/supervisor_test.go`, `sandbox/appscript_test.go`; `scripts/e2e.sh` chạy cả luồng v1.7 với core + boxd thật.

## 14. v1.8 — gateway trên domain thật (boxs.tech) + chặn URL preview của provider

Mục tiêu: URL app ổn định, đẹp, có TLS trên domain riêng, và token URL thật sự bảo vệ được app (không còn đường vòng qua URL preview của provider).

- **Gateway trên domain riêng.** `BOXMES_GATEWAY_DOMAIN=boxs.tech` + `BOXMES_PUBLIC_URL=https://gw.boxs.tech`: API/dashboard ở `gw.boxs.tech`, mỗi port của box ở `https://<key>-<port>.boxs.tech/` (key = HMAC 20 hex theo box). Universal SSL miễn phí của Cloudflare chỉ phủ wildcard một cấp nên URL dùng một nhãn `<key>-<port>`. Domain cũng đặt được trong dashboard (`settings.gateway.domain`, env thắng).
- **Subdomain dành riêng.** Core chỉ chuyển vào box nhãn đúng dạng `^[0-9a-f]{20}-[0-9]{1,5}$`; host của `BOXMES_PUBLIC_URL` và domain trần là core; danh sách dành riêng (`hark`, `mcp`, `gw`, `www`, `api`, `admin`, `app`, `mail`, `status`, `docs`… + `BOXMES_GATEWAY_RESERVED`) và mọi nhãn khác trả 404. Trước đây `gw.<domain>` bị hiểu nhầm là box. Bản ghi DNS cụ thể (vd. `hark.boxs.tech`, `mcp.boxs.tech` của tunnel khác) luôn thắng wildcard nên không bị ảnh hưởng.
- **Cloudflare Tunnel.** `deploy/cloudflare-tunnel/`: `setup.sh` (tạo tunnel remotely-managed qua API, ingress `gw.` + `*.` → core, CNAME proxied, ghi token; idempotent, không đụng tunnel/bản ghi khác), `run.sh` (cloudflared, token qua env), `up.sh` / `down.sh` (một lệnh bật/tắt core + cloudflared). Hướng dẫn chi tiết trong `deploy/cloudflare-tunnel/README.md`.
- **Đóng lỗ hổng URL preview.** `BOXMES_PROVIDER_PREVIEW=auto` (mặc định): khi gateway truy cập được từ Internet, sandbox mới của E2B và Novita được tạo private (`network.allowPublicTraffic=false`, Novita kèm `secure: true`). Host preview của provider trả 403 nếu thiếu traffic token; chỉ gateway gửi kèm `E2B-Traffic-Access-Token` lên upstream (header của client bị bỏ). Token lấy từ response create/fork, mất sau khi core khởi động lại thì lấy lại qua `POST /sandboxes/{id}/connect`. Port của sandbox private có `kind: gateway`, `url = gateway_url`, `provider_preview: private`; port token không còn caveat "preview vẫn công khai". Fork gốc (clone) giữ chế độ private. Prized không có host preview (đi qua ingress agent → core, URL cũng là `<key>-<port>.<domain>`). Daytona/adapter khác: preview vẫn công khai, port báo `provider_preview: public` và port token có caveat. `public` tắt cơ chế này.
- **API.** `GET /v1/gateway[?check=1]` → `{mode: host|path|relative, domain, domain_source, public_url, url_pattern, internet_facing, reserved, provider_preview, provider_preview_source, private_previews, providers:[{provider, preview_host, private_preview, note}], check?:{ok, status, latency_ms, error?}}`. `PortView.provider_preview`, `Host.private_traffic`, capability `private_preview`; `settings.gateway {domain, provider_preview}` (domain sai / mode sai → 400).
- **Dashboard.** Cài đặt → thẻ *Gateway domain*: kiểu URL, mẫu URL, URL công khai + trạng thái (tự kiểm tra, độ trễ), domain (khoá khi đặt bằng env), chính sách preview, badge theo provider, danh sách subdomain dành riêng. Tab Port & app hiện "preview private" thay cho cảnh báo khi port `provider_preview=private`. Đủ 4 ngôn ngữ; mock `BOXMES_MOCK=1`.

Kết quả live 2026-10-27 (`scripts/live-domain.sh`, `heroku/node-js-sample` qua app spec, cổng 8000, curl từ ngoài qua DNS-over-HTTPS 1.1.1.1, TLS Let's Encrypt `*.boxs.tech` hợp lệ; tunnel `boxaz-gw` id `5b1d9faa-acb1-4014-bda2-40903ecedb81`):

| | E2B | Novita (us-phx-1) | Prized |
|---|---|---|---|
| box up / app ready | 0.51 s / 5.6 s | 0.71 s / 3.5 s | 4.5 s / 5.2 s |
| `https://<key>-8000.boxs.tech/` → 200 lần đầu / ấm | 275 ms / 115 ms | 326 ms / 155 ms | 183 ms / 109 ms |
| sleep → request → 200 (wake on request) | 378 ms | 489 ms | 531 ms |
| URL token: không / Bearer / `?token=` / sau thu hồi | 401 / 200 / 302 / 401 | 401 / 200 / 302 / 401 | 401 / 200 / 302 / 401 |
| URL preview trực tiếp của provider (chạy / ngủ / port token) | 403 / 403 (không đánh thức) / 403 | 403 / 403 / 403 | không có |
| SSE qua domain | 5 event trải 2.0 s (không đệm) | — | — |
| clone (fork gốc) | 200 sau 1.0 s, preview của clone 403 | — | — |
| box down → URL | 404 | 404 | 404 |
| core khởi động lại → URL | 200 sau 0.54 s (traffic token lấy lại qua connect) | — | — |

Tổng cộng 6 sandbox (E2B 3, Novita 1, Prized 2), không quá 2 cùng lúc; cuối cùng E2B, Novita (cả 2 region) và Prized đều `[]`. Lần đầu Novita trả 400 "cannot create a sandbox without public access unless you enable secure envd access" → thêm `secure: true`.

Chạy lại: `ENV_FILE=…/gateway.env deploy/cloudflare-tunnel/up.sh`, rồi `ENV_FILE=…/gateway.env PROVIDERS="e2b novita prized" scripts/live-domain.sh`. Test không cần mạng: `e2e/v18_test.go` (provider giả có host preview đòi traffic token: URL theo domain, header lên upstream, header giả của client bị bỏ, host dành riêng/khác → 404, settings, chế độ public), `sandbox/TestE2BPrivateTraffic` (body create, token, lấy lại qua connect cho E2B và Novita).


## 15. v1.9 — URL dễ đọc theo tên box (không còn số trong URL)

Mục tiêu: URL app nhớ được, gõ được, không lộ key hay số port — `https://demo-app.boxs.tech/` thay cho `https://21e664405e704d2d1786-8000.boxs.tech/`.

- **Dạng URL (chọn `<tên-box>-<nhãn>`).** Port chính: `https://<tên-box>.<domain>/`. Port khác: `https://<tên-box>-<nhãn>.<domain>/` (vd. `demo-app-api.boxs.tech`, `demo-app-db.boxs.tech`). Chọn `<tên>-<nhãn>` (không phải `<nhãn>-<tên>`) để mọi URL của một box đứng cạnh nhau và bắt đầu bằng tên box. Vẫn là **một nhãn DNS** nên wildcard `*.boxs.tech` + Universal SSL miễn phí vẫn đủ. Không có domain gateway: `<BOXMES_PUBLIC_URL>/x/<tên-box>/` và `/x/<tên-box>-<nhãn>/`.
- **Port chính** = port của app spec (nếu đã mở), không thì port đầu tiên được mở.
- **Tên box.** Lấy theo thứ tự: `subdomain` khi tạo → `name` (box_ensure) → `slug` được yêu cầu → tên template; slugify về DNS-safe (`a-z0-9-`, bỏ dấu tiếng Việt: "Tiệm Phở" → `tiem-pho`, tối đa 40 ký tự để còn chỗ cho `-<nhãn>`, phải có ít nhất một chữ cái, không được trùng dạng cũ `<key>-<port>`). Duy nhất trên cả gateway (gồm cả các host `<tên>-<nhãn>` của box khác). Tên tự suy ra mà bị trùng/bị dành riêng → thêm **một từ** (không dùng số): `demo-app` → `demo-app-blue`, `gw` → `gw-blue`; bản clone/fork cũng vậy. Tên đặt tường minh mà trùng → 400 `INVALID` kèm `next` gợi ý tên trống (`box url <id> --name demo-app-blue`). Tên dành riêng (`hark`, `mcp`, `gw`, `www`, `api`, `admin`, … + `BOXMES_GATEWAY_RESERVED`) luôn bị từ chối. Box `down` thì tên được giải phóng.
- **Nhãn port.** Chữ cái đầu, `a-z0-9-`, tối đa 20 ký tự, không bao giờ là số. Mặc định theo port quen thuộc: 80/3000/4200/5000/5173/8000/8080 → `web` (port web thứ hai → `app`, `site`, `ui`), 3001/4000/8001 → `api`, 8081/9000 → `admin`, 5432 → `db`, 3306 → `mysql`, 6379 → `redis`, 27017 → `mongo`, 8888 → `jupyter`, 7860 → `gradio`, 8501 → `streamlit`, 11434 → `ollama`, 9229 → `debug`, 9090 → `metrics`…; port lạ → từ NATO (`alpha`, `bravo`, …). Đặt nhãn: `POST /ports {port, label}`, `PUT /ports/{port} {label}`, `app.label`.
- **Đổi tên.** `PATCH /v1/boxes/{id} {subdomain}`, CLI `box url <box> --name demo-app` (nhãn port: `box url <box> 8001 --as files`, hoặc `--label` khi không kèm `--token`), MCP `box_url {name, label}`, dashboard (tab Port & app: ô *Tên* + nút đổi nhãn ✎). Tên cũ ngừng trả lời ngay; URL token, chế độ token, wake-on-request, preview private không đổi.
- **Tương thích.** Địa chỉ cũ `<key>-<port>` (host và `/x/…`) vẫn chạy như alias, được trả trong `alias_url`; API/CLI/MCP/web hiện URL theo tên trước. Box tạo trước v1.9 được đặt tên khi core khởi động.
- **Lưu ý bảo mật.** URL theo tên **đoán được** (khác key HMAC cũ). App riêng tư hãy bật chế độ token (`box url <box> <port> --token`) hoặc để app tự xác thực.
- **API.** `PortView` thêm `label`, `primary`, `alias_url` (`url`/`gateway_url` theo tên); `PortsResult` thêm `name`, `primary_port`; `Box` thêm `subdomain`, `port_labels`; `GET /v1/gateway` thêm `label_pattern`, `alias_pattern` (`url_pattern` = `https://<name>.<domain>/`). Lỗi mới có bản dịch vi/zh/ja.

Kết quả live 2026-10-27 (`scripts/live-names.sh`, E2B, `heroku/node-js-sample` cổng 8000, curl từ ngoài qua DoH 1.1.1.1, tunnel `boxaz-gw`): box up 0.42 s, app ready 6.2 s; `https://demo-app.boxs.tech/` → 200 lần đầu 290 ms / ấm 143 ms (TLS hợp lệ); alias `https://<key>-8000.boxs.tech/` → 200; port thứ hai `8001` nhãn `files` → `https://demo-app-files.boxs.tech/` → 200; sleep → request → 200 trong 577 ms; box down → 404. 1 sandbox, cuối cùng E2B `[]`.

Test không cần mạng: `e2e/v19_test.go` (tên, nhãn, trùng → hậu tố từ, tên tường minh trùng/dành riêng/sai → 400 + `next`, đổi tên, tên chiếm host nhãn của box khác, giải phóng khi down, alias), `model/names_test.go` (slugify tiếng Việt, luật tên/nhãn); `scripts/e2e.sh` (URL `/x/e2e-app/`, `box url --name`, alias, tên dành riêng); web `scripts/smoke.sh` (mock).


## 16. v1.10 — truy cập box: terminal bền, forward port, SSH (ticket một lần)

Mục tiêu: con người vào được box ngoài HTTP — terminal trên dashboard, nối Postgres/Redis trong box về `localhost`, `ssh` / VS Code Remote-SSH — mà **API key không bao giờ nằm trong URL**, và terminal không mất khi rớt mạng.

- **Ticket một lần.** `POST /v1/boxes/{id}/tickets {purpose: terminal|tcp|ssh, port?, session_id?, ttl_s?, allow?}` → `bxa_<box>_<40 hex>`; đổi được **một lần**, trong **60 giây** (`ttl_s` 10…86400), gắn với một box + một mục đích (+ port với `tcp`, + phiên với `terminal` nếu truyền `session_id`). Core chỉ lưu tiền tố + hash; giá trị trả về đúng một lần (`Cache-Control: no-store`). Kết nối đã mở bị ràng buộc với ticket: `DELETE /v1/boxes/{id}/tickets/{tid}` (hoặc `all`) ngắt ngay các phiên đó. `GET /v1/boxes/{id}/tickets` liệt kê (không có giá trị, có `live`).
- **WebSocket chỉ nhận ticket hoặc header.** `/v1/boxes/{id}/{terminal,tcp,ssh}` và `wss://<tên>.<domain>/.boxmes/{terminal,tcp,ssh}` nhận `?ticket=bxa_…` hoặc `Authorization: Bearer <ticket|API key>`. `?token=<API key>` và cookie dashboard bị từ chối (401 "API keys are not accepted in URLs").
- **Origin allowlist.** Trình duyệt phải đến từ origin được phép: `BOXMES_DASHBOARD_URL` (origin của web dashboard), `BOXMES_PUBLIC_URL`, `BOXMES_ACCESS_ORIGINS` (phẩy), CORS origin tường minh. Client không gửi `Origin` (CLI) luôn được; origin loopback được khi core cũng chạy trên loopback (dev). Sai → 403 `POLICY_DENIED` trước khi upgrade.
- **Terminal bền.** `wss://<core>/v1/boxes/{id}/terminal?ticket=…&proto=2&mode=control|view[&session=<id>][&cols&rows]`. Phiên (`term_…`) sống qua lúc rớt mạng trong `BOXMES_TERMINAL_DETACH_TTL` (mặc định 10 phút), gắn lại sẽ phát lại tối đa `BOXMES_TERMINAL_BUFFER` (256 KiB) output cuối; một người điều khiển (input + resize), nhiều người xem; mở terminal đánh thức box đang ngủ và giữ box thức; box ngủ thì phiên đóng. `proto=2`: output là frame nhị phân, input gửi nhị phân; frame text là JSON điều khiển — server gửi `session {id, created, control, replay, cols, rows, viewers, detach_ttl_s}`, `viewers {n, control}`, `control {control:false}` (bị người khác lấy quyền), `exit {code?, reason?}`, `ping`; client gửi `resize {cols, rows}`, `control {control}`, `ping`. Không có `proto=2` thì giữ giao thức text cũ. `GET /v1/boxes/{id}/terminals` → `{items:[{id, name, cols, rows, viewers, controlled, created_at, last_io, detached_at?, expires_at?, exited?, exit_code?, buffered_bytes}], detach_ttl_s}`; `DELETE /v1/boxes/{id}/terminals/{sid|all}`.
- **Forward TCP.** `box forward <box> <port-trong-box> [port-local] [--bind 127.0.0.1]`: mỗi kết nối local lấy một ticket `tcp` rồi mở `wss://<tên>.<domain>/.boxmes/tcp?port=N` (frame nhị phân = byte TCP, ping 25 s, tự thử lại). Port được phép = port đã mở + SSH nội bộ + danh sách forward của box: `POST /v1/boxes/{id}/forward-ports {port}`, thay cả danh sách bằng `PATCH /v1/boxes/{id} {forward_ports:[…]}` (tối đa 32); `box forward` tự thêm (`allow=true`).
- **SSH không cần sshd trong box.** Gateway SSH nằm trong core (`x/crypto/ssh` qua WebSocket, tuỳ chọn listener trực tiếp `BOXMES_SSH_ADDR`): shell, exec, pty, env, window-change, signal, `ssh -L` (VS Code / Cursor Remote-SSH), sftp khi box có `sftp-server`; không có `-R` / agent / X11. `box ssh <box> [-- lệnh]` (OpenSSH qua `ProxyCommand box ssh-proxy %h`, không có `ssh` thì dùng client dựng sẵn với `-L` / `-N`), `box ssh-config [--write]` (khối `Host` cho `~/.ssh/config`, host key alias `boxmes-ssh`, `~/.boxmes/known_hosts`), `box ssh-key add <file.pub> | ls | rm <id>` (`GET/POST/DELETE /v1/ssh/keys`), `GET /v1/ssh` (known_hosts, fingerprint, direct). SSH trực tiếp: `ssh -p 2222 $(box ticket <box> ssh)@<host>` (ticket làm username) hoặc key đã đăng ký.
- **Tóm tắt theo box.** `GET /v1/boxes/{id}/access` → `{box_id, name, host, link: boxd|agent|agent-on-demand|none, live, tcp {url, core_url, allowed_ports}, terminal {url, core_url, detach_ttl_s, sessions}, ssh {host, command, config, known_hosts, host_key_fingerprint, direct?, features}, commands {forward, ssh, ssh_exec, ssh_config, ssh_proxy, ssh_direct?}, notes?}`. `box access <box>` in ra như vậy; `box ticket`, `box terminals <box> [--kill <sid>|all]`.
- **MCP / SDK.** 30 tool: thêm `box_ticket`, `box_forward`, `box_ssh_info`, `box_terminal_sessions`. SDK Python (sync/async) + TypeScript: `access()`, `ticket()`, `tickets()`, `revoke_ticket()`, `allow_forward_port()`, `terminals()`, `kill_terminal()`, `ssh_info()`, SSH keys. `llms.txt` có mục "Box access" (4 ngôn ngữ), A2A card `x-boxmes.access` + `access_detail` theo `Accept-Language`, MCP `instructions` có cả 4 ngôn ngữ.
- **Dashboard.** Tab **Terminal**: lấy ticket qua proxy Next (`POST /api/boxmes/boxes/{id}/tickets`, API key chỉ ở server) rồi mở WebSocket `?ticket=…&proto=2`; chọn phiên (liệt kê, gắn lại có replay, phiên mới, đóng phiên), chế độ Điều khiển / Chỉ xem, tự kết nối lại bằng ticket mới (backoff 1→10 s, gắn lại đúng phiên), thông báo đánh thức box đang ngủ; "Chiếm quyền" vẫn là tạm dừng exec của agent. Tab **Truy cập**: lệnh copy được (`box forward <tên> <port>`, `box ssh <tên>`, `ssh -L`, OpenSSH, SSH trực tiếp), khối ssh-config + host key, quản lý port forward, danh sách ticket + **thu hồi tất cả**. Cài đặt → **SSH keys**. Mock `BOXMES_MOCK=1` có đủ route mới (WebSocket không đi qua proxy mock nên shell được mô phỏng, có ghi chú); 4 ngôn ngữ.
- **Cấu hình khi deploy dashboard.** Đặt `BOXMES_DASHBOARD_URL=https://<domain-dashboard>` ở core (compose đã có biến), và để `BOXMES_PUBLIC_URL` là URL core mà trình duyệt tới được (hoặc `NEXT_PUBLIC_BOXMES_WS` ở web) — terminal mở WebSocket thẳng tới core vì route Next không proxy được WebSocket.

**Bảo mật.**
- API key không còn xuất hiện trong URL (log proxy, lịch sử trình duyệt, header `Referer`); ticket rò rỉ chỉ dùng được một lần, trong 60 giây, cho một box + một mục đích.
- Ticket được hash khi lưu, có thể thu hồi; thu hồi ngắt phiên đang mở. Kết nối bằng API key (header) không bị thu hồi theo ticket — thu hồi key để cắt.
- Origin allowlist chặn trang lạ mở WebSocket bằng ticket đánh cắp trong trình duyệt nạn nhân; cookie dashboard không còn được nhận trên WebSocket (không còn rủi ro cross-site WebSocket hijacking).
- Forward chỉ tới port trong allowlist của box; SSH không có `-R`, agent hay X11 forwarding. Đối chiếu fingerprint host key (`GET /v1/ssh`, `box ssh-config` tự ghi `~/.boxmes/known_hosts`) trước khi tin lần đầu.
- Box đang bị người chiếm quyền (takeover): key không phải admin không lấy được ticket.

Kết quả live 2026-10-27 (`scripts/live-access.sh`, E2B / Prized, qua `boxs.tech`):

| | E2B | Prized |
|---|---|---|
| terminal: ticket → output đầu tiên | 1.83 s | 0.81 s |
| terminal: gắn lại phiên (replay) | 278 ms | 261 ms |
| `box forward` → `curl` qua localhost (http.server :9000) | 318 ms | 225 ms |
| `box ssh <box> -- uname -a` | 608 ms | 522 ms |
| `ssh -L` forward | 683 ms | 612 ms |

Chạy lại: `ENV_FILE=…/gateway.env PROVIDERS="e2b prized" scripts/live-access.sh`. Test không cần mạng: `e2e/v110_test.go` (ticket bắt buộc / dùng lại / hết hạn / sai mục đích, origin, `?token=` bị từ chối, terminal gắn lại + replay + viewer/controller, forward echo, ssh exec + mã thoát + `-L`), `scripts/e2e.sh` (bước v1.10, OpenSSH nếu có), web `scripts/smoke.sh` (mock: ticket, terminals, access, forward-ports, SSH keys, chuỗi 4 ngôn ngữ, bundle).

## 17. v1.11 — truy cập P1: SFTP, chứng chỉ SSH, trình duyệt (CDP), desktop (VNC), link chia sẻ

Mục tiêu: ngoài terminal / forward / SSH của v1.10, con người và agent **chép file**, **SSH không cần API key**, **điều khiển Chromium trong box** (Playwright, puppeteer, browser-use) và **xem / điều khiển màn hình** của box — vẫn không API key nào trong URL, mọi thứ đi qua WSS của gateway (không mở port 22 / 9222 / 5900).

**Lệnh.**

| Việc | Lệnh |
|---|---|
| Chép file (luôn chạy được) | `box sftp <box> put ./a.txt /tmp/a.txt` · `get /tmp/a.txt ./a.txt` · `ls [dir]` · `rm <path>` · `mkdir <dir>` |
| SFTP / scp của OpenSSH | `sftp -o ProxyCommand='box ssh-proxy %h' -o HostKeyAlias=boxmes-ssh boxmes@<tên>.<domain>` · `scp -o ProxyCommand='box ssh-proxy %h' -o HostKeyAlias=boxmes-ssh ./a.txt boxmes@<tên>.<domain>:/tmp/` |
| Chứng chỉ SSH ngắn hạn | `box ssh-cert <box> [--key ~/.ssh/id_ed25519.pub] [--ttl 12h] [--out file] [--json]` |
| ssh-config dùng chứng chỉ (VS Code / Cursor) | `box ssh-config --cert --ttl 12h --write [box…]` |
| SSH bằng chứng chỉ, không API key | `ssh -o CertificateFile=~/.ssh/id_ed25519-cert.pub -o ProxyCommand='box ssh-proxy --anon %h' -o HostKeyAlias=boxmes-ssh <tên>@<tên>.<domain>` |
| Trình duyệt (CDP) | `box browser <box> [--ttl 1h] [--json]` · `--status` · `--stop` |
| Desktop (VNC) | `box desktop <box>` (mở trang noVNC) · `--share [--ttl 1h] [--interactive]` · `--shares` · `--revoke-shares` · `--status` · `--stop` |

**URL và API.**
- **SFTP.** Subsystem `sftp` trên gateway SSH của core: box có `sftp-server` thì dùng nó; không có (`BOXMES_SFTP=core` ép luôn) thì core tự phục vụ SFTP (`pkg/sftp` request server) bằng các lệnh shell của box — nên chạy được cả trên sandbox chỉ có exec. `box sftp` dùng client Go dựng sẵn, không cần `sftp` cài trên máy.
- **Chứng chỉ SSH.** `POST /v1/ssh/certs {box, public_key, ttl_s? (60…43200, mặc định 3600)}` → `{id, box_id, certificate, serial, principals: [box id, tên, slug], valid_after, valid_before, fingerprint, host, user, proxy_command: "box ssh-proxy --anon %h", known_hosts, command, direct_command?, config, user_ca}`. Core giữ một SSH user CA ed25519 (sealed trong DB, `GET /v1/ssh` trả `user_ca`, `cert_max_ttl_s`). Chứng chỉ được nhận trên WebSocket `…/.boxmes/ssh` **không ticket** (`box ssh-proxy --anon`) và trên listener trực tiếp `BOXMES_SSH_ADDR`; mỗi chứng chỉ là một bản ghi ticket `ssh_cert` → `DELETE /v1/boxes/{id}/tickets/{id}` (hoặc `all`) thu hồi và ngắt phiên đang mở.
- **Trình duyệt.** `POST /v1/boxes/{id}/browser {ttl_s? (mặc định 3600, ≤ 86400), headless?}` → `{running, headless, source: found|installed|existing, binary, version, started, start_ms, clients, idle_stop_s, port: 9222, cdp_url, http_url, core_url, ticket_id, expires_at, live_view?}`. `cdp_url = wss://<tên>.<domain>/.boxmes/cdp?ticket=…` (ticket `cdp` **dùng lại được** tới `expires_at`), `http_url` cho `connectOverCDP("https://…")` (core viết lại `/json/version` để `webSocketDebuggerUrl` trỏ về gateway). Không có domain gateway: `…/v1/boxes/{id}/cdp?ticket=…`. Core tìm Chromium / Chrome / Playwright có sẵn hoặc cài (apt trên Debian, `npx playwright`, Chrome for Testing x86_64; `BOXMES_BROWSER_INSTALL=off` tắt), chạy trên `127.0.0.1:9222` với profile bền `~/.local/share/bx-browser`; headless trừ khi desktop đang chạy (khi đó hiện trên desktop). Box không có user namespace → `--no-sandbox`; RAM < 1,5 GB → cờ tiết kiệm bộ nhớ (< 900 MB thêm `--js-flags=--jitless --no-zygote`); không root / không sudo → tải thư viện Chromium bằng `apt-get download` + `dpkg-deb -x` vào thư mục người dùng (ưu tiên headless shell). `GET` chỉ báo trạng thái (không đánh thức box), `DELETE` tắt; tự tắt sau `BOXMES_BROWSER_IDLE` (10 phút) không có client.
- **Desktop.** `POST /v1/boxes/{id}/desktop {view_only?, width?, height?, ttl_s? (mặc định 60)}` → `{running, display, width, height, vnc_server, wm, started, start_ms, viewers, shares, idle_stop_s, port: 5900, browser_on_desktop, vnc_url, viewer_url, core_url, ticket_id, view_only, expires_at}`. Core cài Xvfb + x11vnc + openbox khi thiếu (apt/apk/dnf, cần root hoặc sudo), VNC chỉ nghe `127.0.0.1:5900`. `viewer_url = https://<tên>.<domain>/.boxmes/desktop?ticket=…[&view_only=1]` là trang noVNC vendored do core phục vụ (`/.boxmes/novnc/…`, CSP chặt, `frame-ancestors` = origin dashboard), `vnc_url = wss://…/.boxmes/vnc?ticket=…` (RFB qua frame nhị phân). Ticket `vnc` dùng **một lần** trong 60 giây. `view_only`: core lọc bỏ phím / chuột / clipboard của người xem ngay trong luồng RFB (không tin client). Tự tắt sau `BOXMES_DESKTOP_IDLE` (15 phút) không người xem.
- **Link chia sẻ.** `POST /v1/boxes/{id}/desktop/shares {ttl_s (60…86400, mặc định 3600), view_only (mặc định true)}` → `{id: "shr_…", url: "https://<tên>.<domain>/.boxmes/desktop?share=bxs_…", prefix, view_only, expires_at, …}` (URL chỉ trả một lần). Dùng lại được tới hạn, nhúng iframe ở bất kỳ đâu (`frame-ancestors *`). `GET …/desktop/shares` → `{items: [{id, prefix, view_only, expires_at, created_at, revoked_at?, viewers, uses}]}`; `DELETE …/desktop/shares/{id|all}` → `{revoked, viewers_closed}`: người đang xem bị ngắt ngay, link trả **410**.
- **Tóm tắt.** `GET /v1/boxes/{id}/access` thêm `cdp {url, core_url, start, running, clients}`, `desktop {url, core_url, page, start, running, clients}` và lệnh `ssh_cert`, `sftp`, `scp`, `browser`, `desktop`, `desktop_share`.
- **MCP / SDK.** 32 tool: thêm `box_browser` (start / status / stop, trả `cdp_url`) và `box_desktop` (start / share / shares / revoke / stop); `box_ssh_info` ký chứng chỉ khi có `public_key`. SDK Python (sync/async) + TypeScript: `ssh_cert`, `browser`, `cdp_url`, `connect_playwright`, `browser_status`, `stop_browser`, `desktop`, `desktop_status`, `stop_desktop`, `share_desktop`, `desktop_shares`, `revoke_desktop_shares` (TS camelCase). `llms.txt` có mục "Box access P1" (vi/en/zh/ja), A2A `x-boxmes.access` + `access_detail`.
- **Dashboard.** Tab **Màn hình**: lấy ticket viewer mới qua proxy Next (`POST /api/boxmes/boxes/{id}/desktop`, API key chỉ ở server) rồi nhúng trang noVNC của core bằng iframe; bật / tắt desktop, chế độ **Điều khiển / Chỉ xem**, kết nối lại (ticket mới), toàn màn hình, mở tab riêng; thẻ **Link chia sẻ** (tạo với TTL 15 phút / 1 / 4 / 24 giờ, chỉ xem hoặc cho điều khiển, copy URL một lần, danh sách, thu hồi từng link / tất cả). Tab **Trình duyệt**: trạng thái, bật / lấy URL CDP (TTL, luôn headless), copy URL ws / http / core, snippet Playwright (Node / Python), puppeteer, SDK, curl, CLI; tắt. Tab **Truy cập** thêm thẻ **Chứng chỉ SSH ngắn hạn** (dán key hoặc chọn key đã lưu, 1 / 4 / 12 giờ) và **SFTP / scp**. Mock `BOXMES_MOCK=1` có đủ route mới (không có VNC / CDP thật: màn hình mô phỏng + ghi chú); 4 ngôn ngữ. Iframe cần `BOXMES_DASHBOARD_URL` đúng origin dashboard để `frame-ancestors` cho phép.

**Bảo mật.**
- Không API key trong URL: CDP / VNC / trang desktop chỉ nhận ticket (`cdp` dùng lại tới hạn, `vnc` một lần 60 s) hoặc header; link chia sẻ là token `bxs_` riêng, chỉ lưu tiền tố + hash, thu hồi được, mặc định chỉ xem.
- Origin của control plane được siết: domain gateway trần không phải core, `Set-Cookie` có `Domain` từ box bị bỏ, origin là host của box không bao giờ mở được socket truy cập (một app trong box không thể dùng trình duyệt người xem để mở terminal / CDP của box khác).
- Chặn metadata cloud: egress của box chặn `169.254.169.254` (và metadata GCP / Azure / Alibaba…) theo mặc định (`BOXMES_EGRESS_ALLOW_METADATA=1` để mở); Chromium chạy với `--host-resolver-rules` map các host metadata về NOTFOUND và core viết lại `Page.navigate` / `Target.createTarget` tới địa chỉ metadata.
- Chứng chỉ SSH: ≤ 12 giờ, principals chỉ là box đó, extension chỉ `permit-pty` + `permit-port-forwarding`, thu hồi như ticket; private key của CA được lưu dạng sealed trong DB.
- View-only được thực thi ở core (lọc message RFB client → server), không phụ thuộc noVNC.

**Kết quả live** (2026-10-27/28, `scripts/live-access-p1.sh`, qua `boxs.tech` + Cloudflare Tunnel):

| | E2B | Prized |
|---|---|---|
| `box sftp put` / `get` 1 MB | 2.9 s / 0.84 s | 2.7 s / 0.99 s |
| OpenSSH `sftp` / `scp` | ~0.9 s | ~0.9 s |
| SSH bằng chứng chỉ (`--anon`, không API key) | 335 ms | 320 ms |
| Trình duyệt: lần đầu (gồm cài) / warm | 17.4 s / 215–464 ms | chưa chạy (thiếu thư viện, không root) |
| CDP connect / `Browser.getVersion` | 222 ms / 35 ms | — |
| Desktop: lần đầu / warm | 6.6 s / 324 ms | không khả thi (cần root để cài Xvfb) |
| VNC handshake / framebuffer update đầu | 316–452 ms / 83–101 ms | — |
| Thu hồi link chia sẻ → 410 | 470 ms | — |

Retest 2026-10-28 (bản sửa): E2B 512 MB với cờ tiết kiệm bộ nhớ — Chromium 156 cài trong 18.4 s, `Browser.getVersion` 59 ms, navigate example.com → title "Example Domain" 408 ms, metadata bị chặn (`ERR_NAME_NOT_RESOLVED`), warm 256 ms. Prized (Ubuntu 24.04, không root / sudo, image không có apt lists): tải `.deb` thư viện vào chỗ của user giờ chạy được (index apt riêng, không cần root) nhưng Chromium vẫn thiếu thư viện → trình duyệt **chưa chạy được trên Prized**; desktop cũng không (Xvfb / x11vnc cần root để cài). Cách tiếp theo: tải đệ quy dependency (`apt-cache depends --recurse`) hoặc dùng image có sẵn chromium / xvfb.

Chạy lại: `ENV_FILE=…/gateway.env PROVIDERS="e2b prized" scripts/live-access-p1.sh`. Test không cần mạng: `internal/e2e/v111_test.go` (sftp qua core, cert trên WS + listener trực tiếp + thu hồi, CDP `/json` rewrite + `Browser.getVersion` + viết lại metadata + thu hồi, RFB view-only + shared flag, share link 200 → 410 + ngắt viewer), `scripts/e2e.sh` (bước v1.11, `scripts/accessprobe.py`), web `scripts/smoke.sh` (mock: browser, desktop, shares, ssh certs, access, chuỗi 4 ngôn ngữ, bundle).

## 18. v1.12 — provider Render (chỉ dial-in)

Render không có API exec/file cho service, nên **mỗi box là một web service Render** chạy image có sẵn (mặc định `docker.io/library/buildpack-deps:bookworm-scm`: bash, curl, git, ssh client). Lệnh khởi động của service tải boxd từ core (`<BOXMES_PUBLIC_URL>/dl/boxd-linux-<arch>`, cần `BOXMES_DIST_DIR`) rồi chạy `boxd --dial` ở foreground. Mọi thứ trong box (exec, file, terminal, forward TCP, SSH, snapshot tarball) đều đi qua boxd như host T2.

**Vì sao T2 "chỉ dial".** Không có API exec nên không làm được shim T3; boxd tự gọi ra core như mọi host. Hệ quả: core **bắt buộc** có `BOXMES_PUBLIC_URL` truy cập được từ Internet. Thiếu nó, provider hiện `blocked: needs BOXMES_PUBLIC_URL` và `/recommend` không chọn Render. `sandbox_mode=shim` bị bỏ qua (`mode` luôn là `dial`).

**Cách chạy trong service.**
- Biến môi trường gửi lên Render (tên trung tính): `MGR_BOOT` (lệnh bootstrap, chứa token bootstrap một host), `BOXD_LISTEN_PORT=${PORT}`, `BOXD_HEALTH_PATH=/.well-known/mgr-health`, `BOXD_PREVIEW_PORT=8000`, và với gói free `BOXD_KEEPALIVE_URL=${RENDER_EXTERNAL_URL}/.well-known/mgr-health`. Docker command: `/bin/sh -c eval "$MGR_BOOT"` (theo tài liệu Render, phần sau `-c` là một đối số; **chưa kiểm chứng live**). Tên service `mgr-<host>`, User-Agent `sandbox-client/1`; không có chữ Boxa/Boxmes.
- boxd giữ cổng `$PORT` (Render chỉ coi deploy là live khi có cổng mở): trả `ok` ở health path, các request khác (cả WebSocket) chuyển tới cổng 8000 trong box. Vì vậy `https://<service>.onrender.com/` là URL preview công khai của cổng 8000 (`kind: provider-preview`, `provider_preview: public` — ai biết URL cũng vào được, token Boxmes chỉ bảo vệ URL gateway). Cổng khác đi qua gateway Boxmes. Tắt hẳn bằng trường credential `preview_port=0`.
- Gói free tự ngủ sau 15 phút không có traffic **vào**; WebSocket gọi ra của boxd không tính. boxd gọi URL công khai của chính nó mỗi 5 phút (`keep_awake=1` mặc định) để service không bị spin down khi box còn sống. Việc này tiêu giờ free (750 giờ/tháng mỗi workspace, ~1 box chạy 24/7).
- Render có thể khởi động lại instance với filesystem mới (spin down, bảo trì, gói free "có thể restart bất kỳ lúc nào"). Token bootstrap của host Render vẫn hợp lệ cho đúng host đó (`ephemeral_restart`), nên boxd vào lại được; box mất file sẽ bị đánh `failed` ("box missing on host after reconnect"). Gói trả phí có thể gắn disk (`disk_gb`, $0.25/GB-tháng, mount ở `/srv/w`) để giữ file qua restart.

**Capability.** `pause/snapshot/fork/files: false`, `ports: true`, isolation `container` (bị loại khi `untrusted=true`). Sleep = boxd dừng tiến trình của box, service vẫn chạy (gói trả phí vẫn tính tiền); box `persistent` vẫn được chọn vì service không giới hạn thời gian sống. Snapshot là tarball boxd (lên S3/R2 nếu có object storage). Không có fork/clone gốc. Log, custom domain, one-off job, SSH của Render chưa dùng (SSH/job cần gói trả phí; terminal/SSH của Boxmes đã đi qua boxd).

**Giá** (render.com/pricing, tính theo giây, giá tháng ÷ 730):

| SKU | CPU / RAM | Giá |
|---|---|---|
| `free` | 0.1 / 512 MB | $0 — 750 giờ/tháng/workspace, spin down sau 15 phút, khởi động lạnh ~1 phút, mất file khi spin down |
| `0.5c-512mb` | 0.5 / 512 MB | $7/tháng ≈ $0.0096/giờ |
| `1c-2g` | 1 / 2 GB | $25/tháng ≈ $0.0342/giờ |
| `2c-4g` | 2 / 4 GB | $85/tháng ≈ $0.1164/giờ |
| `2c-8g`, `4c-8g`, `4c-16g`, `8c-16g`, `8c-32g` | | $135 / $175 / $225 / $300 / $450 mỗi tháng |

Vùng: oregon (mặc định), ohio, virginia, frankfurt, singapore. Kích thước ổ tạm (ephemeral) Render không công bố; catalog giả định 20 GB (ước tính). Create → box dùng được: kéo image + deploy, ước tính 1–3 phút (chưa đo live).

**Kết nối.** `RENDER_API_KEY` (Account settings → API keys), tuỳ chọn `RENDER_OWNER_ID` (mặc định workspace đầu tiên của key, lấy qua `GET /owners`), `RENDER_AGENT_IMAGE` (image công khai có `/bin/sh` + curl/wget), `RENDER_DISK_GB`. Credential JSON thêm `preview_port`, `keep_awake`. Gói trả phí cần thẻ trong workspace (API trả 402 → gợi ý thêm phương thức thanh toán); gói free theo tài liệu không cần thẻ.

**Kiểm thử.** `sandbox/render_test.go` (httptest API Render: owners, tạo service với body đầy đủ, trạng thái deploy, suspend/resume, list chỉ lấy `mgr-*`, xoá, 402; lệnh khởi động chạy thật bằng `/bin/sh -c eval "$MGR_BOOT"` với boxd giả), `boxd/portholder_test.go` (health, 502 khi chưa có app, forward, keepalive), `e2e/render_test.go` (driver Render thật + API giả chạy boxd trong tiến trình: box up, exec, URL onrender.com, restart filesystem mới → vào lại bằng cùng token và box bị `failed`, box down xoá service, không lộ tên sản phẩm), `scripts/e2e.sh` mục render (dial-only, blocked khi thiếu `BOXMES_PUBLIC_URL`, giá gói, kiểm tra key qua `GET /owners`). Chưa chạy live (chưa có API key).


## 19. Hosting core + web trên Render (gói free)

Core (`mgr-gw`) và dashboard (`mgr-web`) chạy trên Render, workspace "Caca's workspace", vùng **singapore**, gói **free** ($0). Tên thấy được phía Render đều trung tính (`mgr-*`).

| Service | Nguồn | URL |
|---|---|---|
| `mgr-gw` (core) | Docker, context `core/`, `core/deploy/render/Dockerfile`, health `/v1/health` | https://mgr-gw.onrender.com · qua tunnel: https://gw.boxs.tech, `https://<box>.boxs.tech` |
| `mgr-web` (Next.js) | Docker, context `web/`, `web/Dockerfile`, health `/` | https://mgr-web-x2v1.onrender.com |

**Core.** `start.sh` tạo thư mục dữ liệu (`BOXMES_DATA_DIR`), chạy `cloudflared tunnel run` (tự khởi động lại) khi có `TUNNEL_TOKEN`, rồi chạy core bằng user `app` (core không thấy `TUNNEL_TOKEN`). Named tunnel `boxaz-gw` trỏ `gw.boxs.tech` và `*.boxs.tech` về `http://localhost:8091`; TLS wildcard vẫn ở Cloudflare. Chỉ một nơi được chạy connector của tunnel này: khi core chạy trên Render thì gateway trong workspace phải tắt.

Biến môi trường chính (giá trị bí mật chỉ đặt trong Render, không commit): `BOXMES_PUBLIC_URL=https://gw.boxs.tech`, `BOXMES_GATEWAY_DOMAIN`, `BOXMES_DATA_DIR=/tmp/data`, `BOXMES_ADMIN_KEY`, `BOXMES_MASTER_KEY`, `BOXMES_DASHBOARD_URL` và `BOXMES_ACCESS_ORIGINS` = URL của `mgr-web` (cho terminal/SSH WebSocket), `TUNNEL_TOKEN`, `KEEPALIVE_S=600`, và key thật của provider (`E2B_API_KEY`, `NOVITA_API_KEY`, `PRIZED_API_KEY`, …).

**Web.** `BOXMES_API` và `NEXT_PUBLIC_BOXMES_API` = `https://gw.boxs.tech/v1` (Render truyền biến môi trường thành build arg của Docker nên `NEXT_PUBLIC_*` được nhúng lúc build), `BOXMES_MOCK=0`. `pnpm-workspace.yaml` liệt kê rõ `allowBuilds` (cả các gói bị từ chối) vì pnpm 11+ báo `ERR_PNPM_IGNORED_BUILDS` khi `pnpm install --frozen-lockfile`.

**Giới hạn của gói free.**
- **Không có ổ đĩa.** Dữ liệu nằm ở `/tmp/data` (SQLite, agent, key, box, secret, sổ chi phí). **Mỗi lần deploy hoặc restart (kể cả spin down, Render bảo trì) là mất hết trạng thái**: chỉ còn admin key và master key vì chúng nằm trong biến môi trường. Box đang chạy ở provider sẽ không còn được core quản lý (phải xoá tay ở provider) và key agent phải tạo lại.
- Spin down sau 15 phút không có request **vào** service; traffic qua tunnel không tính. `start.sh` tự gọi `$RENDER_EXTERNAL_URL/v1/health` mỗi `KEEPALIVE_S` giây (600 = 10 phút; `0` để tắt). Gói free có 750 giờ/tháng cho mỗi workspace, chia cho mọi service free (2 service chạy liên tục ≈ 1460 giờ, nên `mgr-web` sẽ ngủ khi không dùng, khởi động lạnh ~1 phút).
- 512 MB RAM, 0.1 CPU.

**Nâng cấp lên trạng thái bền.** Thêm thẻ ở dashboard.render.com/billing, chuyển `mgr-gw` sang gói `starter` (hoặc lớn hơn), gắn disk (vd `mgr-data`, mount `/data`, 1 GB), đặt `BOXMES_DATA_DIR=/data` và `KEEPALIVE_S=0`, rồi deploy lại. `start.sh` tự `chown` disk cho user `app`.

**Thời gian đo (2026-11-19).** `mgr-gw`: tạo service → live 146 s (build Docker lần đầu), `/v1/health` 200 trong 0.25 s; deploy lại sau khi thêm `TUNNEL_TOKEN` → live 31 s, `https://gw.boxs.tech/v1/health` 200 trong 0.62 s (tunnel healthy, 4 kết nối sin*). `mgr-web`: build + deploy → live 159 s, `/login` 200 0.29 s, đăng nhập bằng admin key và `/api/boxmes/{health,overview,boxes,providers}` qua `gw.boxs.tech` đều 200.

## 20. v2 tenancy — tài khoản, phiên đăng nhập, mã mời, danh sách chờ

Lớp store (bảng `users`, `workspaces`, `memberships`, `sessions`, `invite_codes`, `waitlist`, `password_tokens`; cột `workspace_id` trên agents/boxes/api_keys/secrets, dữ liệu cũ dồn vào workspace `ws_default`) đã có từ commit trước. Bước này thêm lớp xác thực:

- **Đăng ký** `POST /v1/auth/signup {email, password, name?, invite_code?, workspace?}`. Tài khoản **đầu tiên** không cần mã, thành quản trị nền tảng (`platform_admin`) và làm owner `ws_default`. Người sau được một workspace riêng (5 box, TTL ≤ 12 h) với vai trò owner.
  - `BOXMES_SIGNUP_MODE=invite` (mặc định): cần mã mời; `open`: ai cũng đăng ký được; `closed`: chỉ người đầu tiên, còn lại `POLICY_DENIED` + `next: POST /v1/waitlist`.
  - Mã mời dùng nguyên tử (`uses < max_uses`, chưa hết hạn, mỗi user một lần); email được xoá khỏi danh sách chờ khi đăng ký.
- **Đăng nhập** `POST /v1/auth/login` → token phiên `bxs_…` (hash SHA-256 trong DB, mặc định 30 ngày, `BOXMES_SESSION_TTL`). Mật khẩu bcrypt, 8–72 byte; sai 10 lần / 15 phút cho một email → `RATE_LIMITED`. Token dùng như API key: `Authorization: Bearer`, `?token=` hoặc cookie `boxmes_key` của dashboard.
- `POST /v1/auth/logout[?all=1]`, `GET|PATCH /v1/auth/me`, `POST /v1/auth/password` (đổi mật khẩu, đăng xuất các phiên khác), `POST /v1/auth/workspace {workspace_id}` (đổi workspace hiện tại), `GET /v1/workspaces`.
- **Email**: `POST /v1/auth/verify-email {token}`, `POST /v1/auth/verify-email/resend`, `POST /v1/auth/password/forgot {email}` (luôn 202), `POST /v1/auth/password/reset {token, password}` (đăng xuất mọi phiên, coi email là đã xác thực). Link dùng `BOXMES_DASHBOARD_URL` (hoặc `BOXMES_PUBLIC_URL`): `/verify-email?token=`, `/reset-password?token=`, `/signup?invite=`. Gửi qua SMTP trong `settings.notify`; chưa cấu hình SMTP thì nội dung thư được ghi vào log để người vận hành tự copy link.
- **Danh sách chờ** `POST /v1/waitlist {email, note?}` → vị trí.
- **Admin nền tảng** (admin key hoặc phiên của `platform_admin`): `GET /v1/admin/users` (kèm workspace + vai trò — thay cho dạng v1 `{admin_keys, note}`), `PATCH|DELETE /v1/admin/users/{id}` (không bỏ được admin cuối cùng), `GET|POST /v1/admin/invites`, `DELETE /v1/admin/invites/{id|code}`, `GET /v1/admin/waitlist`, `POST /v1/admin/waitlist/invite {emails[] | count, expires_in_hours?}` (gửi mã dùng 1 lần, mặc định hạn 14 ngày), `DELETE /v1/admin/waitlist/{email}`.
- **Giới hạn tạm thời**: phiên của thành viên không phải admin nền tảng chỉ gọi được `/v1/auth/*` và `/v1/workspaces` (kể cả `/mcp`, `/a2a` đều bị chặn với `UNAUTHORIZED`) cho tới khi boxes/agents/keys/secrets được lọc theo workspace — bước kế tiếp.
- Test: `internal/e2e/tenancy_test.go` (luồng đầy đủ + 3 chế độ đăng ký).

Còn lại của v2: lọc mọi handler theo `workspace_id` + áp `max_boxes`/`max_ttl_hours` của workspace; mời thành viên vào workspace (owner/member); trang đăng ký/đăng nhập/quên mật khẩu/danh sách chờ trên web và chuyển dashboard từ "dán admin key" sang phiên; trang admin quản lý mã mời và danh sách chờ.

## 21. Đổi tên Boxaz → Boxmes

Sản phẩm đổi tên lần hai thành **Boxmes**: binary `boxmes-core` (trước là `boxaz-core`, ban đầu `boxa-core`), biến môi trường `BOXMES_*`, systemd `boxmes-core.service`, module Go `boxmes/core`, SDK `boxmes` (Python) / `Boxmes`, `@boxmes/sdk` (TypeScript), cookie dashboard `boxmes_key` / `boxmes_locale`, thư mục CLI `~/.boxmes`. API (đường dẫn, dạng JSON) không đổi. Lớp tương thích giữ cấu hình của cả hai đời tên cũ chạy được:

- **Biến môi trường**: `core/internal/envcompat` đọc theo thứ tự `BOXMES_*` → `BOXAZ_*` → `BOXA_*` (tên mới nhất luôn thắng). Lúc khởi động `boxmes-core`, `boxd`, `box` in một dòng cảnh báo: `deprecated env vars honoured, rename them to BOXMES_*: …` cho biến cũ được dùng và `legacy env vars ignored because a newer name is set: …` cho biến cũ bị tên mới hơn che. Dashboard (`next.config.ts`, cả `NEXT_PUBLIC_BOXAZ_*` / `NEXT_PUBLIC_BOXA_*`) và hai SDK theo cùng thứ tự.
- **Dữ liệu cũ**: `<data>/boxaz.db` rồi `boxa.db` được dùng nếu chưa có `boxmes.db`; container `boxaz-*` / `boxa-*`, file `.boxaz.json` / `.boxa.json` của driver local, secret hệ thống `BOXAZ_SYS_*` / `BOXA_SYS_*`, thư mục `~/.boxaz` của CLI vẫn được nhận.
- **Web / gateway**: cookie `boxaz_key` / `boxa_key` và `boxaz_locale` / `boxa_locale` vẫn được đọc (đăng xuất xoá cả cookie cũ); tham số ingress `boxaz_token` / `boxa_token`, cookie `boxaz_t` / `boxa_t` / `boxaz_ut`, header `X-Boxaz-Token` / `X-Boxaz-No-Wake`, đường dẫn `/.boxaz/…` trên host của box vẫn được chấp nhận.
- **MCP**: URI `boxaz://…` vẫn đọc được; trả lời dùng `boxmes://…`.
- **SDK**: `import boxaz` / `import boxa` (Python, kèm `DeprecationWarning`) và `Boxaz`, `BoxazError`, `Boxa`, `BoxaError`… (TypeScript) là alias deprecated của tên mới.
- Mọi thứ provider nhìn thấy (`mgr-*`, nhãn `managed`/`mgr-host`, User-Agent `sandbox-client/1`) vẫn trung tính như §12.

**Đổi tên KHÔNG có lớp tương thích** (hai đầu phải cùng phiên bản hoặc phải áp lại cấu hình):

- Giao thức wire core ↔ boxd: `boxmes-wire/1` — nâng `boxmes-core` và `boxd` cùng lúc.
- Mesh: tag `tag:boxmes-host` / `tag:boxmes-core`, user headscale `boxmes`, DERP và MagicDNS `boxmes.mesh` — host cũ cần cấp lại pre-auth key / áp lại ACL mesh.
- Egress: ACL Incus `boxmes-eg-*` và bảng nftables `inet boxmes_eg_*` — rule cũ (`boxaz-eg-*` / `boxaz_eg_*`) không được dọn hay nhận ra; áp lại policy egress cho box đang chạy (và xoá bảng cũ bằng tay nếu còn).
- SSH: user `boxmes` (`boxmes@<box>`) và host key alias `boxmes-ssh` — chạy lại `box ssh-config --write` và cập nhật `known_hosts` (`~/.boxmes/known_hosts`).

Không đổi: domain `boxs.tech` và repo `huynhlongdai/Boxa`.

## 22. v2.0 tenancy — cô lập workspace, gói & hạn mức, vai trò, thành viên, key workspace, vị trí box

Commit `213c624` hoàn tất phần "còn lại của v2" ở §20: mọi handler đều lọc theo `workspace_id`, nên phiên của thành viên thường gọi được **toàn bộ** API (kể cả `/mcp`, `/a2a`) với quyền theo vai trò — giới hạn tạm thời ở §20 không còn. Test: `internal/e2e/v200_tenancy_test.go` (cô lập, vai trò + lời mời, hạn mức, vị trí, đăng ký tranh chấp).

**Mô hình.**

- Mỗi agent, box, key, secret, template, approval, sự kiện và dòng ledger thuộc đúng một workspace. Dữ liệu trước v2.0 nằm trong `ws_default` (workspace của người vận hành, gói `unlimited`).
- **Người gọi nền tảng** (admin key, phiên của user `platform_admin`) thấy mọi workspace; `?workspace=<id>` thu hẹp phần đọc, còn bản ghi mới rơi vào workspace đó (không có thì workspace hiện tại của phiên, cuối cùng là `ws_default`).
- **Người gọi workspace** (phiên của thành viên, key workspace) chỉ thấy workspace của mình; `?workspace=` bị bỏ qua. Quyền theo vai trò (phiên) hoặc scope (key).
- **Agent key** chỉ thấy bản ghi của agent mình trong workspace của agent đó (như trước v2.0).
- Một user làm owner tối đa 10 workspace. `POST /v1/workspaces` không đổi workspace hiện tại của phiên; đổi bằng `POST /v1/auth/workspace`.

**Vai trò** (vai trò `member` cũ được đọc là `developer`):

| Quyền | owner | admin | developer | billing | viewer | auditor |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| `view` — xem box, agent, chi phí, sự kiện, approval, template | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `boxes:write` — tạo/xoá/ngủ/đánh thức/snapshot/fork box, port, app | ✓ | ✓ | ✓ | | | |
| `exec` — exec, job/log, file, terminal, ssh, trình duyệt, desktop | ✓ | ✓ | ✓ | | | |
| `agents:write` — agent và key (developer: chỉ cái mình tạo) | ✓ | ✓ | ✓ | | | |
| `secrets:read` (tên) / `secrets:use` (gắn vào box) | ✓ | ✓ | ✓ | | đọc | đọc |
| `secrets:write` — tạo/xoay/xoá secret | ✓ | ✓ | | | | |
| `templates:write` | ✓ | ✓ | ✓ | | | |
| `billing:read` — gói, usage | ✓ | | | ✓ | | |
| `members:write` — thành viên, lời mời | ✓ | ✓ | | | | |
| `audit:read` — nhật ký workspace | ✓ | ✓ | | | | ✓ |
| `emergency_stop`, `workspace:write` (đổi tên), `approvals:decide` | ✓ | ✓ | | | | |

Chỉ owner mới cấp / đổi / gỡ vai trò owner; không hạ cấp hay gỡ được owner cuối cùng. Thành viên tự rời workspace bằng `DELETE …/members/{user_id của mình}`.

**Gói & hạn mức** (`model.Plans`; 0 = không giới hạn):

| Hạn mức | free | pro | team |
|---|---|---|---|
| Box chạy đồng thời (`max_boxes`, không tính box đang ngủ) | 1 | 10 | 50 |
| vCPU / box | 1 | 8 | 16 |
| RAM / box | 2 GB | 16 GB | 32 GB |
| TTL tối đa | 2 h | 24 h | 168 h |
| URL công khai (`public_url`) | không | có | có |
| Egress | restricted | open | open |
| Thành viên (tính cả lời mời đang chờ) | 1 | 3 | không giới hạn |
| Agent (không tính agent ngầm `operator`) | 3 | 25 | không giới hạn |
| Key đang hiệu lực (key workspace + agent) | 5 | 50 | không giới hạn |
| Secret | 10 | 100 | không giới hạn |
| Box tạo mới / phút | 5 | 30 | 120 |

- Gói `unlimited` (không giới hạn gì) dành cho `ws_default`. Workspace mới nhận gói mặc định của instance `BOXMES_DEFAULT_PLAN` (`free` nếu không đặt / sai); workspace có `plan` rỗng cũng theo giá trị này.
- Chỉ admin nền tảng đổi `plan`, `quota_overrides` (ghi đè từng hạn mức) và `status` (`active` | `suspended`) qua `PATCH /v1/admin/workspaces/{id}`. Workspace `suspended` chỉ còn đọc + endpoint tài khoản (ghi → 403 `POLICY_DENIED`).
- Kiểm tra lúc tạo / fork / clone / restore box (CPU, RAM, TTL, số box chạy, tốc độ tạo), lúc đánh thức (lại chiếm một slot), lúc thêm agent / key / secret / lời mời. Tạo box không xin TTL thì TTL bị đặt bằng mức trần của gói.
- `public_url: false`: mọi port mới mặc định truy cập bằng URL token; đặt `access: public` → `QUOTA_EXCEEDED`.
- `egress: restricted`: box không có chính sách egress được gán allowlist của gói (registry gói, git host, mirror OS — `model.EgressRestrictedAllow`, nguồn `plan`, chặn mặc định); allowlist tự đặt phải nằm trong danh sách đó, không thì `QUOTA_EXCEEDED` với `details.host`.
- Vượt hạn mức → **403 `QUOTA_EXCEEDED`**, `details: {quota, limit, used?, plan, upgrade_url}` (`upgrade_url` = `<BOXMES_DASHBOARD_URL>/settings/billing`), `next: ["GET /v1/workspaces/current/usage", "GET /v1/plans"]`; vượt tốc độ tạo box có thêm `retry_after_s: 60`.

**Endpoint** (đều dưới `/v1`):

- Không cần xác thực: `GET /plans` (danh sách gói + hạn mức), `GET /workspace-invites/{token}` (xem trước lời mời: workspace, email, vai trò, người mời, hạn, `status`, `account_exists`).
- Phiên: `GET /auth/me` (thêm `role`, `permissions`, `platform_admin`), `POST /auth/workspace {workspace_id}`, `GET /workspaces`, `POST /workspaces {name}` → 201, `POST /workspace-invites/{token}/accept` (đúng email được mời; workspace đó thành workspace hiện tại). Người chưa có tài khoản đăng ký bằng `POST /auth/signup {…, workspace_invite: "bxi_…"}` (không cần mã mời, không tạo workspace riêng).
- Workspace hiện tại: `GET|PATCH /workspaces/current` (đổi tên; `plan`/`quota_overrides`/`status` chỉ admin nền tảng), `GET /workspaces/current/usage`, `GET /workspaces/current/audit?actor=&type=&box=&agent=&limit=`, `GET /workspaces/current/members`, `PATCH|DELETE /workspaces/current/members/{user_id}`, `GET|POST /workspaces/current/invites`, `DELETE /workspaces/current/invites/{id}`. Lời mời sống 7 ngày, token `bxi_…` chỉ trả một lần trong `invite_url` (`<dashboard>/invite/<token>`), mời lại cùng email thay link cũ.
- Key workspace: `POST /keys {name, scopes?, expires_in_days? | expires_at?}` (không có `agent_id`) → key `bx_ws_…`. Scope: `boxes:read`, `boxes:write`, `exec`, `secrets:read`, `secrets:write`, `billing:read`, `admin` (mọi quyền trong workspace); mặc định `boxes:read` + `boxes:write` + `exec`. Key không bao giờ có nhiều quyền hơn người tạo. Key hết hạn → 401.
- Vị trí box: `Box.location {region, country?, city?, provider, site, host?}` suy từ placement (region `eu | us | apac | sandbox | local | other`, site `<provider>-<mã>`, vd `hetzner-fsn`). `GET /boxes?region=&location=&provider=` lọc theo đó; `GET /boxes/locations` → `{items[] (theo site: running, sleeping, total, cost_today_usd), regions[], total}` cho bản đồ dashboard.
- Admin nền tảng: `GET /admin/workspaces` (kèm `plan`, `members`, `boxes`, `spent_month_usd`), `PATCH /admin/workspaces/{id}`.

**Ngữ nghĩa lỗi.**

- Bản ghi của workspace khác → **404 `NOT_FOUND`** (không bao giờ 403, để không lộ sự tồn tại); đổi sang workspace mình không là thành viên cũng 404.
- Phiên có vai trò không đủ quyền → **403 `POLICY_DENIED`** (hint: nhờ owner/admin đổi vai trò); chưa thuộc workspace nào → 403 kèm gợi ý `POST /v1/workspaces`.
- Key workspace thiếu scope → **401 `UNAUTHORIZED`** (`key lacks scope "…"`); thiếu/sai/hết hạn key → 401. Route `/v1/admin/*` với người gọi không phải nền tảng → 401.
- Vượt hạn mức gói → 403 `QUOTA_EXCEEDED` (trên).

**Hạn chế đã biết.**

- Bộ đếm "box tạo mới / phút" nằm trong bộ nhớ của tiến trình core: khởi động lại thì về 0, chạy nhiều core thì mỗi core đếm riêng.
- Egress của gói chỉ được kiểm khi tạo box và khi `PUT /boxes/{id}/egress`; hạ gói xuống `free` (hoặc ghi đè `egress: restricted`) không áp lại cho box đang chạy.
- Chưa chuyển được agent / box giữa các workspace.
- Giá gói và thanh toán chưa có (v2.1); `GET /v1/plans` chỉ trả hạn mức.

SDK: Python `me()`, `switch_workspace()`, `list_workspaces()`, `create_workspace()`, `get_workspace()`, `rename_workspace()`, `workspace_usage()`, `workspace_audit()`, `plans()`, `list_members()`, `update_member_role()`, `remove_member()`, `create_invite()`, `list_invites()`, `revoke_invite()`, `get_invite()`, `accept_invite()`, `create_key(…, scopes, expires_in_days=…)`, `list_keys()`, `revoke_key()`, `list_boxes(region=, location=)`, `box_locations()`, `admin_workspaces()`, `admin_update_workspace()`, `BoxmesError.details`; TypeScript cùng bộ, tên camelCase.

## 23. v2.2 Hạ tầng — tài khoản nhà cung cấp (M29 pha A)

Mỗi provider (adapter: `hetzner`, `vultr`, `e2b`…) giờ có **nhiều tài khoản**: mỗi tài khoản là một khoá API của một tài khoản / project / team thật ở provider. Host nhớ tài khoản đã tạo ra nó (`host.account_id`), và mọi thao tác sau đó (trạng thái, xoá, URL/headers preview, fork gốc, gắn lại shim) đều dùng **khoá của chính tài khoản đó** — đổi/rotate khoá mặc định không còn làm mất quyền xoá host cũ. Thiết kế: `docs/boxmes-infra-accounts-spec.md` (quyết định đã chốt 2026-11-27). Test: `internal/e2e/v220_accounts_test.go`.

**Tương thích.**

- `PUT /v1/providers/{id}/token` vẫn chạy: nó ghi vào **tài khoản mặc định** `pa_<provider>_default` (token rỗng = tắt tài khoản đó). Lần khởi động đầu tiên: token cũ thành tài khoản mặc định, host đang sống nhận `account_id` mặc định, ledger tháng hiện tại được gắn `account_id` (một lần).
- Env cũ (`HETZNER_TOKEN`, `E2B_API_KEY`…) vẫn là tài khoản mặc định — nhưng **không còn ghi đè** token nhập từ dashboard (khi đó nó thành tài khoản riêng `pa_<provider>_env`).
- **Nhiều khoá qua env**: `<BIẾN>__<NHÃN>` (hai gạch dưới), vd `HETZNER_TOKEN__EU2=…`, `E2B_API_KEY__BACKUP=…`; credential nhiều phần dùng cùng nhãn (`CONTABO_CLIENT_ID__B`, `CONTABO_CLIENT_SECRET__B`…), phần tuỳ chọn thiếu thì lấy biến không nhãn. Mỗi nhãn = tài khoản `pa_<provider>_env_<nhãn>`; không rotate được qua API (đổi biến rồi khởi động lại), biến biến mất → tài khoản bị tắt.
- `GET /v1/providers` thêm `accounts_summary {total, active, degraded}`; host thêm `account_id`; ledger thêm `account_id`. Lớp lỗi mới `payment` (402, hết tiền/credit).

**API (chỉ admin nền tảng, dưới `/v1/admin`).** Khoá chỉ ghi, không bao giờ trả ra; response/sự kiện chỉ có `key_fingerprint`.

| Method | Path | Việc |
|---|---|---|
| GET | `/providers` | KPI (tổng số dư USD + theo tiền gốc, chi hôm nay/tháng, dự báo cuối tháng, runway ngắn nhất, số tài khoản khoẻ/suy giảm/hỏng, cảnh báo mở) + một dòng/provider |
| GET | `/providers/{p}` | Chi tiết provider: prefs, chiến lược, tài khoản kèm số liệu, cảnh báo |
| GET/PUT | `/providers/{p}/strategy` | `priority` · `weighted` · `round_robin` · `least_used` · `drain_first`, `sticky_minutes`, `failover_across_accounts` |
| GET | `/providers/{p}/accounts` | Danh sách tài khoản (`?archived=1` gồm cả đã lưu trữ) |
| POST | `/providers/{p}/accounts/validate` | Kiểm khoá không lưu, báo trùng (`duplicates`) |
| POST | `/providers/{p}/accounts` | Thêm tài khoản (`label`, `token` bắt buộc) |
| GET/PATCH | `/providers/{p}/accounts/{a}` | Xem / sửa (merge-patch): ưu tiên, trọng số, vùng, drain, **số dư nhập tay**, credit, hạn token/credit/trial/hợp đồng, hạn mức, trần chi ngày/tháng, ngưỡng cảnh báo, khoá billing chỉ-đọc |
| POST | `/providers/{p}/accounts/{a}/rotate` | Đổi khoá (phải cùng `external_id`); host giữ tài khoản |
| POST | `/providers/{p}/accounts/{a}/test` | Kiểm khoá đang lưu ngay |
| POST | `/providers/{p}/accounts/{a}/enable·disable·drain·undrain·reset` | Đổi trạng thái / reset breaker, cooldown, hạn mức học được |
| DELETE | `/providers/{p}/accounts/{a}` | Lưu trữ (còn host sống → cần `?force=1&reason=…`; `?purge=1` xoá hẳn khi không host nào tham chiếu) |
| GET | `/providers/{p}/accounts/{a}/timeline` | Sự kiện audit của tài khoản |
| GET | `/infra/alerts?status=` · POST `/infra/alerts/{id}/ack` | Cảnh báo hạ tầng |

Ví dụ thêm tài khoản dự phòng và nhập số dư tay:

```bash
curl -X POST $BOXMES_URL/v1/admin/providers/hetzner/accounts -H "Authorization: Bearer $ADMIN" \
  -d '{"label":"Hetzner EU #2","token":"…","external_id":"project-2","priority":2,"currency":"EUR","spend_cap_month":200}'
curl -X PATCH $BOXMES_URL/v1/admin/providers/hetzner/accounts/pa_xxxx -H "Authorization: Bearer $ADMIN" \
  -d '{"balance":150,"credit_expires_at":"2027-01-31","limits":{"servers":25}}'
```

**Chọn tài khoản & failover.**

- Lọc đủ điều kiện: bật, không `auth_failed`/`out_of_credit`/lưu trữ/drain, có khoá, hết cooldown, breaker tài khoản đóng, vùng cho phép, chưa chạm hạn mức `servers`/`concurrent_sandboxes`, số dư hiệu dụng − 24 h giá host ≥ `min_balance`, runway ≥ ngưỡng critical, chưa chạm trần chi ngày/tháng (postpaid: cả dự báo cuối tháng). Không tài khoản nào đủ → lỗi `no eligible account (…)` và scheduler sang offer/provider kế.
- Chiến lược mặc định (quyết định owner): `priority` cho VPS, `drain_first` cho provider sandbox (dùng hết credit khuyến mãi sắp hết hạn trước). Chính sách tài khoản: ưu tiên nhiều **project / sub-account / team** trong cùng tài khoản thật; tài khoản thật khác chỉ làm dự phòng.
- Failover theo lớp lỗi (tối đa 3 tài khoản / 6 lần thử mỗi yêu cầu): `auth` → `auth_failed`, `payment` → `out_of_credit`, `quota` → học hạn mức + `quota_full` 1 h, `rate_limit` → cooldown theo `Retry-After` (10 s–15 phút), `server/timeout/network` → breaker tài khoản; đều thử tài khoản kế. `capacity` (hết hàng vùng) **không** đổi tài khoản — chặn provider×vùng 10 phút. `invalid` dừng.
- Breaker hai tầng: khi provider có nhiều tài khoản, lỗi của tài khoản không làm "đỏ" cả provider.

**Tiền, runway, tự động.**

- Số dư hiệu dụng = số dư nhập tay − chi tiêu ledger của tài khoản kể từ lúc nhập. Burn = max(ledger 24 h, tổng giá giờ host đang sống). Runway = (số dư − `min_balance`) / burn. Tiền giữ theo tiền gốc của tài khoản (EUR cho Hetzner/netcup/Contabo), quy USD để tổng hợp (`fx_rate_usd` hoặc `BOXMES_FX_RATES="EUR=1.08"`).
- Runway < 2 ngày → **tự drain** (không nhận host mới), **không bao giờ tự xoá host đang chạy**, không tự nạp tiền; runway hồi lại (nạp thêm) → tự bỏ drain. Tắt: `BOXMES_ACCOUNT_AUTODRAIN=0`.
- Cảnh báo (ngưỡng mặc định, ghi đè được theo tài khoản): runway 7/2 ngày, hạn mức & trần chi 80/95 %, hạn token/credit/hợp đồng 14/3 ngày (trial 7/1). Loại: `low_balance`, `out_of_credit`, `auth_failed`, `token_expiring`, `credit_expiring`, `trial_ending`, `contract_ending`, `rotation_due`, `limit_near`, `spend_cap_near`, `failover`, `single_account`, `orphan_host`, `balance_stale`. Mỗi khoá cảnh báo chỉ mở một lần, giữ mức cao nhất, tự đóng khi hết điều kiện. **Critical → Telegram ngay** (sự kiện notify `infra_alert`, nhắc lại tối đa 1 lần/24 h nếu chưa ack); phần còn lại vào **email tổng hợp hằng ngày** (`infra_digest`, lúc `daily_report_hour`). Cài đặt cũ cần bật hai sự kiện này bằng `PUT /v1/notify`.
- Audit: `provider_account.created/updated/enabled/disabled/drained/undrained/archived/deleted/reset/key_rotated/validated/check_failed/status_changed/failover/balance_updated/limit_learned/alert_opened/alert_closed/alert_acked/orphan_host` — chỉ có fingerprint, không có khoá.

**Hạn chế (pha A).** Chưa đọc số dư/hạn mức qua API provider (pha B, Runpod đầu tiên) — số dư, credit, hạn mức là nhập tay hoặc học từ lỗi; bảng `provider_account_snapshots` đã tạo nhưng chưa ghi; khoá tài khoản không mặc định được mã hoá trong chính dòng `provider_accounts` (cùng master key), tài khoản mặc định vẫn dùng `token_enc` của provider; sticky, round-robin và blocklist capacity nằm trong bộ nhớ; khoá billing chỉ-đọc được lưu nhưng chưa dùng; BYOC là pha C.

SDK (tuỳ chọn, chỉ admin nền tảng): Python `admin_providers()`, `admin_provider()`, `list_provider_accounts()`, `get_provider_account()`, `validate_provider_account()`, `create_provider_account()`, `update_provider_account()`, `rotate_provider_account()`, `test_provider_account()`, `set_provider_account_state()`, `delete_provider_account()`, `provider_strategy()`, `set_provider_strategy()`, `infra_alerts()`, `ack_infra_alert()`; TypeScript cùng bộ, tên camelCase (kèm kiểu `ProviderAccount`, `AccountStats`, `InfraAlert`, `AdminProviderRow`…).

### 23.1 Sandbox nhiều API key (M29-S)

Provider sandbox (E2B, Novita, Daytona, Prized, boxd.sh, Render, adapter YAML) có thêm các quy tắc riêng vì template/snapshot, hạn mức và ví tiền **thuộc về tài khoản** ở provider. Thiết kế: `docs/boxmes-infra-accounts-spec.md` §13. Test: `internal/e2e/v221_sandbox_accounts_test.go`, `internal/sandbox/templates_test.go`.

- **Template theo tài khoản.** Box từ template X chỉ đặt lên tài khoản có X: danh sách `templates` (nhập tay hoặc `POST /v1/admin/providers/{p}/accounts/{a}/templates/sync` — E2B/Novita `GET /templates`, Daytona `GET /snapshots`, dùng khoá của chính tài khoản), trường credential `templates` (E2B/Novita: `{"token":"…","templates":"agent=4x4096"}`), cộng template toàn cục (size dựng sẵn như `base`, template public dạng `team-slug/tên`). Tài khoản trả "template not found" → Boxmes ghi `templates_missing`, sự kiện `provider_account.template_missing`, thử tài khoản kế. Không tài khoản nào có → lỗi `template X is not available in any account (…)`. Catalog gộp template của mọi tài khoản.
- **Concurrency & tốc độ tạo, đếm sống.** Hạn mức `limits.concurrent_sandboxes`, `create_per_sec`, `create_per_min` (nhập tay, hoặc học từ 429 "maximum number of concurrent…" / Daytona `LIMIT_EXCEEDED`). Đang chạy = sandbox của tài khoản **không** ngủ (sandbox pause không tính, đúng E2B/Daytona) + lượt tạo/fork/resume đang dở. Khoá cùng một E2B project hoặc project cùng Daytona org: đặt cùng `limit_group` để đếm chung (thêm khoá cùng project **không** tăng năng lực). Hết create-rate ở tài khoản cuối → xếp hàng tối đa 6 s; mọi tài khoản đầy → `every account is full (…)`.
- **429.** "Đầy concurrency" → học hạn mức, `quota_full` 2 phút, sang tài khoản kế; rate limit → cooldown theo `Retry-After` của provider (giờ được đọc từ header).
- **Box gắn chặt tài khoản.** Exec/file/pause/resume/preview/fork gốc/xoá đều dùng tài khoản của box. Resume khi tài khoản đầy → lỗi rõ `cannot resume this box: …` (sandbox pause chỉ resume được trong tài khoản của nó). Clone: fork gốc nếu tài khoản nguồn còn slot/tiền/không drain, nếu không thì snapshot → sandbox mới ở tài khoản khác (`placement_reason` ghi "native fork skipped: …"). Không có di chuyển sandbox giữa tài khoản — chỉ box mới vào tài khoản mới.
- **Rotate khoá** (API, env, `PUT /providers/{id}/token`) cập nhật ngay các shim T3 đang chạy.
- **Ví chung.** Các tài khoản cùng ví (E2B workspace, Daytona org) đặt cùng `billing_group`: một khoá bị 402 → cả nhóm `out_of_credit` (E2B khoá mọi project của workspace khi hết credit); nhập `balance`/`credit_remaining` cho một thành viên → gỡ cho cả nhóm.
- **Credit khuyến mãi.** Không nhập `balance` thì số dư hiệu dụng = `credit_remaining − chi tiêu ledger từ lúc nhập`; dưới `min_balance` tài khoản không nhận sandbox mới (gợi ý `min_balance` $2–5 cho E2B không có thẻ, để dừng trước khi E2B khoá workspace). Chiến lược mặc định `drain_first` tiêu credit sắp hết hạn trước.
- **Quyền khoá (Daytona).** Nếu `scopes` của tài khoản được ghi: thiếu `write:sandboxes` → không chọn; thiếu `delete:sandboxes` → cảnh báo (Boxmes không xoá được sandbox).

API mới (chỉ admin nền tảng):

| Method | Path | Việc |
|---|---|---|
| GET | `/v1/admin/providers/{p}/sandbox` | Tab Sandbox API: tài khoản + đồng hồ concurrency (`running`, `group_running`, `in_flight`, `concurrent_limit`, `concurrency_pct`, create-rate) + ma trận template (`available` · `missing` · `not_listed` · `unknown`) |
| POST | `/v1/admin/providers/{p}/accounts/{a}/templates/sync` | Đồng bộ template/snapshot bằng khoá của tài khoản (provider không có API → 400) |
| PATCH | `/v1/admin/providers/{p}/accounts/{a}` | Thêm `templates`, `clear_templates_missing`, `billing_group`, `limit_group`; `limits` nhận `concurrent_sandboxes`, `create_per_sec`, `create_per_min` |

```bash
# hai khoá của cùng một E2B project (chung hạn mức) + một project ở workspace khác (dự phòng thật)
curl -X POST $BOXMES_URL/v1/admin/providers/e2b/accounts -H "Authorization: Bearer $ADMIN" \
  -d '{"label":"E2B prj-a key 2","token":"e2b_…","external_id":"prj-a","limit_group":"prj-a","billing_group":"ws-1","limits":{"concurrent_sandboxes":20,"create_per_sec":1}}'
curl -X POST $BOXMES_URL/v1/admin/providers/e2b/accounts/pa_xxxx/templates/sync -H "Authorization: Bearer $ADMIN"
curl $BOXMES_URL/v1/admin/providers/e2b/sandbox -H "Authorization: Bearer $ADMIN"
```

**Dashboard & SDK (2026-11-28).** Web: tab **Tài khoản** của Hạ tầng (`/infra`) và trang `/infra/providers/{p}` (tài khoản, chiến lược, thêm khoá 3 bước, ngăn kéo sửa / rotate / dòng thời gian, xoá có xác nhận, cảnh báo) + tab **Sandbox** cho provider sandbox (slot concurrency, nhóm, credit, ma trận template, nút Đồng bộ) — xem `web/README.md`. SDK: Python `provider_sandbox_accounts(provider)`, `sync_account_templates(provider, account_id)`; TypeScript `providerSandboxAccounts`, `syncAccountTemplates` (kiểu `SandboxAccountsView`, `SandboxAccountRow`, `TemplateSyncResult`).

**Hạn chế.** Số đếm slot nằm trong bộ nhớ một tiến trình core và chỉ biết sandbox do Boxmes tạo (sandbox tạo ngoài trong cùng project → dựa vào 429 + học hạn mức); chưa đọc usage/limit/scope thật qua API (pha B); chưa build template theo tài khoản; snapshot gốc của Daytona chưa được chọn theo box. (v2.3: `GET /v1/providers/{id}/servers` liệt kê mọi tài khoản, hạn mức học được tự hết hạn, 429 của shim báo về tài khoản — §24.11.)

### 23.2 Đọc số dư thật + lịch sử số dư (M29 pha B, v2.3)

Provider đầu tiên đọc số dư qua API là **Runpod** (quyết định owner 2026-11-27, spec §12.8). Test: `internal/e2e/v230_balance_test.go`, `internal/provider/runpod_test.go`.

- **Provider `runpod`** mới (`implemented: false`): chỉ có tài khoản, kiểm khoá và số dư — **chưa có adapter tạo pod**, scheduler không bao giờ đặt host ở đây. Env `RUNPOD_API_KEY` (và `RUNPOD_API_KEY__<NHÃN>`). `GET /v1/providers` giờ có 7 dòng T1.
- **Cách đọc**: `POST https://api.runpod.io/graphql`, header `Authorization: Bearer <khoá>`, truy vấn `query { myself { id clientBalance currentSpendPerHr spendLimit } }` (trường theo https://graphql-spec.runpod.io/). `clientBalance` → `balance` (USD, credit trả trước), `currentSpendPerHr` → `spend_per_hour`, `spendLimit` → `limits.spend_per_hour` (hiểu là USD/giờ theo docs billing "mặc định $80/giờ" — **chưa kiểm bằng khoá thật**). Runpod sẽ ngừng GraphQL đầu 2027 và REST v2 chưa có endpoint số dư → cần theo dõi.
- **Thăm dò**: mỗi `BOXMES_ACCOUNT_POLL_BALANCE` (mặc định `15m`, tối thiểu `1m`) vòng `provider_accounts` đọc mọi tài khoản chưa lưu trữ của provider có reader, dùng **khoá billing chỉ-đọc** (`billing_token`) nếu có, không thì khoá chính (tối đa 4 lượt song song, timeout 20 s). `POST …/accounts/{a}/test` cũng đọc số dư ngay.
- **Runway từ tiền thật**: burn = max(ledger 24 h, giá host đang sống, `spend_per_hour` provider báo) — tính cả pod tạo ngoài Boxmes. Ngưỡng đã chốt giữ nguyên: runway < 7 ngày → `low_balance` warn, < 2 ngày → critical + **tự drain** (không bao giờ tự xoá host).
- **Fail-soft**: đọc lỗi chỉ đặt `balance_stale: true`, `balance_error`, `balance_error_at`, giữ số đọc tốt gần nhất; **không** đổi trạng thái, breaker, điều kiện chọn hay failover. Cũ quá 3 chu kỳ → cảnh báo info `balance_read_failed`; đọc lại được thì tự đóng. Sự kiện `provider_account.balance_read_failed` / `balance_updated`. PATCH số dư tay trên tài khoản được thăm dò sẽ bị lần đọc sau ghi đè.
- **Snapshot**: mỗi lần đọc ghi một dòng `provider_account_snapshots` (tài khoản không có reader: một dòng mỗi chu kỳ từ số dư nhập tay / ước tính + chi ledger, nếu có); giữ `BOXMES_ACCOUNT_SNAPSHOT_DAYS` (90) ngày.

| Method | Path | Việc |
|---|---|---|
| GET | `/v1/admin/providers/{p}/accounts/{a}/balance/history?days=N` | Chuỗi snapshot (cũ → mới; mặc định 7, tối đa 90 ngày) + `stale`, `runway_trend_per_day`, `spent`, `top_ups` |
| GET | `/v1/admin/providers/{p}/balance/history?days=N` | Tổng cấp provider theo bucket 1 h / 3 h / 6 h (USD): số dư, burn, runway, số tài khoản đọc lỗi |

```bash
curl -X POST $BOXMES_URL/v1/admin/providers/runpod/accounts -H "Authorization: Bearer $ADMIN" \
  -d '{"label":"Runpod GPU #1","token":"rpa_…","billing_token":"rpa_readonly_…","min_balance":10}'
curl "$BOXMES_URL/v1/admin/providers/runpod/accounts/pa_xxxx/balance/history?days=7" -H "Authorization: Bearer $ADMIN"
```

SDK: Python `account_balance_history(provider, account_id, days=7)`, `provider_balance_history(provider, days=7)`; TypeScript `accountBalanceHistory`, `providerBalanceHistory`. Web: biểu đồ số dư & burn trong ngăn kéo tài khoản (Tổng quan), xu hướng runway 7 ngày trên `/infra/providers/{p}`, badge "cũ".

**Vultr + DigitalOcean (2026-12-03).** Hai provider trả sau (thẻ / hoá đơn) giờ cũng có reader. Vultr: `GET /v2/account` → `balance` (âm = credit còn trên tài khoản), `pending_charges` (phí tháng này chưa xuất hoá đơn) → `pending_charges` + `month_to_date`; key chỉ cần ACL `billing`. DigitalOcean: `GET /v2/customers/my/balance` (scope `billing:read`, số dạng chuỗi) → `month_to_date_usage` → `month_to_date`, `month_to_date_balance` > 0 → `pending_charges` (nợ tới kỳ hoá đơn), < 0 → credit; 403 = token thiếu scope (gợi ý thêm `billing:read` hoặc khoá billing chỉ-đọc). Vì là **trả sau**, credit 0 là bình thường: lần đọc đầu đặt `billing_model: postpaid` (nếu trống) và **không** ghi `balance` (tránh chặn đặt host vì "hết tiền"); số dư nhập tay giữ nguyên nguồn `manual`. Admin muốn theo dõi credit khuyến mãi như ví trả trước thì đặt `billing_model: prepaid` → credit còn lại thành `balance` và runway tính như Runpod. Dấu âm/dương theo docs + SDK chính chủ (govultr, pydo), **chưa kiểm bằng khoá thật**. Test: `internal/provider/balance_readers_test.go`, `internal/e2e/v230_postpaid_balance_test.go`.

**Hạn chế.** Có reader cho Runpod, Vultr, DigitalOcean (Novita, Daytona, Linode vẫn nhập tay; Hetzner/Contabo/netcup không có API số dư); giá trị Runpod mới kiểm theo schema + docs công khai, chưa có khoá thật; mốc thăm dò/snapshot của tài khoản không có reader nằm trong bộ nhớ; chưa đối soát hoá đơn cuối tháng.

## 24. Chạy thực tế & test nhà cung cấp sandbox (v2.3)

Mục này dành cho việc chạy Boxmes **thật** trên máy/server của mình và thử từng nhà cung cấp sandbox bằng **khoá của chính mình**. Không cần Incus, không cần URL công khai: sandbox chạy chế độ T3 (shim) — core gọi exec/file API của provider. Chỉ Render (và chế độ T2 "dial-in") mới cần `BOXMES_PUBLIC_URL` truy cập được từ Internet.

### 24.1 Cần gì

- **Docker + Docker Compose v2** (cách nhanh nhất), *hoặc* Go 1.27+ và Node 22 + pnpm (chạy không Docker bằng `scripts/dev.sh`).
- Ít nhất một khoá API của một provider sandbox (bảng 24.2). Free tier là đủ để test: E2B (credit Hobby), Novita (5 sandbox đồng thời), Prized (free tier), Daytona (credit khi đăng ký).
- `openssl` để sinh admin key / master key.

### 24.2 Lấy khoá từng provider

| Provider | Trang lấy khoá | Biến `.env` | Template / kích thước | Ghi chú |
|---|---|---|---|---|
| E2B | https://e2b.dev/dashboard?tab=keys | `E2B_API_KEY` (+ `E2B_TEMPLATES`) | `base` (2 vCPU / 512 MB) có sẵn; template riêng thuộc **project** của key | 1 key = 1 project. Hết credit mà không có thẻ → E2B khoá cả workspace: đặt `min_balance` $2–5 |
| Daytona | https://app.daytona.io/dashboard/keys | `DAYTONA_API_KEY` (+ `DAYTONA_ORGANIZATION_ID`) | snapshot dùng chung `daytona-small` (mặc định) · `daytona-medium` · `daytona-large` | Key cần quyền `write:sandboxes` **và** `delete:sandboxes` (thiếu quyền xoá = sandbox rò tiền) |
| Novita Sandbox | https://novita.ai/settings/key-management | `NOVITA_API_KEY` (+ `NOVITA_TEMPLATES`) | `base` | Tương thích E2B; free 5 sandbox đồng thời, phiên tối đa 1 h (free) |
| Prized | https://prized.dev/dashboard/workspace/api-keys | `PRIZED_API_KEY` | `prized-base-v1`, `prized-agent-v1` | Key quyền *Sandboxes: Write*; không có URL preview |
| boxd.sh | https://docs.boxd.sh/cli/authentication | `BOXDSH_API_KEY` (+ `BOXDSH_ORG`) | `ubuntu:24.04` | |
| Render | https://dashboard.render.com/u/settings#api-keys | `RENDER_API_KEY` (+ `RENDER_OWNER_ID`…) | image công khai | **Chỉ dial-in**: cần `BOXMES_PUBLIC_URL`; live test chỉ kiểm khoá (PARTIAL) |
| Vercel Sandbox | https://vercel.com/account/settings/tokens | `VERCEL_TOKEN`, `VERCEL_PROJECT_ID` (+ `VERCEL_TEAM_ID`) | runtime `node24` | Token scope Project |
| Blaxel | app.blaxel.ai → Workspace → API keys | `BL_API_KEY`, `BL_WORKSPACE` | `blaxel/base-image:latest` | Nên dùng khoá service account (1 workspace) |
| boat | https://boat.dev/dashboard | `BOAT_API_KEY` | mặc định của boat | |
| Agent 37 | https://www.agent37.com/dashboard | `AGENT37_API_KEY` | `agent37-ubuntu` | |
| Upstash Box | https://console.upstash.com → Box | `UPSTASH_BOX_API_KEY` | `node` | T3 (chỉ exec) |
| Runloop | — | `RUNLOOP_API_KEY` | — | **Đã ngừng dịch vụ** (13/11/2026, `api.runloop.ai` không còn); bỏ khỏi chuỗi mặc định |

Nhiều khoá cho cùng provider: `<BIẾN>__<NHÃN>` (hai gạch dưới), vd `E2B_API_KEY__BACKUP=…`, `DAYTONA_API_KEY__EU=…`. Phần tuỳ chọn thiếu nhãn thì lấy biến không nhãn (vd `DAYTONA_ORGANIZATION_ID`). Hai khoá cùng một E2B project / Daytona org **không** tăng hạn mức — đặt cùng `limit_group` trên web (§23.1).

### 24.3 Điền `.env`

```bash
cp .env.example .env           # ở thư mục gốc repo
echo "bx_admin_$(openssl rand -hex 24)"   # → BOXMES_ADMIN_KEY
openssl rand -hex 32                       # → BOXMES_MASTER_KEY (BACKUP khoá này!)
$EDITOR .env
```

Tối thiểu: `BOXMES_ADMIN_KEY`, `BOXMES_MASTER_KEY`, `BOXMES_BOOTSTRAP_ADMIN_EMAIL` / `BOXMES_BOOTSTRAP_ADMIN_PASSWORD` (tài khoản quản trị đầu tiên, tạo một lần khi DB chưa có user) và một khoá provider. Chạy trên server thay vì localhost: đặt `BOXMES_DASHBOARD_URL=http://<ip>:3000` và `BOXMES_BROWSER_API=http://<ip>:8080/v1` (URL mà **trình duyệt** gọi được — nhúng vào web lúc build, dùng cho terminal WebSocket). `BOXMES_INSECURE_COOKIE=1` để đăng nhập qua http; khi có HTTPS đặt `0`. Telegram: `BOXMES_TELEGRAM_BOT_TOKEN`, `BOXMES_TELEGRAM_CHAT_ID` — cài mới đã bật `infra_alert` (cảnh báo critical) và `infra_digest`; `BOXMES_NOTIFY_INFRA=1` bật thêm hai sự kiện này cho cài đặt cũ. `.env` nằm trong `.gitignore`.

### 24.4 Khởi động

```bash
docker compose up -d --build      # hoặc: make up
docker compose logs -f core       # "bootstrap admin user … created", "provider accounts from env: …"
```

- Core: `http://localhost:8080/v1` (SQLite + `master.key` trong volume `boxmes-data`, giữ qua restart/rebuild). Web: `http://localhost:3000`, proxy tới core thật (`BOXMES_MOCK=0`, không bao giờ mock).
- Không Docker: `scripts/dev.sh` (hoặc `make dev`) — build core, chạy core (dữ liệu ở `.dev/data`, log `.dev/core.log`), chờ `/v1/health`, rồi chạy web (`next dev`; `--prod` = build standalone) trỏ vào core. Ctrl-C dừng cả hai.
- Tự chạy từng phần: §3 (core) + `web/README.md` (`BOXMES_API=http://127.0.0.1:8080/v1 BOXMES_MOCK=0 pnpm dev`).
- Production nhiều host (Postgres, Caddy, Incus): `deploy/docker-compose.yml`, `deploy/install.sh` (§4).

### 24.5 Đăng nhập

Mở `http://localhost:3000` → đăng nhập bằng `BOXMES_BOOTSTRAP_ADMIN_EMAIL` / `_PASSWORD` (quản trị nền tảng, owner `ws_default`). Không đặt hai biến đó thì đăng ký tài khoản đầu tiên ở `/signup` (không cần mã mời) hoặc chọn "đăng nhập bằng admin key" với `BOXMES_ADMIN_KEY`. API/CLI: `Authorization: Bearer $BOXMES_ADMIN_KEY`.

### 24.6 Thêm tài khoản trên web

Khoá trong `.env` tự thành tài khoản lúc core khởi động (`pa_<provider>_default`, `pa_<provider>_env_<nhãn>`). Thêm khoá khác: **Hạ tầng → Tài khoản → Thêm khoá** (3 bước: nhãn / external id / ưu tiên → khoá → kiểm tra & lưu; khoá bị từ chối thì không lưu). Trên `/infra/providers/<p>`: đặt `limit_group` / `billing_group` cho các khoá cùng project/ví, `min_balance`, credit còn lại, hạn mức `concurrent_sandboxes`. Khoá chỉ ghi, không bao giờ hiện lại (chỉ có fingerprint).

### 24.7 Template / snapshot: build & đồng bộ

Template **thuộc tài khoản** (E2B project, Daytona project, Novita team). Box từ template X chỉ đặt lên tài khoản có X (§23.1).

- **E2B**: `npm i -g @e2b/cli && e2b auth login`, rồi trong thư mục có `e2b.Dockerfile`: `e2b template build --name my-agent --cpu-count 4 --memory-mb 4096` (chạy với project của khoá). Khai báo cỡ: `E2B_TEMPLATES=base=2x512,my-agent=4x4096` (hoặc trường Templates trên web). Dùng chung nhiều project: publish template rồi gọi bằng tên `team-slug/my-agent` (Boxmes coi là toàn cục).
- **Daytona**: `daytona snapshot create my-snap --image <image>` (hoặc dashboard → Snapshots) trong project của khoá; snapshot phải ở trạng thái `active`. Không cần gì cho 3 cỡ dùng chung.
- **Novita**: build template bằng CLI của Novita (tương thích E2B) theo docs.novita.ai, khai báo `NOVITA_TEMPLATES`.
- **Đồng bộ**: tab **Sandbox** của `/infra/providers/<p>` → nút **Đồng bộ** theo tài khoản (hoặc `POST /v1/admin/providers/<p>/accounts/<a>/templates/sync`): đọc template/snapshot bằng khoá của chính tài khoản đó, cập nhật ma trận template (có / thiếu / không liệt kê / chưa rõ).

### 24.8 Chạy live test

```bash
docker compose exec core boxmes-core sandbox-check --dry-run   # xem tài khoản + các bước, KHÔNG gọi provider
docker compose exec core boxmes-core sandbox-check             # test thật mọi tài khoản
docker compose exec core boxmes-core sandbox-check --provider e2b --account BACKUP
# không Docker:
core/scripts/sandbox-live-test.sh --dry-run
core/scripts/sandbox-live-test.sh --provider daytona,novita --json
make check / make check-dry
```

Mỗi tài khoản (khoá trong env, kể cả `__NHÃN`, **và** tài khoản thêm trên web — đọc từ DB bằng master key, chỉ đọc; cùng một khoá chỉ test một lần): `validate` (kiểm khoá) → `usage` (đếm sandbox đang chạy/pause; số dư/hạn mức sandbox chưa đọc được qua API — nhập tay trên web) → `templates` (template sẽ dùng phải có trong tài khoản hoặc là template toàn cục) → `create` (cỡ nhỏ nhất, tên `mgr-check-…`, nhãn `managed=1`, sống tối đa 10 phút) → `exec` (`echo ok`) → `file` (ghi + đọc một file) → `delete`. **Luôn xoá** sandbox — cả khi một bước lỗi và khi bấm Ctrl-C; xoá lỗi thì dòng đó FAIL kèm "DELETE <id> BY HAND". Cờ: `--provider`, `--account` (id, `env:<BIẾN>`, nhãn hoặc fingerprint), `--keep` (giữ sandbox, in id), `--dry-run`, `--source env|db|all`, `--template`, `--env-file`, `--json`, `--parallel` (4), `--create-timeout` (3m), `--include-disabled`. Thoát mã 1 nếu có tài khoản FAIL. **Không bao giờ in khoá**: tài khoản hiện bằng `sha256:<12 hex>`, mọi thông điệp của provider được xoá giá trị khoá trước khi in.

Chi phí: mỗi tài khoản tạo **một** sandbox nhỏ trong vài giây (E2B/Novita base ≈ $0.00003 cho 10 s). Chạy không tốn tiền: `--dry-run`.

### 24.9 Đọc kết quả

```
RESULT   PROVIDER  ACCOUNT        KEY                  VALIDATE  CREATE  EXEC   FILE   DELETE  REASON
PASS     e2b       default (env)  sha256:…             <ms>      <ms>    <ms>   <ms>   <ms>    -
FAIL     daytona   default (env)  sha256:8693fed6a99a  118ms     -       -      -      -       validate: HTTP 401: {…"message":"Invalid credentials"}
PARTIAL  render    default (env)  sha256:991cc9891220  80ms      -       -      -      -       key OK; sandbox round trip not possible without core (dial-only)
```

`PASS` = cả bảy bước qua; `FAIL` = bước đầu tiên hỏng ở cột REASON, chi tiết từng bước in bên dưới bảng; `PARTIAL` = khoá dùng được nhưng không thể chạy vòng sandbox ở đây (Render); `SKIP` = tài khoản đang tắt trên web. `CREATE` = từ lệnh tạo tới lúc sandbox chạy. Dòng FAIL / PARTIAL ở trên là kết quả thật với khoá giả (2026-11-29); dòng PASS chỉ minh hoạ cột — số đo thật của E2B / Novita / Prized xem `verified_note` của adapter (§10).

### 24.10 Lỗi thường gặp

| Triệu chứng | Nguyên nhân / cách sửa |
|---|---|
| `validate: HTTP 401` / `403` | Khoá sai, hết hạn, hoặc thiếu quyền (Daytona: tạo khoá có `write:sandboxes` + `delete:sandboxes`; Vercel: token scope Project và `VERCEL_PROJECT_ID` đúng). |
| `templates: template "x" is not in this account` | Template thuộc project/tài khoản khác: build ở tài khoản này, publish (E2B `team/name`), hoặc `--template` khác; sau đó **Đồng bộ** trên web. |
| `create: … concurrency limit reached (429)` | Tài khoản đã đầy sandbox đồng thời (E2B Hobby 10–20, Novita free 5). Xoá sandbox thừa ở console; Boxmes học hạn mức và tự quên sau `BOXMES_ACCOUNT_LEARNED_LIMIT_TTL` (24 h). |
| `create: … rate limited (429)` | Tạo quá nhanh: chạy lại với `--parallel 1`. Trong core, tài khoản bị cooldown theo `Retry-After`; box mới sang tài khoản kế. |
| `… quota/balance (402)` | Hết credit: nạp tiền ở console provider (E2B không thẻ: cả workspace bị khoá). |
| `create: Cannot specify Sandbox resources when using a snapshot` | Bản core cũ (trước v2.3). Bản này không gửi cpu/memory cho Daytona. |
| `exec: …` sau khi create PASS | Daemon trong sandbox chưa sẵn sàng hoặc mạng tới domain sandbox bị chặn (E2B `*.e2b.app`, Novita `*.sandbox.novita.ai`, Daytona proxy). Kiểm tra firewall/proxy ra ngoài của server. |
| `delete: … DELETE <id> BY HAND` | Sandbox còn chạy và tốn tiền: xoá ở console provider. `GET /v1/providers/<p>/servers` liệt kê sandbox của **mọi** tài khoản, `untracked: true` = không host Boxmes nào giữ. |
| `note: no database at …` | Chỉ tài khoản trong env được test; đặt `BOXMES_DATA_DIR` (hoặc chạy trong container) để gồm tài khoản thêm trên web. `database found but no master key` → đặt `BOXMES_MASTER_KEY`. |
| Web đăng nhập xong vẫn về `/login` | Cookie Secure qua http: đặt `BOXMES_INSECURE_COOKIE=1` (hoặc dùng HTTPS). |
| Terminal trên web không mở | `BOXMES_BROWSER_API` phải là URL trình duyệt gọi được, `BOXMES_DASHBOARD_URL` phải đúng origin của web (core chỉ cho origin đó mở WebSocket). Sandbox T3 không có terminal (§10) — dùng provider T2 + `BOXMES_PUBLIC_URL`. |

### 24.11 Thay đổi v2.3 liên quan (đã làm 2026-11-29)

- `GET /v1/providers/{id}/servers` liệt kê sandbox của **mọi** tài khoản: `{items, accounts}`, mỗi dòng có `account_id`, `account_label`, `account_ids`, `host_id` hoặc `untracked: true`; một tài khoản lỗi không che tài khoản khác (spec §13.7 #1).
- 429 trong exec / file / snapshot / pause-resume của shim T3 đang chạy được báo về tài khoản của box: rate limit → cooldown theo `Retry-After`, đầy concurrency → học hạn mức; box mới sang tài khoản kế, box hiện tại giữ tài khoản (sự kiện `provider_account.shim_throttled`, §13.7 #7).
- Hạn mức học được có `expires_at` (`BOXMES_ACCOUNT_LEARNED_LIMIT_TTL`, mặc định `24h`, `0` = không hết hạn); hết hạn thì Boxmes dò lại (sự kiện `provider_account.limit_expired`, §13.7 #5). Failover giữ nguyên.
- Adapter kiểm lại theo tài liệu công khai: Daytona (OpenAPI live `https://app.daytona.io/api-json`: `GET /snapshots` phân trang page/limit, `GET /sandbox` phân trang cursor, create **không gửi** cpu/memory/disk — size chọn snapshot dùng chung), E2B (`e2b-dev/infra` `spec/openapi.yml`: bỏ template build lỗi), Vercel (list dùng tham số `project`), Runloop bỏ khỏi chuỗi mặc định. Gọi thử route kiểm khoá với khoá giả (2026-11-29): Daytona, E2B, Novita, Prized, boxd.sh, Render, Vercel, Blaxel, boat, Agent 37, Upstash Box đều trả 401/403 đúng route — base URL + kiểu header xác thực khớp; Runloop: DNS `api.runloop.ai` không còn.
- Env khởi động: `BOXMES_BOOTSTRAP_ADMIN_EMAIL/_PASSWORD/_NAME`, `BOXMES_TELEGRAM_BOT_TOKEN`, `BOXMES_TELEGRAM_CHAT_ID`, `BOXMES_NOTIFY_EVENTS`, `BOXMES_NOTIFY_INFRA`.
- Test: `internal/e2e/v230_live_run_test.go`, `internal/sandbox/livecheck/livecheck_test.go`, `internal/sandbox/templates_test.go` (`TestDaytonaLiveSpecPagination`), `internal/sandbox/native_test.go` (`TestDaytonaDriver`).

**Chưa kiểm bằng khoá thật** (không có khoá trong môi trường build): vòng create → exec → file → delete của `sandbox-check` với từng provider; snapshot dùng chung `daytona-medium` / `daytona-large` theo tên; Daytona `toolbox` upload/download; boxd.sh, Vercel, Blaxel, boat, Agent 37, Upstash Box sau bước kiểm khoá. `docker compose up` chưa chạy trong môi trường này (không có Docker) — đã chạy `scripts/dev.sh` (core + web thật nối nhau).

## 25. v2.1 Thanh toán — ví credit trả trước, Polar, PAYMENT_REQUIRED, bậc nạp tiền, rate limit theo workspace (M15/M16, phần core)

Mặc định **tắt** (`BOXMES_BILLING` để trống hoặc `off`): tự host một người chạy y như trước — không ví, không trừ tiền, không `PAYMENT_REQUIRED`, route webhook trả 404. Bật bằng `BOXMES_BILLING=on` khi chạy SaaS. Workspace gói `unlimited` (`ws_default` của chủ máy chủ) **không bao giờ** bị tính phí. Hợp đồng API: `docs/api-contract-v1.md` mục "v2.1 additions"; test: `internal/e2e/v210_billing_test.go`, `internal/store/billing_test.go`, `internal/billing/billing_test.go`.

### 25.1 Mô hình

- **1 credit = $0.01.** Mỗi workspace có một ví, tạo khi dùng lần đầu, kèm **credit tặng một lần** `BOXMES_BILLING_FREE_CREDIT_USD` (mặc định $5; hạn dùng `BOXMES_BILLING_FREE_CREDIT_DAYS`, 0 = không hết hạn). Credit tặng được tiêu trước, cái sắp hết hạn tiêu trước; hết hạn thì phần chưa dùng bị trừ (dòng `expire`).
- **Giá bán trong ledger.** Mỗi dòng ledger có `price_usd` (giá bán) cạnh `amount_usd` (giá vốn): box pool `cpu × $0.006 + RAM(GB) × $0.003` mỗi giờ; box sandbox và VPS thuê theo giờ `giá vốn × 1.15`. Box pool đang ngủ chưa tính tiền đĩa.
- **Trừ tiền mỗi phút.** Sau mỗi nhịp ledger (`BOXMES_LEDGER_INTERVAL`, 1 phút) core cộng `price_usd` các dòng mới của từng workspace và trừ ví **đúng một lần** (con trỏ `metered_through` dời trong cùng giao dịch DB; phần lẻ dưới 1 credit được cộng dồn sang lần sau).
- **Cảnh báo số dư thấp**: dưới ngưỡng riêng của ví, hoặc `BOXMES_BILLING_LOW_PCT` (20%) của lần nạp/tặng gần nhất → sự kiện `billing.low_balance`, email cho owner workspace, và Telegram/email cho chủ máy chủ nếu bật sự kiện thông báo `billing` (chỉ hiện trong danh sách khi billing bật). Mỗi lần vượt ngưỡng báo một lần.
- **Hết tiền (số dư ≤ 0)**: sự kiện `billing.payment_required` + email; box `session` ngủ, box `task` chụp snapshot rồi ngủ, box `service` có mục duyệt `billing_grace` ("Cần anh") và ngủ khi hết ân hạn `BOXMES_BILLING_GRACE` (24 h) — duyệt = cho ngủ ngay. Tạo / fork / clone / restore / wake box trả **402 `PAYMENT_REQUIRED`**. Nạp tiền là gỡ ngay: sự kiện `billing.restored`, mục duyệt `billing_grace` đang mở chuyển `expired`.
- **Tự nạp**: bật trong `PUT /v1/billing/auto-topup`; khi số dư dưới ngưỡng, core trừ thẻ đã lưu qua cổng thanh toán (Polar: tạo order nháp + finalize — cần đã thanh toán qua checkout một lần và tổ chức Polar có tính năng `off_session_charges_enabled`). Thử tối đa 1 lần/giờ; lỗi nằm ở `auto_topup.last_error`.
- **Bậc theo nạp tiền**: tổng nạp (trừ hoàn tiền) ≥ `BOXMES_BILLING_UNLOCK_USD` ($10) → mở **URL công khai + egress mở** trên nền gói (trước `quota_overrides`). Free sau $10 đầu tiên được URL công khai. Hoàn tiền có thể khoá lại.
- **Sửa lỗ hổng v2.0**: `POST /v1/boxes` nhận `"public": true` và chuyển cờ này vào kiểm tra hạn mức — gói chưa có URL công khai → 403 `QUOTA_EXCEEDED` (`details.quota = "public_url"`).

### 25.2 API

| Route | Quyền | Việc |
|---|---|---|
| `GET /v1/billing` | `view` (cả viewer) | Số dư, credit tặng còn lại, tự nạp, cảnh báo / hết tiền, tốc độ tiêu 24 h + số ngày còn lại, bậc nạp, gói nạp, giá gói, bảng giá |
| `POST /v1/billing/checkout` `{pack:"20"}` hoặc `{plan:"pro"}` | `billing:write` | Tạo trang thanh toán; chuyển người dùng tới `url`. Credit vào khi webhook `order.paid` tới |
| `PUT /v1/billing/auto-topup` `{enabled, threshold_usd, amount_usd ≥ 5, low_balance_usd?}` | `billing:write` | Tự nạp + ngưỡng cảnh báo |
| `GET /v1/billing/transactions?type=&from=&to=&limit=` | `view` | Lịch sử: `topup`, `usage`, `grant`, `refund`, `adjust`, `expire` |
| `GET /v1/billing/invoices` | `view` | Hoá đơn do Polar (merchant of record) phát hành, có link PDF |
| `POST /v1/billing/portal` | `billing:write` | Link cổng khách hàng Polar (thẻ, biên lai, thuê bao) |
| `POST /v1/billing/webhooks/polar` | không auth, kiểm chữ ký | Webhook Polar, chống lặp theo `webhook-id` |
| `POST /v1/admin/workspaces/{id}/credits` `{amount_usd, reason, type?, expires_in_days?, idempotency_key?}` | admin nền tảng | Tặng (`grant`), trừ (`adjust`), ghi nhận thanh toán ngoài (`topup`) |

Quyền mới **`billing:write`**: owner, admin, vai trò billing; key workspace có scope `billing:write`. Admin được thêm `billing:read`. Gói nạp: 5 / 20 / 50 / 100 / 500 USD (= 500 … 50 000 credit). Gói tháng: Pro $20 (+ $20 credit/tháng), Team $99 (+ $100 credit/tháng). `GET /v1/plans` có thêm `price_usd_month`, `included_credit_usd`.

### 25.3 Cấu hình Polar (sandbox trước, production sau)

1. Tạo tổ chức trên **sandbox** https://sandbox.polar.sh (tách biệt với production https://polar.sh).
2. **Sản phẩm**: tối thiểu một sản phẩm **một lần, giá tuỳ khách** (pay what you want) → `BOXMES_POLAR_PRODUCT_TOPUP` (Boxmes truyền `amount` theo gói). Tuỳ chọn sản phẩm giá cố định cho từng gói → `BOXMES_POLAR_PRODUCT_PACK_5` … `_500`. Gói tháng: sản phẩm thuê bao tháng → `BOXMES_POLAR_PRODUCT_PRO`, `BOXMES_POLAR_PRODUCT_TEAM`.
3. **Access token**: Settings → Developers → tạo *organization access token* với quyền `checkouts:write`, `customer_sessions:write`, `orders:read`, `orders:write` → `BOXMES_POLAR_ACCESS_TOKEN`.
4. **Webhook**: Settings → Webhooks → endpoint `<BOXMES_PUBLIC_URL>/v1/billing/webhooks/polar`, định dạng *raw*, API version `2026-10`, sự kiện `order.paid`, `order.refunded`, `order.updated`, `subscription.active`, `subscription.revoked` (thêm `subscription.created`, `subscription.uncanceled` nếu muốn) → secret `whsec_…` vào `BOXMES_POLAR_WEBHOOK_SECRET`. Secret tạo trước 08/09/2026 (kiểu HMAC cũ của Polar) cũng được chấp nhận.
5. `.env`: `BOXMES_BILLING=on`, `BOXMES_BILLING_PROVIDER=polar`, `BOXMES_POLAR_SERVER=sandbox` (mặc định). Khởi động lại core; log in `billing on: provider polar` hoặc cảnh báo thiếu gì. `GET /v1/billing` → `provider_ready: true`.
6. Thử: `POST /v1/billing/checkout {"pack":"5"}` → mở `url`, trả bằng thẻ test của Polar sandbox → webhook tới → `GET /v1/billing` thấy +500 credit, `GET /v1/billing/invoices` có hoá đơn. Chạy được rồi mới đổi `BOXMES_POLAR_SERVER=production` + token/secret/sản phẩm production.

Phát triển không cần Polar: `BOXMES_BILLING_PROVIDER=fake` — checkout và tự nạp **thành công ngay**, đi qua đúng đường webhook (sự kiện ký giả định dạng Polar). Có thể tự gửi webhook dạng Polar ký bằng `BOXMES_POLAR_WEBHOOK_SECRET` (hoặc secret dev mặc định của fake). `BOXMES_BILLING_PROVIDER=paddle` hiện chỉ là chỗ giữ: mọi lệnh báo "not implemented".

### 25.4 Biến môi trường

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `BOXMES_BILLING` | `off` | `on` bật thanh toán |
| `BOXMES_BILLING_PROVIDER` | `polar` | `polar` \| `fake` \| `paddle` (chưa làm) |
| `BOXMES_BILLING_FREE_CREDIT_USD` | `5` | Credit tặng một lần mỗi workspace (0 = không tặng) |
| `BOXMES_BILLING_FREE_CREDIT_DAYS` | `0` | Hạn credit tặng (0 = không hết hạn) |
| `BOXMES_BILLING_GRACE` | `24h` | Ân hạn của box service khi hết tiền |
| `BOXMES_BILLING_LOW_PCT` | `20` | Ngưỡng cảnh báo (% lần nạp gần nhất) |
| `BOXMES_BILLING_UNLOCK_USD` | `10` | Tổng nạp mở URL công khai + egress mở |
| `BOXMES_PRICE_VCPU_HOUR` / `BOXMES_PRICE_GB_HOUR` | `0.006` / `0.003` | Giá bán box pool |
| `BOXMES_PRICE_MARKUP` | `1.15` | Hệ số giá box sandbox / VPS theo giờ |
| `BOXMES_POLAR_ACCESS_TOKEN` | — | Organization access token |
| `BOXMES_POLAR_WEBHOOK_SECRET` | — | Secret webhook `whsec_…` |
| `BOXMES_POLAR_SERVER` | `sandbox` | `sandbox` \| `production` |
| `BOXMES_POLAR_API_VERSION` | `2026-10` | Header `Polar-Version` |
| `BOXMES_POLAR_PRODUCT_TOPUP` | — | Sản phẩm giá tuỳ khách cho mọi gói |
| `BOXMES_POLAR_PRODUCT_PACK_{5,20,50,100,500}` | — | Sản phẩm giá cố định từng gói (tuỳ chọn) |
| `BOXMES_POLAR_PRODUCT_PRO` / `_TEAM` | — | Sản phẩm thuê bao tháng |

### 25.5 Rate limit theo workspace (M16)

Workspace gói free / pro / team: mọi key và phiên đăng nhập của workspace **dùng chung** một bucket cho từng nhóm endpoint — `read` (GET), `write`, `boxes:create` (tạo / fork / clone / restore), `exec` (exec, file, grep, job, log), `billing`, `agent` (/mcp, /a2a). Giới hạn = `rate_limit_per_minute` (`PUT /v1/admin/quotas`, mặc định 600/phút). Vượt → **429 `RATE_LIMITED`** + header `Retry-After` + `details {group, limit_per_minute}`. Gói `unlimited` giữ cách cũ (bucket theo agent / key / user); admin nền tảng không bị giới hạn. Bucket nằm trong bộ nhớ (mất khi khởi động lại, mỗi core một bộ).

### 25.6 Chưa kiểm chứng / còn thiếu

- **Chưa gọi Polar bằng token thật** — checkout, portal, order off-session, link hoá đơn và payload webhook viết theo tài liệu API 2026-10. Đã kiểm: `sandbox-api.polar.sh` trả 401 (token giả) cho `POST /v1/checkouts/`, `/v1/customer-sessions/`, `/v1/orders/` với `Polar-Version: 2026-10`, và 404 với version sai (nghĩa là version 2026-10 được nhận). Chữ ký webhook kiểm bằng vector chuẩn của Standard Webhooks.
- Paddle chỉ là stub; Stripe chưa làm.
- Chưa tính tiền lưu trữ (snapshot/volume), egress, box pool đang ngủ.
- Rate limit và `max_boxes_per_minute` vẫn trong bộ nhớ.
- ~~Web và SDK~~: xong 2026-12-02 (§25.7). Web chưa được xem bằng trình duyệt thật với core bật billing (mới kiểm bằng mock + smoke).
- Đã sửa 2026-12-02: `POST /v1/keys` từ chối scope `billing:write` ("unknown scope") dù quyền đã có; key workspace giờ nhận scope này.

### 25.7 Web và SDK

**Web** (dashboard):
- **Cài đặt › Thanh toán** (`/settings/billing`, mục "Thanh toán" ở sidebar; tab "Gói & hạn mức" chuyển sang `/settings?tab=plan`): số dư lớn + "còn ~N ngày" (runway) + tốc độ tiêu/ngày; credit tặng (tiêu trước) và credit đã nạp; tổng đã nạp; bậc nạp ($X / $10 → URL công khai + egress mở); gói nạp $5/$20/$50/$100/$500 → trang thanh toán của cổng (Polar), quay về `?checkout=success` thì tự đọc lại số dư; gói tháng Pro/Team → Nâng cấp; tự nạp (bật, ngưỡng, số tiền 5–1000, ngưỡng cảnh báo); lịch sử giao dịch (lọc theo loại); hoá đơn (PDF); nút **Quản lý thanh toán** (cổng khách hàng).
- Billing tắt (`BOXMES_BILLING=off`, tự host) → chỉ hiện thẻ "Thanh toán đang tắt trên máy chủ này"; workspace gói unlimited → "không bị tính phí".
- **Số dư trên top bar** (chỉ workspace bị tính phí), cập nhật trực tiếp qua SSE `billing.balance`; vàng khi dưới ngưỡng, đỏ khi hết.
- **Hộp thoại "Hết credit"** khi bất kỳ lệnh nào trả 402 `PAYMENT_REQUIRED` (số dư, nạp nhanh, link Thanh toán); **toast** khi 429 `RATE_LIMITED` ("thử lại sau N giây", nhóm endpoint).
- Quyền: nút ghi (nạp, tự nạp, cổng) cần `billing:write` (Owner, Admin, Billing) — người khác chỉ xem. Form tạo key workspace (Admin › API keys) có chọn scope, gồm `billing:write`.
- Mục duyệt `billing_grace` ("Cần anh"): link nạp credit, nút "Cho ngủ ngay". Thông báo: loại `billing` hiện khi core bật billing. Tạo box: công tắc **URL công khai** (khoá kèm lý do: chưa nạp đủ $10 hoặc gói không có). Admin › **Workspace**: bảng workspace + **Tặng credit** (tặng / trừ / ghi nhận thanh toán ngoài, hạn dùng, chống bấm hai lần bằng idempotency key).
- Mock (`BOXMES_MOCK=1`): kecon-team có ví đầy đủ, acme-labs hết tiền (thử 402), `?_mock_rate_limit=1` để thử 429, `BOXMES_MOCK_BILLING=off` để xem trạng thái tắt. `scripts/smoke.sh` có phần v2.1.

**SDK**:

```python
from boxmes import Boxmes, PaymentRequired, RateLimited
bx = Boxmes()
bx.billing()                                   # số dư, runway, tự nạp, bậc nạp, gói nạp
bx.checkout(20) ; bx.checkout(plan="pro")      # trả về url trang thanh toán
bx.set_auto_topup(True, threshold_usd=5, amount_usd=20)
bx.transactions(type="usage"); bx.invoices(); bx.portal()
bx.create_box("base", public=True)
try: bx.create_box("base")
except PaymentRequired as e: print(e.balance_usd, e.billing_url)   # 402, không tự thử lại
# admin nền tảng: bx.grant_credits("ws_…", 10, "quà chào mừng", expires_in_days=30)
```

TypeScript: `billing()`, `checkout({ pack: 20 })`, `setAutoTopup({...})`, `transactions()`, `invoices()`, `portal()`, `grantCredits(ws, {...})`, `createBox({ public: true })`; lỗi `PaymentRequired`, `RateLimited` (đều kế thừa `BoxmesError`; 429 tự thử lại theo `Retry-After`).
Test: `sdk/python/tests/test_billing.py` và `sdk/typescript/test/sdk.test.ts` tự chạy một core `BOXMES_BILLING=on BOXMES_BILLING_PROVIDER=fake` từ `core/bin` (hoặc `BOXMES_TEST_BILLING_URL`).

## 26. v2.2 An toàn & chống lạm dụng (M18 P0, phần core)

Mặc định **tắt** — tự host chạy y như trước. Bật bằng `BOXMES_TRUST=on` **trước khi mở đăng ký cho người lạ** (checklist spec §7). Hợp đồng API: `docs/api-contract-v1.md` mục "v2.2 trust & safety"; test `internal/e2e/v220_trust_test.go`.

### 26.1 Bật lên thì có gì

| Lớp | Hành vi | Biến môi trường |
|---|---|---|
| Đăng ký | Chặn email dùng một lần (danh sách `internal/manager/trust_disposable.txt`, khớp cả subdomain) → 400 `INVALID` `details.reason=disposable_email` | `BOXMES_TRUST_BLOCK_DISPOSABLE` (1), `BOXMES_TRUST_DISPOSABLE_DOMAINS`, `BOXMES_TRUST_ALLOW_DOMAINS` |
| Đăng ký | Tối đa N tài khoản / IP / 24 h → 429 `RATE_LIMITED` (đếm trong bộ nhớ, mỗi core) | `BOXMES_TRUST_SIGNUPS_PER_IP` (3; 0 = không giới hạn) |
| Tạo box | Chủ workspace chưa xác thực email → 403 **`EMAIL_UNVERIFIED`** (mã lỗi mới; admin nền tảng và `ws_default` được miễn) | `BOXMES_TRUST_REQUIRE_VERIFIED` (1) |
| Mạng | Chặn TCP ra cổng 25 trên mọi box (ACL Incus / nftables), kể cả box không có allowlist | `BOXMES_EGRESS_BLOCK_PORTS` (`25`; `none` = không chặn) |
| Phát hiện | Box giữ ≥ 90% số vCPU suốt 30 phút (không tụt dưới 80% ngưỡng) → báo cáo `mining`. Workspace **chưa tin cậy** (Free / chưa nạp tới bậc mở khoá $10): box ngủ + workspace bị khoá. Workspace đã nạp / trả phí: chỉ mở báo cáo để admin xem. Mỗi box một báo cáo khi còn mở | `BOXMES_TRUST_CPU_PCT` (90), `BOXMES_TRUST_CPU_MINUTES` (30), `BOXMES_TRUST_AUTO_SUSPEND` (1) |
| Thông báo | Loại thông báo mới `abuse` (Telegram/email cho chủ máy chủ) | bật trong Cài đặt › Thông báo |

Giới hạn gói Free của spec (≤1 vCPU / 2 GB, TTL ≤ 2 h, egress allowlist, không URL công khai trước khi nạp $10) đã có sẵn từ hạn mức gói (v2.0) và bậc nạp (v2.1).

### 26.2 Kill switch & hàng chờ báo cáo (admin nền tảng)

| Route | Việc |
|---|---|
| `POST /v1/admin/workspaces/{id}/suspend` `{reason, keep_boxes?, report_id?, notify_owner?}` | Khoá workspace: ngủ mọi box đang chạy, ghi `suspended_reason/at/by`, email cho owner. Thành viên chỉ còn đọc; tạo / wake box bị từ chối |
| `POST /v1/admin/workspaces/{id}/unsuspend` `{note?}` | Gỡ khoá (box vẫn ngủ tới khi wake) |
| `POST /v1/abuse/reports` (không cần đăng nhập) `{kind, url?, box_id?, email?, detail}` | Form abuse@: URL gateway được khớp ra box; trả 202 `{id, status:"received"}` và không tiết lộ có khớp box hay không; 10 lần/giờ/IP; IP người báo chỉ lưu dạng hash |
| `GET /v1/admin/abuse/reports?status=open` · `GET …/{id}` | Hàng chờ (mới nhất trước) |
| `POST /v1/admin/abuse/reports/{id}/resolve` `{action, note}` | `dismiss` · `noted` · `sleep_box` · `terminate_box` · `suspend_workspace` |

Kind: `mining`, `port_scan`, `smtp`, `phishing`, `malware`, `other`. Nguồn: `detector`, `public`, `admin`. Bảng mới `abuse_reports` (migration `007_trust.sql`).

### 26.3 Chưa làm / lưu ý

- Chưa phát hiện **quét cổng** (cần conntrack / đếm SYN trên host) và **kết nối tới pool đào coin** đã biết — boxd chưa gửi dữ liệu kết nối.
- **IP thật sau proxy (2026-12-03)**: đặt `BOXMES_TRUSTED_PROXIES` = danh sách CIDR / IP của proxy đứng trước core, hoặc lối tắt `private` (loopback + mạng nội bộ: compose, Render, k8s) và `cloudflare` (dải IP edge Cloudflare, khi đó mới tin `Cf-Connecting-Ip`). Core đi `X-Forwarded-For` **từ phải sang trái**, bỏ qua hop tin cậy, lấy địa chỉ đầu tiên không tin cậy làm IP khách; request đến thẳng từ IP không tin cậy thì dùng `RemoteAddr`, mặc kệ header → không giả được. Để trống = hành vi cũ (phần tử đầu `X-Forwarded-For`, giả được) và core in cảnh báo khi `BOXMES_TRUST=on`. Áp dụng cho IP đăng ký/đăng nhập, giới hạn đăng ký theo IP, form abuse, `last_used_ip` của key và IP trong audit. Lưu ý web: proxy Next chuyển tiếp `X-Forwarded-For` của trình duyệt, nên IP đi ra của máy chạy web cũng phải nằm trong danh sách (cùng mạng nội bộ thì `private` là đủ). Test: `internal/api/clientip_test.go`.
- boxd cũ bỏ qua `block_ports` (cần cập nhật boxd trên host để chặn cổng 25).
- Bộ đếm IP và bộ phát hiện chạy trong bộ nhớ một core.
- Web: chưa có màn Admin › Lạm dụng, nút khoá/gỡ khoá ở Admin › Workspace, thông báo `EMAIL_UNVERIFIED` thân thiện; SDK chưa có hàm cho các route mới.

## 27. v2.2 Webhook khách hàng, email giao dịch (M19) & nhật ký audit workspace (M20)

Hợp đồng API: `docs/api-contract-v1.md` mục "v2.2 customer webhooks, transactional email, workspace audit"; test `internal/e2e/v222_webhooks_test.go`, `internal/manager/webhooks_test.go`. Không cần bật gì: webhook chỉ gửi khi workspace tự đăng ký endpoint (`BOXMES_WEBHOOKS=off` để tắt hẳn).

### 27.1 Webhook khách hàng

Mỗi workspace đăng ký URL HTTPS + chọn sự kiện; core ký từng lần gửi, thử lại ~24 h, giữ lịch sử, tự tắt endpoint hỏng. Quyền mới **`webhooks:write`** (owner, admin) và scope key `webhooks:write`.

| Route | Việc |
|---|---|
| `GET /v1/webhooks/event-types` | Danh mục sự kiện (17 loại) |
| `GET /v1/webhooks` · `POST /v1/webhooks` `{url, events, description?, enabled?}` | Danh sách / tạo. Tạo trả **`secret` một lần** (`whsec_…`); sau đó chỉ còn `secret_preview` |
| `GET` · `PATCH` · `DELETE /v1/webhooks/{id}` | Xem (kèm sức khoẻ: `consecutive_failures`, `last_status`, `last_success_at`) / sửa `url, events, description, enabled` / xoá. `enabled=false` = tạm dừng (`disabled_reason=paused`); `enabled=true` bật lại và đặt lại bộ đếm lỗi |
| `POST /v1/webhooks/{id}/rotate-secret` | Secret mới; secret cũ vẫn ký thêm (chữ ký `v1=` thứ hai) trong 24 h để bên nhận đổi không mất sự kiện |
| `POST /v1/webhooks/{id}/test` `{event?}` | Gửi ngay một sự kiện mẫu đã ký (`webhook.test` hoặc giả một loại trong danh mục, `data.test=true`), một lần, trả về delivery |
| `GET /v1/webhooks/{id}/deliveries?status=&event=&limit=` | Lịch sử gửi (mới nhất trước, giữ 30 ngày) |
| `GET /v1/webhooks/deliveries/{delivery_id}` · `POST …/redeliver` | Chi tiết từng lần thử (mã HTTP, thời gian, 1 KiB đầu của phản hồi) / gửi lại thủ công (cùng `event id`, delivery mới, một lần) |

**Sự kiện:** `box.created|running|sleeping|terminated|failed`, `job.finished` (`data.status` done/failed/canceled, `exit_code`), `budget.threshold` (đạt 80% ngân sách), `approval.created`, `billing.low_balance|payment_required|restored|topup|auto_topup_failed`, `quota.exceeded` (`data.quota, limit, used`; tối đa 1 lần / workspace / hạn mức / 10 phút), `abuse.detected`, `workspace.suspended|unsuspended`. Đăng ký bằng tên đúng, `box.*` hoặc `*`. **Không** gửi `abuse.reported` (báo cáo từ form công khai) để không báo động người bị báo cáo.

**Gói tin:** `POST` JSON `{id: "evt_…", type, created_at, workspace_id, data}` — `id` giữ nguyên qua mọi lần thử và gửi lại (bên nhận khử trùng theo `id`); sự kiện box có `data.box {id, slug, name, status, lifecycle, template, provider, region, agent_id, url, spent_usd, created_at}`. Header: `X-Boxmes-Event`, `X-Boxmes-Event-Id`, `X-Boxmes-Delivery`, `X-Boxmes-Timestamp`, `X-Boxmes-Signature: t=<unix>,v1=<hex>`.

**Kiểm chữ ký (bên nhận):** `hex(HMAC-SHA256(key = secret nguyên chuỗi "whsec_…", msg = "<t>." + raw body))`, so với từng `v1=`, từ chối nếu `|now − t| > 5 phút`. SDK có sẵn `verify_webhook` / `verifyWebhook`.

```python
from boxmes import verify_webhook
ok = verify_webhook(secret, request.headers["X-Boxmes-Signature"], request.body)  # tolerance 300 s
```

**Thử lại:** lần đầu gửi ngay; lỗi (không phải 2xx, timeout 10 s, chuyển hướng 3xx) → thử lại sau 30s, 2m, 10m, 30m, 1h, 2h, 4h, 8h, 8h (±10%) ≈ 24 h. Hết lượt → delivery `failed`, `consecutive_failures+1`. **10** delivery thất bại hẳn liên tiếp (hoặc một lần trả **410 Gone**) → endpoint tự tắt (`disabled_reason=auto_disabled`), ghi sự kiện `webhook.disabled`, email cho owner. Test và gửi lại thủ công không tính lỗi.

**An toàn:** chỉ `https://`; không có user:pass trong URL; chặn `localhost`, `*.internal`, `*.local` và IP nội bộ / loopback / link-local / 169.254.169.254 / CGNAT — kiểm cả lúc tạo và lúc kết nối (IP sau khi phân giải, chống DNS rebinding); không theo redirect. Tự host gửi vào mạng nội bộ: `BOXMES_WEBHOOK_ALLOW_PRIVATE=1`, `BOXMES_WEBHOOK_ALLOW_HTTP=1` (**không bật trên SaaS**). Secret được mã hoá bằng master key của core.

**Hạn mức gói** `max_webhooks`: Free 2, Pro 10, Team 25, unlimited không giới hạn (ghi đè được qua `quota_overrides`).

Biến môi trường: `BOXMES_WEBHOOKS`, `BOXMES_WEBHOOK_TIMEOUT` (10s), `BOXMES_WEBHOOK_RETRY_SCHEDULE`, `BOXMES_WEBHOOK_DISABLE_AFTER` (10), `BOXMES_WEBHOOK_RETENTION_DAYS` (30), `BOXMES_WEBHOOK_ALLOW_HTTP`, `BOXMES_WEBHOOK_ALLOW_PRIVATE`. Bảng mới `webhook_endpoints`, `webhook_deliveries` (migration `008_webhooks_audit.sql`); vòng nền `webhooks` (10 s).

### 27.2 Email giao dịch

Mọi email gửi khách đi qua một chỗ (`internal/manager/mailtx.go`), nội dung từ catalog i18n `mail.<loại>.subject/body` (vi/en/zh/ja):

| Loại | Khi nào |
|---|---|
| `verify` | Đăng ký / gửi lại xác thực |
| `reset` | Quên mật khẩu |
| `welcome` (mới) | Vừa xác thực email |
| `workspace_invite` · `platform_invite` | Mời vào workspace / mã mời nền tảng |
| `low_balance` · `payment_required` | Số dư dưới ngưỡng / hết credit (v2.1, nay theo ngôn ngữ người nhận) |
| `payment_received` (mới) | Nạp credit thành công (biên nhận: số tiền, số dư mới, link hoá đơn) |
| `payment_failed` (mới) | Tự nạp không trừ được tiền |
| `webhook_disabled` (mới) | Endpoint webhook bị tự tắt |
| `workspace_suspended` | Kill switch (M18) |

**Ngôn ngữ:** `locale` của người nhận (trường mới của user — lấy từ `Accept-Language` lúc đăng ký, đổi bằng `PATCH /v1/auth/me {"locale":"vi"}`) → `Accept-Language` của request → `BOXMES_MAIL_LOCALE` → `en`. **Thay đổi hành vi:** email billing cho owner trước đây theo `settings.locale` (mặc định vi); nay người chưa có locale nhận tiếng Anh trừ khi đặt `BOXMES_MAIL_LOCALE=vi`.

**Kênh gửi** (`BOXMES_MAIL_PROVIDER`):
- `smtp` (mặc định) — SMTP ở Cài đặt › Thông báo; chưa cấu hình thì in ra log (như cũ).
- `resend` — `BOXMES_RESEND_API_KEY`, `BOXMES_MAIL_FROM`.
- `hook` — `POST` JSON `{id, kind, to, locale, subject, text, created_at}` tới `BOXMES_MAIL_HOOK_URL`, ký `X-Boxmes-Signature` bằng `BOXMES_MAIL_HOOK_SECRET` (cùng thuật toán webhook khách) — để anh gửi bằng hệ thống riêng (Postmark/SES template, CRM…).

### 27.3 Nhật ký audit workspace (M20 P0)

- Bảng `events` là **chỉ ghi thêm**: không API nào sửa/xoá; chỉ job giữ hạn (`audit_retention`, mỗi giờ) xoá dòng quá hạn. Cột mới `ip` = IP người gọi API (trống với hành động của chính core).
- `GET /v1/workspaces/current/audit` (owner, admin, auditor; scope key `audit:read`): mỗi dòng là event cũ cộng `actor_kind` (user/key/agent/admin/system/other), `actor_label` (email, tên key, tên agent), `ip`, `target {kind, id}` (box, agent, webhook, approval, abuse_report…), `outcome` (success/failure). Lọc: `actor`, `actor_kind`, `type` (tiền tố), `types` (danh sách đúng), `box`, `agent`, `ip`, `q` (chữ trong message), `from`, `to`, `limit` (≤ 1000). Phân trang: `next_cursor` → `?before=`.
- `GET /v1/workspaces/current/audit/export?format=csv|json` (json = NDJSON): cùng bộ lọc, cũ nhất trước, tối đa 50 000 dòng; ghi sự kiện `audit.exported`.
- Thời gian giữ theo gói `audit_retention_days`: Free/Pro 90 ngày, Team 365, unlimited (`ws_default`) giữ mãi; ghi đè từng workspace bằng `quota_overrides.audit_retention_days`. Sự kiện cấp nền tảng (`workspace_id` trống) không bị xoá.

### 27.4 Chưa làm / lưu ý

- Hàng đợi webhook nằm trong DB nhưng cờ "đang gửi" ở bộ nhớ một core — chạy nhiều core có thể gửi trùng (bên nhận khử trùng theo `id`).
- Chưa có Slack/Discord (P1), chưa có thông báo theo từng thành viên.
- Email chỉ dạng text (chưa HTML template); Resend/hook chưa thử với tài khoản thật.
- Audit chưa có chuỗi hash kiểm chứng (P2), chưa xuất toàn bộ dữ liệu workspace / xoá tài khoản GDPR (P1).
- Đường dẫn audit giữ quy ước `/v1/workspaces/current/audit` (không thêm bí danh `/v1/workspace/audit`).

## 28. v2.4 Hộp thư góp ý trong app (công cụ tạm cho dev)

Widget nhỏ ở dashboard để chủ dự án chụp màn hình, khoanh lỗi, ghi chú rồi gửi; agent dev kéo báo cáo về và xử lý. Đây là **công cụ tạm** cho giai đoạn phát triển, không phải tính năng bán cho khách. Hợp đồng API: `docs/api-contract-v1.md` mục "v2.4 in-app feedback inbox"; test `internal/e2e/v240_feedback_test.go`, `internal/manager/feedback_test.go`.

### 28.1 Bật cho ai

`BOXMES_FEEDBACK`:

| Giá trị | Ai thấy widget / gửi được |
|---|---|
| (trống) hoặc `admin` | Chỉ quản trị nền tảng (mặc định) và admin key |
| `all` | Mọi người đã đăng nhập |
| `off` | Không ai (route trả 403 `POLICY_DENIED`) |

`GET /v1/auth/me` có thêm `feedback: true|false` — web dựa vào đó để hiện nút.

### 28.2 Dùng trên web

- Nút tròn nhỏ góc phải dưới (trên mobile nằm trên thanh tab) hoặc **Alt+Shift+F** ở bất kỳ trang nào.
- Bấm → chụp phần đang thấy của trang ngay trên trình duyệt (`html-to-image`, nạp lười; nút tự ẩn khi chụp) → mở bảng: vẽ **khung** / **bút** màu đỏ, hoàn tác, xoá nét; dán thêm ảnh (**Ctrl+V**) hoặc tải tệp (tối đa 3 ảnh, tự nén WebP/JPEG ≤ ~1,5 MB); chọn loại **Lỗi / Góp ý / Bổ sung**, tiêu đề, mô tả → Gửi → toast "Đã gửi góp ý fb_…".
- Tự đính kèm (`context`): URL + route, tiêu đề trang, viewport/màn hình/DPR, user agent, ngôn ngữ, workspace, commit của bản build web (`NEXT_PUBLIC_BOXMES_COMMIT`, lấy từ `BOXMES_COMMIT` / `RENDER_GIT_COMMIT` lúc build; trống thì bỏ), ~20 lỗi console gần nhất và ~20 request thất bại gần nhất (status ≥ 400 hoặc lỗi mạng; giá trị query nhạy cảm như `token`, `key` bị che, không ghi body).
- Quản trị nền tảng xem ở **Nền tảng › Góp ý** (`/admin/feedback`): lọc Mới / Đang xử lý / Xong, mở chi tiết (ảnh, mô tả, ngữ cảnh, lỗi console, request lỗi, JSON đầy đủ), đổi trạng thái, ghi chú phản hồi, nút **Xuất JSON**.

### 28.3 API

| Route | Việc |
|---|---|
| `POST /v1/feedback` | Gửi báo cáo (cần đăng nhập + được bật). JSON `{kind, title, body?, context?, images?: [{mime?, data(base64, nhận cả data: URL)}]}` hoặc `multipart/form-data` (`kind, title, body, context` dạng chuỗi JSON, tệp `images`). → 201 `{id: "fb_…", status: "new", images}` |
| `GET /v1/admin/feedback?status=&since=&limit=&offset=` | Hộp thư, mới nhất trước (không kèm byte ảnh; `images: [{n, mime, size}]`) |
| `GET /v1/admin/feedback/{id}` | Một báo cáo (kèm `user_email`) |
| `GET /v1/admin/feedback/{id}/images/{n}` | Byte ảnh thứ n (1-3) |
| `PATCH /v1/admin/feedback/{id}` `{status?, note?}` | `status`: `new` · `in_progress` · `done`; `note` = ghi chú phản hồi |
| `GET /v1/admin/feedback/export?status=&since=` | Toàn bộ báo cáo khớp lọc **kèm ảnh base64** (tối đa 500 / lần, `offset` để lấy tiếp) |

Giới hạn: tối đa 3 ảnh (JPEG/PNG/WebP/GIF, nhận theo nội dung chứ không theo tên), 2 MB / ảnh, 10 MB / request, `context` ≤ 64 KB và phải là object JSON, tiêu đề ≤ 200 byte, mô tả ≤ 10 000 byte (không có tiêu đề thì lấy dòng đầu mô tả); **30 báo cáo / giờ / người** (admin key tính là một người gửi). Route admin cần quản trị nền tảng hoặc admin key. Bảng mới `feedback`, `feedback_images` (migration `009_feedback.sql`); sự kiện `feedback.created`, `feedback.updated`. SDK: `send_feedback`, `feedback_list`, `feedback`, `update_feedback`, `export_feedback` (TS: `sendFeedback`, `feedbackList`, `feedback`, `updateFeedback`, `exportFeedback`).

### 28.4 Agent dev kéo báo cáo về

```bash
BOXMES_GW_URL=https://gw.boxs.tech BOXMES_ADMIN_KEY=… scripts/feedback-pull.sh            # báo cáo "new" → ./feedback-inbox
FEEDBACK_STATUS=all scripts/feedback-pull.sh /tmp/fb                                       # mọi trạng thái
FEEDBACK_MARK=in_progress scripts/feedback-pull.sh                                         # tải xong đánh dấu "đang xử lý"
```

Mỗi báo cáo thành `feedback-inbox/<fb_id>/report.json` + `report.md` + `image-<n>.<ext>`, kèm `INDEX.md` và bản export nguyên vẹn `export-<thời điểm>.json`. `feedback-inbox/` đã gitignore. Key gửi qua header từ stdin (`curl -H @-`), không hiện trên dòng lệnh. Sửa xong: `PATCH /v1/admin/feedback/{id} {"status":"done","note":"commit …"}`.

### 28.5 Lưu ý

- **Bản hosted (Render free) dùng SQLite trong `/tmp/data`, bị xoá mỗi lần deploy** → trước mỗi lần redeploy phải chạy `scripts/feedback-pull.sh` với `FEEDBACK_STATUS=all` (hoặc bấm Xuất JSON) để giữ báo cáo. Chưa có lệnh nhập lại bản export.
- Ảnh chụp do trình duyệt dựng lại từ DOM: canvas/iframe/video và ảnh khác origin có thể trống; chụp hỏng thì bảng vẫn mở để dán/tải ảnh.
- Bộ đệm lỗi console / request chỉ ghi từ lúc trang được nạp; không ghi body.
- Công cụ tạm: chưa có thông báo (email/webhook) khi có báo cáo mới, chưa gắn với hệ thống ticket.

## 29. v2.4 Bảng Hạ tầng — tóm tắt tài khoản theo provider

`GET /v1/admin/providers` có thêm trường cho bảng Hạ tầng (một hàng mỗi provider, mở ra thấy từng API key): `accounts_broken`, `accounts_disabled`, `primary_account` (tài khoản đủ điều kiện có ưu tiên nhỏ nhất), `last_check_at`, `next_expiry_at`, `credit_usd`, và với provider sandbox `sandboxes_running`, `slots_used` / `slots_limit` (mỗi `limit_group` tính một lần, giới hạn chặt nhất của nhóm), `slots_partial`, `templates_known` / `templates_missing`. Toàn bộ là trường thêm, không đổi trường cũ; chi tiết ở `docs/api-contract-v1.md` "v2.4 infra table summary". `sandbox.Info.notes` nay luôn là mảng (bỏ `omitempty`). Web: tab Tài khoản / Provider & host / Sandbox API dùng chung bảng này (công tắc Bảng/Thẻ), xem `docs/boxmes-ui-spec-v2.md` §16.


## 30. v2.4 Chọn đúng provider khi tạo box (`requirements.provider`)

Trường mới (tuỳ chọn) trong `requirements` của `POST /v1/recommend`, `POST /v1/boxes`, `POST /v1/quote`: `"provider": "e2b"` ghim box vào một provider. Phương án của provider khác nằm ở `rejected` với lý do `provider <x> ≠ <ghim>`.

- Lý do: E2B, Prized và boxd.sh cùng dùng region `global`, nên chỉ truyền `region` không phân biệt được provider; nút "Tạo với phương án này" của dashboard có thể tạo box ở provider khác (đã gặp khi test sandbox thật 2026-12-04).
- Box đã ghim **không** rơi về Scheduler v1 hay provider kế tiếp trong chuỗi: tạo lỗi thì box `failed` với `NO_CAPACITY` ("no placement on provider …"). Xoay vòng giữa các key/tài khoản **trong** provider đó (M29-S) vẫn giữ nguyên.
- Không ghim (mặc định) thì hành vi như cũ: chọn phương án tốt nhất, lỗi thì chuyển provider kế tiếp.
- Test: `selector.TestRankProviderPin`, `e2e.TestV24ProviderPin` (ba sandbox giả cùng region `global`: ghim provider đắt vẫn đặt đúng chỗ; không ghim chọn rẻ nhất; ghim provider hỏng → `failed`, không tạo sandbox ở provider khác).
- Web: luồng Tạo box mới (bước "Ở đâu") gửi `requirements.provider` khi người dùng chọn một provider cụ thể; "Tự chọn tốt nhất" không gửi.
- **Sửa lỗi cùng đợt (2026-12-04):** key env giữ chỗ (vd. `E2B_API_KEY` ngắn, bị provider từ chối) làm mỗi lần core khởi động lại đặt provider `connected=false`, che mất các key tốt chủ dự án đã thêm ở dashboard → box ghim E2B/Novita/Prized bị `NO_CAPACITY`, danh sách sandbox báo "chưa kết nối". Nay provider vẫn được coi là đã kết nối khi còn một tài khoản bật, có khoá riêng (không phải khoá cấp provider) và không `auth_failed`; health/catalog dùng cùng điều kiện. Test `e2e.TestV24BadEnvTokenKeepsHealthyAccounts`. Nên xoá các biến `E2B_API_KEY`/`NOVITA_API_KEY`/`PRIZED_API_KEY` giữ chỗ trên Render.
- **Sửa lỗi cùng đợt (2026-12-04, Daytona):** Daytona trả 403 "Region eu is not available to the organization" khi tổ chức không dùng được vùng đó. Trước đây bị hiểu là "key bị từ chối" → tài khoản thành `auth_failed` và cả provider bị bỏ qua. Nay `sandbox.wrapErr` nhận diện "region … not available/not allowed" (403/400/422) thành lỗi vùng (`IsRegionUnavailable`), provhealth xếp lớp `invalid` (không đụng trạng thái tài khoản), và lần đặt tiếp theo chỉ loại vùng đó (`exclude["region:<p>|<r>"]`), thử vùng khác của cùng provider. Test `e2e.TestV24RegionUnavailableIsNotAuth`, `sandbox.TestWrapErrRegionUnavailable`, `provhealth.TestClassifyRegionUnavailable`.
- **Ước tính lúc tạo:** `estimate` trong response `POST /boxes` (trước khi đặt xong) của box có `requirements` nay lấy từ cùng bảng xếp hạng (`kind: sandbox`, giá provider đã ghim) thay vì danh sách Scheduler v1 (trước đây box ghim E2B báo "burst Novita $0.0763/h").

## 31. v2.4 Vòng đời host sandbox (sửa lỗi 2026-12-04)

- **`GET /v1/hosts/{id}`** (quản trị): trả một host như một dòng của `GET /v1/hosts`; host đã huỷ vẫn trả về với `status: "deleted"` để xác nhận host đã mất sau khi xoá box. Trước đây trả `405`.
- **Tạo sandbox thất bại không còn để lại hàng `down`:** khi mọi tài khoản/vùng đều từ chối, hàng host được đóng thành `deleted` (ở provider không có gì, không có `provider_ref`). Gặp thật: Daytona vùng `eu` bị từ chối để lại `host_nfygwhtm6ukc`, `host_6yks6xhbi7sm` (đã xoá bằng API sau khi deploy bản sửa).
- **Xoá box sandbox luôn huỷ host của nó:** Daytona trả `409 Sandbox state change in progress` khi DELETE ngay sau khi sandbox vừa chạy lệnh → host trước đây ở `ready` (sự cố `host_8fewp3k74v5z`). Nay `adapter.Destroy` thử lại 409 với backoff tới 90 s. Box bị xoá khi đang provisioning cũng huỷ host sandbox nó vừa nhận.
- Test: `sandbox.TestDestroyRetriesStateConflict`, `sandbox.TestDestroyGivesUpOnLastingConflict`, `e2e.TestV24ProviderPin` (không còn host `down` sau tạo lỗi; `GET /hosts/{id}` trả `deleted`, 401/403 với key agent, 404 khi không có).


## 32. v2.4 Growth — chiến dịch mã mời, giới thiệu bạn bè, waitlist công khai, funnel (M17)

Chủ dự án duyệt 2026-12-05. Hợp đồng API: `docs/api-contract-v1.md` mục "v2.4 growth (M17)"; test `internal/e2e/v240_growth_test.go`, `internal/store/growth_test.go`. Bảng/cột mới ở migration `010_growth.sql` (chỉ `ADD COLUMN` + bảng mới — dữ liệu cũ giữ nguyên; `GET /v1/health` có thêm `schema` = migration mới nhất đã chạy).

### 32.1 Chiến dịch & kênh trên mã mời

- `POST /v1/admin/invites` nhận thêm `campaign`, `channel` (chuẩn hoá thành chữ thường, chữ/số/`-_.`, ≤ 60 ký tự; "Launch Week" → `launch-week`).
- `POST /v1/admin/invites/bulk {count 1..1000, campaign, channel, max_uses, expires_in_hours, note}` → `{count, codes}`.
- `POST /v1/admin/invites/email {emails | text, campaign, channel, expires_in_hours (mặc định 14 ngày), note}` → mỗi địa chỉ một mã dùng một lần. `text` là danh sách dán (phẩy, chấm phẩy, khoảng trắng, xuống dòng; tự bỏ trùng; tối đa 500). Có cấu hình mail → gửi luôn (`sent`). **Chưa cấu hình mail → không lỗi**: vẫn tạo mã, trả `email_not_configured: true` + từng `code`/`link` để phát cách khác.
- `GET /v1/admin/invites` có thêm `campaign`, `channel`, `stats {signed_up, verified, first_box, paid}` cho từng mã.
- Link trong mail mời vẫn là `/signup?invite=CODE`; web nhận cả `?code=` lẫn `?invite=`.

### 32.2 Ghi nguồn (attribution)

`POST /v1/auth/signup` và `POST /v1/waitlist` nhận thêm `ref`, `utm_source`, `utm_medium`, `utm_campaign`. Mỗi tài khoản có một hàng `signup_attribution`: mã mời đã dùng (+ campaign/channel của mã), UTM, mã giới thiệu, người giới thiệu (`users.referred_by`), **băm** IP đăng ký (không lưu IP thô), thời điểm vào waitlist. Quy tắc:
- campaign = campaign của mã mời, nếu không có thì `utm_campaign`; channel = channel của mã mời, nếu không có thì `utm_source`, nếu vẫn trống mà có `ref` thì `referral`.
- Người từng ở waitlist: lấy UTM / mã giới thiệu lần đầu (first-touch) từ hàng waitlist; **mã chia sẻ của waitlist trở thành mã giới thiệu cá nhân**; ai đã đăng ký bằng mã đó khi chủ mã còn ở waitlist sẽ được gán `referred_by` cho tài khoản mới.

### 32.3 Giới thiệu bạn bè & thưởng

- Mỗi người dùng có một mã cá nhân (`R` + 6 ký tự, tạo lúc đăng ký hoặc lần đầu gọi `GET /v1/referrals/me`). Link: `/signup?ref=CODE` (và `/waitlist?ref=CODE`).
- `GET /v1/referrals/me` (cần đăng nhập bằng tài khoản, không dùng được admin key) → `{code, link, waitlist_link, signed_up, paid, rewarded, earned_usd, referrer_usd, referee_usd, credit_days, max_rewards, enabled, referred: [{email (che), joined_at, verified, paid, reward}]}`.
- **Thưởng**: khi người được giới thiệu nạp tiền thành công **lần đầu** (đơn `order.paid` qua Polar/fake, hoặc admin ghi `type: topup` = thanh toán ngoài) → quyết định **một lần duy nhất** cho mỗi người được giới thiệu (bảng `referral_rewards`, UNIQUE theo người được giới thiệu):
  - cộng `BOXMES_REFERRAL_REFERRER_USD` (mặc định **$5** — spec không ghi số, agent chọn, ghi rõ ở đây) dạng credit tặng (`grant`) vào workspace sở hữu lâu nhất của người giới thiệu; tuỳ chọn `BOXMES_REFERRAL_REFEREE_USD` (mặc định 0) cho người được giới thiệu;
  - hết hạn theo `BOXMES_REFERRAL_CREDIT_DAYS`, mặc định **bằng `BOXMES_BILLING_FREE_CREDIT_DAYS`** (cùng chính sách với credit khuyến mãi; 0 = không hết hạn);
  - **chống lạm dụng**: tự giới thiệu (cùng tài khoản, cùng hộp thư sau khi bỏ `+tag`/dấu chấm gmail, hoặc nạp vào chính workspace của người giới thiệu) → `rejected self_referral`; cùng IP đăng ký (băm) → `rejected same_ip`; email dùng một lần (dùng lại bộ lọc M18) → `rejected disposable_email`; người giới thiệu đã đủ `BOXMES_REFERRAL_MAX_REWARDS` (mặc định **20**) lần thưởng → `capped`.
  - Thưởng chỉ chạy khi billing bật; `BOXMES_REFERRALS=off` tắt thưởng (mã + ghi nguồn vẫn chạy). Sự kiện: `referral.rewarded`, `referral.rejected`, `billing.granted` (workspace người giới thiệu).
- Ở `signup_mode=invite`, mã giới thiệu **không** thay mã mời (mặc định). `BOXMES_REFERRAL_ADMITS=on` cho phép link giới thiệu của người đã có tài khoản thay mã mời, tối đa `BOXMES_REFERRAL_MAX_REWARDS` lượt đăng ký mỗi người giới thiệu.

### 32.4 Waitlist

- `POST /v1/waitlist` trả `{position, total, token, ref_code, share_url, referrals}`. `token` (`wlt_…`, chỉ lưu băm) dùng cho `GET /v1/waitlist/me?token=` → vị trí, tổng, email đã che, số người đã vào qua link, `invited`. Tham gia lại cùng email cấp token mới (link cũ hết hiệu lực); có mail thì gửi mail `waitlist_joined` kèm link trạng thái + link chia sẻ. Email đã có tài khoản chỉ nhận `{ok, email}` (không lộ tài khoản).
- Admin: `GET /v1/admin/waitlist?sort=joined|referrals` (thêm `position`, `referrals`, `ref_code`, UTM, `invited_at`); `POST /v1/admin/waitlist/invite` nhận thêm `sort`, `campaign`, `channel` (mặc định `waitlist`/`waitlist`), "N người đầu" **bỏ qua người đã được mời**, đánh dấu `invited_at`, mỗi kết quả có `sent` / `email_not_configured`.

### 32.5 Funnel cho admin

- `GET /v1/admin/growth/funnel?campaign=&channel=&from=&to=` → `codes`, `seats`, `redeemed`, `waitlist_joined`, `referred`, `stages`: `issued` (tổng `max_uses` của mã phát trong khoảng) → `signed_up` → `verified` (email đã xác thực) → `first_box` (workspace sở hữu có ít nhất một box, kể cả box đã xoá) → `retained_7d` (có hoạt động sau ≥ 7 ngày: phiên đăng nhập mới, hoặc sự kiện do user/key/agent trong workspace sở hữu; `eligible` = số tài khoản đã đủ 7 ngày tuổi) → `paid` (workspace sở hữu có nạp tiền thật). `campaign=none` / `channel=none` lọc nhóm không có giá trị. `from`/`to`: `YYYY-MM-DD` (UTC, `to` tính trọn ngày) hoặc RFC 3339. Tài khoản quản trị nền tảng không tính.
- `GET /v1/admin/growth/campaigns?from=&to=` → mỗi cặp campaign × channel một hàng (mã, seats, redeemed, waitlist, các bước funnel, lần đăng ký cuối).
- `GET /v1/admin/growth/referrals?limit=` → bảng xếp hạng người giới thiệu (đăng ký, vào waitlist qua mã, đã trả tiền, thưởng, bị từ chối, credit đã nhận).

### 32.6 Web

- **Quản trị nền tảng › Tăng trưởng** (`/admin/growth`): funnel tổng (lọc campaign/channel/khoảng ngày), bảng chiến dịch, tạo mã (một mã / hàng loạt, nút sao chép), form mời qua email (dán danh sách; báo rõ khi chưa cấu hình mail), duyệt waitlist (sắp xếp, mời N người đầu, mời người đã chọn, xoá), bảng xếp hạng giới thiệu.
- Trang công khai **`/waitlist`** (không cần đăng nhập, mobile-first): form tham gia, hiện vị trí, nút chia sẻ X / Facebook / Discord / Zalo với link giới thiệu; nhớ token trên máy (localStorage) và mở lại bằng `?token=`. Khi `signup_mode=invite`, trang `/signup` có link sang `/waitlist`; `/signup` nhận `?code=` / `?invite=`, `?ref=` và UTM.
- **Cài đặt › Giới thiệu bạn bè**: link giới thiệu, số người đã đăng ký / đã trả tiền, credit đã nhận, danh sách người được giới thiệu.

SDK: Python `join_waitlist`, `waitlist_status`, `my_referrals`, `platform_invites`, `create_platform_invite`, `bulk_invites`, `email_invites`, `admin_waitlist`, `invite_waitlist`, `remove_from_waitlist`, `growth_funnel`, `growth_campaigns`, `growth_referrals`; TS cùng tên dạng camelCase.

Còn thiếu (P2 theo spec): bot Discord, webhook social, tự hạ hạn mức trial khi đạt mục tiêu; funnel tính trong bộ nhớ từ toàn bộ user (đủ cho vài nghìn tài khoản, chưa có bảng tổng hợp); "retained 7 ngày" là xấp xỉ (phiên mới hoặc sự kiện API), xem dashboard không tạo sự kiện.

## 33. v2.5 Desktop: biết trước box nào chạy được (`DESKTOP_UNSUPPORTED`, sửa lỗi 2026-12-05)

Sự cố: box Prized (T3, chỉ exec) bấm "Bật desktop và kết nối" → toast tiếng Anh "could not install Xvfb + x11vnc (needs apt/apk/dnf with root or sudo)", mã `PROVIDER_FAILED`, gợi ý "Boxmes already fails over / retry after" — sai hướng: Prized không có root/sudo nên **không bao giờ** cài được Xvfb + x11vnc; thử lại hay chuyển provider đều vô ích.

- Mỗi box có `capabilities.desktop {supported, reason, source}`. Trước khi probe: theo provider (`sandbox.Capabilities.Root`: `prized` = `none`, `e2b`/`daytona` = `sudo`; VPS/pool = root). Khi box chạy: `GET /v1/boxes/{id}/desktop` probe trong box qua exec (có Xvfb/x11vnc/Xvnc hoặc VNC đang nghe? root/sudo? apt-get/apk/dnf?), cache 5 phút; `capability.alternatives` = provider đã kết nối của bản triển khai này chạy được desktop.
- `POST /v1/boxes/{id}/desktop` trên box không chạy được → **422 `DESKTOP_UNSUPPORTED`** ngay (không đánh thức, không cài thử), thông báo/hint đã dịch vi/zh/ja, `details.reason/alternatives`, `next` gợi ý `box_up(provider=…)` / `box_templates()`. Box đã bị đánh dấu "không" vẫn được probe lại mỗi lần POST (cài Xvfb vào image là chạy được).
- Lỗi script browser/desktop (vẫn `PROVIDER_FAILED`) nay có câu cố định đã dịch; output thô của script chuyển sang `details.detail`; `next` chỉ tới `install.log` thay vì "fails over".
- Cách khắc phục cho người dùng: tạo box trên VPS, E2B hoặc Daytona (có sudo), hoặc template image đã cài sẵn `xvfb x11vnc` (vd. template desktop của E2B). Terminal, file, port của box Prized vẫn dùng bình thường.
- Test: `e2e.TestDesktopCapability`, `manager.TestDesktopFromProbe`, `manager.TestAddonErrorLocalized`. Hợp đồng: `docs/api-contract-v1.md` "v2.5 desktop capability".
- Web: tab Màn hình đọc `capabilities.desktop` / `capability` → khi không hỗ trợ thì khoá nút "Bật desktop", hiện trạng thái trống giải thích + nút "Tạo box có desktop" (luồng tạo box chọn sẵn provider có desktop); lỗi desktop hiện ngay trong khung màn hình, không bị toast che.

## 34. v2.5 Sửa theo góp ý tester (2026-12-05): mã xác minh email, máy chủ không có mail, cỡ box, credit miễn phí

- **Xác minh email:** email xác minh có cả link `<dashboard>/verify-email?token=…` lẫn **mã 6 số** (hiệu lực 48 giờ). Người dùng đã đăng nhập nhập mã bằng `POST /v1/auth/verify-email/code {code}`; sai 5 lần thì mã bị huỷ (link vẫn dùng được, gửi lại để có mã mới). `POST /v1/auth/verify-email/resend` có thời gian chờ 60 giây (429 + `retry_after_s`).
- **Máy chủ chưa cấu hình mail** (Render hiện tại: không SMTP/Resend/hook): `GET /v1/auth/config` trả `email_verification: false`, không phát token/mã, không chặn tạo box vì email chưa xác minh (`EMAIL_UNVERIFIED` chỉ áp dụng khi gửi được mail); resend → 403 `email_not_configured`. Web ẩn banner "xác minh email".
- **Cỡ box một nguồn sự thật:** mọi option của `/recommend` có `box_cpu/box_ram_mb/box_disk_gb` (sandbox = cỡ sandbox; pool/warm/VPS = giới hạn container theo yêu cầu). `cpu/ram_mb/disk_gb` vẫn là cỡ máy (pool = cả host). Box trên sandbox ghi cỡ thật của sandbox vào `spec`. Lỗi cũ: bước 3 "Nhỏ 1 GB", bước 4 hiện RAM của host/SKU (2 GB).
- **Credit miễn phí $5 (M15):** ví + khoản tặng được tạo ngay khi đăng ký (trước đây khi đọc ví lần đầu). Chỉ khi bật `BOXMES_BILLING=on` — Render hiện **chưa bật** nên chưa có ví/credit.
- Test: `e2e.TestReview1VerifyCode`, `TestReview1NoMailNoVerification`, `TestReview1FreeCreditAtSignup`, `TestReview1PoolBoxSize`, thêm kiểm cỡ trong `TestV14SandboxProviders`. Hợp đồng: "v2.5 review fixes".
