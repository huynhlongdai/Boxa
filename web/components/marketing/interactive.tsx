"use client";
// Phần có tương tác của landing "Trạm điều phối": bảng khởi hành ô lật (minh hoạ), nút chép prompt (phím C), tab mã.
import * as React from "react";
import { useTranslations } from "next-intl";
import { Check, Copy } from "lucide-react";
import { FlapBoard, FlapText, Kbd, typingTarget, type FlapSeg } from "@/components/boxmes/dispatch";
import { cn } from "@/lib/utils";
import s from "./landing.module.css";
import { SNIPPETS, tokenize, type SnippetId } from "./snippets";

type Row = { time: string; box: string; prov: FlapSeg[]; region: string; status: FlapSeg[]; short: FlapSeg[]; hot?: boolean };

/** Bảng khởi hành minh hoạ. Các dòng KHÔNG phải số liệu trực tiếp — tiêu đề và chân bảng nói rõ điều đó. */
export function DeparturesBoard() {
  const t = useTranslations("marketing.board");
  const rows: Row[] = [
    {
      time: "05:29", box: "BX-7F2A", prov: [["NOVITA", "failover"]], region: "US-PHX-1", hot: true,
      status: [["E2B", "strike"], [" ▸ ", "muted"], [t("quota"), "alert"], [" ▸ ", "muted"], [t("r1ok"), "failover"]],
      short: [[t("s1"), "failover"]],
    },
    { time: "05:28", box: "BX-31C9", prov: [["E2B"]], region: "US-WEST", status: [[t("ready37"), "live"]], short: [[t("s2"), "live"]] },
    { time: "05:28", box: "BX-9A10", prov: [["DAYTONA"]], region: "EU", status: [[t("ready41"), "live"]], short: [[t("s3"), "live"]] },
    { time: "05:27", box: "BX-0D44", prov: [["HETZNER"]], region: "FSN1", status: [[t("running"), "live"], [" · ", "muted"], [t("ttl")]], short: [[t("s4"), "live"]] },
    { time: "05:26", box: "BX-552E", prov: [["HETZNER"]], region: "FSN1", status: [[t("sleep"), "sleep"], [" · ", "muted"], [t("stop"), "save"]], short: [[t("s5"), "sleep"]] },
    { time: "05:26", box: "BX-C0FE", prov: [["NOVITA"]], region: "US-PHX-1", status: [[t("boot"), "live"]], short: [[t("s6"), "live"]] },
  ];
  const head = "font-mono text-2xs uppercase tracking-[0.18em] " + s.bdim;
  return (
    <figure className={cn(s.board, "m-0")} aria-label={t("aria")}>
      {[["left-2 top-2"], ["right-2 top-2"], ["bottom-2 left-2"], ["bottom-2 right-2"]].map(([p]) => (
        <span key={p} aria-hidden className={cn(s.screw, p)} />
      ))}
      <div className={cn("flex h-[42px] items-center gap-3 border-b border-[#26221b] px-3 font-mono text-2xs uppercase tracking-[0.16em] sm:px-[22px]", s.bmuted)}>
        <span className="font-bold tracking-[0.18em] text-[#ede6d6]">{t("title")}</span>
        <span aria-hidden className="hidden h-3.5 w-px bg-[#3a352b] sm:block" />
        <span className="hidden sm:inline">{t("gate")}</span>
        <span className="ml-auto flex items-center gap-3">
          <span className="hidden items-center gap-2 text-live md:flex">
            <span aria-hidden className="size-1.5 bg-live-fill" />
            {t("demoLong")}
          </span>
          <FlapText segs={[[t("flap"), "live"]]} width={Array.from(t("flap")).length} size="sm" offset={2} />
        </span>
      </div>
      <FlapBoard>
        {/* Desktop: đủ 5 cột như mockup */}
        <div className="hidden px-[22px] pb-2 pt-1.5 lg:block">
          <div className={cn("flex h-6 items-center gap-[14px]", head)} aria-hidden>
            <span className="w-[88px]">{t("cTime")}</span>
            <span className="w-[124px]">{t("cBox")}</span>
            <span className="w-[124px]">{t("cProv")}</span>
            <span className="w-[142px]">{t("cRegion")}</span>
            <span>{t("cStatus")}</span>
          </div>
          <ul className="m-0 list-none p-0">
            {rows.map((r, i) => (
              <li key={r.box} className={cn(s.row, "gap-[14px]", r.hot && s.hot)}>
                <FlapText segs={[[r.time, "muted"]]} width={5} offset={i} />
                <FlapText segs={[[r.box]]} width={7} offset={i + 3} />
                <FlapText segs={r.prov} width={7} offset={i + 5} />
                <FlapText segs={[[r.region]]} width={8} offset={i + 7} />
                <FlapText segs={r.status} width={40} offset={i + 9} className="min-w-0 overflow-hidden" />
              </li>
            ))}
          </ul>
        </div>
        {/* Hẹp: box + trạng thái rút gọn, ô nhỏ */}
        <div className="px-3 pb-2 pt-1.5 lg:hidden">
          <div className={cn("flex h-6 items-center gap-2.5", head)} aria-hidden>
            <span className="w-[82px]">{t("cBox")}</span>
            <span>{t("cStatus")}</span>
          </div>
          <ul className="m-0 list-none p-0">
            {rows.map((r, i) => (
              <li key={r.box} className={cn(s.row, "gap-2.5", r.hot && s.hot)}>
                <FlapText segs={[[r.box]]} width={7} size="sm" offset={i} />
                <FlapText segs={r.short} width={15} size="sm" offset={i + 4} className="min-w-0 overflow-hidden" />
              </li>
            ))}
          </ul>
        </div>
      </FlapBoard>
      <figcaption className={cn("flex flex-wrap justify-between gap-x-6 gap-y-1 px-3 pb-3 pt-2 font-mono text-2xs uppercase tracking-[0.14em] sm:px-[22px]", s.bdim)}>
        <span>
          {t("measured")} · <b className={cn("font-medium", s.bmuted)}>{t("med")}</b>
        </span>
        <span className="text-live">{t("note")}</span>
      </figcaption>
    </figure>
  );
}

