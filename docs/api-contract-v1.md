# Boxmes API contract v1 (shared by core + web) — 2026-10-28 (v1.11)

Base: `http://localhost:8080/v1`. Auth: `Authorization: Bearer <key>`. Admin key (scope `admin`) sees everything; agent keys see only own boxes. JSON, snake_case. Times RFC3339 UTC. Money as number USD (float, 4 decimals).
Errors: HTTP 4xx/5xx with `{ "error": { "code": "BUDGET_EXCEEDED|NO_CAPACITY|PROVIDER_FAILED|BOX_SLEEPING|TIMEOUT|POLICY_DENIED|NOT_FOUND|UNAUTHORIZED|INVALID|RATE_LIMITED|QUOTA_EXCEEDED (v2.0)|PAYMENT_REQUIRED (v2.1)", "message": "...", "hint": "one sentence for the agent" } }`.
Lists: `{ "items": [...], "next_cursor": null }`. Create box accepts header `Idempotency-Key`.

## Objects
Box: `{id, slug, agent_id, agent_name, status: requested|placing|provisioning|running|sleeping|snapshotting|terminated|failed, lifecycle: task|session|service, template, spec:{cpu, ram_mb, disk_gb}, provider, region, host_id, url, ttl_seconds, idle_minutes, budget_usd, spent_usd, cost_per_hour, placement_reason, ports:[int], secrets:[name], created_at, last_active_at}`
Agent: `{id, name, kind: claude-code|openai-agents|n8n|hark|custom, budget_day_usd, budget_month_usd, spent_today_usd, spent_month_usd, policy:{providers:[..], regions:[..], egress_allowlist:[..]|null}, box_count, last_call_at, memory_mb, created_at}`
ApiKey: `{id, agent_id|null, name, prefix, scopes:[..], created_at, last_used_at, revoked_at}` (create returns `key` once).
ExecResult: `{exit_code, duration_ms, stdout_tail, stderr_tail, truncated, log_id|null, files_changed:[path], tokens_saved}`; async returns `{job_id}`.
Job: `{id, box_id, command, status: queued|running|done|failed, result: ExecResult|null, created_at, finished_at}`
Event: `{id, ts, actor, box_id|null, agent_id|null, type, message, cost_usd|null}`
Host: `{id, provider, region, sku, ip, status: provisioning|ready|draining|down, cpu, ram_mb, disk_gb, cpu_used_pct, ram_used_pct, disk_used_pct, box_count, price_month, price_hour, billing: pool|burst, created_at}`
Provider: `{id: hetzner|vultr|digitalocean|contabo|netcup|local, name, connected, tier: T1|T2|T3, last_check_at, error|null}`
Offer: `{provider, sku, region, cpu, ram_mb, disk_gb, price_hour, price_month, min_billing_minutes, source, fetched_at, confidence: verified|unverified|stock_limited}`
LedgerEntry: `{id, ts, agent_id, box_id, provider, kind: compute|storage|egress|snapshot, amount_usd, note}`
Template: `{name, description, yaml, uses, created_at}`
Secret: `{name, agents:[agent_id], created_at, rotated_at}` (value never returned)
Snapshot: `{id, box_id, size_mb, created_at, location}`
Approval ("Cần anh"): `{id, type: budget|service_stop|pool_expand|host_down, title, detail, amount_usd|null, created_at, status: pending|approved|rejected}`

## Endpoints
- `GET /health` (no auth) → `{ok, version, components:{db, scheduler, reaper, price_feed, gateway}}`
- `GET /overview` → `{spent_today, budget_day, spent_month, budget_month, boxes_running, boxes_sleeping, saved_vs_247_usd, cost_7d:[{date, by_agent:{name:usd}}], top_tasks:[{box_id, slug, agent_name, cost_usd}], approvals_pending:int}`
- Boxes: `POST /boxes` (body: `{agent_id?, slug?, template, spec, lifecycle, ttl_seconds?, idle_minutes?, budget_usd?, ports?, secrets?, setup?:[cmd]}` or `{yaml}`), `GET /boxes?status=&agent=&provider=&lifecycle=`, `GET /boxes/:id`, `DELETE /boxes/:id`, `POST /boxes/:id/{sleep|wake|snapshot}`, `POST /boxes/:id/exec` `{command, cwd?, timeout_s?, async?, tail_lines?}`, `GET /boxes/:id/files?path=&from=&to=` (dir → `{entries:[{name,type,size}]}`, file → `{content, total_lines}`), `PUT /boxes/:id/files` `{path, content}`, `POST /boxes/:id/grep` `{pattern, path}`, `GET /boxes/:id/observe`, `GET /boxes/:id/events`, `GET /boxes/:id/snapshots`, `POST /boxes/:id/takeover` / `release`.
- `GET /boxes/:id/terminal` WebSocket (text frames in/out, PTY). 
- `GET /jobs/:id`, `GET /logs/:id` (text).
- Agents: `GET/POST /agents`, `GET/PATCH/DELETE /agents/:id`, `GET /agents/:id/snippet?kind=` → `{kind, language, snippet}`.
- Keys: `GET/POST /keys`, `DELETE /keys/:id` (revoke).
- Costs: `GET /costs?agent=&provider=&from=&to=` → ledger list + `summary:{total, by_provider:{}, pool_usd, burst_usd}`; `GET /costs.csv`; `GET /costs/suggestions`.
- Infra: `GET /providers`, `PUT /providers/:id/token` `{token}` (validates), `GET /hosts`, `POST /hosts` `{provider, sku, region}`, `POST /hosts/:id/drain`, `DELETE /hosts/:id`, `GET /offers`.
- `GET/POST /templates`, `PUT/DELETE /templates/:name`, `POST /templates/validate` `{yaml}` → `{ok, errors:[{line,message}]}`.
- `GET/POST /secrets` `{name, value, agents}`, `POST /secrets/:name/rotate` `{value}`, `DELETE /secrets/:name`.
- `GET /approvals`, `POST /approvals/:id/{approve|reject}`.
- `POST /emergency-stop` `{confirm:"DUNG"}` → sleeps all boxes.
- `GET/PUT /settings` `{notify:{telegram_chat_id, email, events:[..], daily_report_hour}, reaper:{idle_minutes, default_ttl_seconds, keep_snapshots}, base_domain, url_token_protect, budget_month_usd, maintenance:{enabled, message}, features:{gpu:false}, disable_tunnel:false}` (`disable_tunnel` since v1.6)
- Admin: `GET /admin/system` (components with status/latency), `GET /admin/jobs`, `GET /admin/audit?actor=&type=` (Events), `GET/PUT /admin/quotas`, `GET /admin/users`.
- Live: `GET /stream` SSE, events `box.updated`, `event.created`, `approval.created`, `overview.updated` (data = JSON object).

## MCP tools (HTTP streamable at `/mcp`, stdio via `box mcp`)
box_up, box_exec, box_job, box_read, box_write, box_grep, box_observe, box_snapshot, box_sleep, box_down, box_list, box_cost — thin wrappers of REST above.

## v1.1 additions (2026-10-26) — multilingual + max agent support
- i18n: every request may send `Accept-Language` (vi, en, zh, ja; default en for API, vi for dashboard). Error `message` and `hint` are localized; `code` never changes. Settings gain `locale`.
- Agent kinds expanded; `GET /agent-kinds` → `{items:[{id, name, category: coding|framework|workflow|platform|custom, transports:[mcp-stdio|mcp-http|rest|sdk-python|sdk-ts|cli|function-calling], doc_url|null}]}`. Ids: claude-code, codex-cli, gemini-cli, cursor, windsurf, cline, openai-agents, langchain, langgraph, crewai, autogen, vercel-ai-sdk, mastra, pydantic-ai, llamaindex, n8n, dify, flowise, make, zapier, hark, custom. `GET /agents/:id/snippet?kind=&lang=` unchanged shape.
- Discovery (no auth): `GET /v1/openapi.json` (OpenAPI 3.1, full), `GET /llms.txt`, `GET /llms-full.txt`, `GET /.well-known/mcp.json` (server card), `GET /.well-known/agent.json` (A2A agent card), `GET /v1/tools?format=openai|anthropic|gemini|mcp` (tool schemas for the 12+ tools).
- New tools/endpoints: `POST /quote` (dry-run placement + price for a spec, no box created) → `{provider, region, cost_per_hour, expected_total_usd, placement_reason, alternatives:[...]}`; `POST /boxes/:id/exec-batch` `{commands:[...], stop_on_error}`; `GET /jobs/:id?wait=30` long-poll; `POST /boxes/:id/restore` and `/fork` `{snapshot_id}` → Box; `GET /boxes/:id/yaml` → `{yaml}`. MCP tools add box_quote, box_exec_batch, box_fork, box_restore, box_logs, box_templates. Exec events include `tokens_saved` and `log_id`.
- Error envelope adds optional `retry_after_s` and `docs_url`. Every successful box_up/exec response may include `next: [ "suggested next call" ]` (short hints for agents).
EOF

## v1.2 additions (2026-10-26) — providers, snapshot storage, notifications, egress, A2A
- Providers: adapters for `digitalocean`, `contabo`, `netcup` (same lifecycle as hetzner/vultr). Provider gains `implemented:bool, chain_rank:int (1-based scheduler fallback order, 0 = not in chain), token_source: env|api`. `GET /providers/:id/regions` → `{items:[{id, name, available}]}`; `GET /providers/:id/servers` → `{items:[{id, name, ip, status, region, sku, tags}]}` (needs a connected token). Tokens: DO = personal access token; Contabo = `client_id:client_secret:api_user:api_password` or JSON with those keys; netcup = SCP refresh token (Boxmes claims pre-ordered servers nicknamed `mgr-spare-*`; legacy `boxa-spare-*` still claimed). Env at startup: `HETZNER_TOKEN, VULTR_API_KEY, DIGITALOCEAN_TOKEN, CONTABO_CLIENT_ID/_SECRET/API_USER/API_PASSWORD, NETCUP_REFRESH_TOKEN`; chain via `BOXMES_PROVIDER_CHAIN` (default `hetzner,vultr,digitalocean,contabo,netcup`). Scheduler: existing pool → first connected provider in the chain (within agent policy); a failed create excludes that provider and tries the next.
- Snapshot storage (S3 API: Cloudflare R2, Backblaze B2, AWS S3, MinIO). Snapshot gains `storage: local|s3, remote_url?, upload_error?`. Core presigns PUT/GET URLs; boxd streams the tar.gz. With `storage=s3` restore/fork work on any host. Retention: `settings.reaper.keep_snapshots` + `settings.reaper.snapshot_retention_days` (0 = off); remote objects are deleted too. `GET /storage` → `{provider: local|r2|b2|s3|minio, endpoint, region, bucket, prefix, access_key_id, configured, source: env|settings|none, has_secret, keep_snapshots, snapshot_retention_days, fallback}`; `PUT /storage` `{provider, endpoint?, region?, bucket?, prefix?, access_key_id?, secret_access_key?}` (secret write-only; `provider:"local"` turns it off; 400 `INVALID` when env-configured); `POST /storage/test` → `{ok, error?, latency_ms, bucket}`.
- Notifications: `settings.notify` gains `timezone` (IANA) and `smtp:{host, port, username, from, tls: starttls|tls|none}`; events: `daily_report, budget, approval, emergency_stop, box_failed, host_down`. `GET /notify` → settings.notify + `{has_telegram_token, has_smtp_password, telegram_configured, email_configured, events_available:[..], recent:[{ts, kind, channel: telegram|email, ok, error?, title}]}`; `PUT /notify` = settings.notify + write-only `telegram_bot_token?, smtp_password?, clear_telegram_token?, clear_smtp_password?` (stored in the encrypted secrets store as reserved `BOXMES_SYS_*`, hidden from `/secrets`); `POST /notify/test` `{channel: telegram|email|all, kind: test|daily_report}` → `{results:[Delivery]}`.
- Egress: `POST /boxes` (and box.yaml, MCP `box_up`) accept `egress:{allow:[domain|*.domain|ip|cidr[:port]], deny_by_default?}` (box.yaml also accepts a plain list). `PUT /boxes/:id/egress` `{allow, deny_by_default}` → Box (empty + false = fall back). Precedence: box → agent `policy.egress_allowlist` (also a ceiling: entries outside it → 403 `POLICY_DENIED`) → `settings.egress_deny_by_default`. Box gains `egress:{allow, deny_by_default, source: box|agent|settings, enforced, mode: incus-acl|nftables|none, rules, warning?, applied_at}|null`. Enforced on incus hosts (Incus network ACL or nftables, DNS to the resolver always allowed); the local driver reports `enforced:false` + `warning`.
- Jobs: status adds `canceled`; `POST /jobs/:id/cancel` → Job.
- A2A JSON-RPC 2.0 at `POST /a2a` (same Bearer auth, protocol 0.3): `message/send` (alias `tasks/send`), `message/stream` (alias `tasks/sendSubscribe`, SSE of `Task` → `status-update` / `artifact-update` → final `status-update`), `tasks/get`, `tasks/cancel`, `tasks/resubscribe` `{id}`. A text part (command) + `metadata.box_id`, or a data part `{box_id, command, cwd?, timeout_s?}`, starts an async exec job — task id = job id; a data part `{tool, arguments}` calls any MCP tool synchronously. States: queued→submitted, running→working, done→completed, failed→failed, canceled→canceled. Errors: -32601 method not found, -32602 invalid params, -32001 task not found, -32002 not cancelable. Agent card: `url=<base>/a2a`, `preferredTransport: JSONRPC`, `capabilities.streaming: true`, skills = `exec` + every tool.

## v1.3 additions (2026-10-26) — smart providers, box selection, speed, mesh
- Provider health: `GET /v1/providers/health`, `GET /v1/providers/{id}/health`, `POST /v1/providers/{id}/validate` (checks a token without saving; lists regions/sizes), `POST /v1/providers/{id}/check`, `POST /v1/providers/{id}/reset`, `GET|PUT /v1/providers/{id}/prefs` (enabled, priority, max $/h, max $/mo, max servers, allowed regions, sandbox_mode). Circuit breaker: 3 consecutive failures or ≥50% failure rate; backoff 60 s → 15 min; Retry-After honoured; auth errors never trip.
- Merged catalog: `GET /v1/catalog` (Battleships feed + provider APIs; live price wins; source, staleness, arch, tier).
- Selection: `GET /v1/profiles` (7 workload profiles + 22 agent-kind defaults), `POST /v1/recommend` (requirements → ranked options with 6-factor score, ETA, price, reasons, rejected options). `box up` accepts `profile` / `requirements` (also in box.yaml).
- Right-sizing: `GET /v1/boxes/{id}/rightsize`, `GET /v1/rightsize`.
- Speed: `GET|PUT /v1/warm-pool`, `POST /v1/boxes/{id}/clone` (CoW), `GET /v1/speed`; placement `BOXMES_PLACEMENT=binpack|spread`; exec session mode + output compaction counted in `tokens_saved`.
- Agent support: `POST /v1/boxes/ensure` (idempotent get-or-create), `GET /v1/boxes/{id}/resume`; create responses carry `estimate` (kind, cost, ETA, actual seconds, warm hit); errors carry `next` (suggested tool calls). MCP adds `box_ensure`, `box_recommend`, `box_clone`.
- Mesh (headscale): `GET /v1/mesh`, `/v1/mesh/config`, `/v1/mesh/acl`, `POST /v1/mesh/keys`; disabled → hint (keys → 400).

## v1.4 additions (2026-10-27) — sandbox API providers (T2/T3)
- Tiers: T1 VPS, T2 sandbox that runs `boxd --dial` inside, T3 exec-only via gateway-side shim. One sandbox hosts one box and is destroyed with it.
- Native adapters: Prized (live-verified), E2B (live-verified, Hobby), Novita (E2B-compatible; live-verified create/exec/files/delete), Daytona, boxd.sh. YAML adapters: Runloop, Blaxel, Vercel Sandbox, boat, Agent 37, Upstash Box (T3). Skipped: Modal (gRPC only), Cloudflare Sandbox (needs a user-deployed Worker), Koyeb (WebSocket exec), zipbox (not verified this release).
- `GET /v1/sandbox/providers` (tier, adapter, verification, capabilities, per-second prices, regions, docs), `POST /v1/sandbox/adapters/lint` (validate a custom YAML adapter). `PUT /v1/providers/{id}/token` returns `group`, `adapter`, `verification`, `docs`.
- `POST /v1/recommend` accepts `untrusted` and `fork`; container-based sandboxes are rejected for untrusted code. Catalog rows carry `tier` and per-second price.
- Env: `BOXMES_SANDBOX_ADAPTERS_DIR`, `BOXMES_SANDBOX_MODE=auto|dial|shim`, `BOXMES_AUTO_SANDBOX`, `BOXMES_PROVIDER_CHAIN` (T1 chain then sandbox chain), `BOXMES_PUBLIC_URL` must be internet-reachable for T2 dial mode.

## v1.5 additions (2026-10-27) — deploying apps on sandbox boxes
- `GET /v1/boxes/{id}/ports` → `{box_id, url, ports:[{port, url, kind: provider-preview|ingress|tunnel|none, public, note?, caveats?:[string]}]}`; `POST /v1/boxes/{id}/ports {port}` exposes a port of a live box (same answer, the new port first). The box `url` is the first port's URL. Sandbox boxes answer with the provider's preview host (E2B `https://<port>-<id>.e2b.app`, Novita `https://<port>-<id>.<domain>`); providers without previews (Prized) go through the public-URL fallback chain below.
- MCP adds `box_url {box_id, port?}` (22 tools); CLI `box url <box> [port]`, `box clone <box> [--slug]`.
- T3 (shim) boxes now support `box_snapshot` / `box_restore` / `box_fork`: the snapshot is a tar.gz of `/work`, `/memory`, `AGENTS.md` kept by core (`location=local://…`, ≤64 MB unless object storage is configured, then uploaded from the sandbox); a T3 snapshot restores into any T3 box and forks onto a fresh sandbox of the same provider.
- `POST /v1/boxes/{id}/clone` on a sandbox box: provider-native fork when the provider has one (E2B, Prized; memory and running processes included), else snapshot → new sandbox → restore (Novita). `placement_reason` names the method.
- `box_sleep` on a sandbox box pauses it at the provider; wake resumes it (also for reaper idle sleep).

