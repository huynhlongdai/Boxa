// Nhóm route marketing (boxs.tech cho khách chưa đăng nhập): /welcome (được rewrite từ "/"), /pricing.
// Hướng "Trạm điều phối" (DESIGN.md): token của app + mặt chữ poster Big Shoulders; bố cục trong components/marketing.
import { poster } from "@/lib/poster-font";
import s from "@/components/marketing/landing.module.css";

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${poster.variable} ${s.page}`}>{children}</div>;
}
