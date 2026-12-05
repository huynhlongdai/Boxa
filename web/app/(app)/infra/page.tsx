"use client";
import * as React from "react";
import Link from "next/link";
import { ArrowDownUp, CheckCircle2, Cpu, Plug, PlugZap, Plus, ServerCog, Trash2, TrendingDown } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { api, paths } from "@/lib/api";
import { useAction, useApi } from "@/lib/hooks";
import type { Host, List, Offer, Provider, ProviderRegion } from "@/lib/types";
import { useFmt } from "@/lib/format";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ConfirmButton } from "@/components/boxmes/confirm";
import { ApprovalList } from "@/components/boxmes/approvals";
import { ConfidenceBadge, HostStatusChip, Mono, ProviderChip } from "@/components/boxmes/status";
import { ErrorBox, LoadingRows, PageHeader, SectionTitle } from "@/components/boxmes/page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { Panel } from "@/components/boxmes/dispatch";
import { cn } from "@/lib/utils";
import { CatalogView, ConnectProviderWizard, ProviderHealthView } from "@/components/boxmes/provider-manager";
import { SpeedSummary, WarmPoolSettings } from "@/components/boxmes/speed";
import { MeshView } from "@/components/boxmes/mesh";
import { ProviderLogo, SandboxProvidersView, TierBadge, VerificationBadge } from "@/components/boxmes/sandbox";
import { AccountsOverview } from "@/components/boxmes/provider-accounts";
import { SandboxAccountsSection } from "@/components/boxmes/sandbox-accounts";
import { ProviderAccountsTable, useViewMode, ViewToggle } from "@/components/boxmes/provider-table";

const TABS = ["accounts", "providers", "sandbox", "health", "catalog", "speed", "mesh"] as const;


const TOKEN_HINT: Record<string, string> = { contabo: "contabo", netcup: "netcup", digitalocean: "digitalocean", hetzner: "hetzner", vultr: "vultr" };

function Regions({ id }: { id: string }) {
  const [open, setOpen] = React.useState(false);
  const { data } = useApi<List<ProviderRegion>>(open ? paths.providerRegions(id) : null, { refreshInterval: 0 });
  const t = useTranslations("infra");
  return (
    <details className="mt-2 text-xs" onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer select-none text-muted-foreground hover:text-foreground">{t("regions")}{data ? ` (${data.items.length})` : ""}</summary>
      <div className="mt-1.5 flex flex-wrap gap-1">
        {!data ? <span className="text-muted-foreground">…</span> : data.items.length === 0 ? <span className="text-muted-foreground">—</span> : data.items.map((r) => (
          <Badge key={r.id} variant="outline" title={r.name} className="font-mono">{r.id}</Badge>
        ))}
      </div>
    </details>
  );
}

function ProviderCard({ p }: { p: Provider }) {
  const [token, setToken] = React.useState("");
  const [editing, setEditing] = React.useState(!p.connected && p.id !== "local");
  const { run, pending } = useAction();
  const t = useTranslations("infra");
  const tc = useTranslations("common");
  const { relTime } = useFmt();
  return (
    <Card className="flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <ProviderLogo id={p.id} />
          <div className="min-w-0">
            <p className="font-medium">{p.name}</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Badge variant="outline" className="font-mono">{p.tier}</Badge> {["T1", "T2", "T3"].includes(p.tier) ? t(`tier.${p.tier}`) : ""}
            </p>
          </div>
        </div>
        <ProviderChip p={p} />
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {p.chain_rank ? <Badge variant="blue" title={t("chainHint")}>{t("chainRank", { n: p.chain_rank })}</Badge> : null}
        {p.token_source === "env" && <Badge variant="outline" title={t("envTokenHint")}>{t("envToken")}</Badge>}
        {p.implemented === false && <Badge variant="yellow">{t("feedOnly")}</Badge>}
      </div>
      {p.error && <p className="mt-2 text-xs text-st-error">{p.error}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{t("lastCheck", { time: relTime(p.last_check_at) })}</p>
      {p.id !== "local" && <Regions id={p.id} />}
      <div className="mt-auto pt-3">
        {p.id === "local" ? (
          <p className="text-xs text-muted-foreground">{t("localHint")}</p>
        ) : editing ? (
          <>
          {TOKEN_HINT[p.id] && <p className="mb-1.5 text-xs text-muted-foreground">{t(`tokenHint.${TOKEN_HINT[p.id]}`)}</p>}
          <form className="flex gap-2" onSubmit={async (e) => {
            e.preventDefault();
            const r = await run("tok", () => api.setProviderToken(p.id, token), { success: t("connectedToast", { name: p.name }), revalidate: [paths.providers] });
            if (r) { setToken(""); setEditing(false); }
          }}>
            <Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder={t("pasteToken")} className="min-w-0 font-mono" aria-label={t("tokenFor", { name: p.name })} />
            <Button type="submit" size="sm" disabled={!token || !!pending}>{pending ? tc("checking") : t("check")}</Button>
          </form>
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}><Plug /> {t("changeToken")}</Button>
        )}
      </div>
    </Card>
  );
}

