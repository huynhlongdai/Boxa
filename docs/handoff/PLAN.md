# Kế hoạch tiếp theo — Boxmes (2026-12-05)

Thứ tự ưu tiên do lộ trình spec v1.0 §7 + quyết định §9 quyết định. Mỗi việc có **tiêu chí xong**. Việc chưa có chủ dự án duyệt thì ghi "(cần duyệt)". Khi nhận một việc: ghi tên agent + ngày bên cạnh, xong thì đánh ✅ và thêm dòng vào `HISTORY.md`.

## Ngay bây giờ (đang chờ chủ dự án)

- **Chờ chủ dự án** (xem STATUS › Bàn giao): bật billing live, Resend, phạm vi trang Lịch sử sử dụng box, email để cấp admin nền tảng.
- **Nên làm tiếp (không cần duyệt)**: bỏ vùng tài khoản không dùng được khỏi ranking `/recommend` (daytona/eu); đánh dấu tài khoản `failed` khi provider trả 403 fenced; kiểm tra năng lực CDP/Browser trước như desktop (`capabilities`).
0. **Chủ dự án chạy thật và test sandbox** bằng key của mình (`docker compose up` + `boxmes-core sandbox-check`). Agent nhận bảng PASS/FAIL → sửa adapter theo lỗi thật. Đây là việc ưu tiên số 1 khi có kết quả.

## Web — thiết kế "Trạm điều phối" (Dispatch)

- ✅ Hark (web agent) 2026-12-05: token, component, shell, trang chính, auth + onboarding + Developers, landing + pricing (`c177de7`…`ce64baf`, `web/DESIGN.md`), đã deploy `mgr-web`.
- Còn: làm lại bố cục Templates, Secrets, Settings (các tab), Admin, Audit theo Panel/RegionLane (bỏ card còn sót); rà biểu đồ theo token; số đo thật cho landing nếu muốn hiện số failover/Reaper (cần một endpoint thống kê công khai — chưa có, cần duyệt).

## Growth (M17)

- ✅ Hark (web agent) 2026-12-05: P1 core + SDK + docs + web (`87648ad`, `25a58ec`, `5b760c4`, commit `web: M17 growth…`; README §32). Thưởng giới thiệu cần billing bật; `BOXMES_REFERRALS=off` tắt thưởng.
- Còn (cần duyệt): P2 bot Discord, webhook social, tự hạ hạn mức trial khi đạt mục tiêu; nút chia sẻ Zalo (cần Zalo SDK/OA); cấu hình mail trên Render để email mời/waitlist thật sự gửi đi (hiện trả mã để chép tay).

## P0 — trước khi nhận tiền người lạ (checklist spec §7)

1. **v2.1 Thanh toán (M15 + M16)** — 🟡 **core + web + SDK ✅ Hark (web agent) 2026-12-02** (`40bf0ee`…`a8a73d4`, đã push); còn test Polar sandbox thật
   - ✅ `PaymentProvider` interface; Polar (checkout, subscription, webhook HMAC, portal); Paddle stub. (+ provider `fake`)
   - ✅ Ví credit (1 credit = $0.01), ledger giá vốn + giá bán, meter mỗi phút, ngưỡng 20% cảnh báo, 0 → ngủ box session/task, service vào duyệt (ân hạn 24 h), chặn tạo box `PAYMENT_REQUIRED`.
   - ✅ Tự nạp, gói credit 5/20/50/100/500 USD, giao dịch, hoá đơn, credit tặng có hạn; Free $5 không thẻ.
   - ✅ Rate limit theo workspace × nhóm endpoint. ❌ lưu bền (vẫn trong bộ nhớ).
   - ✅ API theo spec §4 M15. ✅ Web: Cài đặt › Thanh toán, số dư top bar (SSE `billing.balance`), hộp thoại PAYMENT_REQUIRED, toast 429, quyền `billing:write` + scope key, `billing_grace`, loại thông báo `billing`, công tắc URL công khai, Admin › Workspace tặng credit, mock + smoke. ✅ SDK Python + TS (`billing()`, `checkout(pack|plan)`, `set_auto_topup`, `transactions`, `invoices`, `portal`, admin `grant_credits`; lỗi `PaymentRequired`, `RateLimited`).
   - Còn (web): xem bằng trình duyệt thật với core `BOXMES_BILLING=on BOXMES_BILLING_PROVIDER=fake`; cột số dư ở Admin › Workspace (cần core trả số dư trong `GET /admin/workspaces`).
   - Xong khi: ✅ e2e nạp → dùng → hết tiền → box ngủ → nạp lại chạy tiếp (`v210_billing_test.go`, provider fake); ❌ webhook Polar sandbox test pass (cần token + secret sandbox của anh, README §25.3).
