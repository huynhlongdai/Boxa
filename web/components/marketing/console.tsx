"use client";
// Khối "console" của hero: tab mã (Python / TypeScript / MCP) + luồng chạy minh hoạ failover.
// Khoảnh khắc chuyển động duy nhất của trang: các dòng trace hiện lần lượt (tắt khi prefers-reduced-motion).
import * as React from "react";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";
import s from "./marketing.module.css";
import { SNIPPETS, tokenize, type SnippetId } from "./snippets";

const ORDER: SnippetId[] = ["python", "ts", "mcp"];

export function HeroConsole() {
  const t = useTranslations("marketing.console");
  const [tab, setTab] = React.useState<SnippetId>("python");
  const [copied, setCopied] = React.useState(false);
  const [run, setRun] = React.useState(0);
  const tabRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const snip = SNIPPETS[tab];
  const lines = React.useMemo(() => tokenize(snip.code, snip.lang), [snip]);

  const onKey = (e: React.KeyboardEvent) => {
    const i = ORDER.indexOf(tab);
    let n = -1;
    if (e.key === "ArrowRight") n = (i + 1) % ORDER.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + ORDER.length) % ORDER.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = ORDER.length - 1;
    if (n < 0) return;
    e.preventDefault();
    setTab(ORDER[n]);
    tabRefs.current[ORDER[n]]?.focus();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(snip.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <figure className={s.console} aria-label={t("label")} style={{ margin: 0 }}>
      <div className={s.consoleBar}>
        <div role="tablist" aria-label={t("tabs")} className={s.tabList} onKeyDown={onKey}>
          {ORDER.map((id) => (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              id={`mk-tab-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls="mk-code"
              tabIndex={tab === id ? 0 : -1}
              className={s.tab}
              onClick={() => setTab(id)}
            >
              {SNIPPETS[id].label}
            </button>
          ))}
        </div>
        <button type="button" className={s.copy} onClick={copy} aria-live="polite">
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          <span>{copied ? t("copied") : t("copy")}</span>
        </button>
      </div>
      <pre id="mk-code" role="tabpanel" aria-labelledby={`mk-tab-${tab}`} tabIndex={0} className={s.code} translate="no">
        <code>
          {lines.map((toks, li) => (
            <React.Fragment key={li}>
              {toks.map((tk, ti) => (
                <span key={ti} className={tk.k === "kw" ? s.tk : tk.k === "str" ? s.ts : tk.k === "com" ? s.tc : undefined}>
                  {tk.t}
                </span>
              ))}
              {li < lines.length - 1 ? "\n" : null}
            </React.Fragment>
          ))}
        </code>
      </pre>
      <div className={s.trace}>
        <div className={s.traceHead}>
          <span>{t("trace")}</span>
          <button type="button" className={s.replay} onClick={() => setRun((r) => r + 1)}>
            {t("replay")}
          </button>
        </div>
        <ol key={run} className={s.traceList}>
          <li className={s.traceRow}>
            <span className={`${s.dot} ${s.dotInfo}`} aria-hidden />
            <span className={s.traceWho} translate="no">agent</span>
            <span className={s.traceWhat}>{t("t1")}</span>
          </li>
          <li className={s.traceRow}>
            <span className={`${s.dot} ${s.dotWarn}`} aria-hidden />
            <span className={s.traceWho} translate="no">e2b #1</span>
            <span className={`${s.traceWhat} ${s.traceWarn}`}>{t("t2")}</span>
          </li>
          <li className={s.traceRow}>
            <span className={`${s.dot} ${s.dotOk}`} aria-hidden />
            <span className={s.traceWho} translate="no">e2b #2</span>
            <span className={`${s.traceWhat} ${s.traceOk}`}>{t("t3")}</span>
          </li>
          <li className={s.traceRow}>
            <span className={`${s.dot} ${s.dotOk}`} aria-hidden />
            <span className={s.traceWho} translate="no">exec</span>
            <span className={s.traceWhat}>
              <span className={s.traceOut} translate="no">42</span>{t("t4")}
            </span>
          </li>
          <li className={s.traceRow}>
            <span className={`${s.dot} ${s.dotIdle}`} aria-hidden />
            <span className={s.traceWho} translate="no">down</span>
            <span className={s.traceWhat}>{t("t5")}</span>
          </li>
        </ol>
        <figcaption className={s.caption}>{t("caption")}</figcaption>
      </div>
    </figure>
  );
}
