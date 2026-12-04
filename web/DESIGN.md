# Boxmes web — DESIGN.md

Durable design context for every agent that touches `web/`. Read this before changing UI.
Direction **A "Control plane"** — approved by the owner 2026-12-04 19:04 +07.
Research behind it: `research/ui-skills/SYNTHESIS.md` (project workspace, outside the repo).

## 1. Product brief

**What:** Boxmes is a neutral control plane for boxes (VPS + sandboxes) used by AI agents: one API/CLI/MCP/dashboard over Hetzner, Contabo, Vultr, E2B, Daytona, Novita, … with budgets, approvals and policies on top.

**Who:** (1) a solo builder running coding/writing agents who wants cheap boxes with a brake; (2) a small team operating many agents and needing to see cost and state at a glance; (3) the platform admin (infra: provider accounts, keys, health).

**Two surfaces:**
- **Operate** — the dashboard (`app/(app)/…`). The tool disappears into the task: calm, dense, precise. The only loud things are **money** and **state**.
- **Persuade** — the marketing landing (`app/(marketing)/…`, owned separately). Reuses these tokens; may add one authored hero moment.

**Voice:** short, concrete, operator-to-operator. Name the problem and the recovery, never apologise. Vietnamese is the primary locale (vi/en/zh/ja, all strings in `messages/*.json`).

**References:** Vercel dashboard, Linear, Railway dashboard, E2B docs (code blocks).

## 2. Tokens (source of truth: `app/globals.css` + `tailwind.config.ts`)

All colours are CSS variables (HSL triplets) with a light and a dark value. Components use **semantic Tailwind names only** — never raw hex, never `slate-*`/`red-400`, never manual `dark:` overrides.

| Token | Dark | Light | Use |
|---|---|---|---|
| `background` | `#0E1014` | `#FFFFFF` | page |
| `surface` / `card` | `#16191F` | `#F7F8FA` | sidebar, panels, cards |
| `surface-2` / `muted` / `accent` | `#1D2129` | `#EEF0F3` | hover, selected rows, inputs on surface |
| `border` | `#262A33` | `#E3E6EB` | hairlines |
| `input` | `#30353F` | `#D3D8DF` | control borders (≥3:1 vs bg in light) |
| `foreground` | `#E7E9EE` | `#14161A` | text |
| `muted-foreground` | `#9BA3AF` (7.5:1) | `#5B6270` (6.1:1) | secondary text, placeholders |
| `primary` | `#4F8FF7` | `#2563EB` | primary button fill, focus ring, selection |
| `primary-foreground` | `#0B1220` (5.9:1) | `#FFFFFF` (5.2:1) | label on primary — **dark text on cobalt in dark mode** |
| `link` | `#6EA2FF` | `#2563EB` | inline links, active nav accent text |
| `destructive` | `#F1555B` / label `#1A0A0B` | `#B91C1C` / label white | destructive buttons |

**Status roles** (`st-*`, each light+dark; light values darkened to stay ≥4.5:1 as text on white):
running/success `#22C55E`/`#15803D` · sleeping `#8B93A1`/`#5B6270` · provisioning/info `#4F8FF7`/`#2563EB` · warning `#F5A524`/`#B45309` · error `#F1555B`/`#B91C1C` · snapshot `#A78BFA`/`#6D28D9`.
**Money roles:** `money-ok` (= running), `money-warn` (≥80 % of budget), `money-over` (≥100 %). Money is always shown with its budget ("$0.68 / $0.80").

**Rule: status is never colour-only.** Every status chip carries a dot/icon **and** a text label; badges for warning/error carry an icon.

### Type
- **Inter** (via `next/font/google`, subsets latin + latin-ext + vietnamese) for all UI. CJK falls back to system fonts (PingFang/Hiragino/Noto/YaHei/Meiryo).
- **JetBrains Mono** only for code, commands, IDs/slugs, keys/fingerprints. Numbers and money use the sans with `tabular-nums` (`.tabular`), not mono.
- Fixed scale (Tailwind `fontSize`), no arbitrary `text-[Npx]`:

| Class | Size/line | Role |
|---|---|---|
| `text-2xs` | 11/16 | floor: kbd, counters, tiny meta. Nothing smaller anywhere. |
| `text-xs` | 12/16 | captions, table meta, badges |
| `text-ui` | 13/18 | dense UI: table cells, nav, menus, form hints |
| `text-sm` | 14/20 | body |
| `text-base` | 16/24 | body-lg, h3 |
| `text-lg` | 18/26 | dialog titles |
| `text-xl` | 20/28 | h2 / page title (mobile) |
| `text-2xl` | 24/32 | h1 / page title (desktop), KPI values |
| `text-3xl` | 30/36 | rare hero numbers |