2. **M18 Chống lạm dụng P0** — 🟡 **core + SDK + web ✅ Hark (web agent) 2026-12-02** (`eaa88ed`…, README §26, bật bằng `BOXMES_TRUST=on`)
   - ✅ xác thực email trước tạo box (`EMAIL_UNVERIFIED`); ✅ chặn email dùng một lần; ✅ giới hạn đăng ký theo IP; ✅ giới hạn Free (có sẵn từ gói + bậc nạp); ✅ chặn cổng 25 (`BOXMES_EGRESS_BLOCK_PORTS`); ✅ phát hiện CPU đầy kéo dài → ngủ box + khoá workspace chưa tin cậy + báo cáo; ✅ kill switch + hàng chờ báo cáo + form abuse công khai (API); ✅ web Admin › Lạm dụng, nút Khoá/Gỡ khoá, toast EMAIL_UNVERIFIED.
   - Còn: ❌ phát hiện quét cổng (boxd gửi số kết nối/SYN), ❌ khớp kết nối pool đào coin, ✅ trang công khai `/abuse` (2026-12-03, `3b28192`), ✅ IP thật sau proxy `BOXMES_TRUSTED_PROXIES` (2026-12-03, `2dfbbc5`; cần đặt env trên Render khi deploy), ❌ bộ đếm bền / nhiều core, ❌ test trên host thật (incus ACL / nft chặn cổng 25 với boxd mới).
3. **M19 webhook khách + email giao dịch** — ✅ **core + docs + SDK + web, 2026-12-02** (`0852217`, `94d36bf`, `f85d0d8`, `c3ff068`; README §27)
   - ✅ endpoint HTTPS + chọn sự kiện (17 loại), ký `X-Boxmes-Signature` (HMAC, xoay secret chồng 24 h), thử lại ~24 h, tự tắt sau 10 lỗi / 410, lịch sử 30 ngày, gửi thử, gửi lại; hạn mức `max_webhooks`; email giao dịch một chỗ (smtp / resend / hook, 4 ngôn ngữ, locale người dùng); web Cài đặt › Webhooks; SDK `verify_webhook` / `verifyWebhook`.
   - Còn: ❌ thử Resend + mail hook bằng tài khoản thật; ❌ khoá gửi dùng chung khi chạy nhiều core (hiện trong bộ nhớ → có thể gửi trùng); ❌ Slack/Discord (P1); ❌ email HTML; ❌ web xem với core thật.
   - **Cần chủ dự án duyệt**: thứ tự ngôn ngữ email (giờ fallback `en`, trước là `vi`), không phát `abuse.reported`, mặc định 10 lỗi tự tắt / 30 ngày lịch sử / 2-10-25 webhook (xem STATUS).
4. **M20 audit workspace + xuất** — ✅ **P0 core + docs + SDK + web, 2026-12-02** (cùng các commit trên): chỉ ghi thêm + IP, lọc + phân trang, xuất CSV/NDJSON, giữ 90/90/365 ngày (**cần duyệt**), trang /audit. Còn: ❌ chuỗi hash kiểm chứng (P2), ❌ xuất toàn bộ dữ liệu workspace + xoá tài khoản GDPR (P1), ❌ ô lọc actor/box/agent trên web.
4b. **M26 ops console P0**, điều khoản/AUP/privacy, sao lưu DB, status page.
4c. ~~Deploy lại Render~~ ✅ 2026-12-03: `mgr-gw` + `mgr-web` ở `3bbb258` (có M19/M20 + hộp thư góp ý). **Trước mỗi lần deploy sau:** `FEEDBACK_STATUS=all scripts/feedback-pull.sh` (dữ liệu mất mỗi lần deploy). Còn: chủ dự án đăng ký lại tài khoản đầu tiên; cân nhắc DB bền (Render Postgres/Disk) nếu muốn giữ dữ liệu.
4d. **Hộp thư góp ý (v2.4, công cụ tạm)** — ✅ Hark (web agent) 2026-12-03 (`f340c9b`, `3bbb258`; README §28). Vòng làm việc: chủ dự án gửi bằng widget → agent chạy `scripts/feedback-pull.sh` → sửa → `PATCH /v1/admin/feedback/{id} {"status":"done","note":"<commit>"}`. Có thể làm thêm (cần duyệt): lệnh nhập lại bản export sau deploy, thông báo Telegram khi có báo cáo mới, gỡ widget khi hết giai đoạn dev.
5. Vá lỗ hổng tenancy v2.0: ~~quota `Public` trên POST /boxes~~ (✅ v2.1); limiter bền; egress kiểm ở mọi đường đổi; admin nền tảng mặc định không thấy chéo workspace nếu không `?workspace=`.

