# Lịch sử Boxmes — mốc, quyết định, lý do

Phần 1 là các mốc và quyết định quan trọng, có giải thích lý do. Phần 2 là toàn bộ commit theo ngày, sinh từ `git log`. Khi thêm commit mới, thêm một dòng vào phần 2 và, nếu có quyết định, thêm vào phần 1.

## 1. Mốc & quyết định

| Ngày | Mốc / quyết định | Lý do / ghi chú |
|---|---|---|
| 2026-10-26 | Khởi tạo: web Next.js + core Go (store, manager, api, boxd, provider, MCP, CLI), e2e in-process, deploy (systemd, Caddy, cloud-init, compose) | Dự án gốc tên **Boxa**. |
| 2026-10-26 → 10-28 | v1.1–v1.11: i18n 4 ngôn ngữ, discovery (OpenAPI 3.1, llms.txt, MCP, A2A), SDK Python/TS, sandbox provider (E2B, Novita, Prized…), app supervisor, gateway trên domain thật `boxs.tech` (Cloudflare Tunnel), URL dễ đọc, terminal/SSH/forward bằng ticket một lần, SFTP/CDP/VNC/link chia sẻ | Đổi tên lần 1 Boxa → **Boxaz** trong giai đoạn này (README §12). Live test với E2B/Prized/Novita. |
| 2026-11-19 | v1.12 provider Render (dial-only) + hosting core/web trên Render free | Chạy được không cần VPS riêng. |
| 2026-11-20 → 11-26 | Tenancy: store layer, auth layer (đăng ký, phiên `bxs_`, mời, waitlist) | Bước đầu sang SaaS đa khách. |
| 2026-11-26 | Spec v1.0 (28 module) + nghiên cứu đối thủ | Chủ dự án yêu cầu **hoàn thiện spec trước khi code tiếp**. |
| 2026-11-26 | Đổi tên hoàn toàn Boxaz → **Boxmes** (code, env `BOXMES_*`, module Go, SDK, web, docs), vẫn đọc `BOXAZ_*`/`BOXA_*` | Yêu cầu của chủ dự án. Tunnel giữ tên thật `boxaz-gw`. |
| 2026-11-27 | **§9 chốt "theo đề xuất"**: Polar (Paddle dự phòng); bảng giá §5; Free không thẻ ($5, 1 box ≤1 vCPU/2 GB, TTL ≤2 h); thứ tự v2.0 → v2.1 billing → v2.2 an toàn+beta; `boxs.tech` gateway, `app.`/`docs.boxs.tech` tạm; dữ liệu EU mặc định; BYOC v2.4 | `0cb1ff7` |
| 2026-11-27 | UI spec v2 + mockup Page "Boxmes UI Mockup v2" (riêng tư, chủ dự án chia sẻ trong app) | Thiết kế trước khi làm web v2. |
| 2026-11-27 | v2.0 tenancy core + SDK + web | Thêm phân loại box theo vị trí (yêu cầu chủ dự án). |
| 2026-11-27 | Chủ dự án: "Hạ tầng quá mỏng" → spec M29 tài khoản nhà cung cấp (`4f428f7`) | Cần nhiều key/tài khoản để failover và theo dõi credit, hạn, chu kỳ hoá đơn. |
| 2026-11-27 14:06 | **M29 chốt 8 quyết định** (`ef2f805`): (1) project/sub-account trước, tài khoản riêng chỉ dự phòng; (2) chiến lược mặc định `priority` cho VPS, `drain_first` cho sandbox có promo; (3) runway < 2 ngày → chỉ drain, không bao giờ tự xoá host; (4) ngưỡng runway 7/2 ngày, hạn mức 80/95%, hạn token/credit/hợp đồng 14/3 ngày, Telegram cho critical, email digest hằng ngày; (5) hiện USD kèm tiền gốc; (6) key billing chỉ-đọc tuỳ chọn; (7) pha A trong v2.2; (8) Runpod là provider đầu tiên đọc số dư pha B | |
| 2026-11-27 | M29 pha A core + web mockup; M29-S sandbox nhiều key (`dc1f53d`) | Chủ dự án hỏi "sao sandbox không quản lý nhiều API key". Kết luận nghiên cứu: nhiều key cùng project/ví **không** thêm năng lực. |
| 2026-11-28 | Web Hạ tầng v2.2 (tab Tài khoản, chi tiết provider, tab Sandbox), SDK M29-S, quên/đặt lại mật khẩu, verify-email, mật khẩu tối thiểu 8 | Template sync là **theo tài khoản** (`POST …/accounts/{a}/templates/sync`). |
| 2026-11-28 | M29 pha B bắt đầu: reader Runpod (GraphQL `myself`), snapshot lịch sử số dư, biểu đồ web | Runpod thêm như provider chỉ quản lý tài khoản/số dư (chưa tạo pod). GraphQL Runpod khai tử đầu 2027. |
| 2026-11-29 | Đường chạy thật: compose, dev.sh, .env.example, `boxmes-core sandbox-check`; adapter đối chiếu docs; vá §13.7 #1/#5/#7; sửa lỗi Daytona gửi cpu/mem/disk kèm snapshot; bỏ Runloop (dịch vụ chết) | Chủ dự án muốn tự chạy và test sandbox provider thật. |
| 2026-11-29 | Thêm `AGENTS.md` + `docs/handoff/` | Để agent khác tiếp nhận triển khai. |
| 2026-12-02 | **v2.1 billing phần core** (M15 + M16): ví credit trả trước, giá bán trong ledger, meter mỗi tick idempotent, $5 tặng, ngưỡng 20%, hết tiền → ngủ / ân hạn service / `PAYMENT_REQUIRED` (402), tự nạp, `PaymentProvider` (Polar chính + fake, Paddle stub), webhook Polar (Standard Webhooks, chống lặp), bậc nạp ≥ $10 mở URL công khai + egress, cờ `public` trên POST /boxes, rate limit theo workspace × nhóm endpoint, quyền `billing:write` | Mặc định **tắt** (`BOXMES_BILLING`) để tự host không đổi. Quyết định kỹ thuật của agent (chưa cần duyệt, có thể đổi): 1 credit = 1 cent `net_amount` (sau giảm giá, trước thuế); đơn thuê bao cộng credit đi kèm gói; credit tặng tiêu trước; viewer đọc được số dư/giao dịch (spec UI §19 chỉ ghi O/B cho màn Thanh toán; anh dặn "Viewer read-only"); admin được `billing:write` theo yêu cầu anh (UI §19 ghi O/B). Chưa gọi Polar bằng token thật. Chưa push (chưa có quyền). |
| 2026-12-02 | **v2.2 M19 webhook khách + email giao dịch, M20 audit workspace P0** (core `0852217`, docs `94d36bf`, SDK `f85d0d8`, web `c3ff068`) | Webhook bật sẵn nhưng chỉ gửi khi workspace tự đăng ký endpoint. Quyết định của agent, **chờ chủ dự án duyệt**: email fallback người nhận → request → `BOXMES_MAIL_LOCALE` → `en` (trước `vi`); không phát `abuse.reported`; tự tắt sau 10 lỗi liên tiếp; lịch sử gửi 30 ngày; `max_webhooks` 2/10/25; audit giữ 90/90/365 ngày. Đường dẫn audit giữ `/v1/workspaces/current/audit`. Web: tab Webhooks có URL `/settings/webhooks`; trang `/audit` ở sidebar theo quyền `audit:read`. |
| 2026-12-02 | Render: `mgr-gw` + `mgr-web` deploy `2140bf5` với bản sao env `BOXMES_*` | Gói free; dữ liệu bị xoá khi deploy. Chưa deploy M19/M20. |

