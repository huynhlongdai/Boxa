# Boxmes web — DESIGN.md

Durable design context for every agent that touches `web/`. Read this before changing UI.
Direction **"Trạm điều phối" (Dispatch)** — approved by the owner 2026-12-05. It replaces the rejected direction A "Control plane" (2026-12-04).
Source of truth for the look: the approved mockups `research/ui-inspo/mock/dieuphoi/{01-landing-hero,02-app-overview,03-app-boxes}.png` (project workspace, outside the repo) and the research in `research/ui-inspo/{APP,LANDING}.md` (concept A of each).

## 1. Product brief

**What:** Boxmes is a neutral control plane for boxes (VPS + sandboxes) used by AI agents: one API/CLI/MCP/dashboard over Hetzner, Contabo, Vultr, E2B, Daytona, Novita, … with budgets, approvals, failover and the Reaper (sleeps idle boxes) on top.

**Idea:** a night-shift control room for a fleet. Warm black, phosphor amber, a dotted world map, a departures board. The tool shows **where** boxes run, **how long the money lasts**, and **what needs the human** — at a glance.

**Two surfaces:**
- **Operate** — the dashboard (`app/(app)/…`). Dense, instrument-like, calm. Loud only for money, state and the triage inbox.
- **Persuade** — the landing (`app/(marketing)/…` incl. `/pricing` and the public `/waitlist`, `components/marketing/*`): bracket label `[ … ]`, poster caps, a split-flap departures board **labelled MINH HOẠ** (rows are illustrative, never live), numbered sections `01 · FAILOVER … 06 · GIÁ` each with a two-line poster heading (second line amber). Same tokens, its own display face. Auth pages share the poster column (`components/auth-ui.tsx` `AuthPage`).

**Voice:** short, concrete, operator-to-operator, Vietnamese first (vi/en/zh/ja, all strings in `messages/*.json`; landing in the `marketing` namespace). Name the state and the recovery, never apologise. Only true claims — no invented counters on the landing.

## 2. Tokens (source of truth: `app/globals.css` + `tailwind.config.ts`)

All colours are CSS variables (HSL triplets) with a dark (default) and a light "warm paper" value. Components use **semantic Tailwind names only** — never raw hex, never palette classes (`amber-400`, `slate-*`), never manual `dark:` overrides. Exceptions: the xterm canvas theme (`terminal.tsx`) and the static SVG brand mark.

| Token | Dark (default) | Light (paper) | Use |
|---|---|---|---|
| `background` | `#0D0C0A` warm black | `#F3EFE6` | page |
| `surface` / `card` | `#16140F` | `#EAE4D8` | panels, rail, drawer |
| `surface-2` / `raised` / `muted` / `accent` | `#1F1C16` | `#E1DACB` | hover, selected rows, segmented-control active |
| `border` | `#26231C` | `#D2C8B4` | hairlines inside/around panels |
| `border-strong` | `#2E2A22` | `#BDB29C` | controls, panel corner ticks, empty tracks |
| `input` | `#3A3428` | `#BDB29C` | form control borders |
| `foreground` | `#EDE6D6` (15.7:1) | `#1B1812` (15.4:1) | text |
| `muted-foreground` | `#9A9182` (6.3:1) | `#5F574A` (6.2:1) | secondary text, labels |
| `primary` | `#FFB020` amber, label `#1A1203` (10:1) | `#E09600`, label ink (7.2:1) | primary button, focus ring, selection |
| `link` | `#FFC04D` | `#8A5200` | inline links |
| `destructive` | `#FF5B3A` / label `#1A0703` | `#C2381A` / label white | destructive buttons |

### The five signals (status colour semantics)
Each signal has exactly one meaning. Never reuse a signal colour for decoration.

| Signal | Tailwind | Dark | Light | Means |
|---|---|---|---|---|
| **Amber** | `live`, `live-fill` | `#FFB020` | `#9A5B00` text / `#E09600` fill | running, live, brand, primary action, spend in budget |
| **Indigo** | `sleep` | `#7C8CFF` | `#4655D6` | sleeping, Reaper (never grey — sleep is not "disabled") |
| **Mint** | `save` | `#7EE0A1` | `#1E7A45` | savings, healthy providers, ✓ ready |
| **Vermilion** | `alert` | `#FF5B3A` | `#C2381A` | error, failed, over budget, 429/quota, emergency stop |
| **Cyan** | `failover` | `#5CC8E0` | `#12708A` | failover, rerouting, provisioning/info |

Legacy aliases still compile and point at the signals: `st-running`/`st-warning` → amber, `st-sleeping` → indigo, `st-provisioning` → cyan, `st-error` → vermilion, `st-snapshot` → violet `#C4A7FF`/`#6D28D9`; `money-ok`/`money-warn` → amber, `money-over` → vermilion, `money-save` → mint.

**Charts:** `chart-1…7` (amber, indigo, cyan, mint, vermilion, violet, muted) + `chart-grid`, `chart-axis`. In code use `AGENT_COLORS` / `CHART` from `lib/utils.ts` (they are `hsl(var(--chart-n))` strings and work in SVG attributes). Never hard-code chart hex.

