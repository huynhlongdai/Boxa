# Trạng thái Boxmes — 2026-12-05

Cập nhật 2026-12-05: **Thiết kế lại toàn bộ web theo hướng "Trạm điều phối" (Dispatch), chủ dự án duyệt 2026-12-05** — thay hướng A "Control plane". Đen ấm + hổ phách, 5 tín hiệu (hổ phách chạy · chàm ngủ · bạc hà tiết kiệm · đỏ son lỗi · lục lam failover), Be Vietnam Pro + Space Grotesk + JetBrains Mono, Big Shoulders cho poster; rail icon, top bar có "đường băng credit", thanh trạng thái terminal, phím tắt g b / g a / g o / ?; Tổng quan (bản đồ đội box + hộp "Cần anh" + dải runway), Boxes theo làn vùng + drawer; trang phụ: đăng nhập/đăng ký… có cột poster + bảng lật, onboarding có bảng lật bước, Developers thành danh bạ endpoint; **landing /welcome + /pricing** theo mockup 01 (tiêu đề poster "MÁY CHO AGENT. / KHÔNG BAO GIỜ / HẾT CHỖ.", bảng khởi hành ô lật **ghi rõ MINH HOẠ**, 6 mục đánh số, bỏ mọi số liệu bịa của mockup). Commit `c177de7`, `8de22a6`, `4f20577`, `4a6811f`, `59db8c7`, `6a7e8e6`, `ce64baf`; luật ở `web/DESIGN.md`. Kiểm: i18n OK (3198 key × 4), tsc, eslint, build, smoke **577/577**, client-errors sạch. **Đã deploy `mgr-web` `ce64baf`** (deploy `dep-dc9nhmou01pc73aoea3g`, live 2026-12-05 ~09:40 +07; kiểm https://boxs.tech/welcome + /pricing: tiêu đề poster, bảng ghi MINH HOẠ, không còn số bịa). Ảnh: `research/ui-inspo/live/` (ngoài repo). Góp ý trong app: 0 mở (2 cũ đã `done`).

Cập nhật 2026-12-04 tối: **Thiết kế lại dashboard — hướng A "Control plane" (chủ dự án duyệt 19:04 +07)** — token sáng/tối/hệ thống + nút đổi theme, Inter + JetBrains Mono (next/font, có tiếng Việt), thang chữ cố định (bỏ 653 `text-[Npx]`, sàn 11px), `Field` tự nối nhãn (a11y), nút chính tương phản ≥ 4.5:1, bảng dày, Section thay card; Tổng quan / Boxes / Agents / Box detail / Tạo box bước 4 / Chi phí / Hạ tầng làm lại bố cục (`e0ccdc9`, `ee24e84`, `ae29bb8`, `902b9e6`; luật ở `web/DESIGN.md`). Landing boxs.tech (`23f8097`, agent khác) dùng cùng token. Smoke 577/577, client-errors sạch. Còn: trang phụ chưa bỏ card, màu biểu đồ chưa theo token, chọn nhiều/thao tác hàng loạt, phím tắt.

Cập nhật 2026-12-04 trưa: **Tạo box theo 4 bước (web `1003fa6`)** — Loại (Sandbox nhanh / VPS) → Ở đâu (Tự chọn tốt nhất hoặc một provider có key tốt, lọc vùng) → Cỡ & template kèm giá → Xác nhận (tên, tự xoá sau, ước tính, key sẽ dùng), ghim provider bằng `requirements.provider`. **Sửa vòng đời host sandbox (core `e656176`, README §31):** xoá box Daytona không còn để host `ready` (DELETE gặp 409 "state change in progress" → thử lại tới 90 s); tạo sandbox lỗi không còn để hàng host `down` (đóng thành `deleted`); thêm `GET /v1/hosts/{id}` (trước 405). Đã deploy `mgr-web` `1003fa6` + `mgr-gw-pro` `e656176` (kéo góp ý trước: 0 mới). Đã xoá 2 hàng `down` cũ `host_nfygwhtm6ukc`, `host_6yks6xhbi7sm`. **Kiểm live qua UI mới:** tạo Daytona small (eu bị từ chối → tự sang us, không để hàng `down`), exec OK, xoá qua dashboard → host `deleted` ngay. **Phát hiện:** key boxd.sh trên live hiện "1/1 key tốt" nhưng tạo bị 403 "credential is fenced to another org" và tài khoản vẫn `active` (chưa bị đánh dấu) — chủ dự án cần key boxd.sh của đúng org; Daytona org không dùng được vùng `eu` nhưng bước Xác nhận vẫn hiện `daytona/eu` (core tự chuyển sang us).

Cập nhật 2026-12-04: **Hạ tầng dạng bảng (v2.4, theo góp ý chủ dự án "provider/Sandbox API rối, không thấy nhiều API key")** — một bảng dùng chung cho tab Tài khoản / Provider & host / Sandbox API: mỗi hàng một provider (cả provider chưa kết nối, nút "Kết nối"), lọc loại/trạng thái/tìm kiếm, chip key (tổng · tốt · lỗi · cảnh báo · tắt), key chính, số dư/credit + runway, slot sandbox theo limit group; bấm hàng mở bảng API key tại chỗ (ưu tiên ▲▼, vân tay khoá, trạng thái + lỗi cuối, hết hạn, slot, nhóm, dùng cuối, Kiểm tra/Bật-Tắt/Đặt chính/Sửa/Xoá). Công tắc Bảng/Thẻ (mặc định Bảng, nhớ localStorage). Core thêm trường tóm tắt vào `GET /v1/admin/providers` + `sandbox.Info.notes` luôn là mảng (`74947d9` core, `77dd986` web; README §29). **Render: core chạy trên `mgr-gw-pro` (trả phí, đĩa bền — dữ liệu không còn mất khi deploy; deploy có downtime ngắn), `mgr-gw` cũ đã suspend — không đụng tới.** Hai dịch vụ deploy `77dd986`, đã kiểm live (0 lỗi client, dừng 62 s). **Phát hiện:** key env E2B / Novita / Prized trên Render có cùng vân tay `1241936d…` (giá trị < 12 ký tự) → nhiều khả năng cùng một giá trị giữ chỗ, cả ba 401 — chủ dự án cần dán key thật.

Cập nhật 2026-12-03 tối: **v2.4 hộp thư góp ý trong app** (công cụ tạm cho dev) — widget báo lỗi (nút góc phải dưới / Alt+Shift+F: chụp màn hình phía client, khung/bút đỏ, dán/tải ảnh, ngữ cảnh + lỗi console + request lỗi) và `/admin/feedback`, core `POST /v1/feedback` + `/v1/admin/feedback*` + export, `scripts/feedback-pull.sh` (`f340c9b` core + SDK + script, `3bbb258` web; README §28). **Render đã deploy `3bbb258`** (cả `mgr-gw` lẫn `mgr-web`, dữ liệu bị xoá như mọi lần deploy; core đang có **0 user** — chủ dự án chưa đăng ký lại). Đã kiểm trên https://boxs.tech bằng phiên admin key (không tạo tài khoản): widget chụp + gửi ✅, commit build có trong ngữ cảnh ✅, ảnh/chi tiết/đổi trạng thái ở /admin/feedback ✅, script kéo về ✅; 2 báo cáo test đã đánh dấu `done`.

Cập nhật 2026-12-03: **IP thật sau proxy** (`BOXMES_TRUSTED_PROXIES`, `2dfbbc5`), **reader số dư Vultr + DigitalOcean** (trả sau, `dc88011`), docs `5f8e56f`, web **trang /abuse công khai + onboarding SaaS bỏ bước token** (`3b28192`, smoke 537/537).

Cập nhật 2026-12-02 tối: v2.1 billing đã push (`a8a73d4`); **M18 chống lạm dụng P0 (v2.2) xong core + SDK + web** (`eaa88ed`…); **M19 webhook khách + email giao dịch và M20 audit workspace (P0) xong core + docs + SDK + web** (`0852217`, `94d36bf`, `f85d0d8`, `c3ff068`). Mọi thứ đã qua test (core `go vet ./...` + `go test ./...`; web i18n/tsc/eslint/build + smoke **531/531** ở mốc 2026-12-02 (sau M19/M20); SDK Python + TS), trừ khi ghi "chưa kiểm chứng". `scripts/e2e.sh` chưa chạy lại sau v2.1.

**Triển khai Render (2026-12-03):** `mgr-gw` (core) + `mgr-web` đang chạy commit `3bbb258` (gói free, SQLite `/tmp/data` — **dữ liệu bị xoá mỗi lần deploy**; trước khi deploy lại phải kéo góp ý về bằng `FEEDBACK_STATUS=all scripts/feedback-pull.sh`). `BOXMES_FEEDBACK` chưa đặt → widget chỉ hiện cho quản trị nền tảng / phiên admin key.

## Tóm tắt một dòng

Lõi điều phối (v1.x) **đã chín**; tenancy v2.0 **xong**; hạ tầng nhiều tài khoản M29 pha A + M29-S + đầu pha B **xong**; **thanh toán v2.1: core + web + SDK xong (2026-12-02); Polar chưa thử bằng token thật; chống lạm dụng M18 P0 xong (bật `BOXMES_TRUST=on`), còn thiếu phát hiện quét cổng; webhook khách + email giao dịch (M19) và audit workspace (M20 P0) xong; còn M26/điều khoản** → chưa được nhận tiền người lạ. Chưa từng chạy vòng sandbox thật bằng key thật sau các thay đổi v2.x.

## Theo phiên bản

| Mốc | Trạng thái | Ghi chú |
|---|---|---|
| v1.7–v1.12 (app, gateway domain thật, URL dễ đọc, terminal/SSH/forward, SFTP/CDP/VNC/share, Render dial-only) | ✅ Xong, đã test live 2026-10 | README §13–§19 |
| v2.0 Tenancy (cô lập workspace, gói/hạn mức, vai trò, thành viên/mời, key workspace, vị trí box; web đăng ký/đăng nhập, cookie HttpOnly + CSRF, switcher) | ✅ Xong | README §20–§22. Xem "lỗ hổng v2.0" bên dưới. |
| **v2.1 Thanh toán (M15 ví credit + Polar, M16 rate limit theo workspace, giá bán trong ledger)** | 🟡 **Core + web + SDK xong 2026-12-02** (đã push `a8a73d4`) | README §25 (§25.7 web/SDK), contract "v2.1 additions". Mặc định tắt (`BOXMES_BILLING`). ❌ test Polar sandbox bằng token thật; web chưa xem bằng trình duyệt thật với core bật billing. |
| v2.2 An toàn & beta | 🟡 Một phần | ✅ M29 pha A (tài khoản provider). 🟡 M18 chống lạm dụng P0 (README §26; thiếu quét cổng/pool, trang /abuse công khai), ✅ M19 webhook khách + email giao dịch (README §27, core + SDK + web; Resend/hook chưa thử thật), ✅ M20 audit workspace P0 + xuất CSV/NDJSON (thiếu chuỗi hash, GDPR), ❌ M26 ops console P0, ❌ điều khoản/AUP/privacy. |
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
| M18 Chống lạm dụng | P0 ✅ core/SDK/web (`BOXMES_TRUST=on`): xác thực email, email dùng một lần, giới hạn đăng ký/IP, chặn cổng 25, phát hiện CPU đầy, kill switch, hàng chờ báo cáo. ✅ IP thật sau proxy (`BOXMES_TRUSTED_PROXIES`), ✅ trang /abuse công khai (2026-12-03). ❌ quét cổng, pool đào coin, điểm rủi ro P1. |
| M19 Thông báo | Telegram + email ✅, `infra_alert`/`infra_digest` ✅. **Webhook khách ✅** (17 sự kiện, ký HMAC, thử lại ~24 h, tự tắt sau 10 lỗi, lịch sử 30 ngày, gửi thử/gửi lại; web Cài đặt › Webhooks). **Email giao dịch ✅** (một chỗ gửi, catalog 4 ngôn ngữ, smtp/resend/hook). ❌ Slack/Discord, ❌ email HTML, ❌ thông báo theo từng thành viên. |
| M20 Audit | P0 ✅: bảng events chỉ ghi thêm + IP, `GET /v1/workspaces/current/audit` (lọc, phân trang), xuất CSV/NDJSON, giữ theo gói 90/90/365 ngày; web trang /audit. ❌ chuỗi hash kiểm chứng (P2), ❌ xuất toàn bộ dữ liệu / xoá tài khoản GDPR (P1). |
| M25 Web | Đủ màn chính + Hạ tầng v2.2/v2.3 + Thanh toán v2.1 + Webhooks/Audit v2.2. **Thiết kế "Trạm điều phối" (Dispatch)** (2026-12-05, `web/DESIGN.md`, thay "Control plane"): đen ấm/giấy, 5 tín hiệu, rail + runway gauge + status bar, landing poster + bảng lật; trang chính + auth + onboarding + Developers đã làm lại, các trang phụ khác (Templates, Secrets, Settings, Admin, Audit) mới qua token. Onboarding: người dùng SaaS bỏ bước token/host (2026-12-03; chỉ admin nền tảng còn thấy). |
| M26 Ops console | Một phần (Users, Hạ tầng, Workspace + tặng credit, Lạm dụng). |
| (v2.4 tạm) Hộp thư góp ý | ✅ widget + /admin/feedback + API + export + `scripts/feedback-pull.sh` (README §28). Công cụ cho giai đoạn dev, không phải tính năng bán. |
| M29 Tài khoản provider | Pha A ✅, M29-S ✅, pha B một phần (Runpod; Vultr + DigitalOcean trả sau 2026-12-03). |

## Lỗ hổng đã biết (ưu tiên đọc trước khi sửa vùng đó)

**Tenancy v2.0:** ~~quota `Public` trên POST /boxes không set~~ (vá ở v2.1); limiter (rate limit + `max_boxes_per_minute`) vẫn trong bộ nhớ; egress chỉ kiểm khi tạo + PUT egress; box/agent không chuyển workspace được.

**M29 / sandbox:** key không mặc định mã hoá trong hàng `provider_accounts` (chưa vào vault); sticky/round-robin/blocklist/slot đếm trong bộ nhớ một core; ngày chi tính theo UTC; snapshot Daytona chưa chọn theo box (`Spec.Template` dùng snapshot mặc định); volume sandbox chưa dùng; template `auto_build`/`template_drift` chưa có; sửa số dư tay trên tài khoản Runpod bị lần đọc sau ghi đè; Runpod nằm nhóm "vps" (chưa có nhóm GPU, chưa có adapter tạo pod); GraphQL Runpod bị khai tử đầu 2027.

**Billing v2.1 (web/SDK):** web mới kiểm bằng mock + smoke (chưa xem bằng trình duyệt thật, chưa chạy với core bật billing); hộp thoại 402 chỉ nạp nhanh theo gói (không nhập số tuỳ ý); bảng Admin › Workspace chưa có cột số dư (core `GET /admin/workspaces` không trả); tab Thanh toán hiện cho mọi thành viên (đọc được theo core), chỉ nút ghi bị khoá; chip số dư không hiện ở workspace unlimited.

**Trust v2.2 (M18):** mọi thứ tắt khi `BOXMES_TRUST` trống; IP đăng ký: đặt `BOXMES_TRUSTED_PROXIES` (vd `private` trên Render/compose) thì không giả được; để trống vẫn lấy phần tử đầu `X-Forwarded-For` (giả được — chưa đặt trên Render); bộ đếm IP + bộ phát hiện trong bộ nhớ một core; boxd cũ bỏ qua `block_ports`; chặn cổng 25 chưa thử trên host Incus thật; form abuse chỉ có API (chưa có trang công khai); bộ phát hiện chỉ dựa vào CPU (chưa có dữ liệu kết nối).

**Webhook / email / audit v2.2 (M19/M20):** cờ "đang gửi" của hàng đợi webhook nằm trong bộ nhớ một core → chạy nhiều core có thể gửi trùng (bên nhận khử trùng theo `id`); chưa có Slack/Discord; email chỉ dạng text (chưa HTML template); Resend và mail hook chưa thử với tài khoản/endpoint thật; audit chưa có chuỗi hash kiểm chứng, chưa xuất toàn bộ dữ liệu / xoá tài khoản GDPR. Web Webhooks/Audit mới kiểm bằng mock + smoke (chưa xem với core thật); UI audit chưa có ô lọc theo actor/box/agent (API có).

**Chờ chủ dự án duyệt (M19/M20, agent tự chọn mặc định):** (1) ngôn ngữ email: người nhận → `Accept-Language` của request → `BOXMES_MAIL_LOCALE` → `en` (trước đây owner billing nhận theo `settings.locale`, mặc định **vi**) — muốn giữ tiếng Việt cho người chưa đặt locale thì đặt `BOXMES_MAIL_LOCALE=vi`; (2) **không** phát `abuse.reported` (báo cáo từ form công khai) qua webhook để không báo động người bị báo cáo; (3) mặc định: tự tắt endpoint sau **10** lần gửi thất bại liên tiếp, giữ lịch sử gửi **30 ngày**, hạn mức webhook **2 / 10 / 25** (Free / Pro / Team, unlimited không giới hạn), giữ audit **90 / 90 / 365 ngày** (Free / Pro / Team, unlimited giữ mãi).

**Billing v2.1 (core):** chưa gọi Polar bằng token thật (checkout, portal, order off-session, invoice URL, payload webhook theo docs 2026-10); Paddle chỉ stub; chưa tính tiền lưu trữ/egress/box pool đang ngủ; rate limit trong bộ nhớ; thuê bao: không proration, không xử lý `past_due`; webhook route chỉ `/v1/billing/webhooks/polar`; dữ liệu thông báo billing cho owner là email (tiếng theo `settings.locale`).

**Hộp thư góp ý v2.4 (tạm):** dữ liệu mất mỗi lần deploy Render (chưa có lệnh nhập lại bản export); ảnh chụp dựng lại từ DOM (canvas/iframe/video, ảnh khác origin có thể trống; chụp mất ~2–5 s vì nhúng font); bộ đệm lỗi chỉ từ lúc nạp trang; phiên admin key luôn thấy widget kể cả khi `BOXMES_FEEDBACK=off` (khi đó core trả 403); báo cáo gửi bằng admin key không có `workspace_id` ở cột (có trong `context`); chưa có thông báo khi có báo cáo mới; luồng "người dùng thường gửi góp ý" (`BOXMES_FEEDBACK=all`) chỉ kiểm bằng e2e, chưa kiểm trên Render.

**Web Hạ tầng:** chưa kéo thả ưu tiên, chưa cột "Tài khoản" ở trang box/host, chưa nút "Clone sang tài khoản khác", chưa form ngưỡng cảnh báo theo tài khoản; chi tiết cảnh báo là tiếng Anh từ core; số dư sandbox chỉ hiện USD.

**Chưa kiểm chứng bằng key thật:** vòng tạo→exec→file→xoá trên mọi sandbox provider sau v2.x; Daytona `daytona-medium/large` và upload/download file; boxd.sh/Vercel/Blaxel/boat/Agent 37/Upstash sau bước kiểm key; `docker compose up`; Runpod `spendLimit` (đơn vị USD/giờ hay tháng) và phản hồi khi key bị thu hồi.

**Mockup (Page "Boxmes UI Mockup v2", riêng tư):** runway `e2b-promo` lệch giữa 2 tab (3,7 vs 1,6 ngày); ô chiến lược mới 4/5 nhãn; dữ liệu mẫu bịa (Hetzner ASH, giá 1.2×). Web thật đã đúng 5 chiến lược.

## Nhà cung cấp sandbox (adapter, 2026-11-29)

E2B, Novita, Daytona, Prized, boxd.sh, Render (dial-only), Vercel, Blaxel, boat, Agent 37, Upstash Box — đã đối chiếu docs và gọi thử bằng key giả (401/403 đúng đường dẫn). **Runloop đã chết** (DNS `api.runloop.ai` không còn) → bỏ khỏi chuỗi mặc định. Bảng env đầy đủ: `core/README.md` §24.
