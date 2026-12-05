import { Bell, Bot, MessageSquareWarning, Boxes, Cable, CreditCard, Database, FileCode2, KeyRound, LayoutDashboard, ScrollText, Server, Settings, ShieldCheck, TrendingUp, Wallet, Wand2, type LucideIcon } from "lucide-react";
import { PERMS, type Perm } from "@/lib/types";

/** Khoá dịch trong namespace "nav". */
export type NavKey =
  | "overview"
  | "approvals"
  | "boxes"
  | "recommend"
  | "agents"
  | "costs"
  | "billing"
  | "infra"
  | "templates"
  | "volumes"
  | "secrets"
  | "developers"
  | "settings"
  | "audit"
  | "admin"
  | "feedback"
  | "growth";

/** Khoá dịch nhóm sidebar (namespace "nav.groups"); null = không tiêu đề. */
export type NavGroupKey = "ops" | "resources" | "money" | "integrations" | "platform";

export interface NavItem {
  href: string;
  key: NavKey;
  icon: LucideIcon;
  mobileTab?: boolean;
  /** v2.0: chỉ hiện khi có quyền này trong workspace hiện tại. */
  perm?: Perm;
  /** v2.0: chỉ quản trị nền tảng. */
  platform?: boolean;
  /** Chưa có (P1): hiện mờ, không bấm được. */
  soon?: boolean;
  /** Dispatch: hiện trực tiếp trên rail icon (còn lại nằm trong "Thêm"). */
  rail?: boolean;
}

export interface NavGroup {
  key: NavGroupKey | null;
  items: NavItem[];
  platform?: boolean;
}

// docs/boxmes-ui-spec-v2.md §1: Tổng quan · Cần anh — Vận hành — Tài nguyên — Tiền — Tích hợp — Cài đặt — Nền tảng (PA).
export const NAV_GROUPS: NavGroup[] = [
  {
    key: null,
    items: [
      { href: "/", key: "overview", rail: true, icon: LayoutDashboard, mobileTab: true },
      { href: "/approvals", key: "approvals", rail: true, icon: Bell, mobileTab: true },
    ],
  },
  {
    key: "ops",
    items: [
      { href: "/boxes", key: "boxes", rail: true, icon: Boxes, mobileTab: true },
      { href: "/agents", key: "agents", rail: true, icon: Bot },
      { href: "/templates", key: "templates", icon: FileCode2 },
      { href: "/recommend", key: "recommend", icon: Wand2 },
    ],
  },
  {
    key: "resources",
    items: [
      { href: "/volumes", key: "volumes", icon: Database, soon: true },
      { href: "/secrets", key: "secrets", icon: KeyRound, perm: PERMS.secretsRead },
    ],
  },
  {
    key: "money",
    items: [
      { href: "/costs", key: "costs", rail: true, icon: Wallet, mobileTab: true },
      { href: "/settings/billing", key: "billing", icon: CreditCard, perm: PERMS.billing },
    ],
  },
  { key: "integrations", items: [{ href: "/developers", key: "developers", icon: Cable }] },
  {
    key: null,
    items: [
      { href: "/settings", key: "settings", icon: Settings },
      // v2.2 (M20): nhật ký audit workspace (owner, admin, auditor).
      { href: "/audit", key: "audit", rail: true, icon: ScrollText, perm: PERMS.audit },
    ],
  },
  {
    key: "platform",
    platform: true,
    items: [
      { href: "/infra", key: "infra", icon: Server, platform: true },
      { href: "/admin", key: "admin", icon: ShieldCheck, platform: true },
      // v2.4 (M17): mã mời theo chiến dịch, waitlist, giới thiệu, funnel
      { href: "/admin/growth", key: "growth", icon: TrendingUp, platform: true },
      // v2.4: hộp thư góp ý từ widget trong app (công cụ tạm cho dev)
      { href: "/admin/feedback", key: "feedback", icon: MessageSquareWarning, platform: true },
    ],
  },
];

/**
 * Khu "Quản trị nền tảng" (PA): hạ tầng + hệ thống/người dùng + góp ý. Không phải tính năng của workspace:
 * không nằm trên rail chính, chỉ có MỘT lối vào riêng ở đáy rail (trên Cài đặt), nhóm riêng trong ⌘K và "Thêm".
 */
export const PLATFORM_HOME = "/infra";
export const PLATFORM_NAV: NavItem[] = NAV_GROUPS.filter((g) => g.platform).flatMap((g) => g.items);

/** Đang ở trong khu quản trị nền tảng? (/infra…, /admin…) */
export function isPlatformPath(pathname: string) {
  return ["/infra", "/admin"].some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** Danh sách phẳng (bảng lệnh ⌘K, tab "Thêm" trên mobile). */
export const NAV: NavItem[] = NAV_GROUPS.flatMap((g) => g.items);
/** Chỉ các mục của workspace (không gồm khu quản trị nền tảng). */
export const WORKSPACE_NAV: NavItem[] = NAV_GROUPS.filter((g) => !g.platform).flatMap((g) => g.items);

/** Mục nav người dùng được thấy (theo quyền + quản trị nền tảng). */
export function visibleNav(item: NavItem, can: (p: Perm) => boolean, platformAdmin: boolean) {
  if (item.platform && !platformAdmin) return false;
  if (item.perm && !can(item.perm)) return false;
  return true;
}

export function isActive(pathname: string, href: string) {
  if (href === "/settings") return pathname === "/settings" || (pathname.startsWith("/settings/") && !pathname.startsWith("/settings/billing"));
  if (href === "/admin") return pathname === "/admin" || (pathname.startsWith("/admin/") && !pathname.startsWith("/admin/feedback") && !pathname.startsWith("/admin/growth"));
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}
