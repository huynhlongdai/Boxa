# Ý tưởng (chưa duyệt / chưa lên kế hoạch)

Nơi ghi ý tưởng để không mất. Mỗi dòng: ý tưởng · lý do · nguồn/ngày. Khi chủ dự án duyệt → chuyển sang `PLAN.md`.

## Sản phẩm & định vị
- **Lớp trung lập là lợi thế khi provider đóng cửa** (Runloop đã chết 2026-11, Ona) → làm trang "provider health công khai" như một kênh marketing. · spec §8 · 2026-11-26
- **API tương thích E2B** để khách đổi chỉ bằng base URL; sau đó tương thích Daytona SDK. · spec §7 v2.3
- Gói "agent fleet": ngân sách + duyệt + chính sách cho cả đội agent là khác biệt chính so với E2B/Daytona. · research 2026-11
- Template marketplace, browser nâng cao, DLP, SOC 2 — v3. · spec §7

## Giá & tiền
- **Bậc theo tổng nạp** (≥$10 mở URL công khai + egress mở, ≥$50 nâng đồng thời) giống Daytona/Blaxel — vừa chống lạm dụng vừa tăng nạp. · spec M16
- Credit tặng thay cho "5 box trial toàn hệ thống" (đo bằng tiền, đơn giản hơn). · spec M17
- Báo cáo biên lợi nhuận theo provider/gói cho admin từ ledger giá vốn vs giá bán. · spec M15
- Tận dụng **promo credit sandbox** (chiến lược `drain_first`) để giảm giá vốn giai đoạn đầu. · quyết định M29 2026-11-27

## Hạ tầng
- Nhiều project/sub-account trước, tài khoản riêng chỉ làm dự phòng (key cùng project/ví **không** thêm năng lực). · M29-S 2026-11-27
- Pool Free tách riêng tài khoản provider để lạm dụng không làm khoá tài khoản chính. · spec §8
- Warm pool co giãn theo tải, burst theo giờ, báo cáo lấp đầy (VPS trả tháng tốn khi rảnh). · spec §8
- Runpod/GPU: nhóm "gpu" riêng, adapter tạo pod, giá theo giờ — cần duyệt. · 2026-11-28
- Đọc số dư qua email hoá đơn (provider không có API) — ý tưởng, chưa đánh giá. · 2026-11-29

## Growth
- Trang waitlist/referral mobile-first, chia sẻ X/Facebook/Discord/**Zalo** (thị trường VN). · spec M17
- Bot Discord, tự hạ hạn mức trial khi đạt mục tiêu đăng ký. · spec M17 P2
- `llms.txt` + MCP + A2A card như kênh phân phối cho agent. · v1.7–v1.11

## Kỹ thuật
- Sinh test "hai workspace không thấy nhau" tự động từ OpenAPI ops cho mọi route. · spec M2
- Trạng thái scheduler ra kho chung (SQLite → Postgres/Redis) khi chạy nhiều core.
- Webhook: khoá gửi dùng chung (cột `locked_until` trong DB hoặc Redis) để chạy nhiều core không gửi trùng. · M19 2026-12-02
- Webhook: đích Slack/Discord dạng sẵn (định dạng tin nhắn thay vì JSON thô) + thông báo theo từng thành viên. · M19 P1 2026-12-02
- Audit: chuỗi hash (mỗi dòng ký hash dòng trước) + endpoint kiểm chứng; xuất toàn bộ dữ liệu workspace và xoá tài khoản (GDPR). · M20 P1/P2 2026-12-02
- Email HTML template (giữ bản text làm phần thay thế); thử Resend + mail hook bằng tài khoản thật. · M19 2026-12-02
- Domain thương hiệu Boxmes: khi mua chỉ đổi `BOXMES_DASHBOARD_URL`/`BOXMES_PUBLIC_URL`. · §9
