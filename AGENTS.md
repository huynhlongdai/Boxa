# AGENTS.md — hướng dẫn cho agent tiếp nhận Boxmes

> Đọc file này trước tiên. Sau đó đọc `docs/handoff/STATUS.md` (đang ở đâu), `docs/handoff/PLAN.md` (làm gì tiếp), `docs/handoff/HISTORY.md` (đã đi qua những gì, vì sao), `docs/handoff/IDEAS.md` (ý tưởng chưa lên kế hoạch).
> Đây là AGENTS.md **của repo** (cho agent phát triển Boxmes), khác với `/AGENTS.md` mà core sinh vào từng box (template `core/internal/i18n/agentsmd/`).
> Cập nhật lần cuối: 2026-12-05 14:55 +07 — **bàn giao**: đọc ngay mục "⚑ BÀN GIAO" đầu `docs/handoff/STATUS.md` (live ở `3e3ed97`, việc chờ chủ dự án, lỗ hổng đã biết). README core tới §34; thiết kế Dispatch ở `docs/design/` + `web/DESIGN.md`.

## 1. Boxmes là gì

Lớp điều phối **trung lập** cho box / VPS / sandbox dành cho AI agent: một API, CLI, MCP và dashboard duy nhất, phía dưới là nhiều nhà cung cấp (Hetzner, Contabo, Vultr, DigitalOcean, netcup, Linode, Runpod… và sandbox E2B, Daytona, Novita, Prized, Render, Vercel, Blaxel, boxd.sh, boat, Agent 37, Upstash Box). Mục tiêu sản phẩm: **SaaS đa khách hàng có thu phí** (workspace, gói, ví credit), giá rẻ hơn E2B/Daytona nhờ VPS giá rẻ + quản trị agent (ngân sách, duyệt, chính sách).

Tên cũ: Boxa → Boxaz → **Boxmes** (đổi hẳn ở `8bcce94`, vẫn đọc env `BOXAZ_*`/`BOXA_*` để tương thích). Tunnel Cloudflare giữ tên thật `boxaz-gw`.

## 2. Bản đồ repo

| Đường dẫn | Nội dung |
|---|---|
| `core/` | Go (module `boxmes/core`). `cmd/boxmes-core` (server + lệnh `sandbox-check`), `cmd/boxd` (agent trong host/box), `cmd/box` (CLI). |
| `core/internal/api` | Router chi, handler, `openapi.go` (mọi route phải có op). |
| `core/internal/manager` | Logic nghiệp vụ: box, scheduler, provider accounts (`accounts.go`, `sandboxaccounts.go`), gateway, terminal… |
| `core/internal/provider`, `core/internal/sandbox` | Adapter VPS và sandbox. |
| `core/internal/store` + `migrations/001…010_*.sql` | SQLite store (Postgres cùng DDL). Migration tiếp theo: `011_…`. |
| `core/internal/billing` | v2.1: `PaymentProvider` (Polar, fake, Paddle stub), chữ ký Standard Webhooks, bảng giá/gói. Ví + meter ở `manager/billing.go`, `store/billing.go`. |
| `core/internal/i18n/catalog/{vi,zh,ja}.json` | Bản dịch lỗi/hint (en nằm trong code). |
| `core/internal/e2e` | Test e2e in-process (`v1xx_test.go`, `v200_tenancy_test.go`, `v221_sandbox_accounts_test.go`…). |
| `core/scripts/` | `e2e.sh`, `sandbox-live-test.sh`, các `live-*.sh` (test với key thật). |
| `web/` | Next.js (App Router, pnpm). `app/(app)/…` màn chính, `app/api` proxy tới core, `lib/mock/` chế độ mock (`v22hooks.ts` webhook + audit), `messages/{vi,en,zh,ja}.json`. |
| `sdk/python`, `sdk/typescript` | SDK chính thức. |
| `docs/` | Spec và hợp đồng API (xem §4). |
| `compose.yaml`, `scripts/dev.sh`, `.env.example` | Chạy local một lệnh (README §24). |

## 3. Chạy, build, test

```bash
# Go 1.27.3 (sandbox arm64: cài ở $HOME/sdk/go nếu thiếu, tải go1.27.3.linux-<arch>.tar.gz từ go.dev/dl)
export PATH=$HOME/sdk/go/bin:$PATH

cd core && go vet ./... && go test ./...      # TestRenderDialOnlyProvider đôi khi flaky → chạy lại
cd core && make e2e                           # scripts/e2e.sh (~137 PASS)
cd web && pnpm i && pnpm i18n:check && npx tsc --noEmit && npx eslint . && pnpm build
#   máy ít RAM: NODE_OPTIONS=--max-old-space-size=2048 pnpm build
cd web && scripts/smoke.sh                     # ~531 check (chạy lâu >2 phút; máy ít RAM: build có thể bị OOM kill khi tiến trình khác chiếm RAM)

# chạy thật
cp .env.example .env && docker compose up -d --build   # web :3000, core :8080/v1
scripts/dev.sh                                         # không Docker
docker compose exec core boxmes-core sandbox-check --dry-run   # test từng key sandbox
```

Web có chế độ mock (`BOXMES_MOCK=1`) để xem màn hình không cần core; mặc định `0` (core thật).

## 4. Tài liệu nguồn sự thật