## Naming note — Boxaz → Boxmes (2026-11)
- Renamed Boxaz → Boxmes: env `BOXMES_*` (lookup `BOXMES_*` → `BOXAZ_*` → `BOXA_*`, legacy names logged as deprecated), binary `boxmes-core`, reserved secrets `BOXMES_SYS_*` (legacy `BOXAZ_SYS_*` / `BOXA_SYS_*` read), cookies `boxmes_key` / `boxmes_locale` (legacy `boxaz_*` / `boxa_*` read, cleared on logout), ingress token query `boxmes_token` (legacy `boxaz_token` / `boxa_token`), header `X-Boxmes-Token` (legacy `X-Boxaz-Token`), MCP URI scheme `boxmes://` (legacy `boxaz://` read), SDKs `boxmes` / `@boxmes/sdk` (deprecated aliases `boxaz`, `boxa`, `Boxaz*`, `Boxa*`). API paths and shapes are unchanged.
- Renamed without compat: wire protocol `boxmes-wire/1` (core and boxd must match), mesh tags / headscale user / DERP / MagicDNS `boxmes.mesh`, egress names `boxmes-eg-*` / `boxmes_eg_*`, SSH user `boxmes` and host key alias `boxmes-ssh`. Hosts from before the rename need egress rules, mesh ACL and `known_hosts` re-applied. See core/README.md §21. The sections below keep the names of their time (history).

## v1.6 additions (2026-10-27) — rename + public URL fallback
- Renamed Boxa → Boxaz: env `BOXAZ_*` (legacy `BOXA_*` still honoured when the new name is unset, with a deprecation log line), binary `boxaz-core`, reserved secrets `BOXAZ_SYS_*` (legacy `BOXA_SYS_*` read), cookies `boxaz_key` / `boxaz_locale` (legacy `boxa_key` / `boxa_locale` read), ingress token query `boxaz_token` (legacy `boxa_token`). API paths and shapes are unchanged. Provider-visible names stay neutral (`mgr-*`, `managed`, `sandbox-client/1`).
- Public URL fallback for ports of sandbox boxes, first step that works wins:
  1. `provider-preview` — the provider's preview host.
  2. `ingress` — `<BOXMES_PUBLIC_URL>/x/<key>-<port>/` (key = per-box HMAC), forwarded by core's ingress proxy. T2 boxes use their dialled-in boxd; T3 boxes get an in-box agent (`boxd ingress`, downloaded from `<public>/dl/boxd-linux-<arch>`, so `BOXMES_DIST_DIR` must hold the binaries) that dials `GET /v1/ingress/connect` (WebSocket, per-box token). Tried only when `BOXMES_PUBLIC_URL` is set and looks internet-facing (not localhost / `.local` / `.internal` / `.lan` / private IP; override with `BOXMES_INGRESS_ASSUME_PUBLIC=1`) and the agent connects within 25 s. Caveats: path-prefixed (app needs relative links), HTTP only and buffered through core (no WebSocket/streaming, 32 MB body cap), the first request to a sleeping box wakes it.
  3. `tunnel` — a Cloudflare quick tunnel started inside the sandbox (cloudflared downloaded on demand; free, no account) → `https://<random>.trycloudflare.com/`. Caveats: no uptime guarantee, the URL changes if the tunnel restarts (e.g. a wake that lost processes), first request can take a few seconds. Disabled by `settings.disable_tunnel: true` (`GET/PUT /settings`) or `BOXMES_DISABLE_TUNNEL=1`.
  4. `none` — `note` explains, `caveats` lists why each step was skipped.
  `caveats` always names the limits of the returned kind and the skipped steps. After a wake exposures are re-established (agent restarted / tunnel re-checked, new URL if it had to restart); `DELETE /boxes/:id` drops them. A sleeping box keeps reporting its last URL with `note` saying it is re-checked on wake.
- Live (Prized, `scripts/live-publicurl.sh`, 2026-10-27): tunnel — first `GET /ports` 7.9 s, outside curl → 200 in 0.11 s, URL unchanged after sleep→wake; ingress (core behind a cloudflared quick tunnel) — first `GET /ports` 0.53 s, outside curl → 200 in 0.23 s, URL unchanged after wake.


## v1.7 additions (2026-10-27) — supervised apps, gateway URLs with wake on request, URL tokens
- Box gains `wake_on_request` (bool, default true), `port_access` (`{"<port>": "public"|"token"}`, default public) and `app` (AppSpec | null). `PATCH /v1/boxes/{id} {wake_on_request}` changes the wake setting.
- **App supervisor.** AppSpec `{repo?, ref?, install?, start, port?, ready?: {http?: "/path", tcp?: bool}, restart?: always|on-failure|never, env?: {}, workdir?, backoff_max_s?}`. `GET /v1/boxes/{id}/app` → `{box_id, spec, status: {state: cloning|installing|starting|ready|backoff|exited|stopped|sleeping, ready, pid?, restarts, last_exit?, started_at?, ready_at?, message?, supervisor: boxd|script, spec_hash?}}`; `PUT /app` sets + starts it; `DELETE /app` stops + removes it; `POST /app/restart`; `GET /app/logs?offset=&max=` → `{data, offset, truncated?}` (`offset` omitted = tail; `?follow=1` streams SSE events `log` with the same object, `: ping` every ~15 s). The app is started again after wake, restore and clone; gateway traffic for `spec.port` waits until the readiness check passes.
- **Ports.** `PortView` adds `gateway_url` (stable Boxmes URL: `<BOXMES_PUBLIC_URL>/x/<key>-<port>/` or `https://<key>-<port>.<BOXMES_GATEWAY_DOMAIN>/`) and `access` (public | token). A token port reports `kind: gateway`, `url = gateway_url`, `public: false` (the provider preview URL is never handed out for it). `PUT /v1/boxes/{id}/ports/{port} {access}` → PortView.
- **Gateway behaviour.** WebSocket, SSE and chunked bodies pass through unbuffered. A request to a sleeping box wakes it and is held up to `settings.wake.hold_s` (default 10, env `BOXMES_WAKE_HOLD`), then answered; past the hold: an HTML "waking" page for browsers, else `503 BOX_SLEEPING` + `Retry-After` (`settings.wake.retry_after_s`, default 5). HEAD, bots, link previews and probe paths do not wake a box unless `settings.wake.wake_on_probes`. `wake_on_request: false` → 503 without waking.
- **URL tokens.** `POST /v1/boxes/{id}/ports/{port}/tokens {ttl_s? (default 86400, 60…2592000), label?, private? (default true → access=token)}` → 201 URLToken `{id: utok_…, box_id, port, label?, prefix, token (bxt_…, once), url (gateway_url?token=…, once), expires_at, created_at}`. `GET …/tokens` → `{box_id, port, access, gateway_url, items: [URLToken without token/url, + revoked_at?, expired?]}`. `DELETE …/tokens/{token_id}` revokes at once. The token is accepted as `Authorization: Bearer bxt_…`, `X-Boxmes-Token`, or `?token=` / `?boxmes_token=` (exchanged for an HttpOnly cookie via 302; non-`bxt_` query values belong to the app and are kept). Scoped to one box+port; never shares provider credentials.
  - **Caveat:** the token protects only the Boxmes gateway URL. On providers with their own preview host (E2B, Novita, Daytona) the provider preview URL of the same port is still reachable at the provider by anyone who knows the sandbox id. Clients must not treat a token port on those providers as private.
- **Capabilities.** `GET /v1/capabilities` → list of `{provider, group: vps|sandbox, memory_pause, wake_on_http_native, wake_via_gateway, fork, inbound_http, max_runtime (s, 0 = none/undocumented), note?}`.
- MCP: 26 tools (`box_app_set`, `box_app_status {restart?}`, `box_app_logs {offset?, max_bytes?}`, `box_url_token {action: create|list|revoke|public, ttl_s?, label?, token_id?}`); `box_url` answers include `gateway_url` + `access`. CLI: `box app set|status|restart|logs [-f]|rm`, `box url <box> <port> --token [--ttl 1h]`. llms.txt, `/.well-known/mcp.json` instructions and `/.well-known/agent.json` (`x-boxmes.capabilities`, `x-boxmes.url_tokens`) describe the flow and the preview caveat.
- Web: box page tab `ports` (Ports & app) — gateway URL per port, access toggle, issue (ttl + label) / list / revoke tokens, wake_on_request toggle, capability badges, app status + restart + SSE log viewer; mock data with `BOXMES_MOCK=1`.
- Live (2026-10-27, `scripts/live-app.sh`, Prized / E2B): sleep → request → 200 in 426 / 432 ms; kill → ready 1.7 / 1.6 s; restore → ready 2.0 / 1.5 s; clone → ready 1.7 / 1.7 s; token 401 / 200 / 302 / 401 (none / Bearer / `?token=` / revoked) on both.

## v1.8 additions (2026-10-27) — gateway on a real domain, private provider previews
- **Host-based gateway domain.** `BOXMES_GATEWAY_DOMAIN` (env, wins) or `settings.gateway.domain`: port URLs are `https://<key>-<port>.<domain>/` (`key` = 20 hex HMAC). Host routing in core: the `BOXMES_PUBLIC_URL` host and the bare domain → API/dashboard; a label matching `^[0-9a-f]{20}-[0-9]{1,5}$` → that box port; reserved subdomains (`admin, api, app, assets, auth, …, gw, hark, mail, mcp, status, www`, plus `BOXMES_GATEWAY_RESERVED`) and any other label → 404 `NOT_FOUND` (never a box). Explicit DNS records keep priority over the wildcard. One-level wildcard only (free Universal SSL).
- **Settings.** `settings.gateway {domain, provider_preview: ""|auto|private|public}` in `GET/PUT /settings`; invalid domain or mode → 400 `INVALID`. Env `BOXMES_PROVIDER_PREVIEW` wins over `provider_preview`.
- **`GET /v1/gateway[?check=1]`** → `{mode: host|path|relative, domain, domain_source: env|settings|none, public_url, url_pattern, internet_facing, reserved:[..], provider_preview: auto|private|public, provider_preview_source: env|settings|default, private_previews, providers:[{provider, preview_host, private_preview, note}], check?: {ok, status?, latency_ms, error?, checked_at}}` (`check` probes `<BOXMES_PUBLIC_URL>/v1/health`, cached 60 s).
- **Private provider previews.** `provider_preview=auto` (default) = private when the gateway is internet-facing (gateway domain + public URL, or an internet-facing `BOXMES_PUBLIC_URL`). New sandboxes on providers that support it are created refusing public traffic at their preview host: E2B `network.allowPublicTraffic=false`; Novita the same plus `secure: true` (required by Novita). The gateway adds `E2B-Traffic-Access-Token` upstream (a client-sent value is dropped); the token comes from create/fork and is re-fetched with `POST /sandboxes/{id}/connect` after a core restart. Native fork keeps the setting. Providers without a preview host (Prized) are reached only through core; others (Daytona, YAML adapters) stay public.
- **Shapes.** Host gains `private_traffic` (bool). PortView gains `provider_preview: private|public` (absent = no provider preview host); a port of a private sandbox reports `kind: gateway`, `url = gateway_url`, `public: true`; token ports add the "provider preview stays reachable" caveat only when `provider_preview=public`. With a gateway domain, ingress ports (Prized) report the host-based URL instead of `/x/<key>-<port>/`. Capability rows gain `private_preview`.
- **Deploy.** `core/deploy/cloudflare-tunnel/`: `setup.sh` (remotely-managed tunnel via API, ingress `gw.` + `*.` → core, proxied CNAMEs, token file; idempotent), `run.sh`, `up.sh` / `down.sh` (one command to start / stop core + cloudflared).
- Live (2026-10-27, `scripts/live-domain.sh`, boxs.tech via tunnel `5b1d9faa-acb1-4014-bda2-40903ecedb81`): outside → 200 first/warm E2B 275/115 ms, Novita 326/155 ms, Prized 183/109 ms; sleep → request → 200 in 378 / 489 / 531 ms; token 401/200/302/401 on all three; direct provider preview → 403 on E2B and Novita (also while asleep, without waking; clone stays private); SSE 5 events over 2.0 s through the domain; after a core restart E2B URL → 200 in 0.54 s.

## v1.9 additions (2026-10-27) — readable gateway URLs (box name + port label)
- **URL format.** Primary port: `https://<name>.<domain>/`; other ports: `https://<name>-<label>.<domain>/` (one DNS label, so a one-level wildcard + free Universal SSL still covers it). Path mode: `<public>/x/<name>/`, `<public>/x/<name>-<label>/`. The primary port is the app spec port when exposed, else the first exposed port. Raw port numbers never appear in the host.
- **Names.** `Box.subdomain` (string): DNS-safe `^[a-z0-9]([a-z0-9-]*[a-z0-9])?$`, ≤ 40 chars, no `--`, at least one letter, not the legacy `<20 hex>-<port>` shape, not reserved (`ReservedSubdomains` + `BOXMES_GATEWAY_RESERVED`). Unique across the gateway including other boxes' `<name>-<label>` hosts. Default at create: `subdomain` field → `name` → requested `slug` → template id, slugified (accents folded, `đ`→`d`); a taken or reserved derived name gets a word suffix (`demo-app-blue`, `-green`, …; two words next; a letters-only random suffix as the last resort). Clones / forks start from the source name and get a suffix. Explicit names (`POST /boxes {subdomain}`, `PATCH /boxes/{id} {subdomain}`) are slugified; invalid → 400 `INVALID` "invalid box name %q: %s"; reserved → 400 "box name %q is reserved"; taken → 400 "box name %q is taken (%s is in use)"; both reserved and taken carry `next: ["box url <id> --name <free-name>"]`. A rename takes effect at once (old name → 404); terminating a box frees its name. Boxes created before v1.9 are named at core start.
- **Labels.** `Box.port_labels` (`{"<port>": "<label>"}`): `^[a-z]([a-z0-9-]*[a-z0-9])?$`, ≤ 20 chars, unique within the box, `<name>-<label>` unused by other boxes. Defaults from well-known ports (80/3000/4200/4321/5000/5173/8000/8080 → web, then app/site/ui; 3001/4000/8001 → api; 8081/9000 → admin; 9001 → console; 5432 → db; 3306 → mysql; 6379 → redis; 27017 → mongo; 9200 → search; 5672 → amqp; 15672 → rabbitmq; 8888 → jupyter; 7860 → gradio; 8501 → streamlit; 6006 → tensorboard; 11434 → ollama; 9229 → debug; 9090 → metrics; 6080 → vnc; 8765 → ws; 2368 → blog; 1880 → nodered; 5555 → flower), else NATO words (alpha, bravo, …). Set with `POST /boxes/{id}/ports {port, label?}`, `PUT /boxes/{id}/ports/{port} {access?, label?}` (at least one; errors "invalid port label %q: %s", "label %q is already used by port %d", "%s is already in use by another box"), or `AppSpec.label` (needs `port`).
- **Shapes.** `PortView` adds `label`, `primary` (bool), `alias_url` (legacy `<key>-<port>` URL, still served); `url` / `gateway_url` use the readable form. `PortsResult` adds `name`, `primary_port`. `GatewayInfo.url_pattern` = `https://<name>.<domain>/`, plus `label_pattern` (`https://<name>-<label>.<domain>/`) and `alias_pattern` (`https://<key>-<port>.<domain>/`). `/.well-known/agent.json` `x-boxmes.gateway_urls` describes the format.
- **Routing.** Legacy `<key>-<port>` labels resolve first; reserved labels → 404; any other DNS-label-shaped host is looked up among running / sleeping boxes (`<name>` → primary port, `<name>-<label>` → that port), else 404 `NOT_FOUND`. Token access, wake-on-request, readiness gating and private provider previews are unchanged.
- **Security note.** Name URLs are guessable (the legacy key was an HMAC); protect private apps with URL tokens (`access=token`).
- CLI: `box url <box> [port] --name <name>` (rename), `--as <label>` (or `--label` without `--token`) to label the port; listing shows the label (`*` = primary) and `alias:`. MCP `box_url {name?, label?}`, `box_app_set {label?}`. SDKs: Python `rename_url`, `set_port_label`, `expose(..., label=)`, `set_app(..., label=)`; TypeScript `renameUrl`, `setPortLabel`, `expose(id, port, label?)`, `AppSpec.label`.
- Web: Ports tab — box address card (open/copy primary URL, rename), label + primary badges, edit-label form, old address row, label field on Expose; Settings → Gateway card shows the label and alias patterns and the guessable-name note; mock mode implements names/labels; 4 locales.
- Live (2026-10-27, `scripts/live-names.sh`, E2B): `https://demo-app.boxs.tech/` → 200 first/warm 290/143 ms; alias → 200; `https://demo-app-files.boxs.tech/` (port 8001, label files) → 200; sleep → request → 200 in 577 ms; down → 404; E2B `[]` afterwards.

