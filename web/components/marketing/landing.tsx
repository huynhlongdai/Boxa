// Landing boxs.tech cho khách chưa đăng nhập (route "/" được middleware rewrite về /welcome).
// Mọi chữ lấy từ namespace "marketing"; số liệu là số thật (spec v1.0, GET /v1/plans, đo ready time 12/2026).
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRight, Check, Plus, Shuffle, ShieldCheck, SquareTerminal, Timer, Users, Wallet } from "lucide-react";
import s from "./marketing.module.css";
import { HeroConsole } from "./console";
import { docsUrl } from "./chrome";

const SANDBOX = ["E2B", "Novita", "Prized", "Daytona", "Blaxel", "Vercel Sandbox", "Render", "Upstash Box"];
const VPS = ["Hetzner", "Vultr", "DigitalOcean", "Contabo", "netcup", "Linode", "Runpod"];
/** Thời gian sẵn sàng đo thật (giây), 12/2026. */
const READY = [
  { name: "Novita", s: 3.6 },
  { name: "E2B", s: 3.7 },
  { name: "Daytona", s: 4.1 },
];

export async function Landing() {
  const t = await getTranslations("marketing");
  const docs = await docsUrl();
  return (
    <main id="main" tabIndex={-1} style={{ outline: "none" }}>
      {/* Hero */}
      <section className={s.hero} aria-labelledby="mk-hero-title">
        <div className={`${s.wrap} ${s.heroGrid}`}>
          <div>
            <h1 id="mk-hero-title" className={s.h1}>{t("hero.title")}</h1>
            <p className={s.lead}>{t("hero.sub")}</p>
            <div className={s.ctaRow}>
              <Link href="/signup" className={`${s.btn} ${s.btnLg} ${s.btnPrimary}`}>{t("hero.cta")}</Link>
              <a href={docs} className={`${s.btn} ${s.btnLg} ${s.btnGhost}`}>{t("hero.docs")}</a>
            </div>
            <p className={s.fine}>{t("hero.note")}</p>
          </div>
          <HeroConsole />
        </div>
      </section>

      {/* Providers */}
      <section id="providers" className={s.section} aria-labelledby="mk-prov-title">
        <div className={s.wrap}>
          <h2 id="mk-prov-title" className={s.h2}>{t("providers.title")}</h2>
          <p className={s.sub}>{t("providers.sub")}</p>
          <div className={s.provRows}>
            <div className={s.provRow}>
              <span className={s.provLabel}>{t("providers.sandbox")}</span>
              <ul className={s.provList} translate="no">
                {SANDBOX.map((p) => <li key={p} className={s.provName}>{p}</li>)}
              </ul>
            </div>
            <div className={s.provRow}>
              <span className={s.provLabel}>{t("providers.vps")}</span>
              <ul className={s.provList} translate="no">
                {VPS.map((p) => <li key={p} className={s.provName}>{p}</li>)}
              </ul>
            </div>
          </div>
          <p className={s.provMore}>{t("providers.more")}</p>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className={s.section} aria-labelledby="mk-how-title">
        <div className={s.wrap}>
          <h2 id="mk-how-title" className={s.h2}>{t("how.title")}</h2>
          <div className={s.flow} role="img" aria-label={`${t("how.agent")} → ${t("how.core")} → ${t("how.lanes")}`}>
            <div className={s.node}>
              <div className={s.nodeTitle}>{t("how.agent")}</div>
              <div className={s.nodeSub}>{t("how.agentSub")}</div>
            </div>
            <div className={s.arrow} aria-hidden><ArrowRight /></div>
            <div className={`${s.node} ${s.nodeCore}`}>
              <div className={s.nodeTitle} translate="no">{t("how.core")}</div>
              <div className={s.nodeSub}>{t("how.coreSub")}</div>
            </div>
            <div className={s.arrow} aria-hidden><ArrowRight /></div>
            <div className={s.node}>
              <div className={s.nodeTitle}>{t("how.lanes")}</div>
              <ul className={s.lanes}>
                <li className={`${s.lane} ${s.laneSkipped}`}>
                  <span className={s.laneDot} aria-hidden /><span className={s.laneName} translate="no">e2b #1</span>
                  <span className={s.laneState}>429, {t("how.laneSkip")}</span>
                </li>
                <li className={`${s.lane} ${s.lanePicked}`}>
                  <span className={s.laneDot} aria-hidden /><span className={s.laneName} translate="no">e2b #2</span>
                  <span className={s.laneState}>{t("how.lanePick")}</span>
                </li>
                <li className={s.lane}>
                  <span className={s.laneDot} aria-hidden /><span className={s.laneName} translate="no">novita</span>
                </li>
                <li className={s.lane}>
                  <span className={s.laneDot} aria-hidden /><span className={s.laneName} translate="no">hetzner-fsn</span>
                </li>
              </ul>
            </div>
          </div>
          <ol className={s.steps}>
            {(["s1", "s2", "s3", "s4"] as const).map((k) => (
              <li key={k} className={s.step}>
                <h3 className={s.h3}>{t(`how.${k}t`)}</h3>
                <p className={s.body}>{t(`how.${k}b`)}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Features */}
      <section id="features" className={s.section} aria-labelledby="mk-feat-title">
        <div className={s.wrap}>
          <h2 id="mk-feat-title" className={s.h2}>{t("features.title")}</h2>
          <div className={s.feats}>
            <div className={s.feat}>
              <Shuffle className={s.featIcon} aria-hidden />
              <h3 className={s.h3}>{t("features.failoverT")}</h3>
              <p className={s.body}>{t("features.failoverB")}</p>
            </div>
            <div className={s.feat}>
              <Wallet className={s.featIcon} aria-hidden />
              <h3 className={s.h3}>{t("features.costT")}</h3>
              <p className={s.body}>{t("features.costB")}</p>
            </div>
            <div className={s.feat}>
              <Timer className={s.featIcon} aria-hidden />
              <h3 className={s.h3}>{t("features.speedT")}</h3>
              <p className={s.body}>{t("features.speedB")}</p>
              <figure style={{ margin: 0 }}>
                <figcaption className={s.barNote} style={{ marginTop: 12 }}>{t("features.speedCaption")}</figcaption>
                <dl className={s.bars}>
                  {READY.map((r) => (
                    <div key={r.name} className={s.bar}>
                      <dt className={s.barName} translate="no">{r.name}</dt>
                      <dd className={s.barTrack} style={{ margin: 0 }} aria-hidden>
                        <div className={s.barFill} style={{ width: `${(r.s / 5) * 100}%` }} />
                      </dd>
                      <dd className={s.barVal} style={{ margin: 0 }}>
                        <span aria-hidden>{r.s.toFixed(1)}</span>
                        <span className={s.sr}>{t("features.seconds", { value: r.s })}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
                <p className={s.barNote}>{t("features.speedNote")}</p>
              </figure>
            </div>
            <div className={s.feat}>
              <SquareTerminal className={s.featIcon} aria-hidden />
              <h3 className={s.h3}>{t("features.execT")}</h3>
              <p className={s.body}>{t("features.execB")}</p>
            </div>
            <div className={s.feat}>
              <Users className={s.featIcon} aria-hidden />
              <h3 className={s.h3}>{t("features.teamsT")}</h3>
              <p className={s.body}>{t("features.teamsB")}</p>
            </div>
            <div className={s.feat}>
              <ShieldCheck className={s.featIcon} aria-hidden />
              <h3 className={s.h3}>{t("features.safetyT")}</h3>
              <p className={s.body}>{t("features.safetyB")}</p>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className={s.section} aria-labelledby="mk-price-title">
        <div className={s.wrap}>
          <h2 id="mk-price-title" className={s.h2}>{t("pricing.title")}</h2>
          <p className={s.sub}>{t("pricing.sub")}</p>
          <PlanPair />
          <p className={s.plansNote}>
            {t("pricing.plans")}{" "}
            <Link href="/pricing" className={s.link}>{t("pricing.seeAll")}</Link>
          </p>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className={s.section} aria-labelledby="mk-faq-title">
        <div className={s.wrap}>
          <h2 id="mk-faq-title" className={s.h2}>{t("faq.title")}</h2>
          <div className={s.faq}>
            {([1, 2, 3, 4, 5, 6] as const).map((i) => (
              <details key={i} className={s.qa}>
                <summary>
                  <span>{t(`faq.q${i}`)}</span>
                  <Plus aria-hidden />
                </summary>
                <p>{t(`faq.a${i}`)}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <FinalCta />
    </main>
  );
}

export async function PlanPair() {
  const t = await getTranslations("marketing.pricing");
  const h = await getTranslations("marketing.hero");
  return (
    <div className={s.plans}>
      <div className={s.plan}>
        <div className={s.planName}>{t("freeName")}</div>
        <div className={s.planPrice}>{t("freePrice")}</div>
        <p className={s.planDesc}>{t("freeDesc")}</p>
        <ul className={s.checks}>
          {(["free1", "free2", "free3"] as const).map((k) => (
            <li key={k}><Check aria-hidden /><span>{t(k)}</span></li>
          ))}
        </ul>
        <Link href="/signup" className={`${s.btn} ${s.btnPrimary} ${s.planCta}`}>{h("cta")}</Link>
      </div>
      <div className={`${s.plan} ${s.planAccent}`}>
        <div className={s.planName}>{t("paygName")}</div>
        <div className={s.planPrice}>{t("paygPrice")}</div>
        <p className={s.planDesc}>{t("paygDesc")}</p>
        <ul className={s.checks}>
          {(["payg1", "payg2", "payg3"] as const).map((k) => (
            <li key={k}><Check aria-hidden /><span>{t(k)}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export async function FinalCta() {
  const t = await getTranslations("marketing.cta");
  return (
    <section className={s.final} aria-labelledby="mk-cta-title">
      <div className={`${s.wrap} ${s.finalBox}`}>
        <div>
          <h2 id="mk-cta-title" className={s.h2}>{t("title")}</h2>
          <p className={s.sub}>{t("sub")}</p>
        </div>
        <Link href="/signup" className={`${s.btn} ${s.btnLg} ${s.btnPrimary}`}>{t("button")}</Link>
      </div>
    </section>
  );
}
