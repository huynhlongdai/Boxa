// Nhóm route marketing (boxs.tech cho khách chưa đăng nhập): /welcome (được rewrite từ "/"), /pricing.
// Màu, font, theme sáng/tối lấy từ token của app (app/globals.css, app/layout.tsx); bố cục riêng trong components/marketing.
import s from "@/components/marketing/marketing.module.css";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <div className={s.page}>{children}</div>;
}
