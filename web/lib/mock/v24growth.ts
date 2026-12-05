// MOCK MODE v2.4 growth (M17): mã mời theo chiến dịch (đơn / hàng loạt / qua email), waitlist (vị trí, token, mã chia sẻ),
// funnel + bảng chiến dịch + xếp hạng giới thiệu (admin nền tảng), GET /referrals/me (người dùng).
// Bám core/internal/manager/growth.go + docs/api-contract-v1.md "v2.4 growth (M17)". Số liệu là dữ liệu mẫu của chế độ mock.
import type { CampaignRow, ErrorCode, GrowthFunnel, PlatformInvite, ReferralView, ReferrerRow, WaitlistEntry, WaitlistStatus } from "../types";

type Res = { status: number; body: unknown; headers?: Record<string, string>; contentType?: string };
export interface CtxGrowth {
  ok: (b: unknown, status?: number) => Res;
  list: <T>(items: T[]) => Res;
  err: (status: number, code: ErrorCode, key: string, params?: Record<string, string | number>) => Res;
}

const DAY = 86_400_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const rnd = (n: number) => Array.from({ length: n }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join("");
const slug = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .trim()
    .replace(/[ /+]/g, "-")
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, 60);

interface WL extends WaitlistEntry { token: string }
interface S {
  invites: PlatformInvite[];
  waitlist: WL[];
  seq: number;
}
type G = typeof globalThis & { __boxmesMockGrowth?: S };

function inv(code: string, campaign: string, channel: string, max: number, uses: number, ageDays: number, stats: [number, number, number, number], note = ""): PlatformInvite {
  return {
    id: `inv_${code.toLowerCase().replace(/[^a-z0-9]/g, "").slice(-10)}`, code, max_uses: max, uses, expires_at: null, note, created_by: "user:usr_root",
    created_at: ago(ageDays * DAY), campaign, channel, redemptions: uses, stats: { signed_up: stats[0], verified: stats[1], first_box: stats[2], paid: stats[3] },
  };
}

function st(): S {
  const g = globalThis as G;
  if (!g.__boxmesMockGrowth) {
    const wl = (email: string, ageDays: number, refs: number, src: string, camp: string, invited = false, ref = ""): WL => ({
      id: `wl_${email}`, email, note: "", created_at: ago(ageDays * DAY), ref_code: `R${rnd(6)}`, referred_code: ref, utm_source: src, utm_campaign: camp,
      invited_at: invited ? ago(DAY) : null, referrals: refs, token: `wlt_mock_${email.split("@")[0]}`,
    });
    g.__boxmesMockGrowth = {
      seq: 0,
      invites: [
        inv("BOXMES-LAUN-CH01", "launch-week", "x", 50, 31, 9, [31, 27, 19, 6], "post X 01/12"),
        inv("BOXMES-DISC-0RD1", "launch-week", "discord", 40, 22, 8, [22, 20, 14, 5]),
        inv("BOXMES-ZALO-GRP1", "launch-week", "zalo", 30, 9, 6, [9, 7, 4, 1]),
        inv("BOXMES-PART-NER1", "partners", "email", 1, 1, 4, [1, 1, 1, 1], "email lan@kecon.vn"),
        inv("BOXMES-PART-NER2", "partners", "email", 1, 0, 4, [0, 0, 0, 0], "email hoa@acme.dev"),
        inv("BOXMES-WAIT-LST1", "waitlist", "waitlist", 1, 1, 2, [1, 1, 0, 0], "waitlist thu@gmail.com"),
      ],
      waitlist: [
        wl("ngoc.tran@gmail.com", 12, 7, "x", "launch-week"),
        wl("devops@saigonlabs.vn", 10, 3, "discord", "launch-week"),
        wl("phuc@agentworks.io", 9, 0, "", ""),
        wl("mai.le@outlook.com", 7, 2, "facebook", "launch-week", true),
        wl("kenji@tokyo-ai.jp", 5, 0, "x", "launch-week"),
        wl("li.wei@shenzhen.dev", 4, 1, "", "", false, "RNGOC77"),
        wl("an.nguyen@fpt.edu.vn", 2, 0, "zalo", "launch-week"),
        wl("hello@tinyagent.dev", 1, 0, "", ""),
      ],
    };
  }
  return g.__boxmesMockGrowth;
}

