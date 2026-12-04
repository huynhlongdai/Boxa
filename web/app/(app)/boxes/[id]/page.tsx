"use client";
import * as React from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useTranslations } from "next-intl";
import { paths } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Box } from "@/lib/types";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import { BoxStatusChip, LifecycleBadge, Mono } from "@/components/boxmes/status";
import { BoxActions } from "@/components/boxmes/box-actions";
import { CloneButton } from "@/components/boxmes/box-v13";
import { BoxPlacementBadges } from "@/components/boxmes/sandbox";
import { ErrorBox } from "@/components/boxmes/page";
import { BoxTerminal } from "@/components/boxmes/terminal";
import { PortsTab } from "@/components/boxmes/ports";
import { AccessTab } from "@/components/boxmes/access";
import { DesktopTab } from "@/components/boxmes/desktop";
import { BrowserTab } from "@/components/boxmes/browser";
import { OverviewTab, TimelineTab, FilesTab, LogsTab, SnapshotsTab, ConfigTab } from "./tabs";
import { Can } from "@/lib/session";
import { PERMS } from "@/lib/types";

const TABS = ["overview", "ports", "access", "terminal", "desktop", "browser", "timeline", "files", "logs", "snapshots", "config"] as const;

function Inner() {
  const { id } = useParams<{ id: string }>();
  const sp = useSearchParams();
  const router = useRouter();
  const t = useTranslations("boxDetail");
  const tab = sp.get("tab") ?? "overview";
  const { data: box, error, mutate } = useApi<Box>(paths.box(id), { refreshInterval: (b) => (b && ["provisioning", "placing", "requested"].includes(b.status) ? 2000 : 15000) });

  if (error) return <ErrorBox error={error} retry={() => mutate()} />;
  if (!box) return <Skeleton className="h-64" />;

  return (
    <>
      <Link href="/boxes" className="mb-3 inline-flex items-center gap-1 text-ui text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> {t("back")}
      </Link>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 translate="no" className="break-all font-mono text-xl font-semibold tracking-tight">{box.slug}</h1>
            <BoxStatusChip status={box.status} />
            <LifecycleBadge lc={box.lifecycle} />
          </div>
          <p className="mt-1 break-words text-ui text-muted-foreground">
            <Mono>{box.id}</Mono> · {box.agent_name} · <Mono>{box.provider}/{box.region}</Mono>
            {box.url && (
              <>
                {" · "}
                <a href={box.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-link hover:underline">
                  <Mono>{box.url.replace(/^https?:\/\//, "")}</Mono> <ExternalLink className="size-3" />
                </a>
              </>
            )}
          </p>
          <div className="mt-1.5"><BoxPlacementBadges box={box} /></div>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <CloneButton box={box} />
          <Can perm={PERMS.boxesWrite}><BoxActions box={box} labels className="flex-wrap" onDeleted={() => router.push("/boxes")} /></Can>
        </div>
      </div>

      <Tabs value={tab} onValueChange={(v) => router.replace(`/boxes/${id}?tab=${v}`, { scroll: false })}>
        <TabsList>
          {TABS.map((v) => (
            <TabsTrigger key={v} value={v}>{t(`tabs.${v}`)}</TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview"><OverviewTab box={box} /></TabsContent>
        <TabsContent value="ports"><PortsTab box={box} /></TabsContent>
        <TabsContent value="access"><AccessTab box={box} /></TabsContent>
        <TabsContent value="terminal"><BoxTerminal box={box} /></TabsContent>
        <TabsContent value="desktop"><DesktopTab box={box} /></TabsContent>
        <TabsContent value="browser"><BrowserTab box={box} /></TabsContent>
        <TabsContent value="timeline"><TimelineTab box={box} /></TabsContent>
        <TabsContent value="files"><FilesTab box={box} /></TabsContent>
        <TabsContent value="logs"><LogsTab box={box} /></TabsContent>
        <TabsContent value="snapshots"><SnapshotsTab box={box} /></TabsContent>
        <TabsContent value="config"><ConfigTab box={box} /></TabsContent>
      </Tabs>
    </>
  );
}

export default function BoxDetailPage() {
  return (
    <React.Suspense fallback={<Skeleton className="h-64" />}>
      <Inner />
    </React.Suspense>
  );
}
