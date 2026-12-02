# Trạng thái Boxmes — 2026-12-02

Cập nhật 2026-12-02 chiều: v2.1 billing đã push (`a8a73d4`); **M18 chống lạm dụng P0 (v2.2) xong core + SDK + web** (`eaa88ed`…, xem HISTORY). Mọi thứ đã qua test (core `go vet ./...` + `go test ./...`; web i18n/tsc/eslint/build + smoke **491/491** ở mốc 2026-12-02 (sau M18); SDK Python 26 test, TS 21 test), trừ khi ghi "chưa kiểm chứng". `scripts/e2e.sh` chưa chạy lại sau v2.1.

## Tóm tắt một dòng

Lõi điều phối (v1.x) **đã chín**; tenancy v2.0 **xong**; hạ tầng nhiều tài khoản M29 pha A + M29-S + đầu pha B **xong**; **thanh toán v2.1: core + web + SDK xong (2026-12-02); Polar chưa thử bằng token thật; chống lạm dụng M18 P0 xong (bật `BOXMES_TRUST=on`), còn thiếu phát hiện quét cổng; còn M19/M20/M26/điều khoản** → chưa được nhận tiền người lạ. Chưa từng chạy vòng sandbox thật bằng key thật sau các thay đổi v2.x.

## Theo phiên bản

| Mốc | Trạng thái | Ghi chú |
|---|---|---|
| v1.7–v1.12 (app, gateway domain thật, URL dễ đọc, terminal/SSH/forward, SFTP/CDP/VNC/share, Render dial-only) | ✅ Xong, đã test live 2026-10 | README §13–§19 |
| v2.0 Tenancy (cô lập workspace, gói/hạn mức, vai trò, thành viên/mời, key workspace, vị trí box; web đăng ký/đăng nhập, cookie HttpOnly + CSRF, switcher) | ✅ Xong | README §20–§22. Xem "lỗ hổng v2.0" bên dưới. |
| **v2.1 Thanh toán (M15 ví credit + Polar, M16 rate limit theo workspace, giá bán trong ledger)** | 🟡 **Core + web + SDK xong 2026-12-02** (chưa push) | README §25 (§25.7 web/SDK), contract "v2.1 additions". Mặc định tắt (`BOXMES_BILLING`). ❌ test Polar sandbox bằng token thật; web chưa xem bằng trình duyệt thật với core bật billing. |
| v2.2 An toàn & beta | 🟡 Một phần | ✅ M29 pha A (tài khoản provider). 🟡 M18 chống lạm dụng P0 (README §26; thiếu quét cổng/pool, trang /abuse công khai), ❌ M19 webhook khách + email giao dịch, ❌ M20 audit xuất, ❌ M26 ops console P0, ❌ điều khoản/AUP/privacy. |
| v2.2 M29-S sandbox nhiều key | ✅ Xong | spec infra §13, README §23.1 |
| v2.3 M29 pha B (đo thật) | 🟡 Bắt đầu | ✅ Runpod reader + snapshot lịch sử + biểu đồ web. ❌ reader Vultr/DO/Novita/Daytona/Linode, ❌ đối soát hoá đơn tháng, ❌ đọc usage/limit sandbox qua API. |
| v2.3 Đường chạy thật | ✅ Xong (chưa chạy với key thật) | compose.yaml, scripts/dev.sh, .env.example, `boxmes-core sandbox-check`, README §24 |
| v2.3 Cạnh tranh (warm pool, egress proxy, volume, API tương thích E2B, code interpreter, Git, OTel) | ❌ Chưa | |
| v2.4 Growth, BYOC (M29 pha C) | ❌ Chưa | |

## Theo module (spec v1.0 §4)

| Module | Trạng thái hiện tại |
|---|---|
| M1 Danh tính | Core đủ (đăng ký, phiên, xác thực email, quên/đặt lại). Web: đăng ký/đăng nhập/mời/quên/đặt lại/verify-email ✅. Thiếu OAuth, MFA, quản lý phiên. |
| M2 Workspace/RBAC | ✅ cô lập + vai trò. Thiếu: chuyển box/agent giữa workspace; admin nền tảng không `?workspace=` thấy tất cả. |
| M3 Key workspace | ✅ |
| M4–M9, M13, M14, M22 | ✅ (lõi v1.x) |
| M10 Snapshot/volume | Một phần; volume web còn "sắp có". |
| M11 Template & warm pool | Một phần; template theo tài khoản sandbox ✅, warm pool ❌. |
| M15 Thanh toán | Core ✅ (ví, meter, ngưỡng, PAYMENT_REQUIRED, tự nạp, Polar/fake, webhook, hoá đơn, portal, admin credit). Web ✅ (Cài đặt › Thanh toán, chip số dư SSE, hộp thoại 402, toast 429, tặng credit admin, scope `billing:write`). SDK ✅. Polar chưa thử token thật. |
| M16 Gói/hạn mức | Hạn mức gói ✅; rate limit theo workspace × nhóm endpoint ✅ (vẫn trong bộ nhớ); bậc nạp ≥ $10 ✅; `public` trên POST /boxes ✅; bảng `plans` cấu hình được ❌. |
| M17 Growth | Mã mời + waitlist ✅; referral, `GET /v1/waitlist/me`, trial grants chưa xác nhận/chưa làm. |
| M18 Chống lạm dụng | P0 ✅ core/SDK/web (`BOXMES_TRUST=on`): xác thực email, email dùng một lần, giới hạn đăng ký/IP, chặn cổng 25, phát hiện CPU đầy, kill switch, hàng chờ báo cáo. ❌ quét cổng, pool đào coin, trang /abuse, điểm rủi ro P1. |
| M19 Thông báo | Telegram + email ✅, `infra_alert`/`infra_digest` ✅. Webhook khách ❌. |
| M20 Audit | Một phần. |
| M25 Web | Đủ màn chính + Hạ tầng v2.2/v2.3 + Thanh toán v2.1. Onboarding vẫn hỏi token Hetzner. |
| M26 Ops console | Một phần (Users, Hạ tầng, Workspace + tặng credit). |
| M29 Tài khoản provider | Pha A ✅, M29-S ✅, pha B một phần (chỉ Runpod). |

