#!/usr/bin/env bash
# Smoke test: chạy bản build với BOXMES_MOCK=1 rồi curl mọi route (ở cả 4 ngôn ngữ qua cookie boxmes_locale) + API chính,
# endpoint v1.1 (agent-kinds, quote, exec-batch, yaml, restore/fork, discovery) và lỗi được dịch theo ngôn ngữ.
# Dùng: pnpm build && pnpm smoke   (PORT mặc định 3199)
set -u
cd "$(dirname "$0")/.."
PORT="${PORT:-3199}"
BASE="http://localhost:$PORT"
LOCALES="vi en zh ja"

if [ -f .next/standalone/server.js ]; then
  mkdir -p .next/standalone/.next
  cp -r .next/static .next/standalone/.next/ 2>/dev/null || true
  cp -r public .next/standalone/ 2>/dev/null || true
  BOXMES_MOCK=1 PORT=$PORT HOSTNAME=127.0.0.1 node .next/standalone/server.js > smoke-server.log 2>&1 &
else
  BOXMES_MOCK=1 npx next start -p "$PORT" > smoke-server.log 2>&1 &
fi
PID=$!
trap 'kill $PID 2>/dev/null' EXIT

for i in $(seq 1 60); do
  curl -s -o /dev/null "$BASE/login" && break
  sleep 0.5
done

fail=0
pass=0
ok() { echo "  ok   $*"; pass=$((pass + 1)); }
bad() { echo "  FAIL $*"; fail=1; }

check() {
  local path="$1" want="${2:-200}" code
  code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE$path")
  if [ "$code" = "$want" ]; then ok "$code $path"; else bad "$code (muốn $want) $path"; fi
}

# check_page <locale> <path>: 200 + <html lang="<locale>"> + có nhãn điều hướng đúng ngôn ngữ
declare -A NAVWORD=([vi]="Tổng quan" [en]="Overview" [zh]="总览" [ja]="概要")
check_page() {
  local l="$1" path="$2" body code
  body=$(curl -s -w '\n__CODE__%{http_code}' -b "boxmes_locale=$l" "$BASE$path")
  code="${body##*__CODE__}"
  if [ "$code" != "200" ]; then bad "[$l] $code $path"; return; fi
  if ! grep -q "<html lang=\"$l\"" <<<"$body"; then bad "[$l] thiếu <html lang=\"$l\"> $path"; return; fi
  if [[ "$path" != /login && "$path" != /onboarding && "$path" != /forgot-password* && "$path" != /reset-password* && "$path" != /verify-email* && "$path" != /abuse* ]] && ! grep -qF "${NAVWORD[$l]}" <<<"$body"; then bad "[$l] không thấy nhãn '${NAVWORD[$l]}' $path"; return; fi
  ok "[$l] 200 $path"
}

ROUTES="/ /boxes /boxes/box_7f3a91 /boxes/box_7f3a91?tab=logs /boxes/box_a9d054?tab=ports /boxes/box_5e2b70?tab=ports /boxes/box_a9d054?tab=access /boxes/box_a9d054?tab=terminal /boxes/box_51be07?tab=terminal /recommend /infra?s=health /infra?s=catalog /infra?s=speed /infra?s=mesh /infra?s=sandbox /infra?s=providers /infra/providers/hetzner /infra/providers/e2b?tab=sandbox /infra/providers/runpod /infra/adapters /boxes/box_5e2b70 /agents /agents/agt_kecon /costs /infra /templates /secrets /settings /settings/billing /settings/webhooks /audit /approvals /admin?s=workspaces /admin/feedback /admin/growth /settings/referrals /developers /onboarding /login /forgot-password /reset-password?token=t /verify-email?token=t /abuse"

echo "== Trang × ngôn ngữ (cookie boxmes_locale)"
for l in $LOCALES; do
  for r in $ROUTES; do check_page "$l" "$r"; done
done
check /khong-ton-tai 404

echo "== Landing marketing (/welcome = trang chủ cho khách chưa đăng nhập, /pricing)"
declare -A MKWORD=([vi]="Bắt đầu miễn phí" [en]="Start free" [zh]="免费开始" [ja]="無料で始める")
for l in $LOCALES; do
  for r in /welcome /pricing /waitlist; do
    body=$(curl -s -w '\n__CODE__%{http_code}' -b "boxmes_locale=$l" "$BASE$r")
    code="${body##*__CODE__}"
    if [ "$code" = "200" ] && grep -q "<html lang=\"$l\"" <<<"$body" && grep -qF "${MKWORD[$l]}" <<<"$body"; then ok "[$l] 200 $r"; else bad "[$l] $code $r (thiếu lang/CTA)"; fi
  done
done

echo "== Chọn ngôn ngữ theo Accept-Language khi không có cookie"
for pair in "en-US,en;q=0.9:en" "zh-CN,zh;q=0.9:zh" "ja-JP:ja" "fr-FR,fr;q=0.9:vi" "de;q=1,ja;q=0.5:ja"; do
  al="${pair%:*}"; want="${pair##*:}"
  got=$(curl -s -H "Accept-Language: $al" "$BASE/boxes" | grep -o '<html lang="[a-z]*"' | head -1)
  [ "$got" = "<html lang=\"$want\"" ] && ok "Accept-Language '$al' → $want" || bad "Accept-Language '$al' → $got (muốn $want)"
done

