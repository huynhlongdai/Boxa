import { NextResponse, type NextRequest } from "next/server";

// boxs.tech "/": khách chưa đăng nhập thấy landing (rewrite sang /welcome, URL giữ "/"),
// người đã có cookie phiên (boxmes_key hoặc tên cũ) đi thẳng vào app như trước.
// Chế độ mock (BOXMES_MOCK=1) luôn coi là đã đăng nhập, giống requireSession().
// Chỉ khớp "/" — /login, /signup, /abuse, /api/* không đi qua đây.
const SESSION_COOKIES = ["boxmes_key", "boxaz_key", "boxa_key"];

export function middleware(req: NextRequest) {
  const mock = process.env.BOXMES_MOCK === "1" || process.env.BOXMES_MOCK === "true";
  if (mock) return NextResponse.next();
  const signedIn = SESSION_COOKIES.some((n) => !!req.cookies.get(n)?.value);
  if (signedIn) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = "/welcome";
  const res = NextResponse.rewrite(url);
  res.headers.set("Vary", "Cookie");
  return res;
}

export const config = { matcher: ["/"] };