function pubWL(s: S): WaitlistEntry[] {
  return s.waitlist.map((w, i) => {
    const e: WaitlistEntry & { token?: string } = { ...w };
    delete e.token;
    return { ...e, position: i + 1 };
  });
}

function status(s: S, e: WL, withToken = false): WaitlistStatus {
  const i = s.waitlist.indexOf(e);
  const local = e.email.split("@")[0];
  return {
    ok: true, email: `${local.slice(0, 2)}***@${e.email.split("@")[1]}`, position: i + 1, total: s.waitlist.length, ref_code: e.ref_code,
    share_url: `https://boxs.tech/waitlist?ref=${e.ref_code}`, referrals: e.referrals, invited: !!e.invited_at, joined_at: e.created_at,
    ...(withToken ? { token: e.token } : {}),
  };
}

function campaigns(s: S): CampaignRow[] {
  const rows = new Map<string, CampaignRow>();
  const row = (c: string, ch: string) => {
    const k = `${c}\0${ch}`;
    let r = rows.get(k);
    if (!r) {
      r = { campaign: c, channel: ch, codes: 0, seats: 0, redeemed: 0, waitlist_joined: 0, signed_up: 0, verified: 0, first_box: 0, retained_7d: 0, eligible_7d: 0, paid: 0 };
      rows.set(k, r);
    }
    return r;
  };
  for (const i of s.invites) {
    const r = row(i.campaign, i.channel);
    r.codes++;
    r.seats += i.max_uses;
    r.redeemed += i.uses;
    r.signed_up += i.stats?.signed_up ?? 0;
    r.verified += i.stats?.verified ?? 0;
    r.first_box += i.stats?.first_box ?? 0;
    r.paid += i.stats?.paid ?? 0;
    r.eligible_7d += Math.round((i.stats?.signed_up ?? 0) * 0.7);
    r.retained_7d += Math.round((i.stats?.first_box ?? 0) * 0.55);
    if (!r.created_at || i.created_at < r.created_at) r.created_at = i.created_at;
    r.last_signup_at = ago(DAY / 3);
  }
  for (const w of s.waitlist) row(w.utm_campaign ?? "", w.utm_source || (w.referred_code ? "referral" : "")).waitlist_joined++;
  const organic = row("", "");
  Object.assign(organic, { signed_up: 14, verified: 11, first_box: 6, retained_7d: 2, eligible_7d: 9, paid: 1, last_signup_at: ago(DAY) });
  const ref = row("", "referral");
  Object.assign(ref, { signed_up: 8, verified: 8, first_box: 6, retained_7d: 3, eligible_7d: 5, paid: 3, last_signup_at: ago(DAY / 2) });
  return [...rows.values()].sort((a, b) => b.signed_up - a.signed_up || a.campaign.localeCompare(b.campaign));
}

function funnel(s: S, q: URLSearchParams): GrowthFunnel {
  const c = q.get("campaign") ?? "";
  const ch = q.get("channel") ?? "";
  const m = (want: string, have: string) => !want || (want === "none" ? have === "" : want === have);
  const rows = campaigns(s).filter((r) => m(c, r.campaign) && m(ch, r.channel));
  const sum = (k: keyof CampaignRow) => rows.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  return {
    ...(c ? { campaign: c } : {}), ...(ch ? { channel: ch } : {}), ...(q.get("from") ? { from: q.get("from")! } : {}), ...(q.get("to") ? { to: q.get("to")! } : {}),
    codes: sum("codes"), seats: sum("seats"), redeemed: sum("redeemed"), waitlist_joined: sum("waitlist_joined"), referred: rows.filter((r) => r.channel === "referral").reduce((a, r) => a + r.signed_up, 0),
    stages: [
      { key: "issued", count: sum("seats") },
      { key: "signed_up", count: sum("signed_up") },
      { key: "verified", count: sum("verified") },
      { key: "first_box", count: sum("first_box") },
      { key: "retained_7d", count: sum("retained_7d"), eligible: sum("eligible_7d") },
      { key: "paid", count: sum("paid") },
    ],
  };
}

