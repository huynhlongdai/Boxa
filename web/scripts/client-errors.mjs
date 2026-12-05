#!/usr/bin/env node
// Bắt lỗi phía client ("Application error: a client-side exception…") mà smoke bằng curl không thấy (tuỳ chọn, cần Chromium + playwright-core):
//   BASE=http://localhost:3199 CHROMIUM_PATH=… node scripts/client-errors.mjs
// Mở từng route (mock), chờ dữ liệu SWR về, báo pageerror / trang "Application error". Thoát 1 nếu có lỗi.
// Ra đời từ lỗi 2026-12-04: core bỏ `notes` rỗng (omitempty) → tab Hạ tầng › Sandbox API văng vì `p.notes.length`.
const pwPath = process.env.PLAYWRIGHT_CORE || "playwright-core";
const { chromium } = await import(pwPath).catch(() => import("playwright"));
const base = process.env.BASE || "http://localhost:3199";
const routes = (process.env.ROUTES || "/infra,/infra?s=providers,/infra?s=sandbox,/infra?s=health,/infra?s=catalog,/infra?s=speed,/infra?s=mesh,/infra/adapters,/infra/providers/hetzner,/infra/providers/e2b,/infra/providers/e2b?tab=sandbox,/infra/providers/e2b?tab=alerts,/infra/providers/daytona?tab=sandbox,/admin/growth,/waitlist,/waitlist?ref=RNGOC77&utm_source=x,/settings/referrals,/signup?code=BOXMES-AAAA-BBBB&ref=RANH9ZX").split(",");
const wait = +(process.env.WAIT_MS || 2500);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"] });
const page = await browser.newPage();
let bad = 0;
for (const r of routes) {
  const errs = [];
  const onErr = (e) => errs.push(String(e.message || e).slice(0, 200));
  page.on("pageerror", onErr);
  await page.goto(base + r, { waitUntil: "load", timeout: 30000 }).catch((e) => errs.push("goto: " + e.message));
  await page.waitForTimeout(wait);
  // v2.4: mở tại chỗ vài hàng provider (bảng key lười tải) để bắt lỗi trong bảng con.
  if (/^\/infra(\?s=(providers|sandbox))?$/.test(r)) {
    const btns = await page.$$("[data-expand-provider]").catch(() => []);
    for (const b of btns.slice(0, 4)) await b.click().catch((e) => errs.push("expand: " + e.message));
    if (btns.length) await page.waitForTimeout(wait);
    else errs.push("no provider rows");
  }
  const body = await page.evaluate(() => document.body.innerText).catch(() => "");
  if (/Application error|client-side exception/i.test(body)) errs.push("Application error");
  page.off("pageerror", onErr);
  if (errs.length) { bad++; console.log(`  FAIL client ${r}: ${errs.join(" | ")}`); } else console.log(`  ok   client ${r}`);
}
await browser.close();
process.exit(bad ? 1 : 0);