echo "== API (qua proxy, mock)"
for a in health overview boxes boxes/box_7f3a91 boxes/box_7f3a91/events boxes/box_7f3a91/snapshots "boxes/box_7f3a91/files?path=/work" boxes/box_7f3a91/observe \
  agents agents/agt_kecon "agents/agt_kecon/snippet?kind=n8n" keys costs costs.csv costs/suggestions providers hosts offers templates secrets approvals settings storage notify \
  admin/system admin/jobs admin/audit admin/quotas admin/users logs/log_0002 jobs/job_0001 api/session; do
  case "$a" in api/*) check "/$a" ;; *) check "/api/boxmes/$a" ;; esac
done
check /api/boxmes/boxes/khong-co 404

echo "== v1.1: agent kinds, snippet theo transport, yaml, job wait"
n=$(curl -s "$BASE/api/boxmes/agent-kinds" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const c=new Set(j.items.map(k=>k.category));console.log(j.items.length+" "+[...c].sort().join(","))})')
[ "$n" = "22 coding,custom,framework,platform,workflow" ] && ok "agent-kinds: $n" || bad "agent-kinds: $n"
for tr in mcp-http mcp-stdio rest sdk-python sdk-ts cli function-calling; do
  got=$(curl -s "$BASE/api/boxmes/agents/agt_kecon/snippet?kind=cursor&lang=$tr" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.transport+"|"+(j.snippet.length>20))})')
  [ "$got" = "$tr|true" ] && ok "snippet cursor/$tr" || bad "snippet cursor/$tr → $got"
done
curl -s "$BASE/api/boxmes/boxes/box_7f3a91/yaml" | grep -q '"yaml":"' && ok "GET boxes/:id/yaml" || bad "boxes/:id/yaml"
check "/api/boxmes/jobs/job_0001?wait=1"

echo "== v1.1: quote, exec-batch (tokens_saved + log_id + next), restore, fork"
q=$(curl -s -X POST "$BASE/api/boxmes/quote" -H 'content-type: application/json' -b boxmes_locale=en \
  -d '{"agent_id":"agt_shopee","template":"python","lifecycle":"task","spec":{"cpu":2,"ram_mb":2048,"disk_gb":20}}')
echo "$q" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.exit(j.provider&&j.cost_per_hour>=0&&j.placement_reason&&Array.isArray(j.alternatives)?0:1)})' \
  && ok "POST /quote → $(echo "$q" | head -c 90)…" || bad "quote: $q"
b=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_7f3a91/exec-batch" -H 'content-type: application/json' -d '{"commands":["echo hello world","python -m pytest -q tests"],"stop_on_error":true}')
echo "$b" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.exit(j.results?.length===2&&j.results.every(r=>r.log_id&&typeof r.tokens_saved==="number")&&j.next?.length?0:1)})' \
  && ok "POST exec-batch (2 kết quả, log_id, tokens_saved, next)" || bad "exec-batch: $(echo "$b" | head -c 200)"
ev=$(curl -s "$BASE/api/boxmes/boxes/box_7f3a91/events" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const e=j.items.find(x=>x.type==="box.exec"&&x.data);console.log(e&&e.data.log_id&&e.tokens_saved!==undefined?"ok":"no")})')
[ "$ev" = "ok" ] && ok "event box.exec có data.tokens_saved + log_id" || bad "event box.exec thiếu data"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/boxmes/boxes/box_7f3a91/exec-batch" -H 'content-type: application/json' -d '{"commands":[]}')
[ "$code" = "400" ] && ok "400 exec-batch rỗng" || bad "exec-batch rỗng $code"
snap=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_7f3a91/snapshot" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
fk=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/boxmes/boxes/box_7f3a91/fork" -H 'content-type: application/json' -d "{\"snapshot_id\":\"$snap\"}")
[ "$fk" = "201" ] && ok "201 fork từ $snap" || bad "fork $fk"
rs=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/boxmes/boxes/box_7f3a91/restore" -H 'content-type: application/json' -d "{\"snapshot_id\":\"$snap\"}")
[ "$rs" = "200" ] && ok "200 restore từ $snap" || bad "restore $rs"

echo "== v1.1: discovery (không cần key)"
check /api/boxmes/openapi.json
ov=$(curl -s "$BASE/api/boxmes/openapi.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.openapi+" "+Object.keys(j.paths).length)})')
[[ "$ov" == 3.1.0* ]] && ok "openapi $ov paths" || bad "openapi: $ov"
for f in openai anthropic gemini mcp; do
  t=$(curl -s "$BASE/api/boxmes/tools?format=$f" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const n=j.format==="gemini"?j.tools[0].functionDeclarations.length:j.tools.length;console.log(j.format+":"+n)})')
  [[ "$t" == "$f:"* && "${t#*:}" -ge 12 ]] && ok "tools?format=$f → ${t#*:} tool" || bad "tools $f → $t"
done
for p in _root/llms.txt _root/llms-full.txt _root/.well-known/mcp.json _root/.well-known/agent.json; do check "/api/boxmes/$p"; done
curl -s "$BASE/api/boxmes/_root/llms.txt" | grep -q "^# Boxmes" && ok "llms.txt có tiêu đề" || bad "llms.txt"

echo "== v1.2: providers (chuỗi dự phòng), egress, lưu trữ snapshot, thông báo, A2A card"
pc=$(curl -s "$BASE/api/boxmes/providers" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.items.filter(p=>p.chain_rank).sort((a,b)=>a.chain_rank-b.chain_rank).map(p=>p.id).join(">"))})')
[[ "$pc" == "hetzner>vultr>digitalocean>contabo>netcup>"* ]] && ok "chuỗi provider $pc" || bad "chuỗi provider: $pc"
n=$(curl -s "$BASE/api/boxmes/providers/contabo/regions" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).items.length))')
[ "$n" = "9" ] && ok "providers/contabo/regions → 9" || bad "regions: $n"
eg=$(curl -s -X PUT "$BASE/api/boxmes/boxes/box_7f3a91/egress" -H 'content-type: application/json' -d '{"allow":["pypi.org","*.github.com"],"deny_by_default":true}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const e=JSON.parse(s).egress;console.log(e&&e.source+"|"+e.allow.length+"|"+e.mode)})')
[[ "$eg" == box\|2\|* ]] && ok "PUT boxes/:id/egress → $eg" || bad "egress: $eg"
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT "$BASE/api/boxmes/boxes/box_7f3a91/egress" -H 'content-type: application/json' -d '{"allow":["không hợp lệ"]}')
[ "$code" = "400" ] && ok "400 egress sai định dạng" || bad "egress sai $code"
st=$(curl -s "$BASE/api/boxmes/storage" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.provider+"|"+j.configured+"|"+("secret_access_key" in j))})')
[ "$st" = "r2|true|false" ] && ok "GET /storage (secret không lộ) $st" || bad "storage: $st"
curl -s -X POST "$BASE/api/boxmes/storage/test" | grep -q '"ok":true' && ok "POST /storage/test" || bad "storage/test"
nv=$(curl -s "$BASE/api/boxmes/notify" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.events_available.length+"|"+j.telegram_configured+"|"+("telegram_bot_token" in j))})')
[ "$nv" = "6|true|false" ] && ok "GET /notify $nv" || bad "notify: $nv"
tr=$(curl -s -X POST "$BASE/api/boxmes/notify/test" -H 'content-type: application/json' -d '{"channel":"all"}' | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.results.map(r=>r.channel+":"+r.ok).join(","))})')
[ "$tr" = "telegram:true,email:false" ] && ok "POST /notify/test → $tr" || bad "notify/test: $tr"
ac=$(curl -s "$BASE/api/boxmes/_root/.well-known/agent.json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.url.endsWith("/a2a")+"|"+j.capabilities.streaming+"|"+j.preferredTransport)})')
[ "$ac" = "true|true|JSONRPC" ] && ok "A2A agent card $ac" || bad "agent card: $ac"

echo "== v1.3: provider manager, recommend, right-sizing, warm pool, speed, clone/ensure/resume, mesh, error.next"
# jq <method> <path> <body|-> <node-expr trên biến j, in ra chuỗi>
jx() {
  local m="$1" p="$2" b="$3" e="$4"
  if [ "$b" = "-" ]; then curl -s -X "$m" "$BASE/api/boxmes/$p"; else curl -s -X "$m" "$BASE/api/boxmes/$p" -H 'content-type: application/json' -d "$b"; fi \
    | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{let j;try{j=JSON.parse(s)}catch{console.log('NOJSON '+s.slice(0,80));return};try{console.log($e)}catch(x){console.log('ERR '+x.message)}})"
}
expect() { local name="$1" got="$2" want="$3"; if [[ "$got" == $want ]]; then ok "$name → $got"; else bad "$name → $got (muốn $want)"; fi; }
expect "GET /providers/health" "$(jx GET providers/health - 'j.items.length+"|"+j.items.find(x=>x.provider.id==="contabo").stats.breaker.state+"|"+Object.keys(j.items.find(x=>x.provider.id==="hetzner").score.breakdown).length')" "18|open|6"
expect "GET /providers/hetzner/health" "$(jx GET providers/hetzner/health - 'j.provider.id+"|"+(j.recent.length>0)+"|"+(j.stats.api_latency_p95_ms>=j.stats.api_latency_p50_ms)')" "hetzner|true|true"
expect "POST validate (token sai)" "$(jx POST providers/digitalocean/validate '{"token":"sai"}' 'j.ok+"|"+j.error_class')" "false|auth"
expect "POST validate (token đúng)" "$(jx POST providers/digitalocean/validate '{"token":"dop_v1_0123456789abcdef0123"}' 'j.ok+"|"+(j.regions.length>0)+"|"+(j.sizes.length>0)')" "true|true|true"
expect "GET /profiles" "$(jx GET profiles - 'j.items.length+"|"+j.kinds.length+"|"+j.optimize.length')" "7|22|5"
expect "POST /recommend coding-agent" "$(jx POST recommend '{"profile":"coding-agent","agent_id":"agt_hark"}' 'j.profile.id+"|"+(j.options.length>0)+"|"+j.options.every(o=>Object.keys(o.breakdown).length===6&&o.reasons.length>0&&o.eta_seconds>0)+"|"+(j.pick?j.pick.rank:0)+"|"+Array.isArray(j.rejected)')" "coding-agent|true|true|1|true"
expect "POST /recommend untrusted → không container" "$(jx POST recommend '{"profile":"sandbox-untrusted"}' 'j.options.every(o=>o.isolation!=="container")+"|"+j.rejected.some(r=>/kernel|VM/i.test(r.reason))')" "true|true"
expect "POST /recommend có lý do loại contabo" "$(jx POST recommend '{"profile":"build"}' 'j.rejected.some(r=>r.provider==="contabo")')" "true"
expect "POST /recommend profile lạ → 400 + next" "$(jx POST recommend '{"requirements":{"profile":"khong-co"}}' 'j.error.code+"|"+(j.error.next.length>0)')" "INVALID|true"
expect "POST /providers/contabo/reset" "$(jx POST providers/contabo/reset - 'j.stats.breaker.state')" "closed"
expect "POST /providers/vultr/check" "$(jx POST providers/vultr/check - 'j.provider.id+"|"+j.stats.breaker.state')" "vultr|closed"
expect "PUT /providers/hetzner/prefs" "$(jx PUT providers/hetzner/prefs '{"max_servers":6}' 'j.max_servers+"|"+j.priority+"|"+j.regions.length')" "6|1|3"
expect "PUT prefs âm → 400" "$(jx PUT providers/hetzner/prefs '{"max_hourly_usd":-1}' 'j.error.code')" "INVALID"
expect "GET /catalog" "$(jx GET catalog - '(j.items.length>0)+"|"+j.sources.some(s=>s.stale)+"|"+j.items.some(i=>i.price_source.endsWith("-api"))+"|"+(j.total===j.items.length)')" "true|true|true|true"
expect "POST /boxes với profile → estimate" "$(jx POST boxes '{"agent_id":"agt_hark","profile":"browser-automation"}' 'j.profile+"|"+(j.estimate?j.estimate.kind:"none")+"|"+(j.estimate&&j.estimate.eta_seconds>0)')" "browser-automation|*|true"
expect "POST /boxes thường cũng có estimate" "$(jx POST boxes '{"agent_id":"agt_kecon","template":"python","spec":{"cpu":1,"ram_mb":1024,"disk_gb":10}}' '(j.estimate&&j.estimate.cost_per_hour>=0)+"|"+j.estimate.kind')" "true|pool"
expect "GET /rightsize" "$(jx GET rightsize - '(j.items.length>0)+"|"+j.items.some(r=>r.suggestion==="downsize"&&r.savings_per_month>0)')" "true|true"
expect "GET /boxes/:id/rightsize" "$(jx GET boxes/box_a9d054/rightsize - 'j.suggestion+"|"+j.suggested_spec.cpu')" "downsize|2"
expect "GET /warm-pool" "$(jx GET warm-pool - 'j.enabled+"|"+j.pools.length+"|"+(j.entries.length>0)')" "true|2|true"
expect "PUT /warm-pool" "$(jx PUT warm-pool '{"enabled":true,"pools":[{"template":"python","spec":{"cpu":2,"ram_mb":4096,"disk_gb":20},"min":2,"max":4,"ttl_minutes":45}]}' 'j.pools.length+"|"+j.pools[0].min+"|"+j.pools[0].ttl_minutes')" "1|2|45"
expect "PUT /warm-pool sai → 400" "$(jx PUT warm-pool '{"enabled":true,"pools":[{"template":"python","min":5,"max":2,"ttl_minutes":30}]}' 'j.error.code')" "INVALID"
expect "GET /speed" "$(jx GET speed - 'j.placement+"|"+(j.speedup>1)+"|"+(j.hosts.length>0)')" "binpack|true|true"
expect "POST /boxes/:id/clone" "$(jx POST boxes/box_a9d054/clone '{"slug":"kecon-story-gen-thu"}' 'j.slug+"|"+j.cloned_from+"|"+j.estimate.kind')" "kecon-story-gen-thu|box_a9d054|clone"
expect "clone box đã hỏng → 409" "$(jx POST boxes/box_b18f6e/clone '{}' 'j.error.code')" "INVALID"
expect "GET /boxes/:id/resume" "$(jx GET boxes/box_7f3a91/resume - 'j.woke+"|"+Array.isArray(j.recent_execs)+"|"+(j.next.length>0)')" "false|true|true"
expect "POST /boxes/ensure (tạo)" "$(jx POST boxes/ensure '{"name":"smoke-ensure","agent_id":"agt_hark","template":"base"}' 'j.action+"|"+j.created')" "created|true"
expect "POST /boxes/ensure (dùng lại)" "$(jx POST boxes/ensure '{"name":"smoke-ensure","agent_id":"agt_hark"}' 'j.action+"|"+j.created')" "reused|false"
expect "GET /mesh" "$(jx GET mesh - 'j.enabled+"|"+(j.nodes.length>0)+"|"+(j.acl_rules>0)')" "true|true|true"
expect "GET /mesh/config" "$(jx GET mesh/config - '/server_url/.test(j.config)+"|"+(JSON.parse(j.acl).acls.length>0)')" "true|true"
expect "GET /mesh/acl" "$(jx GET mesh/acl - 'Array.isArray(j.notes)+"|"+(j.policy.acls.length>0)')" "true|true"
expect "POST /mesh/keys" "$(jx POST mesh/keys '{"box_id":"box_9a6d13","reusable":false,"ttl_minutes":30}' 'j.key.startsWith("hskey-")+"|"+/tailscale up --login-server/.test(j.command)+"|"+j.ephemeral')" "true|true|true"
expect "error.next khi NOT_FOUND" "$(jx GET boxes/khong-co - 'j.error.code+"|"+(j.error.next.length>0)')" "NOT_FOUND|true"

echo "== v1.4: Sandbox API providers (T2/T3), catalog theo tier, recommend sandbox, lint adapter YAML"
expect "GET /sandbox/providers" "$(jx GET sandbox/providers - 'j.items.length+"|"+j.items.every(p=>p.initials&&p.docs&&p.capabilities&&p.pricing.source&&["live-verified","docs-verified","sdk-source"].includes(p.verification))+"|"+j.items.find(p=>p.id==="prized").verification+"|"+j.items.find(p=>p.id==="upstash-box").mode')" "12|true|live-verified|shim"
expect "sandbox mode: E2B ép dial, T2 auto → dial" "$(jx GET sandbox/providers - 'j.items.find(p=>p.id==="e2b").mode+"|"+j.items.find(p=>p.id==="boat").mode+"|"+j.items.filter(p=>p.connected).length')" "dial|dial|4"
expect "Render: chỉ dial-in, gói giá cố định, free \$0" "$(jx GET sandbox/providers - '(r=>r.mode+"|"+r.dial_only+"|"+r.from_usd_h+"|"+r.sizes.find(z=>z.sku==="1c-2g").price_hour+"|"+r.capabilities.pause)(j.items.find(p=>p.id==="render"))')" "dial|true|0|0.034247|false"
expect "Render: prefs shim vẫn là dial" "$(jx PUT providers/render/prefs '{"sandbox_mode":"shim"}' 'j.sandbox_mode')|$(jx GET sandbox/providers - 'j.items.find(p=>p.id==="render").mode')" "shim|dial"
jx PUT providers/render/prefs '{"sandbox_mode":"auto"}' 'j.sandbox_mode' >/dev/null
expect "sandbox/providers giống core: notes rỗng bị bỏ (omitempty)" "$(jx GET sandbox/providers - 'j.items.some(p=>!("notes" in p))+"|"+j.items.every(p=>p.dial_only!==false)')" "true|true"
expect "GET /providers có group sandbox" "$(jx GET providers - 'j.items.filter(p=>p.group==="sandbox").length+"|"+j.items.filter(p=>p.group==="vps").length+"|"+j.items.find(p=>p.id==="novita").verification')" "12|6|live-verified"
expect "GET /catalog có tier T2/T3 theo giây" "$(jx GET catalog - 'j.items.some(i=>i.tier==="T2"&&i.group==="sandbox"&&i.min_billing_minutes===0)+"|"+j.items.some(i=>i.tier==="T3")+"|"+j.items.filter(i=>i.tier==="T1").every(i=>i.group==="vps")')" "true|true|true"
expect "GET /catalog?tier=T3" "$(jx GET 'catalog?tier=T3' - 'j.items.length>0&&j.items.every(i=>i.tier==="T3")')" "true"
expect "POST /recommend untrusted+fork → sandbox T2, loại theo capability" "$(jx POST recommend '{"requirements":{"untrusted":true,"fork":true,"lifetime":"ephemeral","cpu":2,"ram_mb":2048}}' 'j.options.some(o=>o.kind==="sandbox"&&o.tier&&o.fork&&o.strong_isolation)+"|"+j.rejected.some(r=>r.provider==="daytona"&&/kernel/i.test(r.reason))+"|"+j.rejected.some(r=>r.provider==="runloop"&&/fork/i.test(r.reason))')" "true|true|true"
expect "POST /recommend persistent+public_url → loại vercel/prized" "$(jx POST recommend '{"requirements":{"lifetime":"persistent","public_url":true,"duration_hours":30}}' 'j.rejected.some(r=>r.provider==="vercel")+"|"+j.rejected.some(r=>r.provider==="prized")')" "true|true"
expect "POST /recommend isolation=sandbox" "$(jx POST recommend '{"requirements":{"isolation":"sandbox"}}' 'j.options.length>0&&j.options.every(o=>o.kind==="sandbox")')" "true"
expect "POST /boxes isolation=sandbox → host sandbox" "$(jx POST boxes '{"agent_id":"agt_hark","requirements":{"isolation":"sandbox","untrusted":true}}' 'j.estimate.kind+"|"+(j.host_id||"").startsWith("hst")')" "sandbox|true"
expect "GET /hosts có host sandbox T2 + T3" "$(jx GET hosts - 'j.items.filter(h=>h.billing==="sandbox").map(h=>h.driver).sort().slice(0,2).join(",")')" "sandbox,s*"
expect "PUT prefs sandbox_mode=shim" "$(jx PUT providers/e2b/prefs '{"sandbox_mode":"shim"}' 'j.sandbox_mode')" "shim"
expect "PUT prefs sandbox_mode sai → 400" "$(jx PUT providers/e2b/prefs '{"sandbox_mode":"turbo"}' 'j.error.code')" "INVALID"
jx PUT providers/e2b/prefs '{"sandbox_mode":"dial"}' 'j.sandbox_mode' >/dev/null
expect "POST validate sandbox thiếu trường" "$(jx POST providers/vercel/validate '{"token":"vcl_0123456789abcdef"}' 'j.ok+"|"+j.error_class')" "false|auth"
expect "POST validate sandbox nhiều trường" "$(jx POST providers/vercel/validate '{"token":"{\"token\":\"vcl_0123456789abcdef\",\"project_id\":\"prj_1\"}"}' 'j.ok+"|"+(j.sizes.length>0)+"|"+j.sizes[0].min_billing_minutes')" "true|true|0"
expect "POST /sandbox/adapters/lint thiếu trường" "$(jx POST sandbox/adapters/lint '{"yaml":"id: x\n"}' 'j.ok+"|"+/missing base_url/.test(j.error)')" "false|true"
expect "POST /sandbox/adapters/lint YAML hỏng" "$(jx POST sandbox/adapters/lint '{"yaml":"id: [x"}' 'j.ok')" "false"
expect "POST /sandbox/adapters/lint hợp lệ" "$(jx POST sandbox/adapters/lint '{"yaml":"id: acme\nname: Acme\nbase_url: https://api.acme.dev\nvalidate: {method: GET, path: /x}\ncreate: {method: POST, path: /x}\nget: {method: GET, path: /x}\ndelete: {method: DELETE, path: /x}\nexec: [{method: POST, path: /x}]\nsizes: [{sku: s, cpu: 1, ram_mb: 1024, disk_gb: 5}]\npricing: {cpu_second: 0.00001, gb_second: 0.000003}\n"}' 'j.ok+"|"+j.info.id+"|"+j.info.adapter+"|"+(j.info.from_usd_h>0)')" "true|acme|yaml|true"
expect "POST /sandbox/adapters/lint rỗng → 400" "$(jx POST sandbox/adapters/lint '{"yaml":""}' 'j.error.code')" "INVALID"

echo "== v1.7: ports + Boxmes URL, access, URL token, wake_on_request, app supervisor + log SSE, capabilities"
expect "GET /capabilities" "$(jx GET capabilities - 'j.items.length+"|"+j.items.every(c=>c.wake_via_gateway)+"|"+j.items.find(c=>c.provider==="e2b").wake_on_http_native+"|"+j.items.find(c=>c.provider==="prized").inbound_http')" "18|true|true|false"
expect "GET /boxes/:id/ports (gateway_url + access)" "$(jx GET boxes/box_a9d054/ports - 'j.ports.length+"|"+j.ports[0].port+"|"+j.ports[0].gateway_url+"|"+j.ports[0].access')" "1|3000|https://kecon-story-gen.boxmes.dev/|public"
expect "port token-only → kind gateway, không lộ URL provider" "$(jx GET boxes/box_5e2b70/ports - 'j.ports[0].kind+"|"+j.ports[0].public+"|"+(j.ports[0].url===j.ports[0].gateway_url)')" "gateway|false|true"
expect "PUT ports/:port access=token" "$(jx PUT boxes/box_a9d054/ports/3000 '{"access":"token"}' 'j.access+"|"+j.kind')" "token|gateway"
expect "PUT ports/:port access sai → 400" "$(jx PUT boxes/box_a9d054/ports/3000 '{"access":"open"}' 'j.error.code')" "INVALID"
expect "PUT ports/:port chưa mở → 404" "$(jx PUT boxes/box_a9d054/ports/4321 '{"access":"token"}' 'j.error.code')" "NOT_FOUND"
expect "PUT ports/:port access=public" "$(jx PUT boxes/box_a9d054/ports/3000 '{"access":"public"}' 'j.access')" "public"
TOKJ=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_a9d054/ports/3000/tokens" -H 'content-type: application/json' -d '{"ttl_s":3600,"label":"smoke"}')
TID=$(echo "$TOKJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.id)})')
expect "POST tokens → 201 bxt_ + url ?token= (một lần)" "$(echo "$TOKJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.id.startsWith("utok_")+"|"+j.token.startsWith("bxt_")+"|"+j.url.endsWith("?token="+j.token)+"|"+j.label)})')" "true|true|true|smoke"
expect "GET tokens: port chuyển sang token, không trả giá trị" "$(jx GET boxes/box_a9d054/ports/3000/tokens - 'j.access+"|"+j.items.length+"|"+j.items.every(t=>!("token" in t)&&!("url" in t))')" "token|1|true"
expect "POST tokens ttl sai → 400" "$(jx POST boxes/box_a9d054/ports/3000/tokens '{"ttl_s":5}' 'j.error.code')" "INVALID"
expect "DELETE tokens/:id → revoked_at" "$(jx DELETE "boxes/box_a9d054/ports/3000/tokens/$TID" - '!!j.revoked_at+"|"+j.id')" "true|$TID"
jx PUT boxes/box_a9d054/ports/3000 '{"access":"public"}' 'j.access' >/dev/null
expect "GET tokens (seed: 1 hết hạn + 1 đang dùng)" "$(jx GET boxes/box_c4410f/ports/8080/tokens - 'j.items.length+"|"+j.items.filter(t=>t.expired).length')" "2|1"
expect "POST ports (mở port)" "$(jx POST boxes/box_3f0c88/ports '{"port":8501}' 'j.ports.some(p=>p.port===8501&&p.gateway_url)')" "true"
expect "PATCH box wake_on_request=false" "$(jx PATCH boxes/box_a9d054 '{"wake_on_request":false}' 'j.wake_on_request')" "false"
expect "GET box có wake_on_request + app" "$(jx GET boxes/box_a9d054 - 'j.wake_on_request+"|"+j.app.start')" "false|npm start"
jx PATCH boxes/box_a9d054 '{"wake_on_request":true}' 'j.wake_on_request' >/dev/null
expect "GET /boxes/:id/app" "$(jx GET boxes/box_a9d054/app - 'j.spec.port+"|"+j.status.state+"|"+j.status.ready+"|"+(j.status.restarts>=1)+"|"+j.status.supervisor')" "3000|ready|true|true|boxd"
expect "GET app (box không có app)" "$(jx GET boxes/box_7f3a91/app - 'j.spec+"|"+j.status.state')" "null|none"
expect "POST app/restart → restarts tăng" "$(jx POST boxes/box_a9d054/app/restart - 'j.status.restarts>=2&&j.status.ready')" "true"
expect "POST app/restart không có app → 404" "$(jx POST boxes/box_7f3a91/app/restart - 'j.error.code')" "NOT_FOUND"
expect "GET app/logs (offset)" "$(jx GET boxes/box_a9d054/app/logs - '/\[boxd\]/.test(j.data)+"|"+(j.offset>0)')" "true|true"
OFF=$(jx GET boxes/box_a9d054/app/logs - 'j.offset')
expect "GET app/logs?offset=<cuối> → rỗng" "$(jx GET "boxes/box_a9d054/app/logs?offset=$OFF" - 'JSON.stringify(j.data)+"|"+j.offset')" "\"\"|$OFF"
expect "PUT app thiếu start → 400" "$(jx PUT boxes/box_3f0c88/app '{"port":8501}' 'j.error.code')" "INVALID"
expect "PUT app → starting" "$(jx PUT boxes/box_3f0c88/app '{"start":"streamlit run app.py","port":8501}' 'j.spec.start+"|"+j.status.state+"|"+j.spec.workdir')" "streamlit run app.py|starting|/work"
sse=$(timeout 4 curl -sN "$BASE/api/boxmes/boxes/box_a9d054/app/logs?follow=1" | head -c 400)
echo "$sse" | grep -q "^event: log" && echo "$sse" | grep -q '^data: {"data":' && ok "SSE app/logs?follow=1 (event log)" || bad "SSE app logs: $(echo "$sse" | head -c 120)"
declare -A PORTSWORD=([vi]="Bắt buộc token" [en]="Require token" [zh]="需要令牌" [ja]="トークン必須")
declare -A TABWORD=([vi]='Port \u0026 app' [en]='Ports \u0026 app' [zh]="端口与应用" [ja]="ポートとアプリ")
for l in $LOCALES; do
  body=$(curl -s -b "boxmes_locale=$l" "$BASE/boxes/box_a9d054?tab=ports")
  grep -qF "${TABWORD[$l]}" <<<"$body" && ok "[$l] tab Ports & app có nhãn '${TABWORD[$l]}'" || bad "[$l] thiếu nhãn tab '${TABWORD[$l]}'"
  node -e 'const m=require("./messages/'$l'.json");process.exit(m.ports&&m.ports.requireToken==="'"${PORTSWORD[$l]}"'"&&m.ports.previewCaveat&&m.ports.app.logs&&m.boxDetail.tabs.ports?0:1)' && ok "[$l] chuỗi ports.* đủ" || bad "[$l] thiếu chuỗi ports.*"
done
grep -rqs "preview-caveat" .next/static/chunks && grep -rqs "logs-follow" .next/static/chunks && grep -rqs "issue-token-" .next/static/chunks && ok "bundle có UI ports (preview-caveat, issue-token, logs-follow)" || bad "bundle thiếu UI ports"

echo "== v1.8: gateway domain + private provider previews"
expect "GET /gateway?check=1" "$(jx GET 'gateway?check=1' - 'j.mode+"|"+/^https:\/\/<name>\./.test(j.url_pattern)+"|"+j.reserved.includes("hark")+"|"+j.providers.find(p=>p.provider==="e2b").private_preview+"|"+j.providers.find(p=>p.provider==="prized").preview_host+"|"+j.check.ok')" "host|true|true|true|false|true"
expect "GET /capabilities private_preview" "$(jx GET capabilities - 'j.items.find(c=>c.provider==="e2b").private_preview+"|"+j.items.find(c=>c.provider==="prized").private_preview')" "true|false"
expect "port e2b (token) → provider_preview private" "$(jx GET boxes/box_5e2b70/ports - 'j.ports[0].provider_preview')" "private"
expect "PUT settings gateway.domain sai → 400" "$(jx PUT settings '{"gateway":{"domain":"not a domain","provider_preview":""}}' 'j.error.code')" "INVALID"
expect "PUT settings gateway → lưu + /gateway theo" "$(jx PUT settings '{"gateway":{"domain":"Example.COM","provider_preview":"public"}}' 'j.gateway.domain+"|"+j.gateway.provider_preview')" "example.com|public"
expect "GET /gateway sau khi đổi" "$(jx GET gateway - 'j.domain+"|"+j.domain_source+"|"+j.private_previews')" "example.com|settings|false"
jx PUT settings '{"gateway":{"domain":"","provider_preview":""}}' 'j.gateway.domain' >/dev/null

echo "== v1.9: URL dễ đọc (tên box + nhãn port, alias <key>-<port>)"
expect "ports: name + primary + label + alias" "$(jx GET boxes/box_a9d054/ports - 'j.name+"|"+j.primary_port+"|"+j.ports[0].primary+"|"+j.ports[0].label+"|"+/^https:\/\/[0-9a-f]{20}-3000\./.test(j.ports[0].alias_url)')" "kecon-story-gen|3000|true|web|true"
expect "POST ports {port,label} → <name>-<label>" "$(jx POST boxes/box_a9d054/ports '{"port":5432,"label":"pg"}' 'j.ports[0].port+"|"+j.ports[0].gateway_url+"|"+/[0-9]/.test(j.ports[0].gateway_url.split("//")[1].split(".")[0])')" "5432|https://kecon-story-gen-pg.boxmes.dev/|false"
expect "PUT ports/:port {label}" "$(jx PUT boxes/box_a9d054/ports/5432 '{"label":"db"}' 'j.label+"|"+j.url')" "db|https://kecon-story-gen-db.boxmes.dev/"
expect "PUT label trùng port khác → 400" "$(jx PUT boxes/box_a9d054/ports/5432 '{"label":"web"}' 'j.error.code')" "INVALID"
expect "PUT label là số → 400" "$(jx PUT boxes/box_a9d054/ports/5432 '{"label":"5432"}' 'j.error.code')" "INVALID"
expect "PATCH subdomain dành riêng → 400" "$(jx PATCH boxes/box_a9d054 '{"subdomain":"hark"}' 'j.error.code')" "INVALID"
expect "PATCH subdomain đã có người dùng → 400" "$(jx PATCH boxes/box_a9d054 '{"subdomain":"hark-research"}' 'j.error.code+"|"+/hark-research-blue/.test(j.error.hint)')" "INVALID|true"
expect "PATCH subdomain → đổi tên" "$(jx PATCH boxes/box_a9d054 '{"subdomain":"Kể Chuyện"}' 'j.subdomain')" "ke-chuyen"
expect "ports theo tên mới" "$(jx GET boxes/box_a9d054/ports - 'j.ports.find(p=>p.port===3000).gateway_url')" "https://ke-chuyen.boxmes.dev/"
jx PATCH boxes/box_a9d054 '{"subdomain":"kecon-story-gen"}' 'j.subdomain' >/dev/null
grep -rqs "box-name-input" .next/static/chunks && grep -rqs "edit-label-" .next/static/chunks && ok "bundle có UI tên box + nhãn port" || bad "bundle thiếu UI tên box / nhãn port"
declare -A GWWORD=([vi]="Gateway domain" [en]="Gateway domain" [zh]="网关域名" [ja]="ゲートウェイドメイン")
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");process.exit(m.gateway&&m.gateway.title==="'"${GWWORD[$l]}"'"&&m.gateway.previewHint&&m.gateway.reserved&&m.gateway.reachable.includes("{ms}")&&m.ports.previewPrivate?0:1)' && ok "[$l] chuỗi gateway.* đủ" || bad "[$l] thiếu chuỗi gateway.*"
done

echo "== v1.10: truy cập box (ticket một lần, terminal bền, access, forward-ports, SSH keys)"
expect "GET /boxes/:id/access" "$(jx GET boxes/box_a9d054/access - 'j.name+"|"+j.host+"|"+j.link+"|"+j.tcp.allowed_ports.includes(2222)+"|"+j.tcp.allowed_ports.includes(3000)+"|"+/ProxyCommand box ssh-proxy %h/.test(j.ssh.config)+"|"+(j.commands.forward==="box forward kecon-story-gen <remote-port> [local-port]")+"|"+j.terminal.detach_ttl_s')" "kecon-story-gen|kecon-story-gen.boxmes.dev|boxd|true|true|true|true|600"
expect "access: box chỉ exec → link none + note" "$(jx GET boxes/box_u5b3c1/access - 'j.link+"|"+(j.notes.length>0)')" "none|true"
TK=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_a9d054/tickets" -H 'content-type: application/json' -d '{"purpose":"terminal"}')
expect "POST tickets terminal → 201 bxa_ + ?ticket= + core_url wss + 60 s" "$(echo "$TK" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const ttl=Math.round((Date.parse(j.expires_at)-Date.parse(j.created_at))/1000);console.log(j.ticket.startsWith("bxa_box_a9d054_")+"|"+j.url.endsWith("?ticket="+j.ticket)+"|"+j.core_url.startsWith("wss://")+"|"+ttl+"|"+j.purpose+"|"+j.ticket.startsWith(j.prefix))})')" "true|true|true|60|terminal|true"
SID=$(echo "$TK" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).session_id))')
expect "GET terminals (phiên mới + detach_ttl_s)" "$(jx GET boxes/box_a9d054/terminals - 'j.detach_ttl_s+"|"+j.items.some(t=>t.id==="'"$SID"'"&&t.viewers===1)+"|"+(j.items.length>=3)')" "600|true|true"
expect "POST tickets terminal + session_id → gắn lại cùng phiên" "$(jx POST boxes/box_a9d054/tickets "{\"purpose\":\"terminal\",\"session_id\":\"$SID\"}" 'j.session_id+"|"+/[?&]session=/.test(j.url)')" "$SID|true"
expect "GET tickets: không trả giá trị ticket" "$(jx GET boxes/box_a9d054/tickets - '(j.items.length>=5)+"|"+j.items.every(t=>!("ticket" in t)&&!("url" in t)&&t.prefix.startsWith("bxa_"))')" "true|true"
expect "POST tickets purpose sai → 400" "$(jx POST boxes/box_a9d054/tickets '{"purpose":"vnc"}' 'j.error.code')" "INVALID"
expect "POST tickets ttl_s=5 → 400" "$(jx POST boxes/box_a9d054/tickets '{"purpose":"ssh","ttl_s":5}' 'j.error.code')" "INVALID"
expect "POST tickets tcp port chưa cho phép → 403" "$(jx POST boxes/box_a9d054/tickets '{"purpose":"tcp","port":9999}' 'j.error.code')" "POLICY_DENIED"
expect "POST tickets tcp allow=true → thêm port" "$(jx POST boxes/box_a9d054/tickets '{"purpose":"tcp","port":9999,"allow":true}' 'j.port+"|"+/\/\.boxmes\/tcp\?port=9999&ticket=bxa_/.test(j.url)')" "9999|true"
expect "POST tickets ssh → command" "$(jx POST boxes/box_a9d054/tickets '{"purpose":"ssh"}' '/^ssh -p 2222 bxa_/.test(j.command)')" "true"
expect "POST forward-ports" "$(jx POST boxes/box_a9d054/forward-ports '{"port":5433}' 'j.allowed_ports.includes(5433)+"|"+j.allowed_ports.includes(9999)')" "true|true"
expect "POST forward-ports port sai → 400" "$(jx POST boxes/box_a9d054/forward-ports '{"port":70000}' 'j.error.code')" "INVALID"
expect "PATCH forward_ports → gỡ port" "$(jx PATCH boxes/box_a9d054 '{"forward_ports":[5433]}' 'j.forward_ports.join(",")')" "5433"
expect "access sau PATCH" "$(jx GET boxes/box_a9d054/access - 'j.tcp.allowed_ports.includes(9999)+"|"+j.tcp.allowed_ports.includes(5433)')" "false|true"
jx PATCH boxes/box_a9d054 '{"forward_ports":[]}' 'j.id' >/dev/null
expect "DELETE terminals/:sid → killed 1" "$(jx DELETE "boxes/box_a9d054/terminals/$SID" - 'j.killed')" "1"
expect "DELETE terminals/không-có → 404" "$(jx DELETE boxes/box_a9d054/terminals/term_nope - 'j.error.code')" "NOT_FOUND"
expect "DELETE tickets/all → thu hồi tất cả" "$(jx DELETE boxes/box_a9d054/tickets/all - '(j.revoked>=4)')" "true"
expect "GET tickets sau thu hồi" "$(jx GET boxes/box_a9d054/tickets - 'j.items.every(t=>t.revoked_at)+"|"+j.items.every(t=>!t.live)')" "true|true"
expect "POST tickets box đã hỏng → 404" "$(jx POST boxes/box_b18f6e/tickets '{"purpose":"terminal"}' 'j.error.code')" "NOT_FOUND"
expect "GET /ssh" "$(jx GET ssh - 'j.host_key_alias+"|"+j.host_key_fingerprint.startsWith("SHA256:")+"|"+j.proxy_command')" "boxmes-ssh|true|box ssh-proxy %h"
expect "GET /ssh/keys" "$(jx GET ssh/keys - 'j.items.length+"|"+j.items[0].fingerprint.startsWith("SHA256:")')" "1|true"
expect "POST /ssh/keys sai → 400" "$(jx POST ssh/keys '{"name":"x","public_key":"not a key"}' 'j.error.code')" "INVALID"
KJ=$(curl -s -X POST "$BASE/api/boxmes/ssh/keys" -H 'content-type: application/json' -d '{"name":"smoke","public_key":"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISmokeTestKeyOnly0123456789abcdef smoke@ci"}')
KID=$(echo "$KJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
expect "POST /ssh/keys → 201" "$(echo "$KJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.id.startsWith("sshk_")+"|"+j.name+"|"+j.fingerprint.startsWith("SHA256:"))})')" "true|smoke|true"
expect "POST /ssh/keys trùng → trả key cũ (idempotent)" "$(jx POST ssh/keys '{"name":"again","public_key":"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISmokeTestKeyOnly0123456789abcdef smoke@ci"}' 'j.id+"|"+j.name')" "$KID|smoke"
expect "DELETE /ssh/keys/:id" "$(jx DELETE "ssh/keys/$KID" - 'j.deleted')" "true"
r=$(curl -s -X POST -b boxmes_locale=ja "$BASE/api/boxmes/boxes/box_a9d054/tickets" -H 'content-type: application/json' -d '{"purpose":"vnc"}')
grep -qF "不明なチケット用途" <<<"$r" && ok "[ja] lỗi ticket được dịch" || bad "[ja] lỗi ticket: $r"
declare -A ACCWORD=([vi]="Truy cập" [en]="Access" [zh]="访问" [ja]="アクセス")
for l in $LOCALES; do
  body=$(curl -s -b "boxmes_locale=$l" "$BASE/boxes/box_a9d054?tab=access")
  grep -qF "${ACCWORD[$l]}" <<<"$body" && ok "[$l] tab Truy cập có nhãn '${ACCWORD[$l]}'" || bad "[$l] thiếu nhãn tab '${ACCWORD[$l]}'"
  node -e 'const m=require("./messages/'$l'.json");process.exit(m.boxDetail.tabs.access==="'"${ACCWORD[$l]}"'"&&m.access.revokeAll&&m.access.sshConfig&&m.access.state.live&&m.sshKeys.title&&m.terminal.newSession&&m.terminal.modeView&&m.terminal.wakeNotice&&m.terminal.mockNotice&&m.terminal.reattached.includes("{bytes}")?0:1)' && ok "[$l] chuỗi access.* / sshKeys.* / terminal v1.10 đủ" || bad "[$l] thiếu chuỗi v1.10"
done
grep -rqs "terminal-session-picker" .next/static/chunks && grep -rqs "proto" .next/static/chunks && grep -rqs "access-revoke-all" .next/static/chunks && grep -rqs "ssh-key-add" .next/static/chunks && ok "bundle có UI terminal v1.10 + Truy cập + SSH keys" || bad "bundle thiếu UI v1.10"
if grep -rqs 'terminal?cols=' .next/static/chunks; then bad "bundle còn URL terminal cũ (không ticket)"; else ok "bundle không còn URL terminal không ticket"; fi

echo "== v1.11: truy cập P1 (browser CDP, desktop VNC + share link, SSH cert, SFTP)"
expect "GET /boxes/:id/access có cdp + desktop + lệnh v1.11" "$(jx GET boxes/box_a9d054/access - 'j.cdp.start+"|"+j.desktop.start+"|"+j.cdp.url.includes("/.boxmes/cdp")+"|"+j.desktop.page.includes("/.boxmes/desktop")+"|"+(j.commands.sftp||"").startsWith("box sftp ")+"|"+(j.commands.ssh_cert||"").startsWith("box ssh-cert ")+"|"+(j.commands.desktop_share||"").includes("--share")')" "POST /v1/boxes/box_a9d054/browser|POST /v1/boxes/box_a9d054/desktop|true|true|true|true|true"
expect "GET browser (box ngủ → note, không khởi động)" "$(jx GET boxes/box_2c81e4/browser - 'j.running+"|"+/POST \/v1\/boxes\/\{id\}\/browser/.test(j.note||"")')" "false|true"
BJ=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_7f3a91/browser" -H 'content-type: application/json' -d '{"ttl_s":900}')
expect "POST browser → 201 cdp_url wss + ?ticket=bxa_ + http_url + 900 s" "$(echo "$BJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const ttl=Math.round((Date.parse(j.expires_at)-Date.now())/1000);console.log(j.running+"|"+/^wss:\/\/[^/]+\/\.boxmes\/cdp\?ticket=bxa_/.test(j.cdp_url)+"|"+j.http_url.startsWith("https://")+"|"+j.core_url.includes("/v1/boxes/box_7f3a91/cdp")+"|"+(ttl>880&&ttl<=900)+"|"+j.started+"|"+(j.start_ms>0)+"|"+j.ticket_id.startsWith("tkt_"))})')" "true|true|true|true|true|true|true|true"
expect "GET browser sau POST → running + version" "$(jx GET boxes/box_7f3a91/browser - 'j.running+"|"+!!j.version.Browser+"|"+j.port')" "true|true|9222"
expect "POST browser lần 2 → không khởi động lại" "$(jx POST boxes/box_7f3a91/browser '{}' 'j.started')" "false"
expect "POST browser ttl_s=5 → 400" "$(jx POST boxes/box_7f3a91/browser '{"ttl_s":5}' 'j.error.code')" "INVALID"
expect "tickets có bản ghi cdp (không có giá trị ticket)" "$(jx GET boxes/box_7f3a91/tickets - 'j.items.some(t=>t.purpose==="cdp")+"|"+j.items.every(t=>!("ticket" in t))')" "true|true"
expect "DELETE browser → stopped" "$(jx DELETE boxes/box_7f3a91/browser - 'j.stopped')" "true"
expect "GET browser sau DELETE" "$(jx GET boxes/box_7f3a91/browser - 'j.running')" "false"
DJ=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_7f3a91/desktop" -H 'content-type: application/json' -d '{"view_only":true}')
expect "POST desktop view_only → viewer_url /.boxmes/desktop?ticket= &view_only=1 + vnc_url wss" "$(echo "$DJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const ttl=Math.round((Date.parse(j.expires_at)-Date.now())/1000);console.log(j.running+"|"+/\/\.boxmes\/desktop\?ticket=bxa_[^&]+&view_only=1$/.test(j.viewer_url)+"|"+/^wss:.*\/\.boxmes\/vnc\?ticket=bxa_/.test(j.vnc_url)+"|"+j.view_only+"|"+(ttl>50&&ttl<=60)+"|"+j.width+"x"+j.height)})')" "true|true|true|true|true|1280x800"
expect "GET desktop → running + display" "$(jx GET boxes/box_7f3a91/desktop - 'j.running+"|"+j.display+"|"+j.vnc_server')" "true|:99|x11vnc"
SJ=$(curl -s -X POST "$BASE/api/boxmes/boxes/box_7f3a91/desktop/shares" -H 'content-type: application/json' -d '{"ttl_s":3600}')
SHID=$(echo "$SJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')
expect "POST desktop/shares → 201 bxs_ URL, mặc định chỉ xem" "$(echo "$SJ" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.id.startsWith("shr_")+"|"+/\/\.boxmes\/desktop\?share=bxs_box_7f3a91_/.test(j.url)+"|"+j.view_only+"|"+j.prefix.startsWith("bxs_"))})')" "true|true|true|true"
expect "POST desktop/shares view_only=false" "$(jx POST boxes/box_7f3a91/desktop/shares '{"ttl_s":900,"view_only":false}' 'j.view_only')" "false"
expect "POST desktop/shares ttl_s=10 → 400" "$(jx POST boxes/box_7f3a91/desktop/shares '{"ttl_s":10}' 'j.error.code')" "INVALID"
expect "GET desktop/shares: không có URL" "$(jx GET boxes/box_7f3a91/desktop/shares - 'j.items.length+"|"+j.items.every(s=>!("url" in s))')" "2|true"
expect "DELETE desktop/shares/:id → revoked 1" "$(jx DELETE "boxes/box_7f3a91/desktop/shares/$SHID" - 'j.revoked')" "1"
expect "DELETE desktop/shares/all → revoked 1 (còn lại)" "$(jx DELETE boxes/box_7f3a91/desktop/shares/all - 'j.revoked')" "1"
expect "DELETE desktop/shares/không-có → 404" "$(jx DELETE boxes/box_7f3a91/desktop/shares/shr_nope - 'j.error.code')" "NOT_FOUND"
expect "DELETE desktop → stopped" "$(jx DELETE boxes/box_7f3a91/desktop - 'j.stopped')" "true"
expect "POST desktop box đã hỏng → 404" "$(jx POST boxes/box_b18f6e/desktop '{}' 'j.error.code')" "NOT_FOUND"
expect "POST /ssh/certs → 201 cert-v01 + principals + command --anon" "$(jx POST ssh/certs '{"box":"box_a9d054","public_key":"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISmokeTestKeyOnly0123456789abcdef smoke@ci","ttl_s":43200}' '/-cert-v01@openssh\.com /.test(j.certificate)+"|"+j.principals.includes("box_a9d054")+"|"+j.command.includes("box ssh-proxy --anon %h")+"|"+j.user_ca.startsWith("ssh-ed25519 ")+"|"+Math.round((Date.parse(j.valid_before)-Date.now())/3600000)')" "true|true|true|true|12"
expect "POST /ssh/certs ttl_s > 12 h → 400" "$(jx POST ssh/certs '{"box":"box_a9d054","public_key":"ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAISmokeTestKeyOnly0123456789abcdef smoke@ci","ttl_s":50000}' 'j.error.code')" "INVALID"
expect "POST /ssh/certs key sai → 400" "$(jx POST ssh/certs '{"box":"box_a9d054","public_key":"nope"}' 'j.error.code')" "INVALID"
expect "POST /ssh/certs thiếu box → 400" "$(jx POST ssh/certs '{"public_key":"nope"}' 'j.error.code')" "INVALID"
r=$(curl -s -X POST -b boxmes_locale=zh "$BASE/api/boxmes/boxes/box_7f3a91/desktop/shares" -H 'content-type: application/json' -d '{"ttl_s":10}')
grep -qF "分享链接 ttl_s 超出范围" <<<"$r" && ok "[zh] lỗi share link được dịch" || bad "[zh] lỗi share: $r"
declare -A DESKWORD=([vi]="Màn hình" [en]="Desktop" [zh]="桌面" [ja]="デスクトップ")
declare -A BRWORD=([vi]="Trình duyệt" [en]="Browser" [zh]="浏览器" [ja]="ブラウザ")
for l in $LOCALES; do
  for tab in desktop browser access; do
    body=$(curl -s -b "boxmes_locale=$l" "$BASE/boxes/box_a9d054?tab=$tab")
    grep -qF "${DESKWORD[$l]}" <<<"$body" && grep -qF "${BRWORD[$l]}" <<<"$body" && ok "[$l] ?tab=$tab có nhãn '${DESKWORD[$l]}' + '${BRWORD[$l]}'" || bad "[$l] ?tab=$tab thiếu nhãn tab v1.11"
  done
  node -e 'const m=require("./messages/'$l'.json");process.exit(m.boxDetail.tabs.desktop==="'"${DESKWORD[$l]}"'"&&m.boxDetail.tabs.browser==="'"${BRWORD[$l]}"'"&&m.desktop.createShare&&m.desktop.shareState.revoked&&m.desktop.mockNotice&&m.desktop.revokedN.includes("{viewers}")&&m.browser.lang.puppeteer&&m.browser.endpointDesc.includes("{when}")&&m.access.cert&&m.access.sftp&&m.access.certValid.includes("{principals}")?0:1)' && ok "[$l] chuỗi desktop.* / browser.* / access cert+sftp v1.11 đủ" || bad "[$l] thiếu chuỗi v1.11"
done
grep -rqs "desktop-connect" .next/static/chunks && grep -rqs "desktop-share-create" .next/static/chunks && grep -rqs "browser-snippets" .next/static/chunks && grep -rqs "connectOverCDP" .next/static/chunks && grep -rqs "access-cert-issue" .next/static/chunks && grep -rqs "access-sftp" .next/static/chunks && ok "bundle có UI Màn hình + share link + Trình duyệt + SSH cert + SFTP v1.11" || bad "bundle thiếu UI v1.11"

echo "== v2.5: desktop theo box (capabilities.desktop, 422 DESKTOP_UNSUPPORTED thay vì PROVIDER_FAILED)"
expect "GET /boxes/:id (Prized) → capabilities.desktop không hỗ trợ, no_root" "$(jx GET boxes/box_p2b7d4 - 'j.capabilities.desktop.supported+"|"+j.capabilities.desktop.reason+"|"+j.capabilities.desktop.source')" "false|no_root|probe"
expect "GET /boxes/:id (Hetzner) → desktop installable" "$(jx GET boxes/box_7f3a91 - 'j.capabilities.desktop.supported+"|"+j.capabilities.desktop.reason')" "true|installable"
expect "GET /boxes (E2B ngủ/chạy) → có capabilities.desktop" "$(jx GET boxes - 'j.items.find(b=>b.id==="box_5e2b70").capabilities.desktop.supported+"|"+j.items.find(b=>b.id==="box_p2b7d4").capabilities.desktop.supported')" "true|false"
expect "GET desktop (Prized) → capability + alternatives (VPS + sandbox có sudo, không có prized/local)" "$(jx GET boxes/box_p2b7d4/desktop - 'j.capability.supported+"|"+j.capability.alternatives.includes("e2b")+"|"+j.capability.alternatives.includes("hetzner")+"|"+!j.capability.alternatives.includes("prized")+"|"+!j.capability.alternatives.includes("local")')" "false|true|true|true|true"
expect "POST desktop (Prized) → 422 DESKTOP_UNSUPPORTED + details + next box_up, không fail-over/retry" "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/boxmes/boxes/box_p2b7d4/desktop" -H 'content-type: application/json' -d '{}')|$(jx POST boxes/box_p2b7d4/desktop '{}' 'j.error.code+"|"+j.error.details.reason+"|"+j.error.details.provider+"|"+j.error.next.some(n=>n.startsWith("box_up(provider="))+"|"+!JSON.stringify(j.error).includes("fails over")+"|"+!("retry_after_s" in j.error)')" "422|DESKTOP_UNSUPPORTED|no_root|prized|true|true|true"
expect "POST desktop (Prized) không để lại ticket vnc" "$(jx GET boxes/box_p2b7d4/tickets - 'j.items.filter(t=>t.purpose==="vnc").length')" "0"
for l in $LOCALES; do
  declare -A DUWORD=([vi]="không chạy được desktop" [en]="cannot run a desktop" [zh]="无法运行桌面" [ja]="デスクトップを実行できません")
  r=$(curl -s -X POST -b "boxmes_locale=$l" "$BASE/api/boxmes/boxes/box_p2b7d4/desktop" -H 'content-type: application/json' -d '{}')
  grep -qF "${DUWORD[$l]}" <<<"$r" && grep -qF "base-bhij" <<<"$r" && ok "[$l] 422 DESKTOP_UNSUPPORTED được dịch" || bad "[$l] 422 desktop: ${r:0:160}"
  node -e 'const m=require("./messages/'$l'.json");const u=m.desktop.unsupported;process.exit(u&&u.title&&u.reason.no_root.includes("{provider}")&&u.reason.no_package_manager&&u.reason.install_off&&u.createOn.includes("{provider}")&&u.openTerminal&&u.stillWorks?0:1)' && ok "[$l] chuỗi desktop.unsupported.* đủ" || bad "[$l] thiếu chuỗi desktop.unsupported"
  check_page "$l" "/boxes/box_p2b7d4?tab=desktop"
done
grep -rqs "desktop-unsupported" .next/static/chunks && grep -rqs "desktop-error" .next/static/chunks && grep -rqs "DESKTOP_UNSUPPORTED" .next/static/chunks && ok "bundle có trạng thái 'không chạy được desktop' + lỗi trong khung" || bad "bundle thiếu UI desktop v2.5"

echo "== v2.2: tài khoản nhà cung cấp (M29) + sandbox nhiều khoá (M29-S), quên/đặt lại mật khẩu, xác thực email"
A="$BASE/api/boxmes/admin"
J='content-type: application/json'
r=$(curl -s "$A/providers"); grep -q '"summary"' <<<"$r" && grep -q '"balance_by_currency"' <<<"$r" && ok "GET /admin/providers (KPI + USD + tiền gốc)" || bad "admin/providers: ${r:0:200}"
r=$(curl -s "$A/providers/hetzner"); grep -q '"strategy_config"' <<<"$r" && grep -q '"drain_first"' <<<"$r" && ! grep -q '"token"' <<<"$r" && ok "GET /admin/providers/hetzner (5 chiến lược, không lộ token)" || bad "provider detail: ${r:0:200}"
r=$(curl -s -X POST -H "$J" "$A/providers/hetzner/accounts/validate" -d '{"token":"hcloud_smoke_0123456789","external_id":"project-1"}'); grep -q '"duplicates"' <<<"$r" && ok "validate báo trùng external_id" || bad "validate: $r"
r=$(curl -s -X POST -H "$J" "$A/providers/hetzner/accounts" -d '{"label":"Smoke","token":"hcloud_smoke_0123456789","currency":"EUR"}'); id=$(grep -o '"id":"pa_[^"]*"' <<<"$r" | head -1 | cut -d'"' -f4)
[ -n "$id" ] && ! grep -q 'hcloud_smoke' <<<"$r" && ok "tạo tài khoản $id (chỉ fingerprint)" || bad "create: ${r:0:200}"
code=$(curl -s -o /dev/null -w '%{http_code}' -X PATCH -H "$J" "$A/providers/hetzner/accounts/$id" -d '{"balance":120,"priority":5,"limits":{"servers":10}}'); [ "$code" = 200 ] && ok "PATCH số dư/ưu tiên/hạn mức" || bad "patch $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$A/providers/hetzner/accounts/$id/drain"); [ "$code" = 200 ] && ok "drain" || bad "drain $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H "$J" "$A/providers/hetzner/strategy" -d '{"strategy":"round_robin","sticky_minutes":15}'); [ "$code" = 200 ] && ok "PUT strategy round_robin" || bad "strategy $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT -H "$J" "$A/providers/hetzner/strategy" -d '{"strategy":"nope"}'); [ "$code" = 400 ] && ok "strategy lạ → 400" || bad "strategy lạ $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$A/providers/hetzner/accounts/$id"); [ "$code" = 204 ] && ok "DELETE (lưu trữ) → 204" || bad "delete $code"
r=$(curl -s "$A/providers/e2b/sandbox"); grep -q '"concurrent_limit"' <<<"$r" && grep -q '"limit_group"' <<<"$r" && grep -q '"not_listed"\|"missing"' <<<"$r" && ok "GET /providers/e2b/sandbox (slot + nhóm + ma trận template)" || bad "sandbox: ${r:0:200}"
r=$(curl -s -X POST "$A/providers/e2b/accounts/pa_e2b_default/templates/sync"); grep -q '"added"' <<<"$r" && ok "templates/sync" || bad "sync: ${r:0:200}"
code=$(curl -s -o /dev/null -w '%{http_code}' "$A/providers/hetzner/sandbox"); [ "$code" = 400 ] && ok "sandbox của provider VPS → 400" || bad "vps sandbox $code"
r=$(curl -s "$A/infra/alerts?status=all"); grep -q '"level"' <<<"$r" && ok "GET /admin/infra/alerts" || bad "alerts: ${r:0:200}"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$A/infra/alerts/single_account%7Cvultr/ack"); [ "$code" = 200 ] && ok "ack cảnh báo (id URL-encoded)" || bad "ack $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "$J" "$BASE/api/boxmes/auth/password/forgot" -d '{"email":"a@b.co"}'); [ "$code" = 202 ] && ok "forgot → 202" || bad "forgot $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "$J" "$BASE/api/boxmes/auth/password/reset" -d '{"token":"ok","password":"12345678"}'); [ "$code" = 200 ] && ok "reset (8 ký tự, khớp core) → 200" || bad "reset $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "$J" "$BASE/api/boxmes/auth/verify-email" -d '{"token":"bad"}'); [ "$code" = 400 ] && ok "verify-email token hỏng → 400" || bad "verify $code"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const s=["priority","weighted","round_robin","least_used","drain_first"];process.exit(s.every(k=>m.pa.strategy[k]&&m.pa.strategyDesc[k])&&m.pa.sbx.syncAll&&m.pa.add.stepName3&&m.authFlow.resetTitle&&m.login.forgot?0:1)' && ok "[$l] chuỗi pa.* (5 chiến lược) + authFlow.*" || bad "[$l] thiếu chuỗi v2.2"
done
grep -rqs "data-abuse-form" .next/static/chunks && grep -rqs "data-managed-infra" .next/static/chunks && ok "bundle có form /abuse + onboarding SaaS" || bad "bundle thiếu form /abuse / onboarding SaaS"
grep -rqs "data-template-matrix" .next/static/chunks && grep -rqs "data-add-account-dialog" .next/static/chunks && grep -rqs "data-forgot-password" .next/static/chunks && ok "bundle có UI tài khoản provider + ma trận template + quên mật khẩu" || bad "bundle thiếu UI v2.2"

echo "== v2.4: Hạ tầng dạng bảng (nhiều API key mỗi provider)"
r=$(curl -s "$A/providers")
node -e 'const d=JSON.parse(process.argv[1]);const g=id=>d.items.find(x=>x.id===id)||{};const e=g("e2b"),n=g("novita"),p=g("prized"),h=g("hetzner");process.exit(e.accounts_total>=4&&e.accounts_broken>=1&&e.primary_account&&e.primary_account.id&&e.slots_limit>0&&n.accounts_total>=2&&n.accounts_broken>=1&&p.accounts_broken>=1&&h.accounts_disabled>=1&&d.items.some(x=>x.accounts_total===0)?0:1)' "$r" && ok "GET /admin/providers: tóm tắt v2.4 (key lỗi, key chính, slot, provider chưa kết nối)" || bad "tóm tắt v2.4: ${r:0:300}"
grep -rqs "data-provider-table" .next/static/chunks && grep -rqs "data-accounts-subtable" .next/static/chunks && grep -rqs "data-expand-provider" .next/static/chunks && grep -rqs "data-view-toggle" .next/static/chunks && grep -rqs "data-set-primary" .next/static/chunks && ok "bundle có bảng provider + bảng key mở tại chỗ + công tắc Bảng/Thẻ" || bad "bundle thiếu bảng Hạ tầng v2.4"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json").ptable;process.exit(m&&m.addKey&&m.connect&&m.col.keys&&m.state.unconfigured&&m.viewMode.table&&m.setPrimary?0:1)' && ok "[$l] chuỗi ptable.*" || bad "[$l] thiếu chuỗi ptable"
done

echo "== v2.3: đọc số dư qua API (Runpod) + lịch sử số dư (M29 pha B)"
r=$(curl -s "$A/providers/runpod"); grep -q '"balance_api":true' <<<"$r" && grep -q '"balance_source":"api"' <<<"$r" && grep -q '"balance_stale":true' <<<"$r" && ok "GET /admin/providers/runpod (balance_api, api, stale)" || bad "runpod: ${r:0:200}"
expect "lịch sử số dư tài khoản (7 ngày)" "$(curl -s "$A/providers/runpod/accounts/pa_runpod_default/balance/history?days=7" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.days+"|"+j.balance_api+"|"+(j.points.length>100)+"|"+j.points.every(p=>p.source&&p.burn_per_hour_usd>=0)+"|"+(j.spent>0))})')" "7|true|true|true|true"
expect "điểm cuối 'cũ' khi đọc lỗi" "$(curl -s "$A/providers/runpod/accounts/pa_5e7a90/balance/history?days=1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const l=j.points[j.points.length-1];console.log(j.stale+"|"+l.stale+"|"+(!!l.error))})')" "true|true|true"
expect "lịch sử cấp provider (bucket 1 h)" "$(curl -s "$A/providers/runpod/balance/history?days=7" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);const l=j.points[j.points.length-1];console.log(j.bucket_s+"|"+j.accounts.length+"|"+l.accounts+"|"+l.stale_accounts)})')" "3600|2|2|1"
expect "nhập tay cũng có lịch sử (ước tính)" "$(curl -s "$A/providers/vultr/accounts/pa_vultr_default/balance/history?days=1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);console.log(j.balance_api+"|"+j.source+"|"+(j.points.length>0))})')" "false|manual|true"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");process.exit(m.pa.bal.title&&m.pa.bal.stale&&m.pa.bal.staleHint.includes("{error}")&&m.pa.bal.runwayTrend7d&&m.pa.alerts.type.balance_read_failed&&m.pa.caps.apiHint.includes("{min}")?0:1)' && ok "[$l] chuỗi pa.bal.* v2.3" || bad "[$l] thiếu chuỗi v2.3"
done
grep -rqs "data-balance-chart" .next/static/chunks && grep -rqs "data-runway-trend" .next/static/chunks && grep -rqs "data-balance-stale" .next/static/chunks && ok "bundle có biểu đồ số dư + xu hướng runway + badge cũ" || bad "bundle thiếu UI v2.3"

echo "== v2.1: thanh toán — ví credit, checkout (fake), tự nạp, giao dịch, hoá đơn, cổng, admin tặng credit, 402 / public / 429"
B="$BASE/api/boxmes/billing"
expect "GET /billing (ws_default unlimited → không tính phí)" "$(jx GET billing - 'j.enabled+"|"+j.billable+"|"+j.plan')" "true|false|unlimited"
expect "GET /billing kecon (pro, đã nạp)" "$(jx GET 'billing?workspace=ws_kecon' - 'j.billable+"|"+j.balance_credits+"|"+j.packs.map(p=>p.id).join(",")+"|"+j.tier.unlocked+"|"+j.auto_topup.enabled+"|"+(j.runway_days>0)+"|"+(j.free_credit_credits>0)')" "true|1437|5,20,50,100,500|true|true|true|true"
expect "GET /billing acme (free, hết tiền)" "$(jx GET 'billing?workspace=ws_acme' - 'j.payment_required+"|"+j.tier.unlocked+"|"+!!j.service_grace_until+"|"+j.plans.map(p=>p.plan+":"+p.usd_month).join(",")')" "true|false|true|pro:20,team:99"
expect "transactions?type=topup" "$(jx GET 'billing/transactions?workspace=ws_kecon&type=topup' - 'j.items.length+"|"+j.items.every(x=>x.type==="topup"&&x.amount_credits>0)')" "2|true"
expect "invoices (PDF url)" "$(jx GET 'billing/invoices?workspace=ws_kecon' - 'j.items.length+"|"+j.items.every(i=>i.url&&i.amount_cents>0)')" "2|true"
r=$(curl -s -D - -o /tmp/smoke-402.json -X POST -H "$J" "$BASE/api/boxmes/boxes?workspace=ws_acme" -d '{"agent_id":"agt_hark","template":"base"}')
grep -q "^HTTP/1.1 402" <<<"$r" && grep -q '"PAYMENT_REQUIRED"' /tmp/smoke-402.json && grep -q '"billing_url"' /tmp/smoke-402.json && grep -q '"packs"' /tmp/smoke-402.json && ok "POST /boxes ví rỗng → 402 PAYMENT_REQUIRED (details + packs)" || bad "402: $(head -c 200 /tmp/smoke-402.json)"
expect "wake khi ví rỗng → 402" "$(jx POST 'boxes/box_7f3a91/wake?workspace=ws_acme' - 'j.error.code')" "PAYMENT_REQUIRED"
expect "checkout cả pack lẫn plan → 400" "$(jx POST 'billing/checkout?workspace=ws_acme' '{"pack":"5","plan":"pro"}' 'j.error.code')" "INVALID"
expect "checkout gói lạ → 400" "$(jx POST 'billing/checkout?workspace=ws_acme' '{"pack":"7"}' 'j.error.code')" "INVALID"
expect "checkout ws unlimited → 400" "$(jx POST billing/checkout '{"pack":"5"}' 'j.error.code')" "INVALID"
expect "checkout pack 5 (fake → succeeded)" "$(jx POST 'billing/checkout?workspace=ws_acme' '{"pack":"5"}' 'j.status+"|"+j.kind+"|"+j.credits+"|"+j.billing.payment_required+"|"+j.billing.tier.unlocked')" "succeeded|pack|500|false|false"
expect "public=true khi chưa đủ \$10 → 403 public_url" "$(jx POST 'boxes?workspace=ws_acme' '{"agent_id":"agt_hark","template":"base","public":true}' 'j.error.code+"|"+j.error.details.quota')" "QUOTA_EXCEEDED|public_url"
expect "nạp thêm \$5 → mở bậc (URL công khai)" "$(jx POST 'billing/checkout?workspace=ws_acme' '{"pack":"5"}' 'j.billing.tier.unlocked+"|"+j.billing.tier.public_url+"|"+j.billing.lifetime_topup_usd')" "true|true|10"
expect "PUT auto-topup amount 2 → 400" "$(jx PUT 'billing/auto-topup?workspace=ws_acme' '{"enabled":true,"threshold_usd":2,"amount_usd":2}' 'j.error.code')" "INVALID"
expect "PUT auto-topup" "$(jx PUT 'billing/auto-topup?workspace=ws_acme' '{"enabled":true,"threshold_usd":3,"amount_usd":20,"low_balance_usd":4}' 'j.auto_topup.enabled+"|"+j.auto_topup.amount_credits+"|"+j.low_balance_threshold_credits')" "true|2000|400"
expect "POST /billing/portal" "$(jx POST 'billing/portal?workspace=ws_acme' '{"return_url":"/settings/billing"}' '!!j.url+"|"+!!j.expires_at')" "true|true"
expect "GET /admin/workspaces" "$(jx GET admin/workspaces - 'j.items.length+"|"+j.items.some(w=>w.id==="ws_acme"&&w.plan==="free")')" "3|true"
expect "admin tặng credit (grant, hạn 7 ngày)" "$(jx POST admin/workspaces/ws_acme/credits '{"amount_usd":2,"reason":"smoke","expires_in_days":7}' 'j.type+"|"+j.amount_credits+"|"+!!j.expires_at')" "grant|200|true"
expect "admin credit thiếu lý do → 400" "$(jx POST admin/workspaces/ws_acme/credits '{"amount_usd":2}' 'j.error.code')" "INVALID"
r=$(curl -s -D - -o /tmp/smoke-429.json "$BASE/api/boxmes/overview?_mock_rate_limit=1")
grep -q "^HTTP/1.1 429" <<<"$r" && grep -qi "^retry-after: 7" <<<"$r" && grep -q '"retry_after_s":7' /tmp/smoke-429.json && grep -q '"group":"read"' /tmp/smoke-429.json && ok "429 RATE_LIMITED + Retry-After + details.group" || bad "429: $(head -c 200 /tmp/smoke-429.json)"
expect "approvals có billing_grace" "$(jx GET approvals - 'j.items.some(a=>a.type==="billing_grace"&&a.status==="pending")')" "true"
expect "notify: GET /notify vẫn chạy" "$(jx GET notify - 'Array.isArray(j.events_available)')" "true"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const b=m.billing;process.exit(b.prTitle&&b.disabledTitle&&b.runway.includes("{days}")&&b.rateLimited.includes("{s}")&&b.tx.expire&&b.invoiceStatus.partially_refunded&&m.notify.event.billing&&m.approvals.type.billing_grace&&m.createBox.publicLockedTier.includes("{need}")&&m.admin.grantCredits&&m.admin.tabs.workspaces&&m.settings.tabBilling?0:1)' && ok "[$l] chuỗi billing.* v2.1" || bad "[$l] thiếu chuỗi v2.1"
done
grep -rqs "data-billing-tab" .next/static/chunks && grep -rqs "data-payment-required-dialog" .next/static/chunks && grep -rqs "data-balance-chip" .next/static/chunks && grep -rqs "data-billing-disabled" .next/static/chunks && grep -rqs "data-public-url" .next/static/chunks && grep -rqs "data-grant-credits" .next/static/chunks && grep -rqs "data-key-scopes" .next/static/chunks && grep -rqs "data-billing-grace" .next/static/chunks && grep -rqs "billing.balance" .next/static/chunks && ok "bundle có UI Thanh toán + hộp thoại 402 + chip số dư + khoá public + tặng credit + scope key + SSE billing.balance" || bad "bundle thiếu UI v2.1"
# SSE billing.balance: chuyển sang workspace bị tính phí (kecon) rồi chờ một nhịp (5 s), sau đó trả về ws_default
curl -s -o /dev/null -X POST -H "$J" "$BASE/api/boxmes/auth/workspace" -d '{"workspace_id":"ws_kecon"}'
sse=$(timeout 7 curl -sN "$BASE/api/boxmes/stream")
curl -s -o /dev/null -X POST -H "$J" "$BASE/api/boxmes/auth/workspace" -d '{"workspace_id":"ws_default"}'
grep -q "^event: billing.balance" <<<"$sse" && grep -q '"workspace_id":"ws_kecon"' <<<"$sse" && ok "SSE billing.balance (ws_kecon)" || bad "SSE billing.balance: $(grep -m1 billing <<<"$sse")"

echo "== v2.2: an toàn & chống lạm dụng (M18) — báo cáo lạm dụng, hàng chờ, kill switch, EMAIL_UNVERIFIED"
expect "GET /admin/abuse/reports?status=open" "$(jx GET 'admin/abuse/reports?status=open' - 'j.items.length+"|"+j.items.some(r=>r.kind==="mining"&&r.source==="detector")')" "2|true"
expect "POST /abuse/reports (form công khai)" "$(jx POST abuse/reports '{"kind":"phishing","url":"https://x.boxs.tech/login","detail":"smoke"}' 'j.status+"|"+j.id.startsWith("abr_")')" "received|true"
expect "báo cáo kind sai → 400" "$(jx POST abuse/reports '{"kind":"nope","detail":"x"}' 'j.error.code')" "INVALID"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "$J" "$BASE/api/boxmes/abuse/reports" -d '{"kind":"phishing","url":"https://x.box.boxs.tech/"}'); [ "$code" = 202 ] && ok "abuse (không cookie phiên) report công khai → 202" || bad "abuse report $code"
expect "resolve noted" "$(jx POST admin/abuse/reports/abr_m1/resolve '{"action":"noted","note":"smoke"}' 'j.status+"|"+j.resolution')" "actioned|noted"
expect "resolve lần 2 → 400" "$(jx POST admin/abuse/reports/abr_m1/resolve '{"action":"dismiss"}' 'j.error.code')" "INVALID"
expect "suspend thiếu lý do → 400" "$(jx POST admin/workspaces/ws_acme/suspend '{}' 'j.error.code')" "INVALID"
expect "suspend ws_acme" "$(jx POST admin/workspaces/ws_acme/suspend '{"reason":"smoke"}' 'j.workspace.status+"|"+j.workspace.suspended_reason')" "suspended|smoke"
expect "admin/workspaces hiện suspended_reason" "$(jx GET admin/workspaces - 'j.items.find(w=>w.id==="ws_acme").suspended_reason')" "smoke"
expect "unsuspend ws_acme" "$(jx POST admin/workspaces/ws_acme/unsuspend '{}' 'j.status')" "active"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const a=m.admin;process.exit(a.tabs.abuse&&a.suspendTitle.includes("{name}")&&a.suspended.includes("{n}")&&a.abuseKinds.mining&&a.abuseActions.suspend_workspace&&a.abuseAuto.workspace_suspended&&a.abuseStatus.dismissed&&m.billing.emailUnverifiedDesc.includes("{email}")&&m.developers.errs.EMAIL_UNVERIFIED&&m.notify.event.abuse?0:1)' && ok "[$l] chuỗi v2.2 trust" || bad "[$l] thiếu chuỗi v2.2 trust"
done
grep -rqs "data-admin-abuse" .next/static/chunks && grep -rqs "data-suspend-ws" .next/static/chunks && grep -rqs "data-resolve-abuse" .next/static/chunks && grep -rqs "email-unverified" .next/static/chunks && ok "bundle có Admin › Lạm dụng + kill switch + toast EMAIL_UNVERIFIED" || bad "bundle thiếu UI v2.2 trust"

echo "== v2.2: webhook khách (M19) + audit workspace (M20)"
expect "GET /webhooks/event-types" "$(jx GET webhooks/event-types - 'j.items.length+"|"+j.items.some(e=>e.type==="quota.exceeded")+"|"+j.items.some(e=>e.type==="abuse.reported")')" "17|true|false"
expect "GET /webhooks (seed, không lộ secret)" "$(jx GET webhooks - 'j.items.length+"|"+j.items.every(w=>w.secret===undefined&&w.secret_preview.startsWith("whsec_…"))+"|"+j.items.find(w=>w.id==="whk_m2").disabled_reason')" "2|true|auto_disabled"
expect "POST /webhooks http:// → 400" "$(jx POST webhooks '{"url":"http://example.com/h","events":["*"]}' 'j.error.code')" "INVALID"
expect "POST /webhooks localhost → 400" "$(jx POST webhooks '{"url":"https://localhost/h","events":["*"]}' 'j.error.code')" "INVALID"
expect "POST /webhooks sự kiện lạ → 400" "$(jx POST webhooks '{"url":"https://example.com/h","events":["nope.x"]}' 'j.error.code')" "INVALID"
wh=$(jx POST webhooks '{"url":"https://example.com/smoke","events":["box.*","job.finished"],"description":"smoke"}' 'j.id+"|"+j.secret.startsWith("whsec_")+"|"+j.enabled')
expect "POST /webhooks → secret một lần" "${wh#*|}" "true|true"
WH="${wh%%|*}"
expect "GET /webhooks/{id} không có secret" "$(jx GET "webhooks/$WH" - 'String(j.secret)+"|"+j.events.join(",")')" "undefined|box.*,job.finished"
expect "PATCH enabled=false → paused" "$(jx PATCH "webhooks/$WH" '{"enabled":false}' 'j.enabled+"|"+j.disabled_reason')" "false|paused"
expect "PATCH enabled=true" "$(jx PATCH "webhooks/$WH" '{"enabled":true}' 'j.enabled+"|"+j.consecutive_failures')" "true|0"
expect "rotate-secret" "$(jx POST "webhooks/$WH/rotate-secret" - 'j.secret.startsWith("whsec_")+"|"+!!j.previous_secret_expires_at')" "true|true"
expect "POST /test → delivery" "$(jx POST "webhooks/$WH/test" '{}' 'j.status+"|"+j.test+"|"+j.attempts.length+"|"+j.payload.data.test')" "succeeded|true|1|true"
expect "test trên endpoint hỏng → failed 500" "$(jx POST webhooks/whk_m2/test '{"event":"job.finished"}' 'j.status+"|"+j.attempts[0].status_code+"|"+j.event_type')" "failed|500|job.finished"
expect "deliveries?status=failed" "$(jx GET 'webhooks/whk_m2/deliveries?status=failed' - 'j.items.length>=2&&j.items.every(d=>d.status==="failed")')" "true"
expect "redeliver giữ event_id" "$(jx POST webhooks/deliveries/whd_m1/redeliver '{}' 'j.redelivery_of+"|"+j.event_id+"|"+j.attempts.length')" "whd_m1|evt_m1|1"
expect "delivery lạ → 404" "$(jx GET webhooks/deliveries/whd_nope - 'j.error.code')" "NOT_FOUND"
expect "DELETE webhook" "$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$BASE/api/boxmes/webhooks/$WH")" "204"
expect "quota max_webhooks trong /workspaces/current" "$(jx GET workspaces/current - 'j.quota.max_webhooks+"|"+j.quota.audit_retention_days+"|"+j.permissions.includes("webhooks:write")')" "0|0|true"
curl -s -o /dev/null -X POST -H "$J" "$BASE/api/boxmes/auth/workspace" -d '{"workspace_id":"ws_kecon"}'
for i in 1 2 3 4 5 6 7 8 9 10; do curl -s -o /dev/null -X POST "$BASE/api/boxmes/webhooks" -H 'content-type: application/json' -d '{"url":"https://example.com/q'$i'","events":["*"]}'; done
expect "ws_kecon (pro) vượt max_webhooks=10 → 403 QUOTA_EXCEEDED" "$(jx POST webhooks '{"url":"https://example.com/q11","events":["*"]}' 'j.error.code')" "QUOTA_EXCEEDED"
expect "webhook ws khác → 404" "$(jx GET webhooks/whk_m1 - 'j.error.code')" "NOT_FOUND"
curl -s -o /dev/null -X POST -H "$J" "$BASE/api/boxmes/auth/workspace" -d '{"workspace_id":"ws_default"}'
expect "GET /workspaces/current/audit" "$(jx GET 'workspaces/current/audit?limit=5' - 'j.items.length+"|"+!!j.next_cursor+"|"+j.items.every(e=>e.actor_kind&&e.outcome)')" "5|true|true"
cur=$(jx GET 'workspaces/current/audit?limit=5' - 'j.next_cursor')
expect "audit trang 2 (before=cursor) không trùng" "$(jx GET "workspaces/current/audit?limit=5&before=$cur" - 'j.items.length>0&&!j.items.some(e=>e.id==="'$cur'")')" "true"
expect "audit lọc type=webhook. + actor_kind=user" "$(jx GET 'workspaces/current/audit?type=webhook.&actor_kind=user' - 'j.items.length>0&&j.items.every(e=>e.type.startsWith("webhook.")&&e.actor_kind==="user")')" "true"
expect "audit có webhook.created / deleted từ smoke" "$(jx GET 'workspaces/current/audit?types=webhook.created,webhook.deleted' - 'j.items.filter(e=>e.target&&e.target.kind==="webhook").length>=2')" "true"
expect "audit lọc outcome failure có IP" "$(jx GET 'workspaces/current/audit?type=auth.' - 'j.items.some(e=>e.outcome==="failure"&&!!e.ip)')" "true"
r=$(curl -s -D /tmp/smoke-audit.h "$BASE/api/boxmes/workspaces/current/audit/export?format=csv&type=webhook.")
head -1 <<<"$r" | grep -q "^ts,id,actor_kind,actor,actor_label,ip,type,target_kind,target_id,outcome" && grep -qi "content-type: text/csv" /tmp/smoke-audit.h && grep -qi "attachment; filename=\"boxmes-audit-" /tmp/smoke-audit.h && ok "audit export CSV ($(wc -l <<<"$r") dòng)" || bad "audit export csv: $(head -c 200 <<<"$r")"
r=$(curl -s -D /tmp/smoke-audit.h "$BASE/api/boxmes/workspaces/current/audit/export?format=json&type=webhook.")
head -1 <<<"$r" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);process.exit(j.type.startsWith("webhook.")&&j.actor_kind?0:1)})' && grep -qi "application/x-ndjson" /tmp/smoke-audit.h && ok "audit export NDJSON" || bad "audit export json: $(head -c 200 <<<"$r")"
expect "export ghi audit.exported" "$(jx GET 'workspaces/current/audit?type=audit.exported' - 'j.items.length>=2')" "true"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const w=m.webhooks,a=m.audit;process.exit(m.nav.audit&&m.settings.tabWebhooks&&w.quota.includes("{used}")&&w.quota.includes("{max}")&&w.verifyHint.includes("<mono>")&&w.urlErr.https&&w.state.auto_disabled&&w.status.retrying&&w.autoDisabledHint.includes("{n}")&&a.kind.agent&&a.outcome.failure&&a.retention.includes("{days}")&&a.shown.includes("{n")&&m.quota.names.max_webhooks?0:1)' && ok "[$l] chuỗi v2.2 webhooks + audit" || bad "[$l] thiếu chuỗi webhooks/audit"
done
grep -rqs "data-webhooks-tab" .next/static/chunks && grep -rqs "data-webhook-secret" .next/static/chunks && grep -rqs "data-webhook-deliveries" .next/static/chunks && grep -rqs "data-webhook-redeliver" .next/static/chunks && grep -rqs "data-audit-table" .next/static/chunks && grep -rqs "data-audit-export" .next/static/chunks && grep -rqs "data-audit-more" .next/static/chunks && ok "bundle có Cài đặt › Webhooks + trang Audit" || bad "bundle thiếu UI webhooks/audit"

echo "== v2.4: hộp thư góp ý trong app (widget + /admin/feedback)"
expect "auth/me feedback=true (mock: admin nền tảng)" "$(curl -s "$BASE/api/session" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{console.log(JSON.parse(s).me.feedback)})')" "true"
PNG64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
expect "POST /feedback (JSON + ảnh base64)" "$(jx POST feedback '{"kind":"bug","title":"Smoke góp ý","body":"mô tả","context":{"route":"/boxes","viewport":"1280x720","console_errors":[{"t":"x","msg":"TypeError"}],"failed_fetches":[]},"images":[{"mime":"image/png","data":"'$PNG64'"}]}' 'j.status+"|"+j.images+"|"+j.id.startsWith("fb_")')" "new|1|true"
expect "POST /feedback kind sai → 400" "$(jx POST feedback '{"kind":"rant","title":"x"}' 'j.error.code')" "INVALID"
expect "POST /feedback thiếu tiêu đề → 400" "$(jx POST feedback '{"kind":"idea"}' 'j.error.code')" "INVALID"
expect "POST /feedback 4 ảnh → 400" "$(jx POST feedback '{"title":"x","images":[{"data":"a"},{"data":"a"},{"data":"a"},{"data":"a"}]}' 'j.error.code')" "INVALID"
expect "GET /admin/feedback (mới nhất trước)" "$(jx GET admin/feedback - 'j.items[0].title+"|"+j.items[0].images.length+"|"+(j.items[0].images[0].data===undefined)+"|"+(j.items.length>=3)')" "Smoke góp ý|1|true|true"
expect "GET /admin/feedback?status=done" "$(jx GET 'admin/feedback?status=done' - 'j.items.every(x=>x.status==="done")+"|"+j.items.length')" "true|1"
expect "status lọc sai → 400" "$(jx GET 'admin/feedback?status=closed' - 'j.error.code')" "INVALID"
expect "GET /admin/feedback/fb_m1 (ngữ cảnh)" "$(jx GET admin/feedback/fb_m1 - 'j.context.console_errors.length+"|"+j.context.failed_fetches[0].status')" "1|502"
expect "PATCH status + note" "$(jx PATCH admin/feedback/fb_m1 '{"status":"in_progress","note":"đang sửa"}' 'j.status+"|"+j.note')" "in_progress|đang sửa"
expect "PATCH status sai → 400" "$(jx PATCH admin/feedback/fb_m1 '{"status":"closed"}' 'j.error.code')" "INVALID"
expect "PATCH rỗng → 400" "$(jx PATCH admin/feedback/fb_m1 '{}' 'j.error.code')" "INVALID"
expect "góp ý không có → 404" "$(jx GET admin/feedback/fb_nope - 'j.error.code')" "NOT_FOUND"
expect "export kèm ảnh base64" "$(jx GET admin/feedback/export - '(j.count>=3)+"|"+j.items.filter(x=>x.images.length).every(x=>x.images.every(i=>i.data&&i.data.length>10))')" "true|true"
code=$(curl -s -o /dev/null -w '%{http_code}|%{content_type}' "$BASE/api/boxmes/admin/feedback/fb_m1/images/1"); [[ "$code" == 200\|image/* ]] && ok "ảnh góp ý qua proxy ($code)" || bad "ảnh góp ý $code"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const f=m.feedback;process.exit(m.nav.feedback&&f.kinds.bug&&f.kinds.idea&&f.kinds.request&&f.status.in_progress&&f.sent.includes("{id}")&&f.tooMany.includes("{max}")&&f.pasteHint.includes("{n}")&&f.contextSummary.includes("{fetches}")&&f.admin.consoleErrors.includes("{n}")&&f.admin.export?0:1)' && ok "[$l] chuỗi feedback.* v2.4" || bad "[$l] thiếu chuỗi feedback"
done
grep -rqs "data-feedback-button" .next/static/chunks && grep -rqs "data-feedback-canvas" .next/static/chunks && grep -rqs "data-feedback-inbox" .next/static/chunks && ok "bundle có widget góp ý + bảng chú thích + /admin/feedback" || bad "bundle thiếu UI góp ý"
# html-to-image chỉ nạp lười: không nằm trong chunk dùng chung của layout
hti=$(grep -rls "skipAutoScale" .next/static/chunks | xargs -r -n1 basename | head -5)
shared=$(node -e 'const fs=require("fs");const a=[];for(const f of ["./.next/build-manifest.json","./.next/app-build-manifest.json"]){if(!fs.existsSync(f))continue;const m=JSON.parse(fs.readFileSync(f,"utf8"));a.push(...(m.rootMainFiles||[]));for(const v of Object.values(m.pages||{}))a.push(...v)}console.log([...new Set(a)].join(" "))')
leak=0; for f in $hti; do grep -qF "$f" <<<"$shared" && leak=1; done
[ -n "$hti" ] && [ $leak = 0 ] && ok "html-to-image tách chunk riêng, không nằm trong entry nào (nạp lười)" || bad "html-to-image: chunk=[$hti] leak=$leak"

echo "== v2.4 growth (M17): mã mời chiến dịch, waitlist công khai, giới thiệu, funnel"
for l in $LOCALES; do
  body=$(curl -s -w '\n__CODE__%{http_code}' -b "boxmes_locale=$l" "$BASE/waitlist?ref=RNGOC77&utm_source=x&utm_campaign=launch-week")
  [ "${body##*__CODE__}" = "200" ] && grep -q 'mk-waitlist-title' <<<"$body" && ok "[$l] 200 /waitlist?ref=&utm_*" || bad "[$l] /waitlist ${body##*__CODE__}"
done
for q in "invite=BOXMES-AAAA-BBBB" "code=BOXMES-AAAA-BBBB&ref=RANH9ZX&utm_source=x"; do check "/signup?$q"; done
WLT=$(jx POST waitlist '{"email":"smoke-wl@example.com","note":"smoke","ref":"RNGOC77","utm_source":"X","utm_campaign":"Launch Week"}' 'j.token')
expect "POST /waitlist (token, vị trí, share_url)" "$(jx POST waitlist '{"email":"smoke-wl@example.com"}' '(j.token||"").startsWith("wlt_")+"|"+(j.position>0)+"|"+(j.share_url||"").includes("/waitlist?ref=")+"|"+j.email.includes("***")')" "true|true|true|true"
expect "token cũ hết hiệu lực sau lần join lại → 404" "$(jx GET "waitlist/me?token=$WLT" - 'j.error?j.error.code:"ok"')" "NOT_FOUND"
WLT=$(jx POST waitlist '{"email":"smoke-wl@example.com"}' 'j.token')
expect "GET /waitlist/me?token=" "$(jx GET "waitlist/me?token=$WLT" - 'j.ok+"|"+(j.token===undefined)+"|"+typeof j.referrals+"|"+j.invited')" "true|true|number|false"
expect "POST /waitlist email sai → 400" "$(jx POST waitlist '{"email":"khong-phai-email"}' 'j.error.code')" "INVALID"
expect "GET /referrals/me" "$(jx GET referrals/me - 'j.link.includes("ref="+j.code)+"|"+j.waitlist_link.includes("/waitlist?ref=")+"|"+j.referrer_usd+"|"+j.max_rewards+"|"+Array.isArray(j.referred)')" "true|true|5|20|true"
expect "GET /admin/growth/funnel (6 bước đúng thứ tự)" "$(jx GET admin/growth/funnel - 'j.stages.map(s=>s.key).join(",")+"|"+(j.stages[0].count>=j.stages[1].count)+"|"+(j.stages[4].eligible>=0)')" "issued,signed_up,verified,first_box,retained_7d,paid|true|true"
expect "funnel lọc campaign=launch-week" "$(jx GET 'admin/growth/funnel?campaign=launch-week' - 'j.campaign+"|"+(j.codes>0)')" "launch-week|true"
expect "GET /admin/growth/campaigns" "$(jx GET admin/growth/campaigns - '(j.items.length>0)+"|"+j.items.every(r=>"campaign" in r&&"channel" in r&&"eligible_7d" in r)')" "true|true"
expect "GET /admin/growth/referrals" "$(jx GET admin/growth/referrals?limit=50 - '(j.items.length>0)+"|"+(typeof j.items[0].earned_usd)')" "true|number"
expect "POST /admin/invites (campaign + channel chuẩn hoá)" "$(jx POST admin/invites '{"campaign":"Smoke Camp","channel":"X","max_uses":3}' 'j.campaign+"|"+j.channel+"|"+j.max_uses')" "smoke-camp|x|3"
expect "POST /admin/invites/bulk count=5" "$(jx POST admin/invites/bulk '{"count":5,"campaign":"smoke-bulk"}' 'j.count+"|"+new Set(j.codes.map(c=>c.code)).size+"|"+j.codes.every(c=>c.campaign==="smoke-bulk")')" "5|5|true"
expect "POST /admin/invites/bulk count=0 → 400" "$(jx POST admin/invites/bulk '{"count":0}' 'j.error.code')" "INVALID"
expect "POST /admin/invites/email (chưa cấu hình mail → trả mã)" "$(jx POST admin/invites/email '{"text":"a@x.dev, b@x.dev\nsai","campaign":"partners"}' 'j.email_not_configured+"|"+j.created+"|"+j.sent+"|"+j.results.filter(r=>r.code&&r.link).length+"|"+j.results.filter(r=>r.error).length')" "true|2|0|2|1"
expect "GET /admin/waitlist?sort=referrals" "$(jx GET 'admin/waitlist?sort=referrals' - 'j.items.every((e,i,a)=>!i||a[i-1].referrals>=e.referrals)+"|"+(j.items[0].position>0)')" "true|true"
expect "POST /admin/waitlist/invite top 2 theo giới thiệu" "$(jx POST admin/waitlist/invite '{"count":2,"sort":"referrals"}' 'j.items.length+"|"+j.items.every(r=>r.code&&r.email_not_configured)')" "2|true"
expect "người đã mời không bị mời lại" "$(jx POST admin/waitlist/invite '{"count":100}' 'j.items.length<'"$(jx GET admin/waitlist - 'j.items.length')")" "true"
SIGN=$(curl -s -X POST "$BASE/api/auth/signup" -H 'content-type: application/json' -H "origin: $BASE" -d '{"email":"s@x.dev","password":"0123456789Ab","ref":"RANH9ZX","utm_source":"x","utm_medium":"social","utm_campaign":"launch-week"}' | head -c 80)
grep -q '"ok":true' <<<"$SIGN" && ok "POST /api/auth/signup nhận ref + utm_*" || bad "signup ref/utm: $SIGN"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const g=m.growth;process.exit(m.nav.growth&&m.settings.tabReferrals&&m.signup.waitlistPage&&m.signup.referredBy.includes("{code}")&&g.admin.mailOff.includes("{n}")&&g.admin.stage.retained_7d&&g.referrals.terms.includes("{usd}")&&g.referrals.terms.includes("{max}")&&g.waitlist.ofTotal.includes("{total}")&&g.share.copy?0:1)' && ok "[$l] chuỗi growth.* v2.4" || bad "[$l] thiếu chuỗi growth"
done
grep -rqs "data-growth-funnel" .next/static/chunks && grep -rqs "data-waitlist-form" .next/static/chunks && grep -rqs "data-referrals" .next/static/chunks && ok "bundle có /admin/growth + /waitlist + Cài đặt › Giới thiệu" || bad "bundle thiếu UI growth"

echo "== Lỗi được dịch theo ngôn ngữ (code không đổi)"
declare -A NF=([vi]="Không tìm thấy" [en]="not found" [zh]="未找到" [ja]="見つかりません")
for l in $LOCALES; do
  r=$(curl -s -b "boxmes_locale=$l" "$BASE/api/boxmes/boxes/khong-co")
  if grep -q '"code":"NOT_FOUND"' <<<"$r" && grep -qF "${NF[$l]}" <<<"$r"; then ok "[$l] NOT_FOUND: $(grep -o '"message":"[^"]*"' <<<"$r")"; else bad "[$l] lỗi chưa dịch: $r"; fi
done
r=$(curl -s -H 'Accept-Language: ja' "$BASE/api/boxmes/boxes/khong-co")
grep -qF "見つかりません" <<<"$r" && ok "Accept-Language: ja (không cookie) → lỗi tiếng Nhật" || bad "Accept-Language ja: $r"
r=$(curl -s -X POST -b boxmes_locale=zh "$BASE/api/boxmes/emergency-stop" -H 'content-type: application/json' -d '{"confirm":"sai"}')
grep -q '"docs_url"' <<<"$r" && grep -qF "缺少确认" <<<"$r" && ok "[zh] 400 emergency-stop có docs_url" || bad "emergency-stop zh: $r"

echo "== Mutation cũ"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/boxmes/emergency-stop" -H 'content-type: application/json' -d '{"confirm":"sai"}')
[ "$code" = "400" ] && ok "400 emergency-stop thiếu DUNG" || bad "emergency-stop $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/boxmes/templates/validate" -H 'content-type: application/json' -d '{"yaml":"name: x\nspec: {cpu: 2, ram_mb: 2048, disk_gb: 20}\n"}')
[ "$code" = "200" ] && ok "200 templates/validate" || bad "validate $code"
sse=$(timeout 4 curl -sN "$BASE/api/boxmes/stream" | head -c 200)
echo "$sse" | grep -q "overview.updated" && ok "SSE /stream" || bad "SSE"

echo "== Review1 (2026-12-05): form đăng ký render sẵn, mã xác minh email, cỡ box một nguồn, ngân sách ngày"
body=$(curl -s -b boxmes_locale=vi "$BASE/signup")
for f in 'name="email"' 'autoComplete="email"' 'name="password"' 'autoComplete="new-password"' 'name="name"' 'autoComplete="name"' 'name="workspace"' 'autoComplete="organization"' 'name="invite_code"' 'data-signup-form' 'data-signup-terms'; do
  f2=$(sed 's/autoComplete/autocomplete/' <<<"$f")
  if grep -qF "$f" <<<"$body" || grep -qiF "$f2" <<<"$body"; then ok "/signup HTML đầu có $f"; else bad "/signup HTML đầu thiếu $f (form chỉ hiện sau khi hydrate?)"; fi
done
grep -q 'animate-pulse' <<<"$(sed -n '/data-signup-form/,$p' <<<"$body" | head -c 2000)" && bad "/signup còn skeleton trong form" || ok "/signup không còn skeleton chờ /auth/config"
check_page vi "/verify-email"
expect "auth/config email_verification (mock: không có mail)" "$(jx GET auth/config - 'j.email_verification+"|"+j.email_configured+"|"+j.verify_code+"|"+j.resend_cooldown_s')" "false|false|true|60"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "$J" "$BASE/api/boxmes/auth/verify-email/code" -d '{"code":"123 456"}'); [ "$code" = 200 ] && ok "verify-email/code đúng → 200" || bad "verify code $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H "$J" "$BASE/api/boxmes/auth/verify-email/code" -d '{"code":"000000"}'); [ "$code" = 400 ] && ok "verify-email/code sai → 400" || bad "verify code sai $code"
expect "recommend pool: box_ram_mb = yêu cầu (không phải RAM host)" "$(jx POST recommend '{"requirements":{"cpu":1,"ram_mb":1024,"disk_gb":3,"isolation":"container"}}' 'j.options.filter(o=>o.kind!=="sandbox").every(o=>o.box_ram_mb===1024&&o.box_cpu===1)+"|"+j.options.length')" "true|*"
expect "recommend sandbox: box_* = cỡ sandbox" "$(jx POST recommend '{"requirements":{"cpu":1,"ram_mb":1024,"disk_gb":3,"isolation":"sandbox"}}' 'j.options.every(o=>o.box_ram_mb===o.ram_mb&&o.box_cpu===o.cpu)')" "true"
grep -rqs "data-verify-code-form" .next/static/chunks && grep -rqs "data-no-budget" .next/static/chunks && grep -rqs "data-summary-size" .next/static/chunks && ok "bundle có form mã xác minh + 'chưa đặt ngân sách' + cỡ box bước 4" || bad "bundle thiếu UI review1"
for l in $LOCALES; do
  node -e 'const m=require("./messages/'$l'.json");const w=m.workspace,r=m.dispatch.runway;process.exit(w.verifyCodeLabel&&w.verifyResendIn.includes("{s}")&&w.verifyBanner.includes("{email}")&&r.creditLeft.includes("{usd}")&&r.noBudget&&m.overview.noBudget&&m.createFlow.sumSizeBigger.includes("{asked}")&&m.signup.strengthLabel&&m.authFlow.verifyCodeIntro?0:1)' && ok "[$l] chuỗi review1" || bad "[$l] thiếu chuỗi review1"
done
grep -qF '"dayLabel": "Ngân sách ngày"' messages/vi.json && ! grep -q "Today's budget" messages/vi.json && ok "[vi] không lọt 'Today's budget'" || bad "[vi] dayLabel"

echo "== Lỗi phía client (tuỳ chọn: đặt CHROMIUM_PATH, cần playwright-core)"
if [ -n "${CHROMIUM_PATH:-}" ]; then
  if out=$(BASE="$BASE" node scripts/client-errors.mjs 2>&1); then ok "không có client exception ($(grep -c '  ok ' <<<"$out") route)"; else bad "client exception:"; grep FAIL <<<"$out"; fi
else echo "  (bỏ qua: chưa đặt CHROMIUM_PATH)"; fi

echo "== Log server: không có MISSING_MESSAGE / lỗi i18n"
if grep -q "MISSING_MESSAGE\|INVALID_MESSAGE\|FORMATTING_ERROR\|\[i18n\]" smoke-server.log; then bad "server log có lỗi i18n:"; grep -m5 "i18n\|MESSAGE" smoke-server.log; else ok "không có lỗi i18n trong log"; fi

echo "PASS: $pass"
[ $fail = 0 ] && echo "SMOKE: TẤT CẢ OK" || echo "SMOKE: CÓ LỖI"
exit $fail