function Bar({ label, v }: { label: string; v: number }) {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-10 shrink-0 truncate text-muted-foreground">{label}</span>
      <Progress value={v} warnAt={75} dangerAt={92} className="flex-1" />
      <span className="tabular w-9 text-right">{v}%</span>
    </div>
  );
}

function AddHostDialog({ offers, providers }: { offers: Offer[]; providers: Provider[] }) {
  const connected = providers.filter((p) => p.connected).map((p) => p.id as string);
  const choices = offers.filter((o) => connected.includes(o.provider));
  const [sel, setSel] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const { run, pending } = useAction();
  const t = useTranslations("infra");
  const tc = useTranslations("common");
  const { usd, mb } = useFmt();
  const o = choices[sel];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild><Button size="sm"><Plus /> {t("addHost")}</Button></DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("addHost")}</DialogTitle>
          <DialogDescription>{t("addHostDesc")}</DialogDescription>
        </DialogHeader>
        <Select value={sel} onChange={(e) => setSel(Number(e.target.value))}>
          {choices.map((c, i) => <option key={`${c.provider}-${c.sku}-${c.region}`} value={i}>{c.provider} · {c.sku} · {c.region} — {tc("perMonth", { price: usd(c.price_month, 2) })}</option>)}
        </Select>
        {o && <p className="text-ui text-muted-foreground"><Mono>{o.cpu} vCPU · {mb(o.ram_mb)} · {o.disk_gb} GB</Mono> · <ConfidenceBadge c={o.confidence} /></p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>{tc("cancel")}</Button>
          <Button disabled={!o || !!pending} onClick={async () => {
            const h = await run("h", () => api.createHost({ provider: o.provider, sku: o.sku, region: o.region }), { success: t("creatingHost"), revalidate: [paths.hosts] });
            if (h) setOpen(false);
          }}>{t("createHost", { price: o ? usd(o.price_month, 2) : "" })}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProvidersTab() {
  const { data: providers, error: pe } = useApi<List<Provider>>(paths.providers);
  const { data: hosts, error: he, mutate: mh } = useApi<List<Host>>(paths.hosts, { refreshInterval: (d) => (d?.items.some((h) => h.status === "provisioning") ? 2500 : 15000) });
  const { data: offers } = useApi<List<Offer>>(paths.offers);
  const { run } = useAction();
  const t = useTranslations("infra");
  const tc = useTranslations("common");
  const { usd, mb, relTime, unit } = useFmt();
  const [sortAsc, setSortAsc] = React.useState(true);
  const sortedOffers = [...(offers?.items ?? [])].sort((a, b) => (sortAsc ? 1 : -1) * (a.price_hour / a.cpu - b.price_hour / b.cpu));
  const poolMonth = (hosts?.items ?? []).filter((h) => h.billing === "pool").reduce((a, h) => a + h.price_month, 0);
  const [wizard, setWizard] = React.useState(false);
  const [view, setView] = useViewMode("boxmes.infra.view.providers");
  const vps = providers?.items.filter((p) => p.group !== "sandbox") ?? [];
  const sbx = providers?.items.filter((p) => p.group === "sandbox") ?? [];

  return (
    <>
      <SectionTitle right={<span className="flex items-center gap-2"><ViewToggle mode={view} onChange={setView} />{providers && <Button size="sm" variant="outline" data-open-wizard onClick={() => setWizard(true)}><PlugZap /> {t("connectWizard")}</Button>}</span>}>{t("providers")}</SectionTitle>
      {providers && <ConnectProviderWizard providers={providers.items} open={wizard} onOpenChange={setWizard} />}
      {view === "table" ? <ProviderAccountsTable kind="all" /> : (
      <>
      {pe ? <ErrorBox error={pe} /> : !providers ? <LoadingRows rows={2} /> : (
        <>
          <p className="mb-3 flex flex-wrap items-center gap-1.5 text-ui text-muted-foreground">
            <span>{t("chainTitle")}</span>
            <Badge variant="green">{t("chainPool")}</Badge>
            {[...providers.items].filter((p) => p.chain_rank).sort((a, b) => (a.chain_rank ?? 0) - (b.chain_rank ?? 0)).map((p) => (
              <React.Fragment key={p.id}>
                <span aria-hidden>→</span>
                <Badge variant={p.connected ? "default" : "outline"} className={p.connected ? "" : "opacity-70"}>{p.name}</Badge>
              </React.Fragment>
            ))}
          </p>
          <h3 className="mb-2 text-ui font-semibold">{t("groupVps")}</h3>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {vps.map((p) => <ProviderCard key={p.id} p={p} />)}
          </div>
          {sbx.length > 0 && (
            <div className="mb-6 rounded-lg border border-border p-3" data-sandbox-summary>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-ui font-semibold">{t("groupSandbox")}</h3>
                <Link href="/infra?s=sandbox" className="text-ui text-primary hover:underline">{t("sandboxAll", { n: sbx.length })}</Link>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {sbx.map((p) => (
                  <span key={p.id} className="inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs">
                    <ProviderLogo id={p.id} className="size-5 rounded text-2xs" letters={2} />{p.name}
                    {p.connected ? <Badge variant="green">{t("on")}</Badge> : null}
                    <VerificationBadge v={p.verification} />
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      </>
      )}

      <SectionTitle>{t("expansion")}</SectionTitle>
      <div className="mb-6"><ApprovalList filter={(a) => a.type === "pool_expand" || a.type === "host_down"} emptyText={t("noExpansion")} /></div>

      <SectionTitle right={providers && offers && <AddHostDialog offers={offers.items} providers={providers.items} />}>
        {t("hosts")} <span className="ml-1 text-ui font-normal text-muted-foreground">{t("poolMonth", { price: usd(poolMonth, 2) })}</span>
      </SectionTitle>
      {he ? <ErrorBox error={he} retry={() => mh()} /> : !hosts ? <LoadingRows /> : (
        <div className="mb-8">
          <Table wrapperClassName="rounded-lg border border-border bg-card" data-hosts-table>
            <THead>
              <TR>
                <TH>{t("colHost")}</TH><TH>{tc("status")}</TH><TH className="hidden lg:table-cell">{t("colConfig")}</TH>
                <TH className="min-w-[9rem]">{t("colUsage")}</TH><TH numeric>{t("colBoxes")}</TH>
                <TH numeric>{t("colHour")}</TH><TH className="text-right"><span className="sr-only">{tc("actions")}</span></TH>
              </TR>
            </THead>
            <TBody>
              {hosts.items.map((h) => (
                <TR key={h.id} data-host-row={h.id}>
                  <TD className="max-w-[18rem]">
                    <p className="flex min-w-0 items-center gap-1.5"><ServerCog className="size-4 shrink-0 text-muted-foreground" aria-hidden /><Mono className="truncate font-medium" title={h.id}>{h.id}</Mono></p>
                    <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <Mono className="truncate">{h.provider}/{h.region} · {h.sku}{h.ip ? ` · ${h.ip}` : h.provider_ref ? ` · ${h.provider_ref}` : ""}</Mono>
                    </p>
                  </TD>
                  <TD>
                    <div className="flex flex-col items-start gap-1">
                      <HostStatusChip status={h.status} />
                      {h.billing === "sandbox" ? <TierBadge tier={h.driver === "shim" ? "T3" : "T2"} /> : <Badge variant={h.billing === "pool" ? "green" : "yellow"}>{h.billing === "pool" ? t("billingPool") : t("billingBurst")}</Badge>}
                    </div>
                  </TD>
                  <TD className="hidden whitespace-nowrap text-ui text-muted-foreground lg:table-cell"><Cpu className="mr-1 inline size-3.5" aria-hidden /><span className="tabular">{h.cpu} vCPU · {mb(h.ram_mb)} · {h.disk_gb} GB</span></TD>
                  <TD>
                    <div className="flex min-w-[9rem] flex-col gap-1">
                      <Bar label={t("cpu")} v={h.cpu_used_pct} />
                      <Bar label={t("ram")} v={h.ram_used_pct} />
                      <Bar label={t("disk")} v={h.disk_used_pct} />
                    </div>
                  </TD>
                  <TD numeric>{h.box_count}</TD>
                  <TD numeric className="whitespace-nowrap">{h.billing === "pool" ? tc("perMonth", { price: usd(h.price_month, 2) }) : tc("perHour", { price: usd(h.price_hour) })}</TD>
                  <TD>
                    <div className="flex justify-end gap-1">
                      <ConfirmButton size="xs" variant="outline" disabled={h.status !== "ready"} title={t("drainTitle", { id: h.id })} desc={t("drainDesc")} confirmLabel={t("drain")}
                        onConfirm={() => run("d", () => api.drainHost(h.id), { success: t("draining"), revalidate: [paths.hosts] })}>
                        <ArrowDownUp /> {t("drain")}
                      </ConfirmButton>
                      <ConfirmButton size="xs" variant="ghost" className="text-muted-foreground hover:text-st-error" destructive title={t("deleteTitle", { id: h.id })} desc={t("deleteDesc")} confirmLabel={t("deleteHost")} typeToConfirm={h.id} aria-label={tc("delete")}
                        onConfirm={() => run("x", () => api.deleteHost(h.id), { success: t("hostDeleted"), revalidate: [paths.hosts] })}>
                        <Trash2 />
                      </ConfirmButton>
                    </div>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}

      <SectionTitle right={<span className="text-xs text-muted-foreground">{t("source", { time: relTime(offers?.items[0]?.fetched_at) })}</span>}>{t("prices")}</SectionTitle>
      <Table wrapperClassName="rounded-lg border border-border bg-card">
          <THead>
            <TR className="hover:bg-transparent">
              <TH>{tc("provider")}</TH><TH>{t("colSku")}</TH><TH>{tc("region")}</TH><TH>{t("colConfig")}</TH>
              <TH numeric aria-sort={sortAsc ? "ascending" : "descending"}><button type="button" className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setSortAsc((x) => !x)}>{t("colPerVcpu")} <ArrowDownUp className="size-3" aria-hidden /></button></TH>
              <TH numeric>{t("colHour")}</TH><TH numeric>{t("colMonth")}</TH><TH className="hidden lg:table-cell">{t("colMin")}</TH><TH>{t("colConfidence")}</TH>
            </TR>
          </THead>
          <TBody>
            {sortedOffers.map((o, i) => (
              <TR key={`${o.provider}-${o.sku}-${o.region}`}>
                <TD className="whitespace-nowrap"><Mono>{o.provider}</Mono>{i === 0 && sortAsc && <TrendingDown className="ml-1 inline size-3.5 text-st-running" role="img" aria-label={t("cheapest")} />}</TD>
                <TD><Mono>{o.sku}</Mono></TD>
                <TD><Mono>{o.region}</Mono></TD>
                <TD className="whitespace-nowrap"><Mono className="text-muted-foreground">{o.cpu}c · {mb(o.ram_mb)} · {o.disk_gb}G</Mono></TD>
                <TD numeric className="font-medium">{usd(o.price_hour / o.cpu, 5)}</TD>
                <TD numeric>{usd(o.price_hour)}</TD>
                <TD numeric>{usd(o.price_month, 2)}</TD>
                <TD className="hidden text-ui text-muted-foreground lg:table-cell">{o.min_billing_minutes >= 43200 ? t("oneMonth") : unit(o.min_billing_minutes, "minute")}</TD>
                <TD><ConfidenceBadge c={o.confidence} /></TD>
              </TR>
            ))}
          </TBody>
      </Table>
      <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground"><CheckCircle2 className="size-3.5 shrink-0" aria-hidden /> {t("unverifiedNote")}</p>
    </>
  );
}

function SandboxTab() {
  const { data: providers } = useApi<List<Provider>>(paths.providers);
  const [initial, setInitial] = React.useState<string | undefined>();
  const [open, setOpen] = React.useState(false);
  const [view, setView] = useViewMode("boxmes.infra.view.sandbox");
  const t = useTranslations("ptable");
  return (
    <>
      <SectionTitle right={<span className="flex items-center gap-2"><ViewToggle mode={view} onChange={setView} /><Link href="/infra/adapters" className="text-ui text-primary hover:underline">{t("customAdapter")}</Link></span>}>{t("sandboxTitle")}</SectionTitle>
      <p className="mb-3 max-w-3xl text-ui text-muted-foreground">{t("sandboxDesc")}</p>
      {view === "table" ? <ProviderAccountsTable kind="sandbox" lockKind /> : (
        <>
          <SandboxAccountsSection />
          <SandboxProvidersView onConnect={(id) => { setInitial(id); setOpen(true); }} />
        </>
      )}
      {providers && <ConnectProviderWizard providers={providers.items} open={open} onOpenChange={setOpen} initial={initial} />}
    </>
  );
}

/** Dải "cổng điều phối": chuỗi failover của scheduler (GET /providers chain_rank) + số host / box đang có (GET /hosts). */
function InfraGates() {
  const t = useTranslations("gates");
  const { data: providers } = useApi<List<Provider>>(paths.providers);
  const { data: hosts } = useApi<List<Host>>(paths.hosts);
  if (!providers) return <Skeleton className="mb-5 h-[92px]" />;
  const chain = providers.items.filter((p) => p.connected && (p.chain_rank ?? 0) > 0).sort((a, b) => (a.chain_rank ?? 0) - (b.chain_rank ?? 0));
  const others = providers.items.filter((p) => p.connected && !(p.chain_rank ?? 0));
  const errs = providers.items.filter((p) => p.connected && p.error).length;
  const hostsOf = (id: string) => (hosts?.items ?? []).filter((h) => h.provider === id && h.status !== "down");
  const gate = (p: Provider, i: number | null) => (
    <li key={p.id} className={cn("flex min-w-[150px] flex-col gap-1 border p-2.5", p.error ? "border-alert/50 bg-alert/[0.04]" : "border-border-strong")}>
      <span className="flex items-center justify-between font-mono text-2xs text-muted-foreground">
        <span>{i !== null ? t("gate", { n: String(i + 1).padStart(2, "0") }) : t("standby")}</span>
        <span className={p.error ? "text-alert" : "text-save"}>{p.error ? "×" : "✓"}</span>
      </span>
      <span translate="no" className={cn("truncate font-mono text-ui font-bold uppercase tracking-[0.06em]", p.error && "text-muted-foreground line-through decoration-alert")}>{p.name || p.id}</span>
      <span className="truncate font-mono text-2xs text-muted-foreground">{p.group === "sandbox" ? "sandbox" : t("hosts", { n: hostsOf(p.id).length })}{p.error ? ` · ${t("erroring")}` : ""}</span>
    </li>
  );
  return (
    <Panel id="gates" title={t("title")} className="mb-5" right={<span className="font-mono text-2xs text-muted-foreground">{t("summary", { n: chain.length + others.length, err: errs })}</span>}>
      {chain.length + others.length === 0 ? (
        <p className="p-4 text-ui text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="no-scrollbar flex items-stretch gap-2 overflow-x-auto p-3">
          {chain.map((p, i) => (
            <React.Fragment key={p.id}>
              {i > 0 && <li aria-hidden className="grid place-items-center font-mono text-xs text-failover">▸</li>}
              {gate(p, i)}
            </React.Fragment>
          ))}
          {others.length > 0 && chain.length > 0 && <li aria-hidden className="mx-1 w-px self-stretch bg-border" />}
          {others.map((p) => gate(p, null))}
        </ol>
      )}
    </Panel>
  );
}

function Inner() {
  const t = useTranslations("infra");
  const sp = useSearchParams();
  const router = useRouter();
  const raw = sp.get("s") ?? "accounts";
  const tab = (TABS as readonly string[]).includes(raw) ? raw : "accounts";
  return (
    <>
      <PageHeader title={t("title")} desc={t("desc")} />
      <InfraGates />
      <Tabs value={tab} onValueChange={(v) => router.replace(v === "accounts" ? "/infra" : `/infra?s=${v}`, { scroll: false })}>
        <TabsList>{TABS.map((v) => <TabsTrigger key={v} value={v}>{t(`tabs.${v}`)}</TabsTrigger>)}</TabsList>
        <TabsContent value="accounts"><AccountsOverview table={<ProviderAccountsTable kind="all" />} /></TabsContent>
        <TabsContent value="providers"><ProvidersTab /></TabsContent>
        <TabsContent value="sandbox"><SandboxTab /></TabsContent>
        <TabsContent value="health"><ProviderHealthView /></TabsContent>
        <TabsContent value="catalog"><CatalogView /></TabsContent>
        <TabsContent value="speed"><SpeedSummary /><WarmPoolSettings /></TabsContent>
        <TabsContent value="mesh"><MeshView /></TabsContent>
      </Tabs>
    </>
  );
}

export default function InfraPage() {
  return <React.Suspense fallback={<LoadingRows />}><Inner /></React.Suspense>;
}