Sentence-case labels; no ALL-CAPS tracked eyebrows. `…` not `...`. Headings `text-wrap: balance`, paragraphs `pretty`.

### Space, radius, elevation
- 4 px grid: 4 8 12 16 20 24 32 40 48 64. Tight inside groups, generous between. `gap-*` over `space-y-*`.
- Radius: `sm` 6 · `md` 8 (controls) · `lg` 10 (panels/dialogs). Pills only for badges.
- 1 px borders over shadows. Shadows only on floating layers (menus, dialogs, toasts).

### Motion
- Tokens: `--ease-out: cubic-bezier(0.23,1,0.32,1)`, `--ease-in-out: cubic-bezier(0.77,0,0.175,1)`, `--ease-drawer: cubic-bezier(0.32,0.72,0,1)`; `--dur-fast 120ms` (press/hover), `--dur-base 180ms` (dropdown/tooltip), `--dur-slow 280ms` (dialog/drawer).
- Animate only `transform`/`opacity` (+ colour on hover). Never `transition-all`. No `scale(0)` entrances (start at 0.96).
- Motion conveys state only (provisioning pulse, live dot, log append). `prefers-reduced-motion: reduce` disables pulses/spins/entrances globally.

## 3. Components (`components/ui/*`, `components/boxmes/*`)

- **Button** — variants default/secondary/outline/ghost/destructive/link/success; sizes xs/sm/default/lg/icon/icon-sm. Primary label contrast ≥4.5:1 in both themes. Icon-only buttons need `aria-label`. Label says the action ("Create box").
- **Field** — `<Field label hint error>` wraps one control; auto-generates an `id`, wires `<label htmlFor>`, `aria-describedby` (hint + error) and `aria-invalid`. Error renders with `role="alert"`. Pass `id` on the child to override. Use Field for every labelled control.
- **Table** — `Table/THead/TBody/TR/TH/TD`; header row `bg-surface`, sticky option (`sticky`), `TH numeric`/`TD numeric` right-aligns + tabular. IDs in `<Mono translate="no">` with a copy button where useful.
- **Badge / StatusChip** — tone + dot/icon + label. `BoxStatusChip`, `HostStatusChip`, `ProviderChip` are the only way to render state.
- **EmptyState** (`Empty`) — icon, title, why, primary action, optional CLI/SDK snippet. No-results variant = a way out ("Clear filters").
- **ErrorBox** — message + hint + retry, no apology.
- **Skeleton** — shaped like the content; no centred spinners.
- **Dialog / Sheet** — always has a Title; overlay fade, content fade + 0.96 scale; focus trap via Radix.
- **Section** — heading + hairline + content. Prefer Section over Card; Card only for genuinely separate objects. Never nest cards.

## 4. Shell
- Sidebar (`surface`): logo, ⌘K search, groups with sentence-case labels (≥4.5:1), active item = `surface-2` + left accent bar. Rail at 768–1023 px, full at ≥1024 px, bottom tabs + "More" sheet under 768 px.
- Top bar: workspace switcher, balance chip, today's spend (tabular sans, money colours), theme toggle, user menu.
- Theme: light / dark / system. Stored in `localStorage["boxmes-theme"]`, applied before paint by an inline script in `app/layout.tsx` (`<html class="dark|light">`, `color-scheme`, `meta theme-color`). Default: system.
- Skip link to `<main id="main">`.

## 5. Accessibility floor (WCAG 2.2 AA)
Body/placeholder ≥4.5:1, large text and state-bearing borders/focus ≥3:1; visible `focus-visible` ring on every interactive element; every control labelled; decorative icons `aria-hidden`; one `h1` per page; targets ≥24 px (44 px on touch nav); live updates `aria-live="polite"`; IDs/brand/code marked `translate="no"`.

## 6. Don'ts
Raw hex or palette classes in components · `text-[Npx]` · text < 11 px · mono as decoration (money, counts) · ALL-CAPS tracked labels · nested cards · KPI "big number + icon" card grids when a stat strip will do · `transition-all` · colour-only status · white text on `#4F8FF7`.
