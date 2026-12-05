// Big Shoulders (Display) 800 — mặt chữ poster, chỉ cho landing và trang đăng nhập (DESIGN.md §3).
// Google gộp "Big Shoulders Display" vào họ "Big Shoulders"; biến CSS --font-poster khớp tailwind `font-poster`.
import { Big_Shoulders } from "next/font/google";

export const poster = Big_Shoulders({ subsets: ["latin", "latin-ext", "vietnamese"], display: "swap", variable: "--font-poster", weight: ["800"] });