| File | Ngôn ngữ | Vai trò |
|---|---|---|
| `docs/boxmes-spec-v1.0.md` | vi | Spec sản phẩm: 29 module M1–M29 (trạng thái, ưu tiên), mô hình dữ liệu, gói/giá, NFR, lộ trình v2.0→v3, rủi ro, **§9 quyết định đã chốt**. |
| `docs/boxmes-infra-accounts-spec.md` | vi | M29 tài khoản nhà cung cấp (nhiều key, failover, số dư, runway, cảnh báo) + §13 M29-S sandbox nhiều key; §13.7 lỗ hổng còn lại. |
| `docs/boxmes-ui-spec-v2.md` | vi | Spec UI v2 (điều hướng nhóm, từng màn, §16 Hạ tầng). |
| `docs/api-contract-v1.md` | en | Hợp đồng API theo phiên bản (v1.x → v2.0 → v2.2 → v2.3). Mọi thay đổi API phải cập nhật. |
| `core/README.md` | vi | Hướng dẫn vận hành theo mục đánh số §1–§34 (mỗi phiên bản một mục; §25 billing, §26 chống lạm dụng, §27 webhook/email/audit, §28 hộp thư góp ý). |
| `docs/research/competitors-2026-11.md` | vi | Nghiên cứu đối thủ, ma trận tính năng, 25 khoảng trống. |

## 5. Quy ước bắt buộc (test sẽ fail nếu sai)

1. Mỗi chuỗi lỗi/hint mới (`model.E`/`EH`) → thêm vào `core/internal/i18n/catalog/{vi,zh,ja}.json`, **giữ nguyên các verb `fmt`** (`TestCatalogComplete`).
2. Mỗi route chi mới → một op trong `internal/api/openapi.go` (`TestOpenAPICoversRoutes`).
3. Chuỗi web → `web/messages/{vi,en,zh,ja}.json` (`pnpm i18n:check`).
4. **Không chạy gofmt** trên: `internal/api/discovery.go`, `internal/api/openapi.go`, `internal/api/terminal.go`, `internal/api/server.go`, `internal/e2e/v111_test.go`, `internal/manager/termsess.go` (chỉ sửa text — gofmt làm diff khổng lồ).
5. Thay đổi API → cập nhật `docs/api-contract-v1.md` (en) + một mục mới trong `core/README.md` (vi) + SDK Python & TS nếu là endpoint công khai/admin.
6. Mỗi tính năng: core + test e2e + docs + (SDK) + (web) rồi mới gọi là xong.
7. Không in, log hay commit secret. Key trong output chỉ hiện `sha256:<12 hex>`.

## 6. Quy ước commit & git

- Nhánh `main`, push trực tiếp khi đã test xong. Remote `huynhlongdai/Boxa`.
- Tiêu đề theo khu vực: `tenancy: …`, `infra: …`, `docs: …`, `web: …`, hoặc mốc `Boxmes vX.Y …`. Thân commit dài, mô tả hành vi, quyết định, test.
- Agent web Hark commit với `Hark (web agent) <hark@boxa.local>`. Agent khác dùng danh tính riêng, nhưng giữ cùng phong cách.
- Không commit `.env`, `.dev/`, dữ liệu DB.

## 6b. Bản demo trên Render và hộp thư góp ý

- Core: `mgr-gw-pro` (`srv-dc90ekojo6nc73dbq220`, https://gw.boxs.tech, gói trả phí + **đĩa bền** — dữ liệu giữ qua deploy, deploy có downtime ngắn). `mgr-gw` cũ (`srv-dbvgcpu0tbcc73elbiug`) **đã suspend, không đụng tới**. Web: `mgr-web` (`srv-dbvgehutlv9c738pqtv0`, https://boxs.tech, stateless). Trên bản live chỉ đọc — không tạo/sửa/xoá tài khoản hay key của chủ dự án. Deploy: `POST /v1/services/{id}/deploys {"commitId": "<sha đầy đủ>"}` (Render API).
- Chủ dự án báo lỗi bằng widget trong dashboard (nút góc phải dưới / **Alt+Shift+F**; mặc định chỉ quản trị nền tảng thấy, `BOXMES_FEEDBACK`). Agent dev kéo báo cáo: `BOXMES_GW_URL=https://gw.boxs.tech BOXMES_ADMIN_KEY=… scripts/feedback-pull.sh` (key đọc từ env Render trong script, **không in ra**) → `./feedback-inbox/` (gitignore); xử lý xong `PATCH /v1/admin/feedback/{id} {"status":"done","note":"…"}` (README §28).
- **Trước MỌI lần redeploy:** kéo toàn bộ góp ý về bằng endpoint export (`FEEDBACK_STATUS=all scripts/feedback-pull.sh`, hoặc `GET /v1/admin/feedback/export`) — để xử lý và làm bản sao lưu.
- Không tự đăng ký tài khoản đầu tiên trên bản demo (người đăng ký đầu tiên thành quản trị nền tảng — để chủ dự án làm).

## 6c. Làm song song nhiều agent

Mỗi agent làm trong `git worktree` riêng (nhánh riêng), chạy server dev trên cổng riêng; chỉ kill tiến trình của chính mình (không `pkill -f` rộng). Gộp vào `main` khi đã qua toàn bộ check. Tránh quét nhanh boxs.tech (Cloudflare trả 429).

## 7. Cách cập nhật bộ handoff này

Khi xong một việc: sửa `docs/handoff/STATUS.md` (trạng thái), gạch/đổi mục trong `docs/handoff/PLAN.md`, thêm dòng vào `docs/handoff/HISTORY.md` (ngày, commit, quyết định). Ý tưởng mới chưa duyệt → `docs/handoff/IDEAS.md`. **Quyết định của chủ dự án** chỉ ghi khi chủ dự án đã duyệt; ghi rõ ngày.

## 8. Chủ dự án

Người Việt, xưng "anh", gọi agent là "em". Trả lời bằng tiếng Việt. Thích làm theo đề xuất có lý do rõ; duyệt quyết định dạng "theo đề xuất". Múi giờ Asia/Bangkok (UTC+7).
