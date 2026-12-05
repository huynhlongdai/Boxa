"use client";
// v2.4 growth (M17): Cài đặt › Giới thiệu bạn bè — GET /referrals/me (mã tạo ở lần gọi đầu).
// Link đăng ký + link danh sách chờ, nút chia sẻ, dải số liệu, điều khoản thưởng (lấy từ API, không bịa), danh sách người đã mời.
import * as React from "react";
import { useTranslations } from "next-intl";
import { Gift } from "lucide-react";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useFmt } from "@/lib/format";
import type { ReferralView, RewardStatus } from "@/lib/types";
import { Panel } from "@/components/boxmes/dispatch";
import { Empty, ErrorBox, LoadingRows } from "@/components/boxmes/page";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ShareButtons, ShareLink } from "@/components/boxmes/share";

const rewardTone = (r: RewardStatus) => (r === "granted" ? "mint" : r === "rejected" ? "red" : "gray") as "mint" | "red" | "gray";
const rewardGlyph = (r: RewardStatus | undefined) => (r === "granted" ? "✓" : r === "rejected" ? "✕" : r === "capped" ? "▮" : "◇");

export function ReferralsTab() {
  const t = useTranslations("growth.referrals");
  const f = useFmt();
  const { data, error, mutate } = useApi<ReferralView>(paths.referralsMe, { refreshInterval: 0 });
  if (error) return <ErrorBox error={error} retry={() => mutate()} />;
  if (!data) return <LoadingRows rows={5} />;
  const stats: [string, React.ReactNode, string?][] = [
    [t("statSignedUp"), f.num(data.signed_up)],
    [t("statPaid"), f.num(data.paid)],
    [t("statRewarded"), `${f.num(data.rewarded)} / ${f.num(data.max_rewards)}`],
    [t("statEarned"), f.usd(data.earned_usd, 2), "text-save"],
  ];
  return (
    <div className="flex flex-col gap-4" data-referrals>
      <Panel title={t("linkTitle")} glyph="◆" bodyClassName="flex flex-col gap-5 p-4 sm:p-5">
        <p className="max-w-2xl text-sm text-muted-foreground">
          {data.enabled
            ? t("terms", { usd: f.usd(data.referrer_usd, 0), max: data.max_rewards })
            : t("termsOff")}
          {data.enabled && data.referee_usd > 0 && <> {t("termsReferee", { usd: f.usd(data.referee_usd, 0) })}</>}
          {data.enabled && data.credit_days > 0 && <> {t("termsDays", { days: data.credit_days })}</>}
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <ShareLink url={data.link} label={t("signupLink")} testId="signup" />
          <ShareLink url={data.waitlist_link} label={t("waitlistLink")} testId="waitlist" />
        </div>
        <div className="flex flex-col gap-2">
          <span className="lbl">{t("shareVia")}</span>
          <ShareButtons url={data.link} text={t("shareText")} />
        </div>
        <p className="font-mono text-xs text-muted-foreground">
          {t("yourCode")} <span translate="no" className="font-bold text-live">{data.code}</span>
        </p>
      </Panel>

      <dl className="grid grid-cols-2 border border-border sm:grid-cols-4" data-referral-stats>
        {stats.map(([k, v, tone], i) => (
          <div key={k} className={i > 0 ? "border-t border-border px-4 py-3 sm:border-l sm:border-t-0" : "px-4 py-3"}>
            <dt className="lbl">{k}</dt>
            <dd className={`mt-1 font-display text-2xl font-semibold ${tone ?? ""}`}>{v}</dd>
          </div>
        ))}
      </dl>

      <Panel title={t("listTitle")} glyph="■" right={<span className="font-mono text-2xs text-muted-foreground">{t("rewardHow")}</span>}>
        {data.referred.length === 0 ? (
          <Empty compact className="m-4" icon={<Gift />} title={t("empty")} desc={t("emptyDesc")} />
        ) : (
          <Table>
            <THead>
              <TR className="hover:bg-transparent">
                <TH>{t("colEmail")}</TH>
                <TH>{t("colJoined")}</TH>
                <TH>{t("colVerified")}</TH>
                <TH>{t("colPaid")}</TH>
                <TH>{t("colReward")}</TH>
              </TR>
            </THead>
            <TBody>
              {data.referred.map((r) => (
                <TR key={`${r.email}-${r.joined_at}`}>
                  <TD className="font-mono text-ui" translate="no">{r.email}</TD>
                  <TD className="whitespace-nowrap text-ui text-muted-foreground" title={f.dateTime(r.joined_at)}>{f.relTime(r.joined_at)}</TD>
                  <TD className="font-mono text-ui">{r.verified ? <span className="text-save">✓ {t("yes")}</span> : <span className="text-muted-foreground">— {t("no")}</span>}</TD>
                  <TD className="font-mono text-ui">{r.paid ? <span className="text-save">✓ {t("yes")}</span> : <span className="text-muted-foreground">— {t("no")}</span>}</TD>
                  <TD>
                    {r.reward ? (
                      <Badge variant={rewardTone(r.reward)}>
                        <span aria-hidden>{rewardGlyph(r.reward)}</span> {t(`reward.${r.reward}`)}
                        {r.reward === "granted" && r.credits ? ` · ${f.usd(r.credits / 100, 0)}` : ""}
                      </Badge>
                    ) : (
                      <span className="font-mono text-xs text-muted-foreground"><span aria-hidden>◇ </span>{t("reward.pending")}</span>
                    )}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>
    </div>
  );
}