**Rule: status is never colour-only.** Every state carries a glyph (square/diamond/triangle) **and** a text label or `aria-label`.

### Glyphs (`components/boxmes/dispatch.tsx`)
- Box square `StatusSquare`: **filled amber** = running (soft glow), **outlined indigo with a bar** = sleeping, **vermilion outline struck through** = failed, **cyan ring** = just failed over, dashed cyan = provisioning, violet = snapshotting, dim = terminated.
- Lifecycle: `◇` task · `◆` session · `■` service.
- Inbox types: `◆` budget (amber) · `▲` host down / failure (vermilion) · `◇` pool/expand (cyan) · `$` billing grace (amber) · `☾` service stop (indigo).

## 3. Type

| Face | Tailwind | Where | Loaded in |
|---|---|---|---|
| **Be Vietnam Pro** 400/500/600 | `font-sans` (default) | body, UI text, descriptions | `app/layout.tsx` |
| **Space Grotesk** 500/600 | `font-display` | app headings (h1, panel titles that are words), big numbers (KPI, runway) | `app/layout.tsx` |
| **JetBrains Mono** 400/500/700 | `font-mono` | data: IDs, slugs, money, regions, times, counts in tables; system labels; buttons; badges; status bar | `app/layout.tsx` |
| **Big Shoulders (Display)** 800 | `font-poster` | poster headlines only (uppercase): landing, /pricing, the auth poster column, onboarding title | `lib/poster-font.ts` (class `poster.variable` on the marketing layout, `AuthPage` poster, onboarding) |

All four via `next/font/google` with `latin`, `latin-ext`, `vietnamese` subsets (full tone marks). CJK falls back to system fonts.

**System label** (`.lbl`): mono, 11 px, uppercase, `letter-spacing .14em`, muted. Used for panel titles (`■ BẢN ĐỒ ĐỘI BOX`), column heads, KPI captions. This is the *only* place for tracked caps in the app.

Fixed scale (Tailwind `fontSize`), no arbitrary `text-[Npx]`; floor 11 px:

| Class | Size/line | Role |
|---|---|---|
| `text-2xs` | 11/16 | labels (`.lbl`), kbd, badges, status bar |
| `text-xs` | 12/16 | captions, meta, mono data in rows |
| `text-ui` | 13/18 | dense UI: rows, nav, menus, buttons |
| `text-sm` | 14/20 | body |
| `text-base` | 16/24 | lead, drawer title |
| `text-lg` / `text-xl` | 18 / 20 | dialog titles, KPI values (mobile) |
| `text-2xl` | 24/32 | KPI values, page title (mobile) |
| `text-3xl` | 30/36 | page title (desktop) |

Numbers are always `tabular-nums` (set on `body`). Money and quantities in data positions use mono; headline numbers use Space Grotesk. Vietnamese number format (`12,40 $`) comes from `useFmt()`.

## 4. Components

**Dispatch primitives** — `components/boxmes/dispatch.tsx`:
- `StatusSquare` / `BoxGlyph` — the box square (see glyphs). `size` 8–14 px. Running pulses softly (2 s), off under reduced motion.
- `Panel` — instrument panel: 1 px border, surface gradient, four corner ticks, optional header row (`PanelHeader`: amber glyph + `.lbl` title + right slot). Use for the map, triage rail, burn strip, drawer blocks. **Never nest panels.**
- `FlapBoard` / `FlapText` — split-flap tile row (mono, 2-tone tile, hinge line). `FlapBoard` flips its tiles once on mount; respects `prefers-reduced-motion`. Tile default colour is `:where(.flap-tile)` (zero specificity) so the tone class (`text-live`, `text-alert`…) always wins. Tiles hold A–Z/0–9/Vietnamese capitals; keep flap text short (CJK falls back to system glyphs).
- `RunwayGauge` — top-bar fuel gauge: `Còn 12,40 $ ≈ 3 ngày 4 giờ` + 24 segment bar + burn rate. Data: `GET /billing` (`balance_usd`, `burn_usd_per_day`, `runway_days`). Amber > 3 days, amber dim 1–3 days, vermilion < 1 day. When billing is off it shows today's spend vs the day budget from `GET /overview` instead (never invented).
- `Sparkline` — tiny SVG line (+ optional area), token colour; marks events.
- `LivePill` — `■ TRỰC TIẾP` (SSE connected) / `■ ĐANG THĂM DÒ` (polling) / `MOCK`.
- `StatusBar` — 28 px terminal footer (desktop): prompt `>_ anh@boxmes:fleet`, reaper state (`GET /health` components.reaper), box count, regions, running/sleeping/failed, $/h now, provider health, local clock.
- `Kbd` / `KeyHint` — keycap chips (`A` Duyệt).
- `RegionLane` — sticky lane header for grouped lists: region code, place, provider tags (`NOVITA ×3`), counts, squares, $/h.
- `Drawer` — right detail drawer (Radix Dialog, slides from the right, 480 px, `ease-drawer`), full-height sheet on mobile.
- `SpendBar` — 3 px bar, amber; vermilion ≥ 100 %.