/** Nút "Chép prompt" cho agent + phím tắt C (bỏ qua khi đang gõ). */
export function CopyPrompt({ text }: { text: string }) {
  const t = useTranslations("marketing.hero");
  const [done, setDone] = React.useState(false);
  const copy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      window.setTimeout(() => setDone(false), 1800);
    } catch {
      setDone(false);
    }
  }, [text]);
  React.useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typingTarget(e)) return;
      if (e.key === "c" || e.key === "C") void copy();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [copy]);
  return (
    <button
      type="button"
      onClick={copy}
      title={t("promptHint")}
      className="inline-flex h-[50px] items-center gap-2 whitespace-nowrap border border-input px-4 font-mono text-ui uppercase tracking-[0.06em] text-foreground transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {done ? <Check aria-hidden className="size-3.5 text-save" /> : <Copy aria-hidden className="size-3.5" />}
      <span aria-live="polite">{done ? t("promptDone") : t("prompt")}</span>
      <Kbd className="ml-1">C</Kbd>
    </button>
  );
}

const ORDER: SnippetId[] = ["python", "ts", "mcp"];

/** Khối mã có tab (Python / TypeScript / MCP), phong cách terminal. */
export function CodeTabs() {
  const t = useTranslations("marketing.code");
  const [tab, setTab] = React.useState<SnippetId>("python");
  const [copied, setCopied] = React.useState(false);
  const refs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  const snip = SNIPPETS[tab];
  const lines = React.useMemo(() => tokenize(snip.code, snip.lang), [snip]);
  const onKey = (e: React.KeyboardEvent) => {
    const i = ORDER.indexOf(tab);
    let n = -1;
    if (e.key === "ArrowRight") n = (i + 1) % ORDER.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + ORDER.length) % ORDER.length;
    if (n < 0) return;
    e.preventDefault();
    setTab(ORDER[n]);
    refs.current[ORDER[n]]?.focus();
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
    <div className="panel ticks min-w-0">
      <div className="flex items-center border-b border-border pl-2 pr-2">
        <div role="tablist" aria-label={t("tabs")} className="flex" onKeyDown={onKey}>
          {ORDER.map((id) => (
            <button
              key={id}
              ref={(el) => {
                refs.current[id] = el;
              }}
              id={`mk-tab-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls="mk-code"
              tabIndex={tab === id ? 0 : -1}
              onClick={() => setTab(id)}
              className={cn(
                "relative h-10 px-3 font-mono text-xs uppercase tracking-[0.12em] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                tab === id ? "text-live after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:bg-live-fill" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {SNIPPETS[id].label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={copy}
          className="ml-auto inline-flex h-8 items-center gap-1.5 px-2 font-mono text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? <Check aria-hidden className="size-3.5 text-save" /> : <Copy aria-hidden className="size-3.5" />}
          <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
        </button>
      </div>
      <pre id="mk-code" role="tabpanel" aria-labelledby={`mk-tab-${tab}`} tabIndex={0} translate="no" className={cn(s.code, "m-0 overflow-x-auto p-4 font-mono text-xs leading-6 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:p-5 sm:text-ui")}>
        <code>
          {lines.map((toks, li) => (
            <React.Fragment key={li}>
              {toks.map((tk, ti) => (
                <span key={ti} className={tk.k === "kw" ? "tk" : tk.k === "str" ? "ts" : tk.k === "com" ? "tc" : undefined}>
                  {tk.t}
                </span>
              ))}
              {li < lines.length - 1 ? "\n" : null}
            </React.Fragment>
          ))}
        </code>
      </pre>
    </div>
  );
}
