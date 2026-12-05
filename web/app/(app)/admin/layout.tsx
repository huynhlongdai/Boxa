import { PlatformArea } from "@/components/boxmes/platform";

/** Khu "Quản trị nền tảng": chỉ quản trị nền tảng (Core cũng từ chối người khác); tab con dùng chung với /infra và /admin. */
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return <PlatformArea>{children}</PlatformArea>;
}