## 2. Toàn bộ commit theo ngày

### 2026-10-26

- `8b1c718` web: scaffold Next.js app, API client, mock core, shell, overview
- `24da79a` web: boxes list/detail (terminal, timeline, files, logs, snapshots, config), agents + wizard
- `ddf2a42` web: costs, infra, templates, secrets, settings, admin, onboarding; build passes
- `0a6c70e` core: initial Go backend (store, manager, api, boxd, providers, mcp, cli)
- `708c484` core: in-process e2e tests, scheduler disk fix
- `ae13324` core: unit tests (store, mcp, providers, pricefeed, boxyaml, boxd, secret)
- `7c98b23` core: ingress reverse-tunnel via boxd, tls-ask, monthly-only price fix
- `2e6d8ba` core: deploy (install.sh, systemd, Caddyfile, cloud-init, compose, Dockerfile), Makefile, scripts/e2e.sh
- `a0b61d9` core: README (vi), gofmt
- `8b89fa2` web: align with boxa/core shapes (admin jobs/quotas/users, suggestions, observe, box.exec timeline, snippets), terminal resize protocol, …
- `a9ecdc0` core: accept boxa_key cookie for browser WS/SSE auth
- `a39d60a` core v1.1: i18n (vi/en/zh/ja errors, AGENTS.md, snippets, llms), 22 agent kinds + snippets, discovery (openapi 3.1, llms.txt, mcp/agent c…
- `527f96a` core: e2e.sh covers v1.1 (discovery, i18n, quote, batch, long-poll, yaml, restore/fork, MCP prompts/resources)
- `1fcd16a` sdk: python (boxa, sync+async, httpx/urllib, as_openai_tools) + typescript (@boxa/sdk, fetch, zero deps) with integration tests; core REA…
- `7f4e8d8` web: i18n vi/en/zh/ja, 22 agent kinds, /developers, quote, restore/fork, yaml
- `de4ca2d` core/provider: DigitalOcean, Contabo and netcup adapters (create/list/delete/status, regions, sizes/pricing), env token helpers, fallback…
- `11ec06a` core/objstore: dependency-free S3 client (SigV4 header + presigned URLs) for Cloudflare R2 / Backblaze B2 / S3, in-process fake S3 that v…
- `425522e` core/notify: Telegram sendMessage + SMTP (STARTTLS / implicit TLS) senders with fake-server tests
- `13a9766` core/egress: allowlist parsing (domains, wildcards, IPs, CIDRs, ports), agent ceiling check, DNS resolution, Incus ACL + nftables rule ge…
- `f9d43ae` core v1.2: wire provider chain + env tokens, snapshot upload/download via presigned S3 URLs with retention and local fallback, Telegram/e…
- `3ab95ec` web+docs v1.2: providers chain UI, egress editor, notifications & storage settings, A2A on /developers, i18n 857 keys, smoke 145, READMEs
- `71c709c` core/v1.3 libs: provhealth (error classes, circuit breaker, rate-limit/quota awareness, p50/p95), selector (7 workload profiles, 22 agent…
- `dd6c5e5` core v1.3: smart provider manager (health loop, breaker failover, prefs/caps, token validate, merged catalog), POST /recommend + profile/…
- `9042b74` sdk v1.3: recommend / ensure / resume / clone / rightsize / profiles helpers + exec session (python sync+async, typescript types), tests …
- `5726374` web v1.3: types + API client for provider manager/recommend/speed/mesh, mock handlers for all v1.3 endpoints, error.next in toasts
- `b72b77b` web v1.3 i18n: provider manager, recommend, speed, mesh, clone/estimate/resume strings in vi/en/zh/ja (1169 keys); i18n check accepts <g>…
- `7516f41` web v1.3 Infra: connect-provider wizard (token validate → regions/sizes → priority & caps), provider health with breaker check/reset and …
- `58d744b` web v1.3 Recommend: requirements form + 7 profiles / 22 agent-kind defaults, ranked options with 6-factor breakdown, ETA, price, rejected…
- `d1b05bf` web v1.3 speed: /speed summary + warm pool editor on Infra, fleet right-sizing on Costs, box detail clone / estimate / resume / right-siz…
- `3938a21` web v1.3: smoke checks for all v1.3 endpoints and routes (197 pass), error toasts via toastError, drop unused imports
- `439ed77` web v1.3: overflow fixes (box detail, catalog, mesh mobile), overflow-check routes/dialogs, mock health/exit codes, shorter vi/en labels
- `c108b5a` core v1.4: T2/T3 sandbox driver interface, native adapters, YAML engine, T3 shim
- `9462209` core v1.4: wire sandbox providers into provider manager, selector and API
- `0f2f1ac` core v1.4: untrusted check applies with isolation=sandbox; token PUT returns provider group/adapter
- `bbd1527` core e2e v1.4: sandbox providers, YAML adapter lint, recommend, T3 shim box end to end
- `73b1946` sdk v1.4: sandbox providers, adapter lint, recommend untrusted/fork (python + ts) + tests
- `fe1a866` v1.4 web + docs: sandbox API tier in connect wizard, Sandbox API tab, catalog tier filter, recommend T2 options, YAML adapter lint screen…

### 2026-10-27

- `ecba5cd` docs: spec v0.4 Growth/Invite module
- `f5ef04e` prized: live-tested on the real API (free tier), fixes from real responses
- `d208f18` e2b + novita: live-tested on the real APIs, fixes from real responses; neutral provider-visible identifiers
- `513480f` Novita: live-verified pause/resume and boxa-core flow
- `ad4b383` Deploy apps on sandbox boxes: preview URLs, T3 snapshot/restore/fork, native-fork clone; live-tested on E2B, Novita, Prized
- `92a4b00` Rename Boxa → Boxaz (binaries, env BOXAZ_*, docs, web) with compat shims for legacy BOXA_* env and paths
- `f124a09` Public URL fallback chain: provider preview → ingress (/x/<key>-<port>/ via in-box boxd ingress agent) → in-box cloudflared quick tunnel
- `149683f` Docs + live: README/API contract for the Boxaz rename and public URL fallback; scripts/live-publicurl.sh (Prized tunnel + ingress, live-v…
- `d12390f` Boxaz v1.7 core: gateway URL per box+port with wake-on-request (hold, 503 + Retry-After, waking page, probe filter, unbuffered WebSocket/…
- `6c6fb8f` SDKs v1.7: app supervisor, ports/gateway, URL tokens, wake_on_request, capabilities (Python + TypeScript, tests against a real core)
- `b4339c6` Live v1.7 (scripts/live-app.sh): app supervisor + gateway wake + URL tokens on Prized and E2B; fixes: HTTP/1.1-only preview transport (h2…
- `05aae32` Boxaz v1.7 web + docs: box Ports & app tab (Boxaz URL per port, access toggle, issue/list/revoke URL tokens, wake_on_request, capability …
- `480b234` Boxaz v1.8: gateway on a real domain (host-based <key>-<port>.<domain> URLs, public-URL host served as core, reserved subdomains → 404), …
- `ef3c60d` Boxaz v1.8: vi/zh/ja catalog for gateway errors; SDK gateway() + private_preview/provider_preview types with tests
- `9beffbd` Boxaz v1.9: readable gateway URLs — https://<name>.<domain>/ for the primary port, https://<name>-<label>.<domain>/ by port label (web/ap…
- `9162383` Boxaz v1.9 docs + live: README §15 (readable URLs, format <name>-<label>, rules, compat, security note, live results), API contract v1.9,…
- `970a879` Boxaz v1.10 access P0 (core): single-use access tickets (terminal|tcp|ssh, 60 s to redeem, session-bound, revocable, hashed) replace the …
- `429df36` Boxaz v1.10 access P0 (CLI): box ticket, box forward (local port → WSS TCP stream, retries), box ssh (OpenSSH via ProxyCommand, or built-…
- `090ff75` Boxaz v1.10 live: box ssh passes user ssh options first (they win over defaults); scripts/live-access.sh starts the probe server detached…
- `e8bb37b` Boxaz v1.10 SDKs: access(), ticket(), tickets(), revoke_ticket(), allow_forward_port(), terminals(), kill_terminal(), ssh_info(), ssh key…
- `6cf0066` Boxaz v1.10 access P0 (web + docs): Terminal tab on single-use tickets (fetched through the Next proxy, key stays server-side; WS ?ticket…
- `02e1830` Boxaz v1.11 access P1 (core WIP): SFTP served by core when the box has no sftp-server (pkg/sftp request server over box shell commands); …
- `2a082fd` Boxaz v1.11 access P1 (core): SFTP/certs/CDP/VNC/shares wired into OpenAPI (POST /v1/ssh/certs, /browser, /cdp, /desktop, /vnc, /desktop/…
- `440facd` Boxaz v1.11 access P1: control-origin hardening (bare gateway domain is not core, box Set-Cookie Domain stripped, box-host origins never …
- `f4fedba` Boxaz v1.11 live: scripts/live-access-p1.sh (sftp + OpenSSH sftp/scp, certificate ssh + revoke, CDP first/warm start + getVersion + navig…

### 2026-10-28

- `c89a3f1` Boxaz v1.11 access P1 (web): Desktop tab 'Màn hình' (noVNC page embedded from a fresh single-use vnc ticket fetched through the Next prox…
- `30333c7` Boxaz v1.11 docs: README §17 (Vietnamese: commands, URLs, security, live timings), API contract v1.11, llms.txt 'Box access P1' section i…
- `04298e0` Boxaz v1.11 fix: core-served SFTP keeps the SSH channel open after the request server ends so exit-status is sent (OpenSSH 10 scp over SF…
- `f91b8f2` Boxaz v1.11 live retest: rootless Chromium libraries fall back to a private apt index (Dir::State::Lists under the box's state dir, no ro…

### 2026-11-19

- `7827467` Boxaz v1.12: Render provider (native, dial-only T2): each box is a Render web service running a stock image whose start command downloads…
- `3f2544f` Render hosting: core/deploy/render Dockerfile (core + boxd amd64/arm64 + cloudflared) and start.sh (disk ownership, named tunnel when TUN…
- `a131351` web: explicitly deny @parcel/watcher and @swc/core build scripts in pnpm allowBuilds (pnpm 11+/12 fails 'pnpm install --frozen-lockfile' …
- `f3d4455` README §19: hosting core + web on Render free plan (services, env, tunnel cutover, no-disk state reset on every deploy/restart, keepalive…

### 2026-11-20

- `ac52d5e` tenancy: store layer

### 2026-11-26

- `af2dc05` tenancy: auth layer — sign-up (first user = platform admin, BOXAZ_SIGNUP_MODE invite|open|closed), bxs_ sessions (bcrypt, login throttlin…
- `5eb37b8` docs: spec v1.0 — full product spec for multi-tenant Boxaz (28 modules with status/priority, data model, plans & pricing proposal, NFRs, …

### 2026-11-27

- `8bcce94` Rename Boxaz → Boxmes (binaries, env BOXMES_*, Go module, SDKs, web, docs) with compat shims for BOXAZ_*/BOXA_*
- `45a39ef` docs: keep real Cloudflare tunnel name boxaz-gw
- `d762232` docs: UI spec v2 — grouped sidebar navigation
- `0cb1ff7` docs: spec v1.0 §9 — decisions locked (Polar, §5 pricing, Free without card, v2.0 first, boxs.tech interim domains, EU default, BYOC in v…
- `213c624` tenancy: v2.0 workspace isolation, plan quotas, roles, members/invites, workspace keys, box locations
- `46cc25a` docs: v2.0 tenancy — README §22 (vi) + API contract v2.0 section (en)
- `9ae77d8` tenancy: SDK — v2.0 workspaces, members, invites, workspace keys, box locations (Python + TS)
- `a612de3` Boxmes v2.0 web: sign-up/login/invite, HttpOnly session + CSRF, workspace switcher, members & invites, role-gated nav, plan quotas, box l…
- `4f428f7` docs: infra provider accounts spec
- `ef2f805` docs: M29 decisions locked
- `a52961a` infra: provider accounts core (M29 phase A, v2.2)
- `6d4839a` infra: provider accounts e2e tests, env labels at startup, e2e.sh checks
- `2857181` infra: docs for provider accounts — README §23 (vi) + API contract v2.2 (en)
- `9857ff1` infra: SDK admin methods for provider accounts (Python + TS)
- `dc1f53d` infra: sandbox accounts with several API keys (M29-S core)
- `d12f8ec` docs: M29-S sandbox accounts with several API keys (spec §13, vi)
- `ab654bd` infra: docs for sandbox accounts — README §23.1 (vi) + API contract M29-S (en)

### 2026-11-28

- `4bfedd2` infra: SDK methods for sandbox accounts (M29-S, Python + TS)
- `d5aa47c` Boxmes v2.2 web: provider accounts admin (M29 + M29-S sandbox tab)
- `f3ca9c1` Boxmes v2.2 web: forgot / reset password, verify-email, password min 8
- `a98e9b6` docs: v2.2 web screens for provider accounts + M29-S SDK methods (vi)
- `01abcb6` infra: real balance reading (Runpod) + balance history snapshots (M29 phase B)
- `9bbcc40` infra: SDK Python + TypeScript balance history methods (v2.3)
- `4840407` Boxmes v2.3 web: balance / spend chart, runway trend, stale badge (M29 phase B)
- `478c965` docs: v2.3 balance reading + history (M29 phase B) — contract, README §23.2

### 2026-11-29

- `b148a75` infra: sandbox adapters re-checked against the providers' live API docs
- `02fe598` Boxmes v2.3 core: close the M29-S gaps that bite a live sandbox test
- `2162165` infra: Daytona create no longer sends cpu/memory/disk (refused with a snapshot)
- `57531be` infra: drop Runloop from the default sandbox fallback chain (service gone)
- `cefc81e` infra: `boxmes-core sandbox-check` + scripts/sandbox-live-test.sh (live provider test)
- `8ef4f76` infra: one-command local run — compose.yaml, scripts/dev.sh, .env.example
- `36c77df` docs: "Chạy thực tế & test nhà cung cấp sandbox" (README §24) + contract v2.3 run path
- `520c34a` docs: agent handoff — AGENTS.md + docs/handoff (status, plan, history, ideas)

### 2026-12-02

- `40bf0ee` Boxmes v2.1 core: billing schema — wallets, credit ledger, invoices, webhook dedupe, ledger sale price
- `514898c` Boxmes v2.1 core: PaymentProvider interface — Polar (primary), Paddle stub, fake provider
- `75a77af` Boxmes v2.1 core: wallet metering, PAYMENT_REQUIRED, top-up tier, workspace rate limit, billing API
- `4b6f4d7` infra: .env.example — v2.1 billing and Polar variables (off by default)
- `7603e8c` docs: v2.1 billing — API contract (en), README §25 (vi), spec M15/M16 progress
- `2e93dcc` docs: handoff — STATUS / PLAN / HISTORY after v2.1 billing core
- `1137a0d` Boxmes v2.1 core: workspace keys accept the billing:write scope (lỗi do test SDK phát hiện: `validScopes` thiếu `billing:write`)
- `1d471b4` Boxmes v2.1 web: Settings › Billing, live balance chip, PAYMENT_REQUIRED dialog, 429 toast
- `53860dd` Boxmes v2.1 web: billing:write gating, key scopes, billing_grace approvals, billing notify kind, public URL toggle, admin credit grant
- `fade2d3` Boxmes v2.1 web: mock mode for billing + smoke checks (smoke 477/477)
- `0af85f2` infra: SDK Python + TypeScript — v2.1 billing, PaymentRequired / RateLimited, public boxes
- docs: v2.1 web/SDK — README §25.7, contract, handoff (commit này). Quyết định của agent (chưa cần duyệt): tab "Thanh toán" là `/settings/billing`, tab gói chuyển sang `/settings?tab=plan`; tab Thanh toán hiện cho mọi thành viên (core cho `view` đọc), chỉ khoá nút ghi khi thiếu `billing:write`; 402/429 xử lý toàn cục trong API client.
- `a8a73d4` … pushed 2026-12-02 09:40 (token mới của chủ dự án).
- `eaa88ed` Boxmes v2.2 core: trust & safety P0 (M18) — sign-up guards, verified email, SMTP block, CPU detector, kill switch, abuse queue
- `646380e` infra: SDK Python + TypeScript — v2.2 trust & safety
- `b05631d` docs: v2.2 trust & safety (M18 P0) — README §26, API contract, spec progress, .env.example
- web v2.2: Admin › Lạm dụng, kill switch, toast EMAIL_UNVERIFIED, mock + smoke (commit web sau). Quyết định của agent (chưa cần duyệt): M18 tắt mặc định (`BOXMES_TRUST=on` để bật) để không đổi hành vi tự host; chặn cổng 25 mặc định khi bật; bộ phát hiện chỉ tự hành động với workspace chưa tin cậy (Free / chưa nạp tới bậc $10), workspace đã trả tiền chỉ mở báo cáo; form abuse không tiết lộ có khớp box hay không.
- `b98d4fa` Boxmes v2.2 web: Admin › Abuse queue, workspace kill switch, EMAIL_UNVERIFIED toast (M18)
- `2140bf5` docs: handoff — STATUS / PLAN / HISTORY / AGENTS after v2.2 M18 trust & safety (core + SDK + web)
- Render: `mgr-gw` + `mgr-web` deploy `2140bf5` (env `BOXMES_*` sao chép, gói free, dữ liệu bị xoá).
- `0852217` Boxmes v2.2 core: customer webhooks + transactional email (M19), workspace audit log (M20)
- `94d36bf` docs: v2.2 customer webhooks, transactional email (M19) and workspace audit (M20) — README §27, API contract, spec progress
- `f85d0d8` infra: SDK Python + TypeScript — v2.2 customer webhooks (M19) and workspace audit (M20)
- `c3ff068` Boxmes v2.2 web: Settings › Webhooks, Audit page (M19/M20) — smoke 531/531
- docs: handoff — STATUS / PLAN / HISTORY / IDEAS / AGENTS after v2.2 M19/M20 (commit này)

### 2026-12-03

- `2dfbbc5` Boxmes v2.2 core: trusted proxies for the real client IP (M18 gap) — `BOXMES_TRUSTED_PROXIES` (CIDR/IP, `private`, `cloudflare`)
- `dc88011` Boxmes v2.3 core: Vultr + DigitalOcean balance readers, postpaid-safe (M29 phase B)
- `5f8e56f` docs: trusted proxies (README §26.3) and Vultr/DigitalOcean balance readers (README §23.2, API contract), .env.example
- `3b28192` Boxmes v2.2 web: public /abuse report page (M18), SaaS onboarding without a cloud token — smoke 537/537
- docs: handoff — STATUS / PLAN / HISTORY sau lượt 2026-12-03 (commit này)
- `f340c9b` Boxmes core: feedback inbox (v2.4, temporary dev tool) — `POST /v1/feedback`, admin list/detail/images/status/export, migration `009_feedback.sql`, `BOXMES_FEEDBACK` (admin mặc định | all | off), `/auth/me.feedback`, SDK Python + TS, `scripts/feedback-pull.sh`
- `3bbb258` web: widget góp ý (Alt+Shift+F, chụp màn hình html-to-image nạp lười, khung/bút đỏ, dán/tải ảnh ≤ 3 nén ≤ 1,5 MB, ngữ cảnh + 20 lỗi console + 20 request lỗi, commit build qua `RENDER_GIT_COMMIT`) và `/admin/feedback` — smoke 562/562
- Render: `mgr-gw` + `mgr-web` deploy `3bbb258` (dữ liệu bị xoá; core 0 user trước và sau deploy). Kiểm live bằng phiên admin key + headless Chrome: widget gửi `fb_eebuxm847347` kèm ảnh 1280×800 và commit; API admin key gửi `fb_x2b4u8dzamf4`; cả hai đã `done`. Không tạo tài khoản (core 0 user → không đăng ký để khỏi thành tài khoản đầu tiên).
- Quyết định của agent (chưa cần duyệt): widget mặc định chỉ cho quản trị nền tảng; ảnh lưu BYTEA trong SQLite (bảng riêng), nén phía client WebP; core nhận ảnh theo nội dung (sniff), 2 MB/ảnh, 30 báo cáo/giờ/người; phiên admin key được coi là quản trị nền tảng cho widget; trang chi tiết là hộp thoại trong `/admin/feedback` (không route riêng).
- docs: README §28, API contract "v2.4 in-app feedback inbox", AGENTS.md §6b (kéo góp ý trước mọi lần redeploy), handoff (commit này)

## 2026-12-04 — fix: Hạ tầng › Sandbox API văng "Application error" trên bản thật

- Triệu chứng (chủ dự án, boxs.tech `/infra?s=sandbox`): `TypeError: Cannot read properties of undefined (reading 'length')` trong `SandboxCard`. Nguyên nhân: `sandbox.Info.Notes` có `json:"notes,omitempty"` nên core bỏ `notes` khi rỗng (manager gán `[]string{}` nhưng omitempty vẫn bỏ) — daytona, runloop, blaxel, upstash-box, agent37, boat, vercel không có `notes`; mock luôn trả mảng nên không bắt được. Các tab/trang `/infra` khác không lỗi.
- Sửa web: `lib/normalize.ts` chuẩn hoá theo đường dẫn ngay trong `http.get` (SWR cache luôn sạch): `/sandbox/providers` (mọi mảng của sandbox.Info), `/admin/providers/{id}/sandbox` (templates/accounts/scopes/map templates), `/admin/providers/{id}` (mảng lồng của tài khoản, alerts); `lintAdapter` chuẩn hoá `info`; `SandboxCard`/`SandboxProvidersView`/`SandboxAccountsPanel` tự chuẩn hoá thêm lần nữa.
- Mock bắt chước omitempty của core (`goOmitEmpty` trong `lib/mock/v14.ts`); smoke thêm check hình dạng + `scripts/client-errors.mjs` (headless Chrome, bật khi đặt `CHROMIUM_PATH`) — với code cũ mock tái hiện đúng lỗi, với code mới 13 route `/infra` sạch.
- Còn lại: core vẫn bỏ `notes` (đổi tag là thay đổi API nhỏ, chưa làm để không phải deploy core trả phí).

## 2026-12-04 — Hạ tầng dạng bảng, nhiều API key mỗi provider (v2.4)

- Góp ý chủ dự án (chat, 2026-12-04): "Quản lý provider và Sandbox API quá rối, thêm dạng bảng để dễ quản lý; mỗi provider/sandbox có nhiều tài khoản API key để xoay vòng mà không thấy."
- `74947d9` Boxmes core: `GET /v1/admin/providers` thêm `accounts_broken`, `accounts_disabled`, `primary_account`, `last_check_at`, `next_expiry_at`, `credit_usd`, sandbox `sandboxes_running`, `slots_used`/`slots_limit`/`slots_partial` (mỗi limit group một lần), `templates_known`/`templates_missing`; `sandbox.Info.notes` bỏ `omitempty`. e2e v221 kiểm; README §29; contract "v2.4 infra table summary"; SDK TS.
- `77dd986` web: `components/boxmes/provider-table.tsx` dùng chung cho 3 tab Hạ tầng, bảng key mở tại chỗ (tải lười), công tắc Bảng/Thẻ (localStorage), trang chi tiết provider đặt bảng key lên đầu tab Tài khoản; mock nhiều key (auth_failed / out_of_credit / tắt); namespace i18n `ptable`; smoke 570/570 + client-errors mở hàng.
- Quyết định của agent (chưa cần duyệt): (1) cột "khoá" hiện `key_fingerprint` sẵn có của core (`<8 hex sha256>…<4 ký tự cuối>`, khoá < 12 ký tự thì không có đuôi) — không bao giờ hiện khoá; không thêm trường mới. (2) "Key chính" = tài khoản đủ điều kiện có ưu tiên nhỏ nhất; "Đặt làm chính" đặt ưu tiên nhỏ hơn mọi key khác (hoặc đánh số lại 1..n); ▲▼ đổi chỗ ưu tiên hai key. (3) Tab Tài khoản giữ KPI + cảnh báo, bảng giữa dùng component mới; tab Provider & host giữ host + bảng giá dưới bảng.
- Render: `mgr-gw-pro` (core, trả phí, đĩa bền) + `mgr-web` deploy `77dd986`; trước deploy đã kéo góp ý (1 báo cáo test, `done`). `mgr-gw` cũ đã suspend.
- Kiểm live (chỉ đọc, phiên admin key, headless Chrome, dừng 62 s, không 429): /infra?s=providers 18 provider, /infra?s=sandbox 12, mở hàng E2B/Novita/Prized thấy key `auth_failed` kèm lỗi 401; trang chi tiết E2B có bảng key; 0 lỗi client. **Phát hiện:** key env của E2B, Novita và Prized có **cùng vân tay** `1241936d…` (không có đuôi → giá trị < 12 ký tự) → nhiều khả năng cả ba biến `E2B_API_KEY` / `NOVITA_API_KEY` / `PRIZED_API_KEY` trên Render đang chứa cùng một giá trị giữ chỗ, nên cả ba bị 401. Chủ dự án cần dán key thật (qua "+ Thêm API key" hoặc env).


## 2026-12-04 — web: nút chép từ khoá xác nhận (góp ý fb_5qkkx7het5a6)
- `679e9ab`: component dùng chung `TypeToConfirm` (components/boxmes/confirm.tsx) — từ khoá font-mono + select-all, nút Copy một chạm ("Đã chép", có fallback execCommand), ô nhập không chặn dán. Áp dụng cho mọi hộp thoại gõ-để-xác-nhận: xoá box, secret, host (ConfirmButton), xoá API key nhà cung cấp/sandbox (provider-accounts), dừng khẩn cấp bước 2 (DUNG). Deploy chỉ `mgr-web`.

## 2026-12-04 — web: Tạo box 4 bước; core: vòng đời host sandbox
- `1003fa6` (web): luồng Tạo box có hướng dẫn (components/boxmes/create-flow.tsx), theo góp ý hộp thoại cũ rối. i18n/tsc/eslint/build OK, smoke 569 PASS, client-errors OK. Deploy `mgr-web`.
- `e656176` (core): `adapter.Destroy` thử lại 409 (Daytona "Sandbox state change in progress" khi xoá ngay sau exec — sự cố host_8fewp3k74v5z còn `ready`); tạo sandbox lỗi đóng hàng host thành `deleted` thay vì `down`; box bị xoá lúc provisioning cũng huỷ host sandbox; `GET /v1/hosts/{id}` (admin, host đã huỷ trả `status: deleted`). Test mới trong `sandbox` + mở rộng `e2e.TestV24ProviderPin`. Kéo góp ý trước deploy (0 mới), deploy `mgr-gw-pro`, xoá `host_nfygwhtm6ukc`, `host_6yks6xhbi7sm` qua API.
- Kiểm live: UI mới tạo box_yitns4nnx2zx (Daytona small us, $0.0669/h; eu bị từ chối không để hàng `down`), exec OK, xoá qua dashboard → host_t2g839hjtimp `deleted` trong <5 s. API round trip boxd.sh (box_93ntr4hitgg8) thất bại: key 403 "fenced to another org" nhưng tài khoản vẫn `active` — lỗ hổng phân loại lỗi còn mở.


## 2026-12-04 — web: landing marketing boxs.tech (hướng A "Control plane")
- Khách chưa đăng nhập vào `/` thấy landing (`web/middleware.ts` rewrite sang `/welcome`, chỉ khớp `/`; có cookie `boxmes_key`/`boxaz_key`/`boxa_key` hoặc `BOXMES_MOCK=1` → app như cũ). Thêm `/pricing` (hạn mức chép từ `GET /v1/plans` 04/12/2026). Code: `app/(marketing)/**`, `components/marketing/**` (CSS module riêng cho bố cục, màu/font/theme dùng token của app — `--background`, `--primary`… và `--font-inter`/`--font-mono` — nên nút đổi theme áp dụng cả landing), namespace i18n `marketing` ×4 locale, smoke thêm `/welcome` `/pricing` ×4 locale.
- Số liệu trên trang: ready time đo thật E2B ~3,7 s · Novita ~3,6 s · Daytona ~4,1 s (12/2026), Free $5 một lần không thẻ, 1 credit = $0,01, nạp ≥ $10 mở URL công khai. Không logo/khách hàng/testimonial bịa. "Docs" trỏ `gw.boxs.tech/llms.txt?lang=…` (chưa có trang docs cho người), "Trạng thái API" trỏ `/v1/health` (chưa có status page).

## 2026-12-04 — web: thiết kế lại dashboard theo hướng A "Control plane" (chủ dự án duyệt 19:04 +07)
- **Quyết định của chủ dự án (2026-12-04 19:04 +07):** duyệt hướng A "Control plane" cho toàn bộ app — graphite tối `#0E1014`/panel `#16191F`/chữ `#E7E9EE`/muted `#9BA3AF`, cobalt `#4F8FF7` với **chữ tối** trên nút chính; theme sáng nền trắng + `#2563EB`; Inter cho UI (thay Be Vietnam Pro, vẫn đủ dấu tiếng Việt qua subset `vietnamese`) + JetBrains Mono chỉ cho code/ID; theme sáng/tối/hệ thống có nút đổi, nhớ lựa chọn. Tham chiếu Vercel/Linear/Railway/E2B. Nghiên cứu: `research/ui-skills/SYNTHESIS.md` (ngoài repo).
- `e0ccdc9` tokens: `web/DESIGN.md` (brief sản phẩm + luật), biến CSS sáng/tối cho mọi màu + trạng thái + tiền theo vai trò, thang chữ cố định (2xs 11 · xs 12 · ui 13 · sm 14 · base 16 · lg 18 · xl 20 · 2xl 24 · 3xl 30) — codemod 653 `text-[Npx]`, sàn 11px; motion tokens + `prefers-reduced-motion`; `components/theme.tsx` (script áp theme trước khi vẽ, `localStorage["boxmes-theme"]`). `cn()` khai báo `text-2xs`/`text-ui` cho tailwind-merge (không thì nó xoá nhầm cạnh màu chữ).
- `ee24e84` component: `Field` tự nối nhãn (`htmlFor`/`id` tự sinh, `aria-describedby`, `aria-invalid`, prop `error` role=alert) — ~154 ô trước đây không có nhãn lập trình; Button tương phản ≥ 4.5:1 cả hai theme, nhấn scale 0.98; Table dày (13px, header surface, `sticky`, `numeric`); `Section`, `Empty` 5 phần, Badge `violet` (snapshot); 60 ô tiền/số từ mono sang tabular sans.
- `ae29bb8` shell: nút theme (sidebar, rail, sheet "Thêm"), skip link, nhóm sidebar chữ thường 12px đủ tương phản, mục "sắp có" không còn 2.7:1, active = nền + vạch cobalt, tab mobile có vạch chỉ báo.
- `902b9e6` trang: Tổng quan (dải chỉ số thay 4 thẻ KPI, Section thay card, danh sách duyệt một khung), Boxes/Agents (bảng trong khung viền, mobile một danh sách chia dòng, thao tác trầm), Box detail, Tạo box bước 4 (giữ nguyên logic 4 bước `1003fa6`), Chi phí, Hạ tầng › Provider & host (host thành bảng). Bỏ dependency `@fontsource/*`.
- Làm song song với agent landing (`23f8097`, `app/(marketing)`, `components/marketing`) — landing dùng chung token/theme; agent này không đụng các đường dẫn đó; messages được stage riêng phần key của mình để không commit dở phần của landing.
- Kiểm: i18n OK (2982 key × 4), tsc OK, eslint OK, build OK, smoke **577/577**, client-errors 13/13 route /infra mặc định + 18 route app/landing; nhãn Field kiểm trên /settings, /developers, /secrets, /settings/billing, /templates, /signup, /login (0 ô thiếu nhãn). Ảnh trước/sau 1440 + 390, sáng + tối: `work/shots/redesign/` (ngoài repo).
- Còn lại (chưa làm trong lượt này): các trang phụ (Templates, Secrets, Developers, Settings, Admin, Audit, Onboarding, auth) mới chỉ đổi qua token/component, chưa bỏ card/nhóm lại; biểu đồ Recharts vẫn dùng mảng màu hex `AGENT_COLORS` (đọc được cả hai theme nhưng chưa theo token); bảng chưa có chọn nhiều + thao tác hàng loạt, chưa ảo hoá > 50 hàng; phím tắt `g b`/`g a`/`?` chưa có; 37 `<Label>` đứng riêng ngoài `Field` chưa rà hết.

## 2026-12-05 — web: thiết kế lại theo hướng "Trạm điều phối" (Dispatch) — chủ dự án duyệt 2026-12-05
- **Quyết định của chủ dự án (2026-12-05):** duyệt hướng "Trạm điều phối" (mockup `research/ui-inspo/mock/dieuphoi/01-landing-hero.png`, `02-app-overview.png`, `03-app-boxes.png`, ngoài repo), thay hướng A "Control plane" (2026-12-04). Luật thiết kế viết lại ở `web/DESIGN.md`.
- `c177de7` token + font (đen ấm `#0D0C0A`, hổ phách `#FFB020`, 5 tín hiệu, theme giấy; Be Vietnam Pro / Space Grotesk / JetBrains Mono) · `8de22a6` component Dispatch (`components/boxmes/dispatch.tsx`: ô vuông trạng thái, Panel góc đánh dấu, ô lật, RunwayGauge, StatusBar, Drawer…) · `4f20577` shell (rail icon, top bar có đường băng credit, thanh trạng thái, phím tắt) · `4a6811f` trang chính (bản đồ đội box, hộp "Cần anh", dải runway, Boxes theo làn vùng + drawer, Hạ tầng) · `59db8c7` Card thành panel vuông.
- `6a7e8e6` trang phụ: `AuthPage` có cột poster (logo, tiêu đề Big Shoulders, bảng lật trang trí) cho login/signup/quên-đặt lại mật khẩu/xác thực email/invite/abuse; onboarding có bảng lật bước + stepper vuông; Developers: lưới thẻ discovery → một Panel, mỗi endpoint một hàng. **Sửa lỗi ô lật**: màu mặc định chuyển sang `:where(.flap-tile)` — trước đó mọi ô hiện màu kem (mất tông hổ phách/đỏ/lục lam) và ô trống lộ dấu chấm.
- `ce64baf` landing `/welcome` (+ `/` cho khách, `middleware.ts` giữ nguyên) và `/pricing`: nhãn ngoặc, tiêu đề poster "MÁY CHO AGENT. / KHÔNG BAO GIỜ / HẾT CHỖ.", CTA "▸ BẮT ĐẦU MIỄN PHÍ — $5" + "CHÉP PROMPT [C]" (prompt trỏ agent tới `gw.boxs.tech/llms.txt?lang=<locale>`), bảng khởi hành ô lật lật một lần khi tải (tắt theo prefers-reduced-motion) **ghi MINH HOẠ ở 3 chỗ**; 6 mục 01 Failover · 02 Reaper · 03 Runway · 04 Nhà cung cấp · 05 Mã · 06 Giá; footer docs/OpenAPI/status. **Bỏ khẳng định không có thật trong mockup:** "12.480 box đã định tuyến hôm nay", "Failover 24 giờ qua · 37", "Reaper đã tiết kiệm 55,69 $", "$5 ≈ 30 giờ box", "Reaper −55%". Chỉ giữ số thật: sẵn sàng trung vị E2B 3,7 s · Novita 3,6 s · Daytona 4,1 s (đo 12/2026), $5 một lần không thẻ, gói từ `GET /v1/plans` (Pro $20/tháng, Team $99/tháng). Chuỗi marketing tiếng Việt xưng "anh" như mockup.
- Kiểm: i18n OK (3198 key × 4), tsc, eslint, build, smoke **577/577**, client-errors (13 route /infra + /welcome /pricing /login /signup /forgot-password /reset-password /verify-email /onboarding /developers / /boxes), không tràn ngang ở 1440 và 390. Ảnh cuối: `research/ui-inspo/live/` (landing/pricing/overview/boxes/login/signup, 1440 + 390; ảnh ja/zh trong sandbox hiện ô vuông vì máy chụp không có font CJK — trình duyệt thật dùng font hệ thống).
- Trước deploy: `FEEDBACK_STATUS=all scripts/feedback-pull.sh` → 2 báo cáo, cả hai đã `done`, không có góp ý mở. Deploy chỉ `mgr-web` (`dep-dc9nhmou01pc73aoea3g`, live ~09:40 +07; kiểm live /welcome + /pricing ở vi + en), không đụng core.
- Còn: Templates / Secrets / Settings / Admin / Audit mới qua token (chưa làm lại bố cục); chữ caption rail "TỔNG QUAN" sát mép rail 68 px; biểu đồ Recharts chưa rà hết theo token mới.


## 2026-12-05 — web: tách "Quản trị nền tảng" khỏi app workspace
- Góp ý chủ dự án: "Hạ tầng" trên rail chính trông như tính năng của khách. `6246615`: bỏ Hạ tầng khỏi rail; một lối vào duy nhất "Quản trị nền tảng" ở đáy rail (trên Cài đặt, vạch ngăn + dấu `PA` vermilion, chỉ PA thấy). /infra, /infra/providers/[id], /infra/adapters, /admin, /admin/feedback giữ URL, dùng chung `PlatformArea` (`components/boxmes/platform.tsx`): dải "PA · QUẢN TRỊ NỀN TẢNG" + tab con Hạ tầng · Hệ thống & người dùng · Góp ý, breadcrumb "Quản trị nền tảng / …", pill "▲ CHẾ ĐỘ QUẢN TRỊ NỀN TẢNG"; người thường → trang 403 có nút về Tổng quan. ⌘K và sheet "Thêm" mobile có nhóm riêng "Quản trị nền tảng". /admin đổi tên hiển thị thành "Hệ thống & người dùng". Tổng quan đã rà: không link khách vào /infra.
- Kiểm: i18n 3210 × 4, tsc, eslint, build, smoke 577/577, client-errors 10 route. Ảnh `research/ui-inspo/live/admin-*.png`. Feedback-pull trước deploy: 2 báo cáo, đều `done`. Deploy chỉ `mgr-web` (`dep-dc9o2gd9el5s73f28ni0`).

## 2026-12-05 — M17 Growth: mã mời theo chiến dịch, waitlist công khai, giới thiệu bạn bè, funnel
- **Quyết định của chủ dự án (2026-12-05):** duyệt M17 P1 — thưởng **$5** cho người giới thiệu ở lần nạp trả tiền đầu tiên của người được mời, **tối đa 20** lần thưởng mỗi người; waitlist có trạng thái/chia sẻ; admin phát mã hàng loạt + qua email; funnel theo chiến dịch.
- `87648ad` core: migration `010_growth.sql` (chỉ cộng thêm), `campaign`/`channel` trên mã mời + `stats`, `POST /v1/admin/invites/bulk|email` (email không cấu hình → vẫn tạo mã, `email_not_configured`), waitlist token `wlt_…` + `GET /v1/waitlist/me` + mã chia sẻ, `GET /v1/referrals/me`, `referred_by`, `signup_attribution` (UTM + IP băm), thưởng `granted|rejected|capped` (tự giới thiệu, cùng IP, email dùng một lần), `GET /v1/admin/growth/{funnel,campaigns,referrals}`, `/v1/health` có `schema`. README §32. `25a58ec` SDK Python + TS. `5b760c4` contract "v2.4 growth".
- Web: `/admin/growth` (tab "Tăng trưởng" trong khu Quản trị nền tảng), `/waitlist` công khai theo poster Dispatch, signup nhận `?code=`/`?invite=` + `ref` + `utm_*` (route `/api/auth/signup` chuyển tiếp), Cài đặt › Giới thiệu bạn bè (`/settings/referrals`), mock `lib/mock/v24growth.ts`, smoke +40 check, client-errors +5 route. Quyết định của agent (chưa cần duyệt): % funnel so với bước trước, riêng "nạp tiền" so với "box đầu tiên" và "giữ 7 ngày" so với số tài khoản đủ 7 ngày; trang waitlist nhớ token trong `localStorage["boxmes-waitlist-token"]`; nút chia sẻ không dùng SDK mạng xã hội (X, Facebook, LinkedIn, Telegram, email, `navigator.share`), chưa có Zalo.
- `67c7cd3` web: funnel/dải số gọn trên mobile. Deploy chung commit `0f4e29e` (có `f1e16e5`/`0f4e29e` desktop capability của agent khác): core `dep-dc9qffuk1f9s73fq18q0`, web `dep-dc9qhiu8bjmc73816ogg`. Kiểm live: health `schema: 010_growth.sql`, dữ liệu cũ còn (user, `inv_jcqjr9zakueb`, góp ý), `/waitlist`, `/admin/growth`, proxy `/api/boxmes/admin/growth/funnel` 200; sau deploy có một đăng ký mới qua `inv_jcqjr9zakueb` và funnel ghi nhận đúng (`signed_up 1`, `first_box 1`).

## 2026-12-05 — Review1: sửa theo báo cáo tester ngoài (xác minh email, cỡ box, credit, form đăng ký)
- `62481de` core: mail xác minh có link + mã 6 số (48 h, băm gắn user id); `POST /v1/auth/verify-email/code` (bỏ khoảng trắng/gạch, idempotent, sai 5 lần thì đốt mã); resend cooldown 60 s → 429 `RATE_LIMITED` + `retry_after_s`; **không có mail transport → `email_verification=false`, không phát token/mã, M18 RequireVerified chỉ áp khi gửi được mail**; `auth/config` thêm `verify_code`, `resend_cooldown_s`. `/recommend` mỗi option thêm `box_cpu/box_ram_mb/box_disk_gb` (cỡ của box, không phải cả máy) → hết lệch "1 GB / 2 GB" giữa bước 3 và 4. Ví + $5 tặng tạo lúc đăng ký khi bật billing. README §34. Test e2e `TestReview1*`.
- `61a2622` web: banner + ô nhập mã (`components/verify-code.tsx`), bước 3/4 tạo box dùng `box_*`, runway "Còn $X credit" (chỉ khi `billable`), "Chưa đặt ngân sách ngày" + lối đặt, `/signup` render trường SSR + autocomplete, mock + messages ×4 + smoke "Review1".
- `BOXMES_BILLING` trên Render **chưa bật** → người mới không có ví/$5. Agent không tự đổi env; **chờ chủ dự án quyết định** (đã hỏi 2026-12-05 14:02).
- Kiểm: i18n 3438 × 4, tsc, eslint, build, smoke 660/660, client-errors 24 route. Ảnh `research/ui-inspo/live/review1-{signup,signup-nojs,create-step3,create-step4,dashboard-credit,dashboard-nobudget}.png`.
- Deploy `3e3ed97` (feedback-pull trước: 2 báo cáo, đều `done`): core `dep-dc9raa17lnhs739hjoig` (live 13:56 +07; health ok, `auth/config` `email_verification:false` `verify_code:true` `resend_cooldown_s:60`); web `dep-dc9rc15g1s2s739ndgeg` (live 14:01 +07) — lần đầu `dep-dc9rbemk1f9s73fsm820` hỏng ở `next/font` (Google Fonts trả lỗi tạm, `TypeError … reading '1'`), deploy lại với clearCache thì qua. `/signup` 200, trường form có trong HTML đầu.

### 2026-12-05 14:55 — Bàn giao
- Hark (web agent) dừng do chủ dự án gần hết credit. Trạng thái + việc dở + câu hỏi chưa trả lời gom ở đầu `STATUS.md` ("⚑ BÀN GIAO"). Mockup Dispatch + ảnh chụp chuyển vào `docs/design/`.