## P1 — hạ tầng (M29 pha B còn lại)

6. Reader số dư/hạn mức: ✅ Vultr, ✅ DigitalOcean (2026-12-03, `dc88011`, trả sau — không ghi `balance` trừ khi `billing_model=prepaid`); còn Novita, Daytona (`GET /orgs/{id}/limits`, `api-keys/current`), Linode (chưa có adapter Linode). Mỗi reader: unit test mock + ghi docs chưa kiểm chứng.
7. Runpod: chuyển khỏi GraphQL trước đầu 2027 (theo dõi REST v2); nhóm GPU; quyết định có adapter tạo pod không (cần duyệt).
8. Đối soát hoá đơn cuối tháng, cảnh báo `invoice_due`, `cost_mismatch`, `rotation_due`.
9. Chuyển key không mặc định từ hàng `provider_accounts` sang vault/secret store mã hoá chung.
10. Trạng thái chọn tài khoản (sticky, round-robin, slot, blocklist) ra kho chung để chạy nhiều core.
11. Daytona: chọn snapshot theo box (`Spec.Template`), template `auto_build` + cảnh báo `template_drift`; volume sandbox gắn tài khoản.
12. Web Hạ tầng: ✅ 2026-12-04 bảng provider + bảng key mở tại chỗ (ưu tiên ▲▼, đặt chính; `77dd986`). Còn: kéo thả ưu tiên, cột "Tài khoản" trang box/host, nút "Clone sang tài khoản khác", form ngưỡng theo tài khoản, dịch chi tiết cảnh báo, tiền tệ gốc cho sandbox.

## P1 — web còn thiếu

13. ~~Onboarding bỏ bước hỏi token Hetzner~~ (✅ 2026-12-03: người dùng SaaS bắt đầu từ bước agent; chưa smoke nhánh này vì mock là admin); ~~trang "Thanh toán" thật sau v2.1~~ (✅ 2026-12-02); Volumes bỏ "sắp có" khi core có.
14. Màn admin mã mời/waitlist; xác nhận/làm `POST /v1/invites/redeem`, `GET /v1/waitlist/me`, referral, CLI/MCP lệnh invite/trial, `llms.txt`.
15. Sửa mockup: runway `e2b-promo` thống nhất, ô chiến lược đủ 5 nhãn.

## P2 — v2.3 cạnh tranh / v2.4 growth (theo spec)

16. Warm pool co giãn; egress proxy giữ bí mật; volume; **API tương thích E2B**; code interpreter; computer-use; Git (M23); OpenTelemetry; chọn vùng.
17. Referral + funnel + trang waitlist; landing/pricing/docs/status; BYOC (M29 pha C, `owner_workspace_id`); Slack/Discord (đích thông báo/webhook dạng sẵn, M19 P1).

## Cách làm một việc (quy trình chuẩn)

1. Đọc mục spec liên quan + `STATUS.md` lỗ hổng vùng đó.
2. Core + migration (số tiếp theo `011_…`) + OpenAPI + catalog i18n + e2e.
3. Docs: `api-contract-v1.md` (en) + mục README mới (vi) + spec đánh dấu đã làm.
4. SDK Python + TS, web + 4 ngôn ngữ, smoke.
5. Chạy toàn bộ check (AGENTS.md §3), commit nhiều commit logic, push.
6. Cập nhật `STATUS.md`, `PLAN.md`, `HISTORY.md`.