## v1.10 additions (2026-10-27) — box access: single-use tickets, durable terminal, TCP forward, SSH
- **Access tickets.** `POST /v1/boxes/{id}/tickets {purpose: "terminal"|"tcp"|"ssh", port? (tcp), session_id? (terminal), ttl_s? (default 60, 10…86400), allow? (tcp: add the port to the forward allowlist)}` → 201 `AccessTicket {id: "tkt_…", box_id, purpose, port?, session_id?, prefix, ticket: "bxa_<box>_<40 hex>", url (WebSocket on the box host with ?ticket=, or core when no gateway domain), core_url, command? (ssh), expires_at, created_at, actor, key_id?}`, `Cache-Control: no-store`. `ticket` / `url` / `command` are returned only here. Redeemable once before `expires_at`, for that box + purpose (+ port, + session). Errors: unknown purpose / bad port / ttl → 400 `INVALID`; tcp port not allowed without `allow` → 403 `POLICY_DENIED`; box gone → 404; box under human takeover (non-admin) → 403. Scope `box:exec`.
- `GET /v1/boxes/{id}/tickets` → `{items: [AccessTicket without ticket/url, + redeemed_at?, revoked_at?, live]}`; `DELETE /v1/boxes/{id}/tickets/{tid|all}` → `{revoked: n}` and closes every session bound to the revoked tickets.
- **Socket auth.** `GET /v1/boxes/{id}/{terminal|tcp|ssh}` and `wss://<name>.<domain>/.boxmes/{terminal|tcp|ssh}` accept `?ticket=bxa_…` or `Authorization: Bearer <ticket | API key>`. An API key in the URL (`?token=`) or the dashboard cookie → 401 `UNAUTHORIZED`. Browser `Origin` must be allowed (`BOXMES_DASHBOARD_URL`, `BOXMES_PUBLIC_URL`, `BOXMES_ACCESS_ORIGINS`, explicit CORS origins; loopback when core is on loopback; no Origin = native client) else 403 `POLICY_DENIED`, checked before the ticket is consumed.
- **Durable terminal.** Query: `ticket`, `session` (reattach; must match a session-bound ticket), `mode=control|view` (default control), `proto=2`, `cols`, `rows`, `name`. Sessions survive drops for `BOXMES_TERMINAL_DETACH_TTL` (default 10 m) and replay up to `BOXMES_TERMINAL_BUFFER` (256 KiB) on attach; the newest controller wins; opening wakes a sleeping box; sleep closes sessions. `proto=2`: output = binary frames; input = binary frames (text input ignored); JSON text frames — server → `{"type":"session","id","created","control","replay","cols","rows","viewers","detach_ttl_s"}`, `{"type":"viewers","n","control"}`, `{"type":"control","control":false}`, `{"type":"exit","code"?,"reason"?}`, `{"type":"ping"}` / `pong`; client → `{"type":"resize","cols","rows"}` (controller only), `{"type":"control","control":bool}`, `{"type":"ping"}`. Without `proto=2` the v1 text protocol is kept.
- `GET /v1/boxes/{id}/terminals` → `{items: [TerminalSession {id: "term_…", box_id, name?, cols, rows, viewers, controlled, created_at, last_io, detached_at?, expires_at?, exited?, exit_code?, buffered_bytes, actor?}], detach_ttl_s}`; `DELETE /v1/boxes/{id}/terminals/{sid|all}` → `{killed: n}` (404 unknown sid).
- **TCP stream.** `…/tcp?port=N`: binary frames = raw TCP bytes, server pings every 25 s. Allowed ports = exposed ports + the internal SSH port + `Box.forward_ports`. `POST /v1/boxes/{id}/forward-ports {port}` → `{box_id, allowed_ports}`; `PATCH /v1/boxes/{id} {forward_ports: [..]}` replaces the extra list (≤ 32). `Box.forward_ports` (int[]).
- **SSH gateway.** `…/ssh` carries an SSH session (core is the SSH server; user `boxmes`; auth = the ticket that opened the socket, or a registered key on the direct listener `BOXMES_SSH_ADDR` where the ticket may be the username). Shell, exec, pty, env, window-change, signals, `direct-tcpip` (ssh -L), sftp subsystem when the box has `sftp-server`; no remote forwarding / agent / X11. `GET /v1/ssh` → `{known_hosts, host_key_fingerprint, host_key_alias: "boxmes-ssh", direct, proxy_command: "box ssh-proxy %h", domain}`. `GET /v1/ssh/keys` → `{items: [SshKey {id: "sshk_…", name, public_key, fingerprint, agent_id?, key_id?, created_at}]}`; `POST /v1/ssh/keys {name, public_key}` → 201 (invalid → 400 `INVALID`; adding the same key again returns the existing one); `DELETE /v1/ssh/keys/{kid}` → `{deleted: true}`. Agent keys see / use only their own keys and boxes.
- **Access summary.** `GET /v1/boxes/{id}/access` → `AccessInfo {box_id, name, host?, link: boxd|agent|agent-on-demand|none, live: {terminal?, tcp?, ssh?}, tcp: {url, core_url, allowed_ports, auth}, terminal: {url, core_url, detach_ttl_s, sessions}, ssh: {url, core_url, host, proxy_command, command, config, known_hosts, host_key_fingerprint, direct?, features}, commands: {forward, ssh, ssh_exec, ssh_config, ssh_proxy, ssh_direct?}, notes?, tickets}`.
- **Reserved names** add `ssh`, `tcp`, `term`, `cdp`, `vnc`, `ide`.
- CLI: `box access`, `box ticket <box> terminal|tcp|ssh [--port N] [--ttl 60s] [--json]`, `box forward <box> <remote-port> [local-port] [--bind]`, `box ssh <box> [ssh args…] [-- cmd]`, `box ssh-proxy <host> [port]`, `box ssh-config [--write] [box…]`, `box ssh-key add <file.pub> [--name] | ls | rm <id>`, `box terminals <box> [--kill <sid>|all]`. MCP (30 tools): `box_ticket`, `box_forward`, `box_ssh_info`, `box_terminal_sessions`. SDKs: `access`, `ticket`, `tickets`, `revoke_ticket`, `allow_forward_port`, `terminals`, `kill_terminal`, `ssh_info`, SSH keys (TS camelCase).
- Discovery: `llms.txt` / `llms-full.txt` section "Box access" (vi/en/zh/ja by `Accept-Language` / `?lang=`); A2A card `x-boxmes.access` + localized `x-boxmes.access_detail`; MCP `instructions` localized.
- Web: Terminal tab fetches a ticket through the Next proxy (key stays server-side) and opens `…/terminal?ticket=…&proto=2&mode=…[&session=…]` (URL from `NEXT_PUBLIC_BOXMES_WS`, else the ticket's `core_url`, else `NEXT_PUBLIC_BOXMES_API`); session picker (list / reattach with replay / new / kill), control vs view mode, auto-reconnect with a fresh ticket, wake notice. Access tab (commands, ssh-config, forward ports, tickets + revoke all), Settings → SSH keys. Mock mode implements every new REST route (no WebSocket: simulated shell + notice); 4 locales.
- Live (2026-10-27, `scripts/live-access.sh`, E2B / Prized through boxs.tech): terminal ticket → first output 1.83 s / 0.81 s; reattach with replay 278 / 261 ms; `box forward` → curl via localhost 318 / 225 ms; `box ssh -- uname -a` 608 / 522 ms; `ssh -L` 683 / 612 ms.

## v1.11 additions (2026-10-28) — box access P1: SFTP, SSH certificates, browser (CDP), desktop (VNC), share links
- **SFTP always.** The `sftp` subsystem of the SSH gateway uses the box's `sftp-server` when present, else core serves SFTP itself over the box's shell commands (`BOXMES_SFTP=auto|core|box`). OpenSSH `sftp` / `scp` work through `ProxyCommand box ssh-proxy %h`; `box sftp <box> put|get|ls|rm|mkdir` uses a built-in client.
- **SSH user certificates.** `POST /v1/ssh/certs {box, public_key, ttl_s? (default 3600, 60…43200)}` → 201 `SshCert {id: "tkt_…", box_id, certificate ("<type>-cert-v01@openssh.com …", save as <key>-cert.pub), serial, principals: [box id, subdomain?, slug?], valid_after, valid_before, fingerprint, host, user, proxy_command: "box ssh-proxy --anon %h", known_hosts, command, direct_command?, config, user_ca}`. Extensions `permit-pty`, `permit-port-forwarding`. Authenticates on `…/ssh` WebSockets **without a ticket** and on the direct listener; revocable as a ticket (purpose `ssh_cert`) via `DELETE /v1/boxes/{id}/tickets/{id|all}` (closes open sessions). Errors: missing box / bad key / certificate passed / ttl out of range → 400 `INVALID`; box gone → 404; takeover (non-admin) → 403. `GET /v1/ssh` adds `user_ca`, `cert_max_ttl_s`, `sftp`.
- **Ticket purposes** add `cdp` (reusable until `expires_at`), `vnc` (single use), `vnc_share` (share links, token `bxs_<box>_<40 hex>`), `ssh_cert` (certificate record).
- **Browser (CDP).** `POST /v1/boxes/{id}/browser {ttl_s? (default 3600, ≤ 86400), headless?}` → 201 `BrowserSession {box_id, running, headless, source?: found|installed|existing, binary?, version? (/json/version), started, start_ms?, clients, idle_stop_s, port (9222), note?, cdp_url ("wss://<name>.<domain>/.boxmes/cdp?ticket=…", or core `/v1/boxes/{id}/cdp?ticket=…` without a gateway domain), http_url, core_url, ticket_id, expires_at, live_view?: "desktop"}`, `Cache-Control: no-store`. Wakes the box, finds or installs Chromium (`BOXMES_BROWSER_INSTALL=off` disables install), headless unless the desktop runs. `GET /v1/boxes/{id}/browser` → `BrowserState` (no wake, no start; `note` when the box is not running); `DELETE` → `{box_id, stopped, note?}`. Idle stop `BOXMES_BROWSER_IDLE` (10 m without clients). The CDP proxy (`/.boxmes/cdp[/json/…|/devtools/…]`, `/v1/boxes/{id}/cdp…`) rewrites `/json/version|list|new` URLs to the gateway and rewrites `Page.navigate` / `Target.createTarget` to cloud-metadata addresses to an unresolvable host.
- **Desktop (VNC).** `POST /v1/boxes/{id}/desktop {view_only?, width?, height?, ttl_s? (viewer ticket, default 60)}` → 201 `DesktopSession {box_id, running, display?, width?, height?, vnc_server?, wm?, started, start_ms?, viewers, shares, idle_stop_s, port (5900), browser_on_desktop, note?, vnc_url ("wss://…/.boxmes/vnc?ticket=…"), viewer_url ("https://<name>.<domain>/.boxmes/desktop?ticket=…[&view_only=1]", or core `/v1/boxes/{id}/desktop/view?ticket=…`), core_url, ticket_id, view_only, expires_at}`. `GET` → `DesktopState`; `DELETE` → `{box_id, stopped, note?}` (closes viewers). Idle stop `BOXMES_DESKTOP_IDLE` (15 m without viewers). The viewer page is vendored noVNC served by core (`/.boxmes/novnc/…`, `/v1/novnc/…`) with a strict CSP; `frame-ancestors` = `'self'` + dashboard / access origins for tickets, `*` for share links. View-only is enforced in core (client→server RFB input dropped).
- **Share links.** `POST /v1/boxes/{id}/desktop/shares {ttl_s? (default 3600, 60…86400), view_only? (default true)}` → 201 `DesktopShare {id: "shr_…", box_id, url ("…/.boxmes/desktop?share=bxs_…", create response only), prefix, view_only, expires_at, created_at, revoked_at?, viewers, uses, actor?}`. `GET …/desktop/shares` → `{items: [DesktopShare without url]}`; `DELETE …/desktop/shares/{sid|all}` → `{revoked, viewers_closed}` (404 unknown sid); a revoked or expired link answers **410**, an invalid one 401.
- **Access summary** adds `cdp: AccessAddon {url, core_url, start, running, clients}`, `desktop: AccessAddon {url, core_url, page, start, running, clients}`, `live.cdp`, `live.vnc` and `commands.{ssh_cert, sftp, scp, browser, desktop, desktop_share}`.
- **Security.** Bare gateway domain is not core; box `Set-Cookie` `Domain` attributes are stripped; origins that are box hosts never open access sockets; box egress blocks cloud metadata addresses by default (`BOXMES_EGRESS_ALLOW_METADATA=1` opts out).
- CLI: `box ssh-cert <box> [--key] [--ttl] [--out] [--json]`, `box ssh-config --cert [--ttl]`, `box ssh-proxy --anon <host>`, `box sftp <box> put|get|ls|rm|mkdir`, `box browser <box> [--ttl] [--status] [--stop] [--json]`, `box desktop <box> [--share [--ttl] [--interactive]] [--shares] [--revoke-shares] [--status] [--stop]`. MCP (32 tools): `box_browser`, `box_desktop`; `box_ssh_info {public_key?, ttl_s?}` signs a certificate. SDKs: `ssh_cert`, `browser`, `cdp_url`, `connect_playwright`, `browser_status`, `stop_browser`, `desktop`, `desktop_status`, `stop_desktop`, `share_desktop`, `desktop_shares`, `revoke_desktop_shares` (TS camelCase).
- Discovery: `llms.txt` / `llms-full.txt` section "Box access P1" (vi/en/zh/ja); A2A `x-boxmes.access` lists the v1.11 tools and `x-boxmes.access_detail` includes the localized P1 text.
- Web: Desktop tab (viewer ticket fetched through the Next proxy, noVNC page in an iframe, start/stop, interactive vs view-only, reconnect, full screen, new tab; share links: create with TTL, copy-once URL, list, revoke one/all), Browser tab (start/stop, TTL, force headless, copy CDP URLs, Playwright / puppeteer / SDK / curl / CLI snippets), Access tab adds SSH certificate + SFTP/scp cards. Mock mode implements every new REST route (no VNC/CDP sockets: simulated screen + notice); 4 locales.
- Live (2026-10-27/28, `scripts/live-access-p1.sh`, E2B / Prized through boxs.tech): `box sftp` put/get 1 MB 2.9 s / 0.84 s (E2B), 2.7 s / 0.99 s (Prized); OpenSSH sftp / scp ~0.9 s; certificate SSH 335 / 320 ms; E2B browser first start 17.4 s, warm 215–464 ms, CDP connect 222 ms, `Browser.getVersion` 35 ms; desktop first 6.6 s, warm 324 ms, VNC handshake 316–452 ms, first framebuffer update 83–101 ms; share revoke → 410 in 470 ms. Retest 2026-10-28: E2B 512 MB browser with low-memory flags — install 18.4 s, getVersion 59 ms, navigate example.com → "Example Domain" 408 ms, warm 256 ms; Prized (rootless, no apt lists) still fails: the private apt index now downloads the library .debs but Chromium still misses libraries, and the desktop needs root.

## v1.12 additions (2026-11-19) — Render provider (dial-only)
- New native sandbox adapter `render` (Render web services, `api.render.com/v1`, docs-verified against the official OpenAPI spec; mock-tested only, no live run yet). Env: `RENDER_API_KEY` (required), `RENDER_OWNER_ID`, `RENDER_AGENT_IMAGE`, `RENDER_DISK_GB`; JSON credential fields `token`, `owner_id`, `image`, `disk_gb`, `preview_port` (default 8000, `0` = none), `keep_awake` (free plan, default `1`).
- **Dial-only.** Render has no exec/file API for services, so a box is a web service running a stock image (`docker.io/library/buildpack-deps:bookworm-scm` unless overridden) whose start command downloads boxd from core and runs `boxd --dial` in the foreground. `GET /v1/sandbox/providers` items gain `dial_only` and `ephemeral_restart` (bools, omitted when false); a dial-only provider always reports `mode: dial` (prefs `sandbox_mode=shim` is ignored) and `blocked: "needs BOXMES_PUBLIC_URL …"` when core has no public URL; `/recommend` options of a dial-only provider are blocked for the same reason.
- **Fixed-price sizes.** `sizes[]` items may carry `fixed_price: true`, `price_hour` (USD/h, flat plan price ÷ 730, prorated per second) and `note`; catalog offers use that price instead of the per-second rates. Render plans: `free` $0 (0.1 CPU / 512 MB), `0.5c-512mb` $7/mo … `8c-32g` $450/mo; regions oregon, ohio, virginia, frankfurt, singapore. `from_usd_h` is `0` for Render (free plan).
- **Capabilities.** `pause/snapshot/fork/files: false`, `ports: true` (the service's `https://<name>.onrender.com` serves one in-box port, public at the provider), `isolation: container`. Sleep stops the box's processes through boxd (the service keeps running); a persistent box is allowed (no lifetime cap). Snapshots are boxd tarballs.
- **Restarts.** For `ephemeral_restart` providers the host's bootstrap token stays valid for that host, so boxd rejoins after a platform restart / free-plan spin-down; boxes whose files were lost are failed with `box missing on host after reconnect`.
- boxd: `BOXD_LISTEN_PORT` (may be `${PORT}`), `BOXD_HEALTH_PATH`, `BOXD_PREVIEW_PORT`, `BOXD_KEEPALIVE_URL` (may reference `${RENDER_EXTERNAL_URL}`), `BOXD_KEEPALIVE_EVERY` (default 5m): port holder that answers the health path and forwards other requests (WebSocket included) to the preview port; keepalive requests the service's own URL so a free service is not spun down while the box exists.

## v2 tenancy (auth layer)

- Public: `GET /auth/config` `{signup_mode: invite|open|closed, first_user, min_password_len, email_verification, email_configured, verify_code, resend_cooldown_s}` (v2.5: `email_verification` = `email_configured`); `POST /auth/signup` `{email, password, name?, invite_code?, workspace?}` → 201 `{token: "bxs_…", expires_at, user, workspace, role}`; `POST /auth/login` `{email, password}` → same shape; `POST /auth/verify-email` `{token}`; `POST /auth/password/forgot` `{email}` → 202 always; `POST /auth/password/reset` `{token, password}`; `POST /waitlist` `{email, note?}` → 201 `{ok, email, position}`.
- Session (`Authorization: Bearer bxs_…`): `POST /auth/logout[?all=1]`, `GET /auth/me` `{user, workspace:{…, role}, workspaces:[…]}`, `PATCH /auth/me` `{name}`, `POST /auth/password` `{current_password, new_password}`, `POST /auth/verify-email/resend` → 202 (v2.5: 429 within 60 s, 403 `details.reason: email_not_configured` when the instance cannot send mail), `POST /auth/verify-email/code` `{code}` → `{ok, email}` (v2.5), `POST /auth/workspace` `{workspace_id}`, `GET /workspaces`.
- Platform admin (admin key, or session of a `platform_admin` user, which also gets the whole v1 operator API): `GET /admin/users` → `[{id, email, name, email_verified, platform_admin, created_at, workspaces:[{id, name, role, max_boxes, max_ttl_hours}]}]`, `PATCH /admin/users/{id}` `{platform_admin?, email_verified?}`, `DELETE /admin/users/{id}`, `GET /admin/invites` (`+redemptions`), `POST /admin/invites` `{code?, max_uses=1, expires_in_hours=0, note?, email?}` → 201, `DELETE /admin/invites/{id|code}`, `GET /admin/waitlist`, `POST /admin/waitlist/invite` `{emails[] | count, expires_in_hours=336}` → `[{email, code, invite_id} | {email, error}]`, `DELETE /admin/waitlist/{email}`.
- Errors: no/invalid invite or closed sign-up → `POLICY_DENIED`/`INVALID` with `next: ["POST /v1/waitlist {email}"]`; wrong credentials → `UNAUTHORIZED`; 10 failures / 15 min per email → `RATE_LIMITED`. Sessions of non-admin users get `UNAUTHORIZED` on every other route until resources are workspace-scoped.
- Env: `BOXMES_SIGNUP_MODE`, `BOXMES_SESSION_TTL` (default 720h); mail links use `BOXMES_DASHBOARD_URL` (fallback `BOXMES_PUBLIC_URL`).

## v2.0 additions (2026-11-27) — tenancy: workspace isolation, plans & quotas, roles, members, invites, workspace keys, box locations

Every agent, box, key, secret, template, approval, event and ledger row belongs to one workspace (`workspace_id`; pre-v2.0 data lives in `ws_default`, plan `unlimited`). Member sessions now reach the **whole** API (including `/mcp`, `/a2a`) with their role; the "UNAUTHORIZED until resources are workspace-scoped" limitation of the auth layer is gone. Contract tests: `core/internal/e2e/v200_tenancy_test.go`.

### Callers and scope
- **Platform** (admin key, session of a `platform_admin` user): sees every workspace. `?workspace=<id>` on any route narrows reads to that workspace, and creates land there (else the session's current workspace, else `ws_default`).
- **Workspace** (member session `bxs_…`, workspace key `bx_ws_…`): sees only its workspace; `?workspace=` is ignored. Permissions come from the member's role or the key's scopes.
- **Agent key** (`bx_agent_…`): only its own agent's records inside the agent's workspace (unchanged).

### Roles and permissions
Permissions: `view`, `boxes:write`, `exec`, `agents:write`, `secrets:read`, `secrets:write`, `secrets:use`, `templates:write`, `billing:read`, `members:write`, `audit:read`, `emergency_stop`, `workspace:write`, `approvals:decide`.

| Role | Permissions |
|---|---|
| `owner` | all |
| `admin` | all except `billing:read` |
| `developer` | `view`, `boxes:write`, `exec`, `agents:write` (only agents/keys they created), `secrets:read`, `secrets:use`, `templates:write` |
| `billing` | `view`, `billing:read` |
| `viewer` | `view`, `secrets:read` |
| `auditor` | `view`, `secrets:read`, `audit:read` |

Legacy role `member` reads as `developer`. Only owners grant, change or remove the `owner` role; the last owner can be neither demoted nor removed (400 `INVALID`).

### Plans and quotas
`Quota`: `{plan, max_boxes, max_cpu_per_box, max_ram_mb_per_box, max_ttl_hours, public_url, egress: "restricted"|"open", max_members, max_agents, max_keys, max_secrets, max_boxes_per_minute}` — `0` = unlimited.

| | free | pro | team | unlimited |
|---|---|---|---|---|
| `max_boxes` (concurrent, non-sleeping) | 1 | 10 | 50 | 0 |
| `max_cpu_per_box` | 1 | 8 | 16 | 0 |
| `max_ram_mb_per_box` | 2048 | 16384 | 32768 | 0 |
| `max_ttl_hours` | 2 | 24 | 168 | 0 |
| `public_url` | false | true | true | true |
| `egress` | restricted | open | open | open |
| `max_members` (members + pending invites) | 1 | 3 | 0 | 0 |
| `max_agents` (excl. implicit `operator`) | 3 | 25 | 0 | 0 |
| `max_keys` (active workspace + agent keys) | 5 | 50 | 0 | 0 |
| `max_secrets` | 10 | 100 | 0 | 0 |
| `max_boxes_per_minute` | 5 | 30 | 120 | 0 |

- New workspaces get the instance default plan `BOXMES_DEFAULT_PLAN` (default `free`; an empty `plan` on a workspace also means this default). `ws_default` is `unlimited`.
- Effective quota = plan quota with the workspace's `quota_overrides` applied (any subset of the limit fields).
- Checked on box create / fork / clone / restore (cpu, ram, ttl, concurrency, create rate), on wake (takes a concurrency slot again), and when adding agents, keys, secrets and invites. A create without `ttl_seconds` gets the plan's TTL cap.
- `public_url: false`: new ports default to URL-token access; `PUT /boxes/:id/ports/:port {access:"public"}` → `QUOTA_EXCEEDED`.
- `egress: restricted`: a box without an egress policy gets the plan allowlist (package registries, git hosts, OS mirrors; `deny_by_default: true`, `source: "plan"`); an explicit allowlist must stay inside it, else `QUOTA_EXCEEDED` with `details.host`.
- **Error** `QUOTA_EXCEEDED` (HTTP 403): `{"error": {"code": "QUOTA_EXCEEDED", "message", "hint", "details": {"quota": "<limit name>", "limit", "used"?, "plan", "upgrade_url", "host"?}, "next": ["GET /v1/workspaces/current/usage", "GET /v1/plans"], "retry_after_s"?: 60}}` (`retry_after_s` only for `max_boxes_per_minute`; `upgrade_url` = `<BOXMES_DASHBOARD_URL>/settings/billing`). Owning more than 10 workspaces on `POST /workspaces` is also `QUOTA_EXCEEDED`.
- A `suspended` workspace may only read and use `/auth/*` / workspace routes; other writes → 403 `POLICY_DENIED`.

### Objects
- `Workspace`: `{id, name, owner_user_id, plan?, quota_overrides?, status?: active|suspended, created_at, created_by?, max_boxes, max_ttl_hours}` (`max_boxes`/`max_ttl_hours` are pre-v2.0 fields, superseded by `quota`).
- `CurrentWorkspace` = Workspace + `{role, plan, quota: Quota, permissions: [perm], member_count}`.
- `Me`: `{user: {id, email, name, email_verified, platform_admin, …}, workspace: (Workspace + {role}) | null, workspaces: [Workspace + {role}], role, permissions: [perm], platform_admin}`.
- `Usage`: `{workspace_id, plan, quota: Quota, used: {boxes (non-sleeping), boxes_total, agents, keys, secrets, members, spent_today_usd, spent_month_usd}}`.
- `Member`: `{user_id, email, name?, role, email_verified, joined_at}`.
- `WorkspaceInvite`: `{id, workspace_id, email, role, invited_by, expires_at, accepted_at|null, accepted_by?, created_at, status: pending|accepted|expired}`; create adds `{invite_url, mailed}` (token shown once).
- `InvitePreview`: `{workspace: {id, name}, email, role, invited_by, expires_at, status, account_exists}`.
- `ApiKey` adds `{workspace_id?, kind: platform|workspace|agent, expires_at|null, created_by?}`.
- `Box` adds `workspace_id` and `location: BoxLocation | null` (absent until placed).
- `BoxLocation`: `{region: eu|us|apac|sandbox|local|other, country? (ISO alpha-2), city?, provider, site: "<provider>-<code>" (e.g. hetzner-fsn), host?}`.
- `Event` rows of the workspace audit carry `workspace_id`; tenancy event types: `workspace.created`, `workspace.updated`, `member.invited`, `member.invite_revoked`, `member.joined`, `member.role_changed`, `member.removed`, `key.created`.

### Endpoints
Public (no auth):
- `GET /plans` → `{items: [{id: free|pro|team|unlimited, quota: Quota}]}`.
- `GET /workspace-invites/:token` → `InvitePreview`; unknown / malformed token → 404 `NOT_FOUND`.
- `POST /auth/signup` accepts `workspace_invite: "bxi_…"`: the account joins that workspace with the invited role (no invite code needed, no personal workspace); the email must match the invite.

Session (`bxs_…`):
- `GET /auth/me` → `Me`.
- `POST /auth/workspace` `{workspace_id}` → `Me` (switches the session; not a member → 404).
- `GET /workspaces` → `{items: [Workspace + {role}]}`.
- `POST /workspaces` `{name}` (1–60 chars) → 201 `CurrentWorkspace` (caller is owner; does not switch the session).
- `POST /workspace-invites/:token/accept` → `Me` (joins and switches). Other email → 403 `POLICY_DENIED`; used / expired → 400 `INVALID`.

Current workspace (session or workspace key; platform callers act on `?workspace=` or their current workspace):
- `GET /workspaces/current` → `CurrentWorkspace` (`view` or `billing:read`).
- `PATCH /workspaces/current` `{name?, plan?, quota_overrides?, status?}` → `CurrentWorkspace`. `workspace:write`; `plan`, `quota_overrides`, `status` are platform-admin only (403 `POLICY_DENIED`). Unknown plan / bad egress / bad status → 400.
- `GET /workspaces/current/usage` → `Usage` (`view`).
- `GET /workspaces/current/audit?actor=&type=&box=&agent=&limit=` → `{items: [Event]}` (`audit:read`).
- `GET /workspaces/current/members` → `{items: [Member]}` (`view` or `billing:read`).
- `PATCH /workspaces/current/members/:user_id` `{role}` → `Member` (`members:write`; owner rules above; unknown role → 400; not a member → 404).
- `DELETE /workspaces/current/members/:user_id` → `{ok: true}` (`members:write`, or anyone with their own user_id to leave).
- `GET /workspaces/current/invites` → `{items: [WorkspaceInvite]}` (`members:write`).
- `POST /workspaces/current/invites` `{email, role? = developer}` → 201 `WorkspaceInvite + {invite_url, mailed}` (`members:write`; inviting as owner needs an owner; already a member → 400; counts against `max_members`; a new invite for the same email replaces the open one; valid 7 days; link `<BOXMES_DASHBOARD_URL>/invite/<token>`, mailed when SMTP is configured).
- `DELETE /workspaces/current/invites/:id` → `{ok: true}` (`members:write`; other workspace → 404).

Keys:
- `POST /keys` `{name?, scopes?, expires_in_days?, expires_at?, agent_id?, workspace_id? (platform only), platform? (platform only)}` → 201 `ApiKey` with `key` once. Without `agent_id` from a workspace caller → workspace key (`kind: "workspace"`, prefix `bx_ws_`). Workspace scopes: `boxes:read` (view), `boxes:write` (view + boxes + templates), `exec`, `secrets:read` (read + use), `secrets:write`, `billing:read`, `admin` (all permissions inside the workspace); default `boxes:read`, `boxes:write`, `exec`. Needs `agents:write`; a key never grants more than its creator holds (403 `POLICY_DENIED`); unknown scope → 400; `expires_at` in the past or `expires_in_days < 0` → 400; counts against `max_keys`. Expired keys → 401 `UNAUTHORIZED` ("expired").
- `GET /keys` → keys of the caller's scope; `DELETE /keys/:id` (developers: only keys they created).

Boxes:
- `GET /boxes?region=&location=` (with the existing `status`, `agent`, `provider`, `lifecycle`, `all`): `region` matches `location.region`, `location` matches `location.site` (case-insensitive).
- `GET /boxes/locations` → `{items: [BoxLocation + {running, sleeping, total, cost_today_usd}] (per site, host omitted, sorted by total desc), regions: [{region, running, sleeping, total, cost_today_usd}], total: {region: "all", running, sleeping, total, cost_today_usd}}` (active boxes; terminated boxes only contribute cost; cost = UTC day).

Platform admin:
- `GET /admin/workspaces` → `{items: [Workspace + {plan, members, boxes, spent_month_usd}]}`.
- `PATCH /admin/workspaces/:id` `{name?, plan?, quota_overrides?, status?}` → `CurrentWorkspace` (unknown id → 404).

### Error semantics
- Records of another workspace → **404 `NOT_FOUND`**, never 403 (boxes, agents, keys, secrets, templates, approvals, invites, switching to a foreign workspace).
- Session whose role lacks a permission → **403 `POLICY_DENIED`** ("your role … does not allow …"); a user with no workspace → 403 with hint `POST /v1/workspaces`.
- Workspace / agent key missing a scope → **401 `UNAUTHORIZED`** ("key lacks scope …"); missing, invalid or expired key → 401. `/admin/*` for non-platform callers → 401.
- Plan limits → **403 `QUOTA_EXCEEDED`** with `details` (above).

### Known gaps
- `max_boxes_per_minute` is counted in core's memory (reset on restart, per process).
- Plan egress is enforced when a box is created and on `PUT /boxes/:id/egress`; changing a plan does not re-apply it to running boxes.
- Agents and boxes cannot be moved between workspaces.
- Plan prices / billing: see v2.1 below (`GET /plans` now carries `price_usd_month`, `included_credit_usd`).

### SDKs
Python (`boxmes`): `me`, `switch_workspace`, `list_workspaces`, `create_workspace`, `get_workspace`, `rename_workspace`, `workspace_usage`, `workspace_audit`, `plans`, `list_members`, `update_member_role`, `remove_member`, `create_invite`, `list_invites`, `revoke_invite`, `get_invite`, `accept_invite`, `create_key(agent_id=None, name, scopes, expires_in_days=, expires_at=)`, `list_keys`, `revoke_key`, `list_boxes(region=, location=, workspace=)`, `box_locations`, `admin_workspaces`, `admin_update_workspace`; `BoxmesError.details`. TypeScript (`@boxmes/sdk`): same in camelCase; `createKey(agentId, name, scopes, {expires_in_days, expires_at, workspace_id})`; `BoxmesError.details`.

## v2.1 additions (2026-12-02) — billing: prepaid credit wallet, Polar, PAYMENT_REQUIRED, top-up tier, workspace rate limit (M15/M16, core)

Off by default: with `BOXMES_BILLING=off` (or unset) nothing below changes behaviour — no wallet, no metering, no `PAYMENT_REQUIRED`, the webhook route answers 404, and `GET /billing` returns `{enabled: false, …}`. Workspaces on the `unlimited` plan (`ws_default`, the operator's own) are never billed. Contract tests: `core/internal/e2e/v210_billing_test.go`.

### Model
- **1 credit = $0.01.** Each billable workspace has one wallet, created on first use with a one-time free grant (`BOXMES_BILLING_FREE_CREDIT_USD`, default $5; optional expiry `BOXMES_BILLING_FREE_CREDIT_DAYS`).
- **Sale price.** Every ledger row carries `price_usd` (sale) next to `amount_usd` (cost): pool boxes `cpu × $0.006 + ram_GB × $0.003` per hour (`BOXMES_PRICE_VCPU_HOUR`, `BOXMES_PRICE_GB_HOUR`); burst VPS and sandbox boxes `cost × 1.15` (`BOXMES_PRICE_MARKUP`). Sleeping pool boxes write no ledger row (storage is not billed yet).
- **Metering.** After every ledger tick (`BOXMES_LEDGER_INTERVAL`, 1 min) the new rows of each workspace are priced and debited once (a per-wallet cursor moves in the same DB transaction; fractions of a credit carry over). Free credit (grants) is spent first, soonest expiry first; expired grants are written off (`expire` row).
- **Low balance.** Below `low_balance_threshold_credits` (the wallet's own threshold, else `BOXMES_BILLING_LOW_PCT` = 20 % of the last top-up or grant): event `billing.low_balance`, a mail to the workspace owner, and the operator notify kind `billing` (listed in `GET /notify` `events_available` only while billing is on). Once per crossing.
- **Empty wallet (balance ≤ 0).** Event `billing.payment_required` + mail; `session` boxes sleep, `task` boxes snapshot then sleep, `service` boxes get an approval of type `billing_grace` and sleep when `BOXMES_BILLING_GRACE` (24 h) has passed since the wallet emptied (approving it sleeps the box at once while the wallet is still empty). Box create / fork / clone / restore and wake answer **402 `PAYMENT_REQUIRED`**. A credit lifts it immediately: event `billing.restored`, open `billing_grace` approvals become `expired`.
- **Auto top-up.** When enabled and the balance is below its threshold, core charges the saved payment method (`Polar`: draft order + finalize, needs a first checkout and the organization feature `off_session_charges_enabled`); one attempt per hour, errors in `auto_topup.last_error`. The credit arrives through the `order.paid` webhook.
- **Top-up tier.** Lifetime top-up (paid top-ups minus refunds) ≥ `BOXMES_BILLING_UNLOCK_USD` ($10) sets `public_url: true` and `egress: open` on top of the plan (before `quota_overrides`), so a Free workspace gets public URLs after its first $10. Refunds can re-lock it.
- SSE: `billing.balance` `{workspace_id, balance_credits, balance_usd}` after each tick.

### Objects
- `BillingView`: `{enabled, billable, provider?, provider_ready, provider_note?, workspace_id, plan, balance_credits, balance_usd, free_credit_credits, next_grant_expiry?, lifetime_topup_usd, low_balance_threshold_credits, low_balance, payment_required, empty_since?, service_grace_until?, burn_usd_per_day (usage of the last 24 h), runway_days?, metered_through?, auto_topup: {enabled, threshold_usd, amount_usd, threshold_credits, amount_credits, pending_since?, last_error?}, tier: {unlock_at_usd, topped_up_usd, unlocked, public_url, egress}, packs: [{id, usd, credits}], plans: [{plan, usd_month, included_credit_usd, included_credits}], prices: {vcpu_hour_usd, gb_ram_hour_usd, markup}}`.
- `CreditTx`: `{id, workspace_id, ts, type: topup|usage|grant|refund|adjust|expire, amount_credits (signed), balance_after, remaining_credits? (grants), expires_at?, ref? (provider order id / grant id), note?, actor?}`.
- `Invoice`: `{id, workspace_id, provider, provider_ref (order id), number?, description?, amount_cents (incl. tax), currency, status: paid|refunded|partially_refunded|…, url?, created_at}` — the provider (merchant of record) issues it; `url` is fetched lazily and cached.
- `CheckoutView`: `{provider, checkout_id, url, status: open|succeeded, expires_at?, kind: pack|plan, pack?, plan?, credits, amount_usd, billing?}` (`billing` = wallet after the credit, fake provider only).
- `LedgerEntry` gains `price_usd`. `GET /plans` items gain `price_usd_month`, `included_credit_usd` (pro $20 + $20 credit, team $99 + $100 credit).

### Endpoints
Reads need `view` (viewer included); writes need the new permission **`billing:write`** (roles owner, admin, billing; workspace key scope `billing:write`). Admin now also holds `billing:read`. Platform callers act on `?workspace=`.
- `GET /billing` → `BillingView`.
- `POST /billing/checkout` `{pack: "5"|"20"|"50"|"100"|"500"} | {plan: "pro"|"team"}, success_url?, return_url?` → 201 `CheckoutView`. Redirect the user to `url`; the credit arrives with the provider's `order.paid` webhook (1 credit per US cent of `net_amount`, i.e. after discounts and before tax; subscription orders: the plan's included credit). Both or neither field / unknown pack → 400; billing off, provider not configured or unlimited plan → 400 `INVALID`; provider error → 503 `PROVIDER_FAILED`.
- `PUT /billing/auto-topup` `{enabled, threshold_usd, amount_usd (≥ 5, ≤ 1000 when enabled), low_balance_usd?}` → `BillingView`.
- `GET /billing/transactions?type=&from=&to=&limit=` → `{items: [CreditTx]}` newest first (limit default 100, max 1000).
- `GET /billing/invoices` → `{items: [Invoice]}`.
- `POST /billing/portal` `{return_url?}` → `{url, expires_at}` (provider customer portal: payment methods, receipts, subscription). 404 until the workspace paid once.
- `POST /billing/webhooks/polar` — **no auth**. Standard Webhooks headers `webhook-id`, `webhook-timestamp`, `webhook-signature` verified with `BOXMES_POLAR_WEBHOOK_SECRET` (±5 min; new `whsec_` base64 key and Polar's pre-2026-09-08 raw-string key both accepted) → bad signature **403**. De-duplicated by `webhook-id`: a replay answers `{ok: true, duplicate: true}` and changes nothing; credits are also idempotent per order. Handled: `order.paid` (credit, invoice, provider customer), `order.refunded` / `order.updated` (refund of the `refunded_amount` delta, invoice status), `subscription.active|created|uncanceled` (plan from metadata), `subscription.revoked` (back to the default plan); everything else `{ok: true, status: "ignored"}`. A processing error answers 500 so the provider retries. 404 while billing is off.
- Platform admin: `POST /admin/workspaces/:id/credits` `{amount_usd, reason, type?: grant|adjust|topup, expires_in_days?, idempotency_key?}` (or header `Idempotency-Key`) → 201 `CreditTx`. `amount_usd > 0` defaults to `grant`, `< 0` to `adjust`; `topup` records an offline payment and counts toward the tier.

### Boxes
- `POST /boxes` accepts `public: true` (ports public, no URL token). It now reaches the quota check (v2.0 gap closed): without `public_url` in the effective quota → 403 `QUOTA_EXCEEDED` `details.quota = "public_url"`.

### Rate limit (M16)
- Callers in a workspace on a metered plan (free, pro, team) share **one token bucket per workspace × endpoint group**, whatever key or session they use: groups `read` (GET), `write`, `boxes:create` (POST /boxes, fork, clone, restore), `exec` (exec, files, grep, jobs, logs), `billing`, `agent` (/mcp, /a2a). Limit = `rate_limit_per_minute` of `PUT /admin/quotas` (600). Over the limit: **429 `RATE_LIMITED`** with `Retry-After`, `retry_after_s` and `details {group, limit_per_minute, workspace_id}`.
- The `unlimited` plan keeps the pre-v2.1 bucket per agent / key / user; platform callers are not limited. Buckets live in memory (reset on restart; per core process).

### Errors
- **`PAYMENT_REQUIRED`** (HTTP 402): `{"error": {"code": "PAYMENT_REQUIRED", "message": "workspace credit balance is $-0.01; top up to continue", "hint", "details": {"balance_credits", "balance_usd", "billing_url": "<BOXMES_DASHBOARD_URL>/settings/billing", "packs"}, "next": ["GET /v1/billing", "POST /v1/billing/checkout"]}}`. Listed in `GET /errors`.

### Environment (core)
`BOXMES_BILLING` (off | on), `BOXMES_BILLING_PROVIDER` (polar | fake | paddle — paddle is a stub that refuses with "not implemented"), `BOXMES_BILLING_FREE_CREDIT_USD` (5), `BOXMES_BILLING_FREE_CREDIT_DAYS` (0 = never), `BOXMES_BILLING_GRACE` (24h), `BOXMES_BILLING_LOW_PCT` (20), `BOXMES_BILLING_UNLOCK_USD` (10), `BOXMES_PRICE_VCPU_HOUR` (0.006), `BOXMES_PRICE_GB_HOUR` (0.003), `BOXMES_PRICE_MARKUP` (1.15), `BOXMES_POLAR_ACCESS_TOKEN`, `BOXMES_POLAR_WEBHOOK_SECRET`, `BOXMES_POLAR_SERVER` (sandbox | production), `BOXMES_POLAR_API_VERSION` (2026-10), `BOXMES_POLAR_PRODUCT_TOPUP` (pay-what-you-want one-time product used for any amount), `BOXMES_POLAR_PRODUCT_PACK_{5,20,50,100,500}` (optional fixed-price products), `BOXMES_POLAR_PRODUCT_{PRO,TEAM}` (monthly subscription products).

### Known gaps (v2.1 core)
- No call has been made to Polar with a real token: checkout, portal, off-session charge, invoice URL and webhook payloads follow the 2026-10 docs; the webhook path is exercised only with locally signed Polar-shaped deliveries.
- Paddle is a stub; Stripe is not started.
- Storage (snapshots / volumes) and egress are not priced; sleeping pool boxes cost nothing.
- Rate-limit buckets and `max_boxes_per_minute` are in memory (per process, reset on restart).
- Subscriptions: plan changes follow `subscription.*` webhooks; there is no proration or plan downgrade on `past_due`.
- ~~Web and SDK~~ done 2026-12-02 (see "Web and SDKs (v2.1)" below).
- Fixed 2026-12-02: `POST /keys` refused the scope `billing:write` (`unknown scope`) although the permission existed; workspace keys now accept it.

### Web and SDKs (v2.1)
- Web: Settings › Billing at `/settings/billing` (the old plan tab is `/settings?tab=plan`), balance chip in the top bar updated by SSE `billing.balance`, a global dialog for 402 `PAYMENT_REQUIRED` and a toast for 429 `RATE_LIMITED` (seconds from `retry_after_s`, else `Retry-After`), `public` switch on box create (locked with the reason), `billing_grace` approvals, notify kind `billing`, key scope `billing:write`, platform-admin credit grant (Admin › Workspaces). `BOXMES_MOCK=1` simulates all of it (`BOXMES_MOCK_BILLING=off` = billing off).
- Python (`boxmes`): `billing()`, `checkout(pack=|plan=, success_url=, return_url=)`, `set_auto_topup(enabled, threshold_usd=, amount_usd=, low_balance_usd=)`, `transactions(type=, from_=, to=, limit=)`, `invoices()`, `portal(return_url)`, `grant_credits(ws, amount_usd, reason, type=, expires_in_days=, idempotency_key=)` (alias `admin_grant_credits`), `create_box(..., public=True)`; errors `PaymentRequired` (402, never retried; `.balance_usd`, `.billing_url`) and `RateLimited` (429; `.retry_after`; retried up to `max_retries`), both subclasses of `BoxmesError`.
- TypeScript (`@boxmes/sdk`): same in camelCase — `billing()`, `checkout({pack}|{plan}, urls)`, `setAutoTopup()`, `transactions()`, `invoices()`, `portal()`, `grantCredits()` / `adminGrantCredits()`, `CreateBoxInput.public`, `KeyScope` `billing:write`; `PaymentRequired` (`balanceUsd`, `billingUrl`), `RateLimited` (`retryAfter`, also from the `Retry-After` header).

## v2.2 additions (2026-11-27) — infra: provider accounts (M29 phase A)

A provider (adapter: `hetzner`, `vultr`, `e2b`, …) now has one or more **accounts**: each is one API credential of one real account / project / team at that provider. Hosts remember the account that created them and every later call (status, destroy, preview URL/headers, native fork, shim re-attach) uses **that** account's key, whatever the provider's default is by then. Design: `docs/boxmes-infra-accounts-spec.md` (decisions locked 2026-11-27). Contract tests: `core/internal/e2e/v220_accounts_test.go`.

All routes below are **platform admin only** (`/v1/admin/*`: admin key or `platform_admin` session; others → 401). Keys are write-only: no response, event or log carries a credential — only `key_fingerprint` (sha256 prefix + `…` + last 4 characters; keys shorter than 12 characters show no tail).

### Compatibility
- `PUT /providers/{id}/token` still works: it writes the provider's **default account** `pa_<provider>_default` (`is_default: true`, `credential_ref: "provider:<id>"`). Empty token disables it.
- Existing tokens become that default account at startup; live hosts get `account_id = pa_<provider>_default`; this month's ledger rows are stamped once.
- Env: unlabeled variables (`HETZNER_TOKEN`, `E2B_API_KEY`, …) feed the default account as before, except that a token set from the dashboard is no longer overridden (the env key becomes its own account `pa_<provider>_env`). **Labeled** keys `<VAR>__<LABEL>` (two underscores, label `[A-Za-z0-9_-]{1,32}`) each become an account `pa_<provider>_env_<label>`, e.g. `HETZNER_TOKEN__EU2`, `E2B_API_KEY__BACKUP`; multi-part credentials use the same label on every part (`CONTABO_CLIENT_ID__B`, …), a missing optional part falls back to the unlabeled variable. Env accounts can be enabled / disabled / drained / patched but not rotated (400); an env account whose variable disappeared is disabled.
- `GET /providers` rows add `accounts_summary: {total, active, degraded}`. `Host` adds `account_id`, `contract_ends_at?`. Ledger rows add `account_id`.
- New error class `payment` (HTTP 402, "insufficient balance", "payment required", "out of credit", …) in `provhealth` (`GET /providers/health` `error_classes`, `ValidateResult.error_class`).
- Notify events add `infra_alert` (critical infra alerts → Telegram at once) and `infra_digest` (daily email of open infra alerts at `daily_report_hour`); both are in the defaults of new installs — existing installs add them with `PUT /notify`.

### Objects
`ProviderAccount` (= `AccountView`; money in the account `currency`, `*_usd` are USD conversions):
```
{ id, provider, label, external_id?, owner_workspace_id?, tags: [string], owner?, notes?, console_url?, is_default,
  credential_ref: "provider:<id>" | "account" | "env:<VAR>__<LABEL>", credential_source: "api" | "env",
  key_fingerprint?, billing_key_fingerprint?, scopes: [string],
  token_expires_at?, refresh_expires_at?, rotated_at?, rotate_every_days?,
  enabled, priority (1 = first), weight (>=1), regions: [string] (empty = all), pool?, drain, auto_drained,
  status: active | cooling | rate_limited | quota_full | low_balance | out_of_credit | auth_failed | token_expiring | disabled | draining | archived,
  status_reason?, status_since?, cooldown_until?, error_streak, last_error_class?, last_error?, last_ok_at?, last_check_at?,
  billing_model?: prepaid | postpaid | contract | free_tier, currency: "USD" | "EUR" | …, fx_rate_usd? (USD per unit; 0 = default),
  balance?, balance_source?: manual | api | estimated, balance_at?, credit_total?, credit_remaining?, credit_expires_at?,
  pending_charges?, month_to_date?, spend_cap_day (0 = none), spend_cap_month, min_balance, low_balance_warn,
  billing_cycle?: monthly | hourly-prepaid | contract, invoice_day?, next_invoice_at?, trial_ends_at?, contract_ends_at?,
  limits: { <name>: {limit, used, source: manual | learned | api, at?} }   // servers, concurrent_sandboxes, vcpu, ram_gb, …
  thresholds: {runway_warn_days?, runway_critical_days?, limit_warn_pct?, limit_critical_pct?, expiry_warn_days?, expiry_critical_days?},
  created_at, created_by?, updated_at, updated_by?,
  stats: { hosts_live, boxes_live, vcpu_live, spend_today, spend_month, spend_today_usd, spend_month_usd, burn_per_hour_usd,
           balance_effective?, balance_effective_usd?, runway_hours?, runway_days?, forecast_month_end,
           eligible, ineligible?: "<why the scheduler skips it now>", breaker: closed | open | half_open, has_credential },
  warnings?: [string] }   // writes only: same external_id / key as another account ("not a real backup")
```
- `balance_effective` = `balance` − ledger spend of the account since `balance_at` (converted to the account currency). `burn_per_hour_usd` = max(ledger of the last 24 h / 24, Σ `price_hour` of live hosts on the account). `runway_hours` = (`balance_effective_usd` − `min_balance` in USD) / burn (absent when there is no balance or no burn). `forecast_month_end` = month spend + burn × hours left in the UTC month. "today" / "month" are UTC.
- FX defaults: USD 1, EUR 1.08, GBP 1.27; override per account (`fx_rate_usd`) or per instance (`BOXMES_FX_RATES="EUR=1.08,GBP=1.27"`).

`InfraAlert`: `{id: "<type>|<subject>" (dedupe key), type, level: info | warn | critical, status: open | acked | closed, provider?, account_id?, host_id?, message (English), data: {args: [...]}, count, opened_at, updated_at, closed_at?, acked_at?, acked_by?, notified_at?, notified_level?}`. Types: `low_balance`, `out_of_credit`, `auth_failed`, `token_expiring`, `credit_expiring`, `trial_ending`, `contract_ending`, `rotation_due`, `limit_near`, `spend_cap_near`, `failover`, `single_account`, `orphan_host`, `balance_stale`. Clients localize from `type` + `data.args` (catalog keys `infra.alert.<type>`).

`StrategyView`: `{provider, strategy ("" = default), effective_strategy, sticky_minutes, failover_across_accounts, strategies: [string]}`.

`AdminProviderRow`: `{id, name, tier, group: vps | sandbox, connected, implemented, health (provider breaker status), strategy, accounts_total, accounts_healthy (eligible now), accounts_degraded, hosts_live, boxes_live, balance_usd?, balance_by_currency?: {EUR: …}, spend_today_usd, spend_month_usd, forecast_month_usd, runway_days? (eligible accounts together), max_limit_pct, open_alerts}`.

`AccountTestResult`: `{ok, error?, error_class?, latency_ms, key_fingerprint?, duplicates?: [account id], account?: AccountView}`.

### Endpoints (`/v1/admin`)
- `GET /providers` → `{summary: {balance_usd, balance_by_currency, spend_today_usd, spend_month_usd, forecast_month_usd, shortest_runway?: {provider, account_id, label, days}, accounts_healthy, accounts_degraded, accounts_broken, open_alerts}, items: [AdminProviderRow]}` (every provider except `local`).
- `GET /providers/{p}` → `AdminProviderRow + {prefs: ProviderPrefs, strategy_config: StrategyView, accounts: [AccountView], alerts: [InfraAlert], capabilities?}`.
- `GET /providers/{p}/strategy` → `StrategyView`. `PUT /providers/{p}/strategy` `{strategy, sticky_minutes (0..1440), failover_across_accounts?}` → `StrategyView`; unknown strategy → 400. Default: `priority` for VPS providers, `drain_first` for sandbox providers.
- `GET /providers/{p}/accounts?archived=1` → `{items: [AccountView]}` sorted by priority.
- `POST /providers/{p}/accounts/validate` `{token, external_id?}` → `AccountTestResult` (nothing stored).
- `POST /providers/{p}/accounts` `AccountInput` (`label` and `token` required; `skip_validate` stores without calling the provider) → 201 `AccountView`. A rejected key → 400 `INVALID`. Without `priority` the account goes after the existing ones.
- `GET /providers/{p}/accounts/{a}` → `AccountView`.
- `PATCH /providers/{p}/accounts/{a}` `AccountInput` (merge-patch) → `AccountView`. `AccountInput` fields: `label, billing_token ("" removes), external_id, tags, owner, notes, console_url, scopes, enabled, priority (1..99), weight (1..1000), regions, pool, drain, billing_model, currency, fx_rate_usd, balance (manual: sets balance_source=manual, balance_at=now; clears out_of_credit when above min_balance), clear_balance, credit_total, credit_remaining, pending_charges, month_to_date, spend_cap_day, spend_cap_month, min_balance, low_balance_warn, billing_cycle, invoice_day (0..31), rotate_every_days, token_expires_at, refresh_expires_at, credit_expires_at, trial_ends_at, contract_ends_at, next_invoice_at (RFC 3339 or YYYY-MM-DD; "" clears), limits: {name: value} (0 removes), thresholds`. `token` in a PATCH → 400 (use rotate). An archived account only accepts `{enabled: true}` (restores it).
- `POST /providers/{p}/accounts/{a}/rotate` `{token, external_id?, skip_validate?}` → `AccountView`. When the account has an `external_id`, the body must carry the same one (a key of another provider account would orphan the hosts) → else 400. Swaps the key atomically, sets `rotated_at`, clears `auth_failed`; for the default account it writes the provider token. `warnings` when `external_id` is unknown.
- `POST /providers/{p}/accounts/{a}/test` → `AccountTestResult` (probes the stored key; updates status and the account breaker).
- `POST /providers/{p}/accounts/{a}/enable | disable | drain | undrain | reset` → `AccountView` (`reset`: breaker, cooldown, `auth_failed` / `out_of_credit` / `quota_full` and learned limits).
- `DELETE /providers/{p}/accounts/{a}?force=1&reason=…&purge=1` → 204. Archives (no new hosts; the key is kept so its hosts can still be deleted). Live hosts → 400 unless `force=1` with a `reason`. `purge=1` hard-deletes an account no host references (else 400).
- `GET /providers/{p}/accounts/{a}/timeline?limit=` → `{items: [Event]}` (`provider_account.*` events of the account, newest first).
- `GET /infra/alerts?status=` (`""` = open + acked, `open`, `acked`, `closed`, `all`) → `{items: [InfraAlert]}` (critical first). `POST /infra/alerts/{id}/ack` (`id` URL-encoded) → `InfraAlert`.

### Scheduling, failover, automation
- Eligibility (in order): enabled, not archived / `auth_failed` / `out_of_credit`, not draining, has a key, cooldown passed, account breaker closed, region allowed, `servers` / `concurrent_sandboxes` limit not reached, `balance_effective − 24 h of the new host ≥ min_balance`, runway ≥ critical threshold, daily / monthly spend cap not exceeded (postpaid: month-end forecast too). Ineligible accounts are listed in the error `<p>: no eligible account (…)` (`PROVIDER_FAILED`) and the scheduler moves on to the next offer / provider.
- Ranking: `priority` (lowest priority, then fewer hosts), `weighted` (random by weight), `round_robin`, `least_used` (lowest used/limit), `drain_first` (credit expiring first, then the smallest remaining credit/balance); `sticky_minutes` > 0 reuses the account a workspace used last.
- Failover per create (max 3 accounts / 6 attempts): `auth` → `auth_failed` + next account; `payment` → `out_of_credit` + next; `quota` → learned limit, `quota_full` for 1 h + next; `rate_limit` → cooldown from `retry-after` (10 s..15 min) + next; `server`/`timeout`/`network` → account breaker + next; `capacity` → provider×region blocked for 10 min, no account failover; `invalid` → stop. Each switch emits `provider_account.failover {from, to, class, request}`.
- Two-level breaker: with several accounts, account-level errors (auth, payment, quota, rate limit) only feed the account breaker; provider-level errors feed both.
- Runway < critical (default 2 days) → the account is drained automatically (`auto_drained: true`, event `provider_account.drained`); running hosts are **never** deleted; the drain lifts itself when runway recovers. `BOXMES_ACCOUNT_AUTODRAIN=0` disables it.
- Thresholds (owner decision 2026-11-27, overridable per account): runway 7 / 2 days, limits and spend caps 80 % / 95 %, token / credit / contract expiry 14 / 3 days (trial 7 / 1). One open alert per key; only the highest level crossed; critical alerts go to Telegram at once and repeat at most once per 24 h while not acknowledged (or when they escalate); alerts close themselves when the condition clears; `failover` notices close 15 min after the last failover.
- Destroy failing because the account key is missing / rejected → critical `orphan_host` alert + `provider_account.orphan_host` event (with `console_url`).
- Audit events (`Event.data` always has `provider`, `account_id`, never a key): `provider_account.created`, `updated` (`fields`), `enabled`, `disabled`, `drained`, `undrained`, `archived`, `deleted`, `reset`, `key_rotated` (`old_fingerprint`, `key_fingerprint`), `validated`, `check_failed`, `status_changed` (`from`, `to`, `reason`), `failover`, `balance_updated` (`old`, `new`, `source`), `limit_learned`, `alert_opened`, `alert_closed`, `alert_acked`, `orphan_host`; `provider.strategy_updated`.

### Known gaps (phase A)
- ~~No balance reading from provider APIs~~ — v2.3 reads Runpod balances (see "v2.3 additions"); other providers stay manual / learned.
- ~~`provider_account_snapshots` not written~~ — v2.3 writes one row per poll and serves the history routes.
- Credentials of non-default accounts are sealed in their `provider_accounts` row with the master key (not in the `secrets` table); the default account still uses the provider's `token_enc`.
- The old provider health snapshot is not copied to the default account's breaker (it starts closed).
- Sticky picks, round-robin cursors and the capacity blocklist live in memory.
- ~~Billing read-only keys stored but not used~~ — v2.3 uses `billing_token` for balance reads when set.
- Owner-workspace (BYOC) accounts are phase C.

### v2.2 M29-S — sandbox accounts with several API keys (2026-11-27)

Sandbox providers (E2B, Novita, Daytona, Prized, boxd.sh, Render, YAML adapters) add account-scoped templates, live concurrency / create-rate slots and wallet groups on top of the accounts above. Design: `docs/boxmes-infra-accounts-spec.md` §13. Contract tests: `core/internal/e2e/v221_sandbox_accounts_test.go`, `core/internal/sandbox/templates_test.go`.

`ProviderAccount` adds:
```
templates: [string]            // templates / snapshots known to exist in this account (manual or synced)
templates_missing: [string]    // learned: create answered "template not found" with this key
templates_synced_at?, billing_group?, limit_group?, credit_at?
limits: { concurrent_sandboxes, create_per_sec, create_per_min, … }
stats (sandbox providers): { sandboxes_running, group_running, in_flight, creates_last_sec, creates_last_min }
```
`AccountInput` adds `templates` (replaces the list), `clear_templates_missing`, `billing_group`, `limit_group` (≤ 64 characters, no spaces, `|` or `/`; `""` clears). Setting `credit_remaining` sets `credit_at = now`; without `balance`, `balance_effective` = `credit_remaining` − ledger since `credit_at` (min_balance / runway rules apply).

Endpoints (`/v1/admin`, platform admin only):
- `GET /providers/{p}/sandbox` → `SandboxAccountsView {provider, strategy, templates: [string], accounts: [SandboxAccountRow]}`; row: `{id, label, status, eligible, ineligible?, limit_group?, billing_group?, running, group_running, in_flight, concurrent_limit?, concurrent_source?, concurrency_pct?, create_per_sec?, create_per_min?, creates_last_sec, creates_last_min, cooldown_until?, templates: {<template>: available | missing | not_listed | unknown}, templates_synced_at?, scopes, scope_problems?, balance_effective?, credit_expires_at?}`. Non-sandbox provider → 400.
- `POST /providers/{p}/accounts/{a}/templates/sync` → `TemplateSyncResult {templates, added, removed, account: AccountView}` (E2B / Novita `GET /templates`, Daytona `GET /snapshots` in state active/ready, with the account's own key; clears `templates_missing` entries the provider now lists). Driver without a template API → 400.

Behaviour:
- Template availability: available = in `templates` ∪ the credential's `templates` field (E2B / Novita `id=CPUxMB`) ∪ global templates (the adapter's built-in sizes, namespaced public `team-slug/name`), minus `templates_missing`. Accounts that do not list the template are skipped (`not_listed`); unknown ones are tried; a "template not found" answer (404/400/422 naming a template / snapshot) is learned (`provider_account.template_missing {template}`) and the create moves to the next account (no breaker, no account error). No account → `PROVIDER_FAILED "<p>: template <t> is not available in any account (…)"`; a box that fails this way keeps it in its error (`NO_CAPACITY "…; last provider error: …"`). The catalog unions the templates of every enabled account. The adapter never swaps a template the key does not list for another one.
- Slots per account, or per `limit_group`: running = live sandboxes of the group whose boxes are not all sleeping (paused sandboxes do not count), plus creates / forks / resumes in flight; refused when `running + in_flight + 1 > min(concurrent_sandboxes)`. `create_per_sec` / `create_per_min`: starts in the window; the last candidate account queues up to 6 s, otherwise next account; all full → `PROVIDER_FAILED "<p>: every account is full (…)"` with `retry_after_s`.
- 429 whose body says the concurrency limit is full (E2B "maximum number of concurrent …", Daytona `LIMIT_EXCEEDED`, Novita concurrent instances) → class `quota` (message `"<p> concurrency limit reached (429): …"`): learned `concurrent_sandboxes`, `quota_full` for 2 min (sandbox providers), next account. Other 429 → `rate_limit` with `retry_after_s` from the provider's `Retry-After` header (seconds or HTTP date) → account cooldown.
- Lifecycle stays on the box's account. Wake of a sleeping sandbox box reserves a slot on its own account; full → `PROVIDER_FAILED "<p> account <label> cannot resume this box: …"`. Clone: native fork only when the source account is eligible and has a slot; otherwise snapshot → new sandbox on an eligible account, `placement_reason` contains `native fork skipped: …`.
- Key rotation (`/rotate`, env change, `PUT /providers/{id}/token`) updates the live T3 shims of the account at once.
- `billing_group`: a `payment` error on one account sets every account of the group `out_of_credit` (`status_reason "billing group <g>: <label> is out of credit"`); a PATCH that lifts `out_of_credit` on one member (balance / credit_remaining above min_balance) lifts the group.
- Scopes (Daytona): when an account records `scopes`, a key without `write:sandboxes` is not picked; missing `delete:sandboxes` and same `external_id` without `limit_group` are returned in `warnings` on create / patch.
- Known gaps: slots are in memory of one core and only count sandboxes Boxmes created; no usage / limit / scope reading from provider APIs yet; no per-account template build; Daytona snapshots are not selected per box yet (the size picks a shared snapshot since v2.3 run path). `GET /providers/{id}/servers` lists every account since v2.3 (see "v2.3 run path").

### SDKs (v2.2)
Python (`boxmes`): `admin_providers`, `admin_provider`, `list_provider_accounts(provider, archived=)`, `get_provider_account`, `validate_provider_account(provider, token, external_id=)`, `create_provider_account(provider, label, token, **fields)`, `update_provider_account(provider, account_id, **fields)`, `rotate_provider_account(provider, account_id, token, external_id=)`, `test_provider_account`, `set_provider_account_state(provider, account_id, action)`, `delete_provider_account(provider, account_id, force=, reason=, purge=)`, `provider_strategy`, `set_provider_strategy(provider, strategy, sticky_minutes=, failover_across_accounts=)`, `infra_alerts(status)`, `ack_infra_alert(alert_id)`. TypeScript (`@boxmes/sdk`): same in camelCase with types `ProviderAccount`, `ProviderAccountInput`, `AccountStats`, `AccountTestResult`, `ProviderStrategy`, `InfraAlert`, `AdminProviderRow`, `InfraSummary`.
M29-S: Python `provider_sandbox_accounts(provider)` (`GET /providers/{p}/sandbox`), `sync_account_templates(provider, account_id)` (`POST /providers/{p}/accounts/{a}/templates/sync`); TypeScript `providerSandboxAccounts`, `syncAccountTemplates` with types `SandboxAccountsView`, `SandboxAccountRow`, `TemplateAvailability`, `TemplateSyncResult` (`ProviderAccount` / `ProviderAccountInput` gain `templates`, `templates_missing`, `limit_group`, `billing_group`, `clear_templates_missing`).

## v2.3 additions (2026-11-28) — infra: real balance reading + balance history (M29 phase B)

First `BalanceReader` (spec §5 `AccountReader`, owner decision §12.8): **Runpod**. Contract tests: `core/internal/e2e/v230_balance_test.go`, `core/internal/provider/runpod_test.go`. All routes are platform-admin only (`/v1/admin`).

### Provider `runpod`
- New provider id `runpod` (`GET /providers` now lists 7 T1 rows; `implemented: false`): accounts, key validation and balance only — **no pod adapter**, the scheduler never places hosts there. Env: `RUNPOD_API_KEY` (and labeled `RUNPOD_API_KEY__<LABEL>`).
- Read: `POST https://api.runpod.io/graphql` with `Authorization: Bearer <key>` and `query { myself { id clientBalance currentSpendPerHr spendLimit } }` (fields from https://graphql-spec.runpod.io/: `clientBalance` Float, `currentSpendPerHr` Float, `spendLimit` Int). Mapping: `clientBalance` → `balance` (USD, prepaid credit), `currentSpendPerHr` → `spend_per_hour`, `spendLimit` → `limits.spend_per_hour {limit, used = currentSpendPerHr, source: "api"}` (read as USD/hour per docs.runpod.io billing: "default spend limit of $80 per hour"; **unverified against a live key**), `id` → compared with `external_id` when that is set (a key of another Runpod account → read error).
- GraphQL `errors` with an auth message, HTTP 401/403, or `myself: null` → `UNAUTHORIZED "Runpod rejected the token: …"` (class `auth`); other GraphQL errors without `clientBalance` → `PROVIDER_FAILED "Runpod GraphQL error: …"`; a partial answer that carries `clientBalance` is accepted. Runpod deprecates GraphQL in early 2027 and REST v2 has no balance endpoint yet (docs.runpod.io/api-reference-v2/migrate-from-v1).

### Polling, runway, alerts
- Every `BOXMES_ACCOUNT_POLL_BALANCE` (default `15m`, Go duration or minutes, minimum `1m`) the `provider_accounts` loop reads each non-archived account of a provider with a reader, with its **read-only billing key** (`billing_token`) when set, else its main key; at most 4 reads at once, 20 s timeout each. `POST …/accounts/{a}/test` also reads the balance now.
- A reading sets `balance`, `balance_source: "api"`, `balance_at`, `currency` (USD), `spend_per_hour`, `billing_model: "prepaid"` (when empty). `stats.burn_per_hour_usd` = max(ledger 24 h, live hosts' price, provider-reported `spend_per_hour`) — so runway follows real money even for pods Boxmes did not create. The existing runway alerts (`low_balance` warn < 7 days, critical < 2 days) and the automatic **drain under 2 days** apply; hosts are never deleted.
- **Fail-soft**: a failed read sets `balance_stale: true`, `balance_error`, `balance_error_at` and keeps the last good balance; it does **not** change `status`, the account breaker, eligibility or failover. Stale for more than 3 poll intervals → `info` alert `balance_read_failed` (args: provider, label, last good reading UTC, error; catalog key `infra.alert.balance_read_failed`), closed by the next good read. Events: `provider_account.balance_read_failed` (on the transition to stale), `provider_account.balance_updated {source: "api", old?, new, billing_key}` (first API reading and recovery). No event carries a key.
- A manual `PATCH balance` on a polled account is overwritten by the next reading.

### Objects
`ProviderAccount` adds `spend_per_hour?` (provider-reported, account currency / h), `balance_polled_at?` (last attempt), `balance_stale` (bool), `balance_error?`, `balance_error_at?`; `stats.balance_api` (the provider reports balances). `AccountTestResult` adds `balance_read?`, `balance_error?`. `GET /providers/{p}` `capabilities` gets `balance_api: true` and `balance_poll_s` for providers with a reader.

`BalancePoint` (one `provider_account_snapshots` row, written at each poll; accounts without a reader get one per interval from their manual / estimated balance and ledger spend when they have either): `{account_id, provider, ts, source: api | manual | estimated | none, currency, balance?, balance_effective?, balance_usd?, spend_per_hour?, spend_limit_per_hour?, burn_per_hour_usd, runway_days?, spend_today_usd, spend_month_usd, stale, error?}`. Rows older than `BOXMES_ACCOUNT_SNAPSHOT_DAYS` (default 90) are pruned once a day.

### Endpoints (`/v1/admin`)
- `GET /providers/{p}/accounts/{a}/balance/history?days=N` (default 7, max 90) → `BalanceHistory {provider, account_id, label, currency, days, interval_s, source, balance_api, stale, balance_error?, balance_at?, polled_at?, points: [BalancePoint] (oldest first), runway_trend_per_day? (least-squares slope of runway_days), spent? (sum of balance drops between non-stale points), top_ups? (sum of rises)}`. Unknown account → 404.
- `GET /providers/{p}/balance/history?days=N` → `ProviderBalanceHistory {provider, days, bucket_s (3600 ≤ 7 days, 10800 ≤ 30, else 21600), accounts: [{id, label, source, stale}], points: [{ts, balance_usd? (Σ last known effective balance ≥ 0, USD), burn_per_hour_usd, runway_days?, spend_today_usd, accounts, stale_accounts}], runway_trend_per_day?}`; each account counts with its last point carried forward; archived accounts are left out.

### SDKs (v2.3)
Python: `account_balance_history(provider, account_id, days=7)`, `provider_balance_history(provider, days=7)`. TypeScript: `accountBalanceHistory(provider, accountId, days?)`, `providerBalanceHistory(provider, days?)` with types `BalancePoint`, `BalanceHistory`, `ProviderBalancePoint`, `ProviderBalanceHistory` (`ProviderAccount` gains `spend_per_hour`, `balance_polled_at`, `balance_stale`, `balance_error`, `balance_error_at`; `AccountStats.balance_api`).

### Known gaps (v2.3)
- ~~Only Runpod has a reader~~ — 2026-12-03: Vultr (`GET /v2/account`: `balance` < 0 = credit, `pending_charges` → `pending_charges` + `month_to_date`) and DigitalOcean (`GET /v2/customers/my/balance`, scope `billing:read`: `month_to_date_usage` → `month_to_date`, `month_to_date_balance` > 0 → `pending_charges`, < 0 → credit; HTTP 403 → `UNAUTHORIZED` with a billing:read hint) read too. Both are **postpaid**: the first reading sets `billing_model: "postpaid"` when empty and leaves `balance` alone (0 credit is normal on a card account and must not block placement; a manual balance keeps `balance_source: "manual"`); with `billing_model: "prepaid"` the credit left becomes `balance`. Sign conventions from vendor docs/SDKs, unverified with live keys. Novita, Daytona and Linode remain candidates on manual balances. Hetzner, Contabo, netcup have no balance API.
- Runpod values are verified against the public schema and docs only, not a live key: `spendLimit` units, the exact error shape of a revoked key, and whether a "Restricted" key without GraphQL read gets a 401 or an `errors` entry.
- Last poll / last snapshot times of accounts without a reader live in memory (a restart may write one extra snapshot early). Runpod's `group` is `vps` (no GPU group yet). No month-end reconciliation against provider invoices yet (`cost_mismatch`).

## v2.3 run path (2026-11-29) — live provider test, M29-S gaps #1 #5 #7, env bootstrap

Contract tests: `core/internal/e2e/v230_live_run_test.go`, `core/internal/sandbox/livecheck/livecheck_test.go`, `core/internal/sandbox/templates_test.go` (`TestDaytonaLiveSpecPagination`), `core/internal/sandbox/native_test.go` (`TestDaytonaDriver`).

### Changed responses
- `GET /v1/providers/{id}/servers` (admin) — **shape changed** from `{items: [Server]}` to `ServerList {items: [Server], accounts: [{account_id, label, count, error?}]}` (`items` is still there, so list readers keep working). It now lists with the key of **every** enabled, non-archived account (4 in parallel, 45 s each), not just the primary key. `Server` adds `account_id`, `account_label`, `account_ids` (every account whose key lists the same `ref`; the row appears once), `host_id` (the Boxmes host whose `provider_ref` it is) and `untracked: true` when no live host references it (orphan candidate; sandboxes created outside Boxmes or left behind). An account whose list fails is reported in `accounts[].error` and the others still answer; only when every account fails is the call an error (the first provider error). A provider with a legacy token and no accounts lists with that token (account `pa_<p>_default`).
- `AccountLimit` (in `ProviderAccount.limits`) adds `expires_at?`: set on limits learned from a provider answer (`source: "learned"`, 429 concurrency / quota) to learn time + `BOXMES_ACCOUNT_LEARNED_LIMIT_TTL` (Go duration, default `24h`; `0` / `off` = keep until `reset`). An expired learned limit is ignored by eligibility and group-limit checks at once and removed by the minute accounts tick; learned limits stored before v2.3 (no `expires_at`) expire TTL after `at`. `manual` and `api` limits never expire.

### Behaviour
- A HTTP 429 the provider answers to a **live T3 shim** (exec, file put/get, snapshot pull/push, pause/resume) is fed back to the box's account like a create failure: rate limit → `status: rate_limited`, `cooldown_until` = now + `Retry-After` (clamped 10 s – 15 min); concurrency full → learned `concurrent_sandboxes` + `quota_full` 2 min. New boxes fail over to the next account; the box itself keeps its account (no migration) and works again once the provider lets it. At most one signal per account every 5 s; non-429 errors are not fed back.
- Daytona create sends **no** `cpu` / `memory` / `disk` (the API refuses them next to a snapshot: 400 "Cannot specify Sandbox resources when using a snapshot"); the size picks a shared snapshot: `daytona-small` (1 vCPU / 1 GiB / 3 GiB — sent as no snapshot, Daytona's default), `daytona-medium` (2 / 4 GiB / 8 GiB), `daytona-large` (4 / 8 GiB / 10 GiB); an explicit template wins. The Daytona catalog SKUs are these names (old `1x1`, `2x4`, … map to the nearest). `templates/sync` for Daytona walks every page of `GET /snapshots?page=&limit=200` and keeps state `active` (incl. Daytona's shared `general` snapshots); `List` follows `GET /sandbox` `nextCursor`. E2B / Novita `templates/sync` skips templates whose `buildStatus` is `error`.
- Vercel key validation lists with `GET /v2/sandboxes?project=<projectId>` (the list route's parameter is `project`).
- `runloop` is no longer in the default sandbox fallback chain (`api.runloop.ai` gone since the 2026-11-13 shutdown); it stays listable and usable via `BOXMES_PROVIDER_CHAIN`.

### Events
`provider_account.shim_throttled {provider, account_id, class}` (a live shim got a 429), `provider_account.limit_expired {provider, account_id, limits: ["concurrent_sandboxes=20", …]}`. No event carries a key.

### Startup env (boxmes-core)
- `BOXMES_BOOTSTRAP_ADMIN_EMAIL`, `BOXMES_BOOTSTRAP_ADMIN_PASSWORD` (+ `BOXMES_BOOTSTRAP_ADMIN_NAME`): when the database has no user, create the first account exactly like the first `POST /v1/auth/signup` (platform admin, owner of `ws_default`, no invite needed); no-op afterwards.
- `BOXMES_TELEGRAM_BOT_TOKEN` (stored as the encrypted system secret, as `PUT /v1/notify telegram_bot_token`), `BOXMES_TELEGRAM_CHAT_ID`, `BOXMES_NOTIFY_EVENTS` (comma list of `GET /v1/notify` `events_available`; an unknown name is refused with a startup warning), `BOXMES_NOTIFY_INFRA=1` (adds `infra_alert` + `infra_digest` to installs created before v2.2; new installs already have every event on).

### `boxmes-core sandbox-check` (CLI, no HTTP route)
Live test of every configured sandbox account with its own key: env keys (same variables as startup, incl. `<VAR>__<LABEL>`) and dashboard accounts read-only from the database (needs the master key; never creates a DB or a key; the same key in both is tested once). Steps: `validate` → `usage` (List: running / paused count) → `templates` (the template to create must be listed or global) → `create` (smallest size, name `mgr-check-…`, labels `managed=1`, 10 min lifetime, wait running) → `exec` (`echo ok`) → `file` (write + read in the provider workdir) → `delete` (always, also after a failed step or Ctrl-C; `--keep` skips it). Dial-only providers (Render) end `PARTIAL` after the key check. Flags `--provider`, `--account` (id | `env:<VAR>` | label | fingerprint), `--keep`, `--dry-run` (no provider call), `--source env|db|all`, `--template`, `--env-file`, `--json`, `--parallel`, `--create-timeout`, `--include-disabled`; exit 1 when an account fails. JSON: `{results: [{provider, account_id, label, source, key_fingerprint ("sha256:<12 hex>", no key characters), enabled, status: PASS | FAIL | PARTIAL | SKIP | DRY-RUN, reason?, template?, size?, sandbox_id?, kept?, steps: [{name, status: pass | fail | skip, ms, detail?}], validate_ms, create_ms, exec_ms, file_ms, delete_ms, total_ms}]}`. Provider messages are scrubbed of every credential value. Wrapper: `core/scripts/sandbox-live-test.sh`.


## v2.2 trust & safety (2026-12-02) — M18 P0 (core)

Off unless `BOXMES_TRUST=on` (self-host unchanged). README §26.

### New error code
- `EMAIL_UNVERIFIED` (403): the workspace owner has not verified the email address; box create / fork / clone / restore are refused. `details: {reason: "email_unverified", email}`, `next: ["POST /v1/auth/verify-email/resend", …]`. Exempt: platform admins, `ws_default`. Listed in `GET /v1/errors`.

### Changed behaviour
- `POST /v1/auth/signup`: 400 `INVALID` with `details.reason = "disposable_email"` for throw-away domains; 429 `RATE_LIMITED` with `details.reason = "signup_ip_limit"` after `BOXMES_TRUST_SIGNUPS_PER_IP` (default 3) sign-ups per IP per 24 h.
- Box egress: outbound TCP to `BOXMES_EGRESS_BLOCK_PORTS` (default `25`) is dropped on every box. boxd `MEgress` params gain `block_ports: [int]`.
- `GET /v1/notify` `events_available` gains `abuse` when trust is on.
- Workspace objects gain `suspended_reason`, `suspended_at`, `suspended_by`.

### Endpoints
| Method | Path | Auth | Body → Response |
|---|---|---|---|
| POST | `/v1/abuse/reports` | none (10/h per IP) | `{kind: mining\|port_scan\|smtp\|phishing\|malware\|other, url?, box_id?, email?, detail}` → 202 `{id, status: "received"}` |
| POST | `/v1/admin/workspaces/{id}/suspend` | platform admin | `{reason, keep_boxes?, report_id?, notify_owner?}` → `{workspace, boxes_slept: [id]}` |
| POST | `/v1/admin/workspaces/{id}/unsuspend` | platform admin | `{note?}` → workspace |
| GET | `/v1/admin/abuse/reports` | platform admin | `?status=open\|actioned\|dismissed&workspace_id=&limit=` → `{items: [AbuseReport]}` |
| GET | `/v1/admin/abuse/reports/{id}` | platform admin | → AbuseReport |
| POST | `/v1/admin/abuse/reports/{id}/resolve` | platform admin | `{action: dismiss\|noted\|sleep_box\|terminate_box\|suspend_workspace, note?}` → AbuseReport (400 when not open) |

`AbuseReport`: `{id, workspace_id?, box_id?, box_slug?, kind, source: detector|public|admin, status: open|actioned|dismissed, summary, detail?, url?, reporter_email?, reporter_ip_hash?, evidence?, auto_actions?: [box_slept, workspace_suspended], created_at, resolved_at?, resolved_by?, resolution?, note?}`.

### Detector
Every ledger tick: a running box whose CPU samples over `BOXMES_TRUST_CPU_MINUTES` (30) average ≥ `BOXMES_TRUST_CPU_PCT` (90) % of its vCPUs (none below 80 % of that) opens one `mining` report (`evidence: cpu_avg_pct, cpu_min_pct, vcpu, samples, window_s, threshold_pct`). Untrusted workspace (not unlimited, and with billing on: lifetime top-up below the unlock tier; billing off: plan free): the box sleeps and, with `BOXMES_TRUST_AUTO_SUSPEND` (default on), the workspace is suspended. Events: `abuse.detected`, `abuse.reported`, `abuse.resolved`, `workspace.suspended`, `workspace.unsuspended`.

### Known gaps
No port-scan or mining-pool connection detection (needs host connection data); signup IP from the first `X-Forwarded-For` entry unless `BOXMES_TRUSTED_PROXIES` is set (2026-12-03: CIDRs/IPs plus `private` and `cloudflare` shortcuts; the client is the rightmost untrusted `X-Forwarded-For` hop, `Cf-Connecting-Ip` is read only from Cloudflare peers, and an untrusted direct peer always gets its `RemoteAddr`; applies to signup/login, abuse reports, key `last_used_ip` and audit IPs); counters in memory per core; no web screens or SDK methods yet.

## v2.2 customer webhooks, transactional email, workspace audit (2026-12-02) — M19 + M20 P0

On by default (deliveries only happen for endpoints a workspace registers; `BOXMES_WEBHOOKS=off` disables sending). README §27.

### Permissions and quotas
- New workspace permission `webhooks:write` (owner, admin) and workspace key scopes `webhooks:write`, `audit:read`.
- Quota gains `max_webhooks` (free 2, pro 10, team 25, unlimited 0 = no limit) and `audit_retention_days` (free/pro 90, team 365, unlimited 0 = forever); both are also `quota_overrides` keys.

### Objects
- `WebhookEndpoint`: `{id: "whk_…", workspace_id, url, description?, events: [type | "<group>.*" | "*"], enabled, disabled_reason?: paused|auto_disabled, secret_preview: "whsec_…abcd", previous_secret_expires_at?, consecutive_failures, last_delivery_at?, last_status?: succeeded|failed, last_success_at?, created_by?, created_at, updated_at}`. Create and rotate return the same object plus `secret` (shown once).
- `WebhookDelivery`: `{id: "whd_…", endpoint_id, workspace_id, event_id, event_type, payload (the exact JSON body sent), status: pending|retrying|succeeded|failed, attempts: [{at, status_code?, duration_ms, error?, response_body? (≤1 KiB)}], next_attempt_at?, test?, redelivery_of?, created_at, updated_at}`.
- `WebhookEventType`: `{type, group, description}`.
- `User` gains `locale?` (vi|en|zh|ja). `Event` gains `ip?`.

### Endpoints
| Method | Path | Body → Response |
|---|---|---|
| GET | `/v1/webhooks/event-types` | → `{items: [WebhookEventType]}` |
| GET | `/v1/webhooks` | → `{items: [WebhookEndpoint]}` |
| POST | `/v1/webhooks` | `{url, events, description?, enabled?}` → 201 WebhookEndpoint + `secret` |
| GET | `/v1/webhooks/{id}` | → WebhookEndpoint |
| PATCH | `/v1/webhooks/{id}` | `{url?, events?, description?, enabled?}` → WebhookEndpoint (`enabled: true` clears `disabled_reason` and `consecutive_failures`) |
| DELETE | `/v1/webhooks/{id}` | → 204 (queued deliveries fail) |
| POST | `/v1/webhooks/{id}/rotate-secret` | → WebhookEndpoint + `secret` |
| POST | `/v1/webhooks/{id}/test` | `{event?}` → WebhookDelivery (one attempt, `data.test: true`; works on a paused endpoint) |
| GET | `/v1/webhooks/{id}/deliveries` | `?status=&event=&limit=` (default 100, max 1000) → `{items: [WebhookDelivery]}` newest first |
| GET | `/v1/webhooks/deliveries/{delivery_id}` | → WebhookDelivery |
| POST | `/v1/webhooks/deliveries/{delivery_id}/redeliver` | → new WebhookDelivery (same `event_id`, `redelivery_of`, one attempt) |
| GET | `/v1/workspaces/current/audit` | see Audit → `{items: [AuditEntry], next_cursor}` |
| GET | `/v1/workspaces/current/audit/export` | `?format=csv\|json` + audit filters → `text/csv` or `application/x-ndjson` attachment |
| PATCH | `/v1/auth/me` | gains `{locale?}` (400 `INVALID` for an unsupported language) |

All webhook routes need `webhooks:write`; another workspace's endpoint or delivery answers 404. Validation errors are 400 `INVALID`; a full `max_webhooks` is `QUOTA_EXCEEDED`.

### Event catalog
`box.created` (from `box.requested`), `box.running`, `box.sleeping`, `box.terminated` (`data.cost_usd`), `box.failed`, `job.finished` (`data.status: done|failed|canceled`, `job_id`, `exit_code`), `budget.threshold` (80% budget approval opened), `approval.created` (`approval_id`, `approval_type`), `billing.low_balance`, `billing.payment_required`, `billing.restored`, `billing.topup` (`amount_credits`, `amount_usd`, `balance_credits`, `order_id`), `billing.auto_topup_failed`, `quota.exceeded` (`quota`, `limit`, `used`, `plan`; at most once per workspace and quota every 10 minutes), `abuse.detected`, `workspace.suspended`, `workspace.unsuspended`. `abuse.reported` (public form) is not published.

### Delivery
`POST <url>` with `Content-Type: application/json`, `User-Agent: Boxmes-Webhooks/1.0`, body `{id: "evt_…", type, created_at, workspace_id, data: {…event data, source_type, actor, message, box_id?, box?: {id, slug, name, status, lifecycle, template, provider, region, agent_id, url, spent_usd, created_at}, agent_id?, cost_usd?}}`. `id` is stable across retries and redeliveries: dedupe on it.

Headers: `X-Boxmes-Event`, `X-Boxmes-Event-Id`, `X-Boxmes-Delivery`, `X-Boxmes-Timestamp`, `X-Boxmes-Signature: t=<unix seconds>,v1=<hex>[,v1=<hex>]` where `v1 = hex(HMAC-SHA256(key = the whole secret string, message = "<t>." + raw body))`. During 24 h after a rotation a second `v1` is signed with the previous secret. Receivers should accept any matching `v1` and reject `|now - t| > 300 s`.

2xx = delivered. Anything else (including 3xx — redirects are not followed — and a 10 s timeout) retries after 30s, 2m, 10m, 30m, 1h, 2h, 4h, 8h, 8h (±10% jitter). A delivery that exhausts its attempts is `failed` and increments `consecutive_failures`; 10 in a row (`BOXMES_WEBHOOK_DISABLE_AFTER`) or one `410 Gone` disable the endpoint (`disabled_reason: auto_disabled`, event `webhook.disabled`, owner mailed). URLs must be `https://`, without credentials, and must not resolve to private, loopback, link-local or CGNAT addresses (checked at create and at connect time) unless the instance sets `BOXMES_WEBHOOK_ALLOW_HTTP` / `BOXMES_WEBHOOK_ALLOW_PRIVATE`. Deliveries are kept 30 days.

Audit events recorded for webhook management: `webhook.created`, `webhook.updated`, `webhook.deleted`, `webhook.secret_rotated`, `webhook.redelivered`, `webhook.disabled`.

### Transactional email
Kinds: `verify`, `reset`, `welcome` (new, after verification), `workspace_invite`, `platform_invite`, `low_balance`, `payment_required`, `payment_received` (new, on every top-up), `payment_failed` (new, auto top-up charge failed), `webhook_disabled` (new), `workspace_suspended`. Language: `user.locale` (set from `Accept-Language` at sign-up, `PATCH /v1/auth/me`) → request `Accept-Language` → `BOXMES_MAIL_LOCALE` → `en` (owner billing mails previously used `settings.locale`). Transport `BOXMES_MAIL_PROVIDER`: `smtp` (default), `resend` (`BOXMES_RESEND_API_KEY`, `BOXMES_MAIL_FROM`), `hook` (signed `POST` of `{id, kind, to, locale, subject, text, created_at}` to `BOXMES_MAIL_HOOK_URL` with `BOXMES_MAIL_HOOK_SECRET`, header `X-Boxmes-Event: mail.<kind>`).

### Audit (M20 P0)
`AuditEntry` = every `Event` field plus `actor_kind: user|key|agent|admin|system|other`, `actor_label?` (email, key name, agent name), `ip?`, `target?: {kind: box|agent|webhook|approval|abuse_report|key|member, id}`, `outcome: success|failure`. Filters: `actor`, `actor_kind`, `type` (prefix), `types` (comma-separated exact), `box`, `agent`, `ip`, `q` (message substring), `from`, `to` (RFC 3339 or `YYYY-MM-DD`, `to` inclusive), `limit` (default 200, max 1000), `before` (cursor = previous `next_cursor`). Newest first. Export: oldest first, ≤ 50 000 rows, records `audit.exported`. Needs `audit:read` (owner, admin, auditor). The log is append-only; rows older than `audit_retention_days` are deleted hourly (platform-wide events are kept).

### Known gaps
In-flight delivery tracking is per core (several cores may double-send; receivers dedupe on `id`); no Slack/Discord; text-only email; Resend / hook not tried against real accounts; no audit hash chain, full data export or account deletion yet.

## v2.4 in-app feedback inbox (2026-12-03) — temporary developer tool

A dashboard widget captures a screenshot, annotations, notes and client context; platform admins triage the reports and the developer agent pulls them (`scripts/feedback-pull.sh`). Not a customer feature.

### Enablement
`BOXMES_FEEDBACK`: unset / `admin` = platform admins (and the admin key) only (default), `all` = every signed-in caller, `off` = nobody (`POST /v1/feedback` → 403 `POLICY_DENIED`). `GET /v1/auth/me` gains `feedback: boolean` (whether the widget is on for this user).

### Objects
`Feedback`: `{id: "fb_…", workspace_id?, user_id?, user_email?, kind: bug|idea|request, title, body?, context?: object, status: new|in_progress|done, note?, images: [{n, mime, size, data?}], created_at, updated_at}`. `images[].data` (base64) is only present in the export. `context` is free-form JSON from the client; the web widget sends `url, route, title, viewport, screen, dpr, user_agent, locale, workspace_id, commit?, captured_at, screenshot: auto|failed|none, console_errors: [{t, msg}], failed_fetches: [{t, method, url, status, error?}]` (≤ 20 each; sensitive query values masked).

### Endpoints
| Method | Path | Body → Response |
|---|---|---|
| POST | `/v1/feedback` | JSON `{kind?, title, body?, context?, images?: [{mime?, data}]}` (base64, `data:` URLs accepted) or `multipart/form-data` (fields `kind, title, body, context` as a JSON string; files `images`) → 201 `{id, status: "new", images}` |
| GET | `/v1/admin/feedback` | `?status=&since=&limit=&offset=` (limit default 50, max 500; `since` RFC 3339 or `YYYY-MM-DD`) → `{items: [Feedback]}` newest first, no image bytes |
| GET | `/v1/admin/feedback/{id}` | → Feedback |
| GET | `/v1/admin/feedback/{id}/images/{n}` | → image bytes (`Content-Type` = sniffed type), n is 1-based |
| PATCH | `/v1/admin/feedback/{id}` | `{status?, note?}` (at least one) → Feedback |
| GET | `/v1/admin/feedback/export` | same filters (limit default and max 500) → `{exported_at, count, items: [Feedback with images[].data]}` |

`POST` needs a session or key; admin routes need a platform admin or the admin key (others: 401 `UNAUTHORIZED`). Limits: `kind` defaults to `bug`; `title` falls back to the first line of `body` and is required (400 `INVALID`); ≤ 3 images, each ≤ 2 MB and JPEG, PNG, WebP or GIF by content; request ≤ 10 MB; `context` ≤ 64 KB and a JSON object; title clipped to 200 bytes, body to 10 000, note to 4 000. 30 reports per user (or key) per hour → 429 `RATE_LIMITED` with `retry_after_s: 3600`. Events: `feedback.created`, `feedback.updated`. Storage: tables `feedback`, `feedback_images` (migration `009_feedback.sql`).

### Operations
The hosted demo (Render free plan) keeps SQLite in `/tmp/data`, wiped on deploy: export (`scripts/feedback-pull.sh` with `FEEDBACK_STATUS=all`) before every redeploy. No import endpoint yet.

### SDKs (v2.4)
Python: `send_feedback`, `feedback_list`, `feedback`, `update_feedback`, `export_feedback`. TypeScript: `sendFeedback`, `feedbackList`, `feedback`, `updateFeedback`, `exportFeedback`.

## v2.4 infra table summary (2026-12-04) — additive fields on `GET /v1/admin/providers`

Each item of `GET /v1/admin/providers` (platform admin) gains fields so a dashboard can show one dense row per provider without one detail call per row. All additive; older clients ignore them. Archived accounts are not counted.

| Field | Type | Meaning |
|---|---|---|
| `accounts_broken` | int (always present) | enabled, not eligible, and `auth_failed` / `out_of_credit` / no credential |
| `accounts_disabled` | int (always present) | accounts switched off by hand (`enabled=false`) |
| `primary_account` | `{id,label,status,priority}` (omitted when none) | the eligible enabled account with the lowest priority number — tried first by `priority` / `drain_first` |
| `last_check_at` | RFC 3339 (omitted when never) | newest `last_check_at` over the accounts |
| `next_expiry_at` | RFC 3339 (omitted) | soonest token / credit / trial / contract end |
| `credit_usd` | number (omitted when 0) | Σ `credit_remaining` (USD) |
| `sandboxes_running` | int (sandbox providers, omitted when 0) | live sandboxes counting toward concurrency |
| `slots_used` / `slots_limit` | int / number (omitted when 0) | concurrency over limit groups, each group counted once (used = group running + in flight; limit = tightest `concurrent_sandboxes` of the group) |
| `slots_partial` | bool (omitted when false) | some group has no known limit, so `slots_limit` is a lower bound |
| `templates_known` / `templates_missing` | int (omitted when 0) | distinct templates listed on the accounts / reported "not found" and listed nowhere |

Also: `sandbox.Info.notes` (in `GET /v1/sandbox/providers`, adapter lint) is now always an array (was `omitempty`, so providers without notes had no `notes` key).


## v2.4 provider pin (2026-12-04) — `requirements.provider`

Additive, optional field of `requirements` (`POST /v1/recommend`, `POST /v1/boxes`, `POST /v1/quote`, box.yaml `requirements:`):

| Field | Type | Meaning |
|---|---|---|
| `provider` | string, optional | Pin one provider id (`e2b`, `daytona`, `hetzner`…). Options of other providers are listed in `rejected` with reason `provider <x> ≠ <pin>`. Empty = best of all (unchanged). |

Why: several sandbox providers share the region id `global` (E2B, Prized, boxd.sh), so `region` alone could not say which one the caller picked; the dashboard's "create with this option" could land on another provider.

Behaviour: a pinned box never falls back to Scheduler v1 or to the next provider of the chain. When no option of the pinned provider can be placed (no connected/eligible account, no size that fits, every option rejected, or its create failed), the box ends `failed` with `NO_CAPACITY` "no placement on provider <p> for this request …". Account rotation inside the provider (M29-S) still applies.

## v2.4 sandbox host lifecycle fixes (2026-12-04) — `GET /v1/hosts/{id}`

New admin endpoint `GET /v1/hosts/{id}` → `Host` (same object as one item of `GET /v1/hosts`, with `box_count` and `connected`). Unlike the list it also answers for a destroyed host, with `status: "deleted"`, so a caller can confirm a host is gone after deleting its box. `401/403` for a non-admin key, `404 NOT_FOUND` for an unknown id. (Before: `405 method not allowed`.)

Behaviour changes, no field changes:
- A sandbox create that fails at the provider (every account/region refused) now closes its host row as `deleted` instead of leaving a `down` row in `GET /v1/hosts` forever (nothing exists at the provider: no `provider_ref`). The `host.create_failed` event is unchanged.
- Deleting a sandbox box tears its single-box host down even when the provider answers `409` "state change in progress" (Daytona, right after the sandbox was used): the delete is retried with backoff for up to 90 s. A box deleted while it was still provisioning also tears down the sandbox host it got.


## v2.4 growth (M17, 2026-12-05) — invite campaigns, referrals, public waitlist, funnel

Owner-approved 2026-12-05. Migration `010_growth.sql` (additive: `ADD COLUMN` on `invite_codes`, `waitlist`, `users` + tables `referral_codes`, `signup_attribution`, `referral_rewards`). `GET /v1/health` gains `schema` (newest applied migration file).

### Attribution input
`POST /v1/auth/signup` and `POST /v1/waitlist` accept `ref` (referral code from `?ref=`), `utm_source`, `utm_medium`, `utm_campaign` (normalised: lower case, `[a-z0-9-_.]`, ≤ 60). A sign-up's campaign is its invite code's campaign, else `utm_campaign`; its channel is the code's channel, else `utm_source`, else `referral` when a `ref` was given. A waitlist entry's first-touch UTM / `ref` carry over to the account, and the entry's share code becomes the account's referral code (earlier sign-ups with that code are re-pointed to the new account). The sign-up IP is stored only as a salted SHA-256 prefix.

### Objects
- `InviteCode` gains `campaign`, `channel`; `GET /v1/admin/invites` items gain `stats: {signed_up, verified, first_box, paid}`.
- `WaitlistStatus`: `{ok, email (masked except in the existing-account answer), position?, total?, token? (join answer only, "wlt_…"), ref_code?, share_url?, referrals, invited, joined_at?}`.
- `WaitlistEntry` (admin) gains `ref_code, referred_code, utm_source, utm_medium, utm_campaign, invited_at, referrals, position`.
- `ReferralView`: `{code, link, waitlist_link, signed_up, paid, rewarded, earned_credits, earned_usd, referrer_usd, referee_usd, credit_days, max_rewards, enabled, referred: [{email (masked), joined_at, verified, paid, reward?: granted|rejected|capped, credits?}]}`.
- `User` gains `referred_by` (user id).

### Endpoints
| Method | Path | Body → Response |
|---|---|---|
| POST | `/v1/waitlist` | `{email, note?, ref?, utm_*?}` → 201 `WaitlistStatus` (a repeat join issues a new token; the old link stops working; with mail configured a `waitlist_joined` mail carries the status + share links) |
| GET | `/v1/waitlist/me?token=` | no auth → `WaitlistStatus`; unknown token → 404 `NOT_FOUND` |
| GET | `/v1/referrals/me` | signed-in user (API keys → 401) → `ReferralView` (code created on first call) |
| POST | `/v1/admin/invites` | gains `campaign`, `channel` (invalid → 400) |
| POST | `/v1/admin/invites/bulk` | `{count 1..1000, campaign?, channel?, max_uses?, expires_in_hours?, note?}` → 201 `{count, codes: [InviteCode]}` |
| POST | `/v1/admin/invites/email` | `{emails?: [string], text?: string (pasted list), campaign?, channel?, expires_in_hours? (default 336), note?}` → `{email_configured, email_not_configured, created, sent, results: [{email, code?, invite_id?, link?, sent, error?}]}`; ≤ 500 addresses; never fails for a missing mail transport |
| GET | `/v1/admin/waitlist?sort=joined\|referrals` | entries with position + referral counts |
| POST | `/v1/admin/waitlist/invite` | gains `sort`, `campaign` (default `waitlist`), `channel` (default `waitlist`); `count` takes the first N **not yet invited**; items gain `sent`, `email_not_configured`; entries get `invited_at` |
| GET | `/v1/admin/growth/funnel?campaign=&channel=&from=&to=` | → `{campaign?, channel?, from?, to?, codes, seats, redeemed, waitlist_joined, referred, stages: [{key: issued\|signed_up\|verified\|first_box\|retained_7d\|paid, count, eligible?}]}` |
| GET | `/v1/admin/growth/campaigns?from=&to=` | → `{items: [{campaign, channel, codes, seats, redeemed, waitlist_joined, signed_up, verified, first_box, retained_7d, eligible_7d, paid, last_signup_at?, created_at?}]}` |
| GET | `/v1/admin/growth/referrals?limit=` | → `{items: [{user_id, email, code?, signed_up, waitlist_joins, paid, rewarded, rejected, earned_credits, earned_usd}]}` (default 50, max 500) |

Funnel semantics: `issued` = sum of `max_uses` of the codes created in the range (matching the filters); `signed_up` = accounts (platform admins excluded) created in the range; `verified` = email verified; `first_box` = an owned workspace has at least one box row (any state); `retained_7d` = activity at least 7 days after sign-up (a newer session, or an event by a user / key / agent in an owned workspace), `eligible` = accounts at least 7 days old; `paid` = an owned workspace has lifetime paid top-ups > 0. `campaign=none` / `channel=none` select the empty value. `from` / `to`: `YYYY-MM-DD` (UTC; `to` inclusive) or RFC 3339; anything else → 400 `INVALID`.

### Referral rewards
Decided once per referee, on its first completed paid top-up (`order.paid` webhook / fake checkout, or an admin credit with `type: topup`): `granted` (a `grant` credit of `BOXMES_REFERRAL_REFERRER_USD`, default **$5**, to the referrer's oldest owned workspace; optional `BOXMES_REFERRAL_REFEREE_USD`, default 0, to the referee), or `rejected` (`self_referral` — same user, same mailbox after folding `+tags` and gmail dots, or the referrer's own workspace; `same_ip` — same hashed sign-up IP; `disposable_email` — M18 list), or `capped` (`BOXMES_REFERRAL_MAX_REWARDS`, default 20 granted rewards per referrer). Credit expiry: `BOXMES_REFERRAL_CREDIT_DAYS`, default `BOXMES_BILLING_FREE_CREDIT_DAYS` (same policy as promo credit). Needs billing on; `BOXMES_REFERRALS=off` disables rewards only. Events: `referral.rewarded`, `referral.rejected`, `billing.granted`. In invite mode a referral code does not replace an invite code unless `BOXMES_REFERRAL_ADMITS=on` (then up to `BOXMES_REFERRAL_MAX_REWARDS` referred sign-ups per referrer).

### Web routes
`/waitlist` (public; `?ref=`, `?token=`, UTM), `/signup?code=|invite=&ref=&utm_*=`, Settings › Referrals, platform admin › Growth (`/admin/growth`).

### SDKs (v2.4)
Python: `join_waitlist`, `waitlist_status`, `my_referrals`, `platform_invites`, `create_platform_invite`, `bulk_invites`, `email_invites`, `admin_waitlist`, `invite_waitlist`, `remove_from_waitlist`, `growth_funnel`, `growth_campaigns`, `growth_referrals`. TypeScript: the same in camelCase.

## v2.5 desktop capability (2026-12-05) — `capabilities.desktop`, `DESKTOP_UNSUPPORTED`

Additive. Why: on a Prized sandbox (no root, no passwordless sudo) `POST /v1/boxes/{id}/desktop` tried to install Xvfb + x11vnc and failed late with `503 PROVIDER_FAILED`, a raw English script line as the message and "Boxmes already fails over / retry after" as next steps, none of which helps.

- **`Box.capabilities`** (filled on read, absent until the box is placed): `{desktop: FeatureSupport}`.
  `FeatureSupport {supported: bool, reason?: "preinstalled" | "installable" | "no_root" | "no_package_manager" | "install_off", source?: "provider" | "probe", alternatives?: string[]}`.
  `source: "provider"` comes from the provider (sandbox capability `root`: `root | sudo | none`; servers and pool hosts are root) until the running box is probed; `source: "probe"` is the result of a check inside the box (Xvfb + x11vnc or Xvnc present, or a VNC server already listening → `preinstalled`; root / passwordless sudo; `apt-get | apk | dnf`), cached 5 min.
- **`GET /v1/boxes/{id}/desktop`** → `DesktopState` gains `capability` (FeatureSupport, probed when the box runs; works on exec-only T3 sandboxes too). When unsupported it carries `alternatives`: connected providers of this deployment whose boxes can run a desktop (servers / pool hosts, sandbox providers with `root` = `root` or `sudo`), the box's own provider excluded.
- **`POST /v1/boxes/{id}/desktop`** on a box that cannot run one → **422 `DESKTOP_UNSUPPORTED`** up front (no wake, no install attempt, the viewer ticket is revoked). `message` / `hint` are localized (Accept-Language). `details {feature: "desktop", reason, source, provider, template, alternatives}`; `next` suggests `box_up(provider="<alternative>", …)` and `box_templates()`; no `retry_after_s`. A box whose cached verdict is unsupported is re-probed on each POST, so installing Xvfb + x11vnc in the image (or starting a VNC server) makes it work again.
- **`GET /v1/sandbox/providers`**: `capabilities.root` (`root | sudo | none`, omitted when unknown). Known: `prized` none, `e2b` sudo, `daytona` sudo.
- **Browser / desktop script failures** (still `PROVIDER_FAILED`) now have fixed, localized messages ("could not install Xvfb + x11vnc in the box", "Xvfb did not start in the box", "could not install Chromium in the box", …); the script's own output moves to `details.detail`, and `next` points at the in-box install log instead of "Boxmes already fails over".
- New error code in `GET /v1/errors`: `DESKTOP_UNSUPPORTED` (422, not retryable).
- SDKs: `Box.capabilities` / `FeatureSupport` types (TS, Python).

## v2.5 review fixes (2026-12-05) — verify code, no-mail instances, box size, free credit at sign-up

Additive. Why: an external tester could not finish email verification (no code field, mail never arrived because the instance has no mail transport), saw 1 GB in the size step but 2 GB on the confirm step, and saw "$0.00 left of $0.00" instead of the promised free credit.

- **Verification email** now carries both the link `<dashboard>/verify-email?token=…` (unchanged, 48 h) and a **6-digit code** (48 h, bound to the user).
- **`POST /v1/auth/verify-email/code`** (session) `{code}` → 200 `{ok, email}`; spaces/dashes in the code are ignored; already verified → 200. Wrong / expired → 400 `INVALID`; **5 wrong codes burn the code** (the link keeps working; resend issues a new code). Verifying by link or code burns both.
- **`POST /v1/auth/verify-email/resend`**: 60 s cooldown per user → 429 `RATE_LIMITED` with `retry_after_s`; when the instance cannot send mail → 403 `POLICY_DENIED` `details.reason: "email_not_configured"`.
- **No mail transport** (`email_configured: false`): `GET /v1/auth/config` returns `email_verification: false`; no verify token or code is issued; `EMAIL_UNVERIFIED` is never raised (M18 `RequireVerified` only applies when mail can be sent). New fields: `verify_code: true`, `resend_cooldown_s: 60`.
- **Recommend options** (`POST /v1/recommend`, `/v1/boxes` estimate): every option gains `box_cpu`, `box_ram_mb`, `box_disk_gb` = what the box itself gets — the sandbox size for `kind: sandbox`, the requested container/VM limits otherwise. `cpu` / `ram_mb` / `disk_gb` keep describing the machine (a pool/warm option reports the whole shared host). Dashboards should show `box_*`.
- **Sandbox boxes** record the sandbox's real size in `Box.spec` (was: the requested minimum), so the box page matches the confirm step.
- **M15 free credit** (`BOXMES_BILLING_FREE_CREDIT_USD`, default $5, once): the wallet and the grant are created at sign-up (was: on the first wallet read). Billing must be on (`BOXMES_BILLING=on`).