**Base (`components/ui/*`, `components/boxmes/page.tsx`):**
- **Button** — mono, `rounded-sm`. `default` = amber fill, bold uppercase, inset highlight. `outline`/`secondary`/`ghost` normal case. Icon-only buttons need `aria-label`. Label says the action.
- **Badge** — square, mono uppercase 11 px, tone border + 10 % fill. Variants map to signals (`green`→amber, `gray`→indigo, `blue`→cyan, `red`→vermilion, `mint`→mint).
- **Field** — label + one control + hint + error, auto-wired (`htmlFor`, `aria-describedby`, `aria-invalid`).
- **Table** — head row is `.lbl` style on `background`; rows 36–40 px, `text-ui`; IDs in `<Mono translate="no">`.
- **Section** — `■ TITLE` mono label + hairline + content. Prefer Section/Panel over Card. Card only for genuinely separate objects (a plan, a webhook endpoint). No card grids of identical KPI tiles — use a stat strip.
- **EmptyState** (`Empty`) — dashed hairline box, glyph, title (Space Grotesk), why, primary action, optional `$ command` snippet.
- **ErrorBox** — vermilion left rule, message + hint + retry. No apology.
- **Skeleton** — shaped like content. No centred spinners.

## 5. Shell

- **Icon rail** (desktop ≥ 768 px, 68 px, `background` darker than panels): logo square, items with icon + 2-word mono caption, active = amber icon + 2 px glowing amber bar on the left; "Cần anh" carries the pending count as an amber square badge. Settings + avatar at the bottom. The rail carries **workspace features only**. Platform administration (/infra, /admin, /admin/growth, /admin/feedback) is not a customer feature: it has ONE entry at the bottom of the rail above Settings (hairline divider + vermilion `PA` mark, caption `NỀN TẢNG`), shown only to platform admins (`components/boxmes/platform.tsx`). Inside that area every page gets the shared sub-nav strip (`PlatformSubNav`: `PA · QUẢN TRỊ NỀN TẢNG`, tabs Hạ tầng · Hệ thống & người dùng · Tăng trưởng · Góp ý), the breadcrumb `Quản trị nền tảng / …` and the top-bar pill `▲ CHẾ ĐỘ QUẢN TRỊ NỀN TẢNG` instead of `LivePill`; non-admins get a 403 page (`PlatformForbidden`). ⌘K and the mobile "More" sheet list these under their own "Quản trị nền tảng" group. Below 768 px: bottom tab bar + "More" sheet (unchanged behaviour).
- **Top bar** (56 px): workspace square + breadcrumb (`kecon-studio / fleet / Boxes`) · `LivePill` · ⌘K command field (opens the palette) · `RunwayGauge` · `+ NẠP` (billing) · user menu. On mobile: logo, workspace, gauge (compact), ⌘K.
- **Status bar** (28 px, desktop only) — see `StatusBar`.
- **Shortcuts** (ignored while typing in a field): `⌘K`/`Ctrl K` palette · `g b` Boxes · `g a` Cần anh (approvals) · `g o` Tổng quan · `?` shortcut sheet · on Overview `J`/`K` move in the triage rail, `A` approve, `R` reject, `Enter` open · `N` new box on Boxes · `Esc` closes drawers.
- **Theme:** dark is default. Light (warm paper) and system are selectable; stored in `localStorage["boxmes-theme"]` (absent = dark), applied before paint by `THEME_SCRIPT` in `app/layout.tsx`.
- Skip link to `<main id="main">`.

## 6. Motion
- Tokens: `--ease-out`, `--ease-in-out`, `--ease-drawer`; `--dur-fast 120ms`, `--dur-base 180ms`, `--dur-slow 280ms`.
- Animate `transform`/`opacity` only (+ colour on hover). Never `transition-all`.
- Motion means state: running-square glow pulse, LIVE square blink, split-flap flip on load, drawer slide. `prefers-reduced-motion: reduce` disables all of them globally (flaps render final text immediately).

## 7. Accessibility floor (WCAG 2.2 AA)
Body/labels ≥ 4.5:1 in both themes (values above are measured), state-bearing borders/focus ≥ 3:1; visible `focus-visible` ring (amber) on every interactive element; every control labelled; decorative glyphs `aria-hidden` with a text label next to them; one `h1` per page; targets ≥ 24 px (44 px on touch nav); live regions `aria-live="polite"`; IDs/brand/code `translate="no"`; keyboard shortcuts never fire inside inputs and always have a visible button equivalent.

## 8. Do / Don't
**Do:** use the five signals for meaning only · put money as *time* (runway) where it matters · show where boxes run (region lanes, map) · mono for data, Space Grotesk for headlines, Be Vietnam Pro for prose · square corners (`rounded-sm` max on controls) · panels with corner ticks for instruments · empty states that say what will appear and how to start.

**Don't:** raw hex or palette classes in components · `text-[Npx]` · text < 11 px · grey for sleeping (it is indigo) · green for running (it is amber) · nested panels/cards · KPI card grids · pills/rounded-full badges · `transition-all` · colour-only status · invented numbers (landing claims must be measured or from the API) · tracked caps outside `.lbl`/badges/buttons.