const LEADERS: ReferrerRow[] = [
  { user_id: "usr_lan", email: "lan@kecon.vn", code: "RLAN7KQ", signed_up: 5, waitlist_joins: 3, paid: 2, rewarded: 2, rejected: 0, earned_credits: 1000, earned_usd: 10 },
  { user_id: "usr_minh", email: "minh@kecon.vn", code: "RMINH42", signed_up: 2, waitlist_joins: 1, paid: 1, rewarded: 1, rejected: 1, earned_credits: 500, earned_usd: 5 },
  { user_id: "usr_root", email: "anh@boxmes.local", code: "RANH9ZX", signed_up: 1, waitlist_joins: 0, paid: 0, rewarded: 0, rejected: 0, earned_credits: 0, earned_usd: 0 },
];

const ME: ReferralView = {
  code: "RANH9ZX", link: "https://boxs.tech/signup?ref=RANH9ZX", waitlist_link: "https://boxs.tech/waitlist?ref=RANH9ZX", signed_up: 3, paid: 1, rewarded: 1,
  earned_credits: 500, earned_usd: 5, referrer_usd: 5, referee_usd: 0, credit_days: 0, max_rewards: 20, enabled: true,
  referred: [
    { email: "ho***@acme.dev", joined_at: ago(2 * DAY), verified: true, paid: true, reward: "granted", credits: 500 },
    { email: "tu***@gmail.com", joined_at: ago(5 * DAY), verified: true, paid: false },
    { email: "qu***@kecon.vn", joined_at: ago(9 * DAY), verified: false, paid: true, reward: "rejected" },
  ],
};

