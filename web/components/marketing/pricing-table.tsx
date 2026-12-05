// Bảng so sánh gói trên /pricing. Hạn mức chép từ GET https://gw.boxs.tech/v1/plans (04/12/2026).
import { getTranslations } from "next-intl/server";

type Plan = { price: number; credit: number | "once"; boxes: number; cpu: number; ramGb: number; ttlH: number; publicUrl: "yes" | "tier"; egress: "restricted" | "open"; members: number; agents: number; auditDays: number };

/** 0 = không giới hạn (quy ước của API). */
const PLANS: Record<"free" | "pro" | "team", Plan> = {
  free: { price: 0, credit: "once", boxes: 1, cpu: 1, ramGb: 2, ttlH: 2, publicUrl: "tier", egress: "restricted", members: 1, agents: 3, auditDays: 90 },
  pro: { price: 20, credit: 20, boxes: 10, cpu: 8, ramGb: 16, ttlH: 24, publicUrl: "yes", egress: "open", members: 3, agents: 25, auditDays: 90 },
  team: { price: 99, credit: 100, boxes: 50, cpu: 16, ramGb: 32, ttlH: 168, publicUrl: "yes", egress: "open", members: 0, agents: 0, auditDays: 365 },
};

export async function PricingTable() {
  const t = await getTranslations("marketing.pricingPage");
  const ids = ["free", "pro", "team"] as const;
  const lim = (n: number) => (n === 0 ? t("unlimited") : String(n));
  const ttl = (h: number) => (h % 24 === 0 && h >= 48 ? t("days", { n: h / 24 }) : t("hours", { n: h }));
  const rows: { label: string; cell: (p: Plan) => string }[] = [
    { label: t("rPrice"), cell: (p) => (p.price === 0 ? t("free") : t("perMonth", { usd: `$${p.price}` })) },
    { label: t("rCredit"), cell: (p) => (p.credit === "once" ? t("creditOnce") : t("creditMonth", { usd: `$${p.credit}` })) },
    { label: t("rBoxes"), cell: (p) => lim(p.boxes) },
    { label: t("rBox"), cell: (p) => t("box", { cpu: p.cpu, ram: p.ramGb }) },
    { label: t("rTtl"), cell: (p) => ttl(p.ttlH) },
    { label: t("rPublic"), cell: (p) => (p.publicUrl === "yes" ? t("yes") : t("unlockAt10")) },
    { label: t("rEgress"), cell: (p) => (p.egress === "open" ? t("open") : t("restricted")) },
    { label: t("rMembers"), cell: (p) => lim(p.members) },
    { label: t("rAgents"), cell: (p) => lim(p.agents) },
    { label: t("rAudit"), cell: (p) => t("days", { n: p.auditDays }) },
  ];
  const head = { free: t("colFree"), pro: t("colPro"), team: t("colTeam") };
  return (
    <div className="overflow-x-auto border border-border" tabIndex={0} role="region" aria-labelledby="mk-pricing-title">
      <table className="w-full min-w-[560px] border-collapse text-left">
        <thead>
          <tr className="border-b border-border-strong">
            <th scope="col" className="lbl px-4 py-3 font-normal">{t("colPlan")}</th>
            {ids.map((id) => <th key={id} scope="col" translate="no" className={id === "free" ? "lbl px-4 py-3 font-normal text-live" : "lbl px-4 py-3 font-normal"}>{head[id]}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-b border-border last:border-b-0 hover:bg-surface-2/50">
              <th scope="row" className="px-4 py-2.5 text-ui font-normal text-muted-foreground">{r.label}</th>
              {ids.map((id) => <td key={id} className="px-4 py-2.5 font-mono text-ui">{r.cell(PLANS[id])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