## Lỗ hổng đã biết (ưu tiên đọc trước khi sửa vùng đó)

**Tenancy v2.0:** ~~quota `Public` trên POST /boxes không set~~ (vá ở v2.1); limiter (rate limit + `max_boxes_per_minute`) vẫn trong bộ nhớ; egress chỉ kiểm khi tạo + PUT egress; box/agent không chuyển workspace được.

**M29 / sandbox:** key không mặc định mã hoá trong hàng `provider_accounts` (chưa vào vault); sticky/round-robin/blocklist/slot đếm trong bộ nhớ một core; ngày chi tính theo UTC; snapshot Daytona chưa chọn theo box (`Spec.Template` dùng snapshot mặc định); volume sandbox chưa dùng; template `auto_build`/`template_drift` chưa có; sửa số dư tay trên tài khoản Runpod bị lần đọc sau ghi đè; Runpod nằm nhóm "vps" (chưa có nhóm GPU, chưa có adapter tạo pod); GraphQL Runpod bị khai tử đầu 2027.

**Billing v2.1 (web/SDK):** web mới kiểm bằng mock + smoke (chưa xem bằng trình duyệt thật, chưa chạy với core bật billing); hộp thoại 402 chỉ nạp nhanh theo gói (không nhập số tuỳ ý); bảng Admin › Workspace chưa có cột số dư (core `GET /admin/workspaces` không trả); tab Thanh toán hiện cho mọi thành viên (đọc được theo core), chỉ nút ghi bị khoá; chip số dư không hiện ở workspace unlimited.

**Trust v2.2 (M18):** mọi thứ tắt khi `BOXMES_TRUST` trống; IP đăng ký lấy từ phần tử đầu `X-Forwarded-For` (giả được nếu lớp biên không ghi đè); bộ đếm IP + bộ phát hiện trong bộ nhớ một core; boxd cũ bỏ qua `block_ports`; chặn cổng 25 chưa thử trên host Incus thật; form abuse chỉ có API (chưa có trang công khai); bộ phát hiện chỉ dựa vào CPU (chưa có dữ liệu kết nối).

**Billing v2.1 (core):** chưa gọi Polar bằng token thật (checkout, portal, order off-session, invoice URL, payload webhook theo docs 2026-10); Paddle chỉ stub; chưa tính tiền lưu trữ/egress/box pool đang ngủ; rate limit trong bộ nhớ; thuê bao: không proration, không xử lý `past_due`; webhook route chỉ `/v1/billing/webhooks/polar`; dữ liệu thông báo billing cho owner là email (tiếng theo `settings.locale`).

**Web Hạ tầng:** chưa kéo thả ưu tiên, chưa cột "Tài khoản" ở trang box/host, chưa nút "Clone sang tài khoản khác", chưa form ngưỡng cảnh báo theo tài khoản; chi tiết cảnh báo là tiếng Anh từ core; số dư sandbox chỉ hiện USD.

**Chưa kiểm chứng bằng key thật:** vòng tạo→exec→file→xoá trên mọi sandbox provider sau v2.x; Daytona `daytona-medium/large` và upload/download file; boxd.sh/Vercel/Blaxel/boat/Agent 37/Upstash sau bước kiểm key; `docker compose up`; Runpod `spendLimit` (đơn vị USD/giờ hay tháng) và phản hồi khi key bị thu hồi.

**Mockup (Page "Boxmes UI Mockup v2", riêng tư):** runway `e2b-promo` lệch giữa 2 tab (3,7 vs 1,6 ngày); ô chiến lược mới 4/5 nhãn; dữ liệu mẫu bịa (Hetzner ASH, giá 1.2×). Web thật đã đúng 5 chiến lược.

## Nhà cung cấp sandbox (adapter, 2026-11-29)

E2B, Novita, Daytona, Prized, boxd.sh, Render (dial-only), Vercel, Blaxel, boat, Agent 37, Upstash Box — đã đối chiếu docs và gọi thử bằng key giả (401/403 đúng đường dẫn). **Runloop đã chết** (DNS `api.runloop.ai` không còn) → bỏ khỏi chuỗi mặc định. Bảng env đầy đủ: `core/README.md` §24.