function createInvite(s: S, b: Record<string, unknown>): PlatformInvite | string {
  const campaign = slug(b.campaign);
  const channel = slug(b.channel);
  if (String(b.campaign ?? "").trim() && !campaign) return "campaign";
  if (String(b.channel ?? "").trim() && !channel) return "channel";
  const max = Number(b.max_uses ?? 1) || 1;
  if (max < 1 || max > 100000) return "max_uses";
  const code = String(b.code ?? "").trim().toUpperCase() || `BOXMES-${rnd(4)}-${rnd(4)}`;
  if (s.invites.some((i) => i.code === code)) return "code";
  const h = Number(b.expires_in_hours ?? 0) || 0;
  const c: PlatformInvite = {
    id: `inv_${(++s.seq).toString(36)}${rnd(6).toLowerCase()}`, code, max_uses: max, uses: 0, expires_at: h > 0 ? new Date(Date.now() + h * 3600_000).toISOString() : null,
    note: String(b.note ?? "").slice(0, 200), created_by: "user:usr_root", created_at: new Date().toISOString(), campaign, channel, redemptions: 0,
    stats: { signed_up: 0, verified: 0, first_box: 0, paid: 0 },
  };
  s.invites.unshift(c);
  return c;
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function handleGrowth(c: CtxGrowth, M: string, segs: string[], q: URLSearchParams, body: Record<string, unknown>): Res | null {
  const [r0, r1, r2, r3] = segs;
  const s = st();
  // ---- công khai: waitlist ----
  if (r0 === "waitlist" && !r1 && M === "POST") {
    const email = String(body.email ?? "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return c.err(400, "INVALID", "v20_invalid", { what: "email" });
    let e = s.waitlist.find((x) => x.email === email);
    const token = `wlt_mock_${rnd(10).toLowerCase()}`;
    if (!e) {
      const ref = String(body.ref ?? "").toUpperCase();
      const owner = ref ? s.waitlist.find((x) => x.ref_code === ref) : undefined;
      if (owner) owner.referrals++;
      e = { id: `wl_${email}`, email, note: String(body.note ?? ""), created_at: new Date().toISOString(), ref_code: `R${rnd(6)}`, referred_code: owner ? ref : "",
        utm_source: slug(body.utm_source), utm_medium: slug(body.utm_medium), utm_campaign: slug(body.utm_campaign), invited_at: null, referrals: 0, token };
      s.waitlist.push(e);
    } else e.token = token;
    return c.ok(status(s, e, true), 201);
  }
  if (r0 === "waitlist" && r1 === "me" && M === "GET") {
    const e = s.waitlist.find((x) => x.token === q.get("token"));
    if (!e) return c.err(404, "NOT_FOUND", "not_found", { what: "waitlist" });
    return c.ok(status(s, e));
  }
  if (r0 === "referrals" && r1 === "me" && M === "GET") return c.ok(ME);
  if (r0 !== "admin") return null;
  // ---- admin nền tảng ----
  if (r1 === "growth" && M === "GET") {
    if (r2 === "funnel") return c.ok(funnel(s, q));
    if (r2 === "campaigns") return c.list(campaigns(s));
    if (r2 === "referrals") return c.list(LEADERS);
  }
  if (r1 === "invites") {
    if (!r2 && M === "GET") return c.list(s.invites);
    if (!r2 && M === "POST") {
      const r = createInvite(s, body);
      return typeof r === "string" ? c.err(400, "INVALID", "v20_invalid", { what: r }) : c.ok(r, 201);
    }
    if (r2 === "bulk" && M === "POST") {
      const n = Number(body.count ?? 0);
      if (!(n >= 1 && n <= 1000)) return c.err(400, "INVALID", "v20_invalid", { what: "count" });
      const codes: PlatformInvite[] = [];
      for (let i = 0; i < n; i++) {
        const r = createInvite(s, { ...body, code: "" });
        if (typeof r === "string") return c.err(400, "INVALID", "v20_invalid", { what: r });
        codes.push(r);
      }
      return c.ok({ count: codes.length, codes }, 201);
    }
    if (r2 === "email" && M === "POST") {
      const raw = [...((body.emails as string[]) ?? []), ...String(body.text ?? "").split(/[\s,;]+/)].map((x) => x.trim()).filter(Boolean);
      const emails = [...new Set(raw.map((x) => x.toLowerCase()))];
      if (!emails.length) return c.err(400, "INVALID", "v20_invalid", { what: "emails" });
      const results = emails.map((email) => {
        if (!EMAIL_RE.test(email)) return { email, sent: false, error: "invalid email address" };
        const r = createInvite(s, { campaign: body.campaign, channel: body.channel, max_uses: 1, expires_in_hours: body.expires_in_hours ?? 336, note: `email ${email}` });
        if (typeof r === "string") return { email, sent: false, error: r };
        return { email, code: r.code, invite_id: r.id, link: `https://boxs.tech/signup?invite=${r.code}`, sent: false };
      });
      // mock: không có mail transport → luôn email_not_configured (giống Render hiện tại)
      return c.ok({ email_configured: false, email_not_configured: true, created: results.filter((r) => r.code).length, sent: 0, results });
    }
    if (r2 && !r3 && M === "DELETE") {
      const n = s.invites.length;
      s.invites = s.invites.filter((i) => i.id !== r2 && i.code !== r2.toUpperCase());
      return n === s.invites.length ? c.err(404, "NOT_FOUND", "not_found", { what: `invite ${r2}` }) : c.ok({ ok: true });
    }
  }
  if (r1 === "waitlist") {
    if (!r2 && M === "GET") {
      const list = pubWL(s);
      if (q.get("sort") === "referrals") list.sort((a, b) => b.referrals - a.referrals);
      return c.list(list);
    }
    if (r2 === "invite" && M === "POST") {
      let emails = ((body.emails as string[]) ?? []).map((e) => e.toLowerCase());
      if (!emails.length) {
        const n = Number(body.count ?? 0);
        if (n < 1) return c.err(400, "INVALID", "v20_invalid", { what: "count" });
        const list = pubWL(s).filter((e) => !e.invited_at);
        if (body.sort === "referrals") list.sort((a, b) => b.referrals - a.referrals);
        emails = list.slice(0, n).map((e) => e.email);
      }
      const out = emails.map((email) => {
        const r = createInvite(s, { campaign: body.campaign || "waitlist", channel: body.channel || "waitlist", max_uses: 1, expires_in_hours: 336, note: `waitlist ${email}` });
        const e = s.waitlist.find((x) => x.email === email);
        if (e) e.invited_at = new Date().toISOString();
        return typeof r === "string" ? { email, error: r } : { email, code: r.code, invite_id: r.id, sent: false, email_not_configured: true };
      });
      return c.list(out);
    }
    if (r2 && M === "DELETE") {
      const email = decodeURIComponent(r2).toLowerCase();
      s.waitlist = s.waitlist.filter((x) => x.email !== email);
      return c.ok({ ok: true });
    }
  }
  return null;
}
