"use client";

import { useQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { NewsHero } from "@/components/news/news-hero";
import { NewsDigestCard } from "@/components/news/news-digest-card";
import { NewsArchive } from "@/components/news/news-archive";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Loader2, Newspaper } from "lucide-react";
import type { NewsDigest } from "@/lib/news/types";

export type NewsDashboardProps = {
  initialLatestDigest?: NewsDigest | null;
  initialArchiveDigests?: NewsDigest[];
  initialDigest?: NewsDigest | null;
  selectedWeekKey?: string;
};

export function NewsDashboard({
  initialLatestDigest,
  initialArchiveDigests,
  initialDigest,
  selectedWeekKey,
}: NewsDashboardProps) {
  const liveLatestDigest = useQuery(
    api.news.getLatestDigest,
    selectedWeekKey ? "skip" : {}
  );
  const liveSelectedDigest = useQuery(
    api.news.getDigestByWeekKey,
    selectedWeekKey ? { weekKey: selectedWeekKey } : "skip"
  );
  const liveArchiveDigests = useQuery(api.news.listDigests, { limit: 24 });

  const archiveDigests = (
    liveArchiveDigests !== undefined
      ? liveArchiveDigests
      : initialArchiveDigests
  ) as NewsDigest[] | undefined;

  const latestDigest = (
    liveLatestDigest !== undefined ? liveLatestDigest : initialLatestDigest
  ) as NewsDigest | null | undefined;

  const resolvedWeekDigest = selectedWeekKey
    ? ((liveSelectedDigest !== undefined
        ? liveSelectedDigest
        : initialDigest) as NewsDigest | null | undefined)
    : undefined;

  const selectedDigest = selectedWeekKey
    ? (resolvedWeekDigest ??
      archiveDigests?.find((digest) => digest.weekKey === selectedWeekKey) ??
      null)
    : latestDigest;

  const isLoading =
    archiveDigests === undefined ||
    (selectedWeekKey ? resolvedWeekDigest === undefined && !selectedDigest : latestDigest === undefined);

  if (isLoading) {
    return (
      <div className="space-y-5">
        <section className="relative overflow-hidden rounded-[30px] border border-white/10 bg-[linear-gradient(135deg,rgba(47,34,82,0.96)_0%,rgba(93,47,141,0.88)_54%,rgba(181,88,152,0.72)_100%)] px-6 py-7 shadow-[0_28px_70px_rgba(9,5,20,0.28)] sm:px-8">
          <div className="space-y-3">
            <div className="inline-flex items-center rounded-full border border-white/12 bg-white/8 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-white/75">
              Weekly forum digest
            </div>
            <h1 className="font-display text-3xl italic tracking-tight text-white sm:text-4xl">
              Weekly Pyth Digest
            </h1>
            <p className="max-w-2xl text-sm leading-6 text-white/80 sm:text-base">
              An AI-powered weekly briefing that turns high-signal Pyth forum
              activity into a concise digest for token holders.
            </p>
          </div>
        </section>

        <Card className="rounded-[28px] border-white/10 bg-[linear-gradient(148deg,rgba(255,255,255,0.06)_0%,rgba(255,255,255,0.02)_100%)] py-0 shadow-[0_20px_55px_rgba(8,5,18,0.2)]">
          <CardContent className="flex items-center justify-center gap-3 p-8 text-[#c8c1dc]">
            <Loader2 className="h-5 w-5 animate-spin" />
            Loading weekly digest...
          </CardContent>
        </Card>
      </div>
    );
  }

  if (
    !selectedDigest ||
    selectedDigest.status !== "completed" ||
    (!selectedWeekKey && (!archiveDigests || archiveDigests.length === 0))
  ) {
    return (
      <Card className="rounded-[28px] border-white/10 bg-[linear-gradient(148deg,rgba(255,255,255,0.06)_0%,rgba(255,255,255,0.02)_100%)] py-0 shadow-[0_20px_55px_rgba(8,5,18,0.2)]">
        <CardContent className="flex min-h-[320px] flex-col items-center justify-center gap-4 p-8 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-[#342b47] text-white">
            <Newspaper className="h-8 w-8" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl text-white">
              Weekly Pyth Digest
            </h1>
            <p className="max-w-xl text-sm leading-6 text-[#c8c1dc]">
              No digest has been generated yet. Once the weekly forum job runs,
              this page will show the latest digest and archive.
            </p>
          </div>
          <Badge
            variant="outline"
            className="rounded-xl border-white/10 bg-[#2d2741] px-3 py-1 text-xs text-[#c3bdd6]"
          >
            Waiting for first weekly run
          </Badge>
        </CardContent>
      </Card>
    );
  }

  const digests =
    archiveDigests && archiveDigests.length > 0
      ? archiveDigests
      : [selectedDigest];

  return (
    <div className="w-full min-w-0 space-y-10 overflow-x-hidden">
      <NewsHero digest={selectedDigest} />
      <NewsDigestCard digest={selectedDigest} />
      <NewsArchive
        digests={digests}
        selectedWeekKey={selectedDigest.weekKey}
      />
    </div>
  );
}
