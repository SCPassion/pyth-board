import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { JsonLd } from "@/components/json-ld";
import { NewsDashboard } from "@/components/news/news-dashboard";
import { safeFetchConvexQuery } from "@/lib/convex-server";
import type { NewsDigest } from "@/lib/news/types";
import {
  buildNewsArticleJsonLd,
  createNewsDigestMetadata,
  createPageMetadata,
} from "@/lib/seo";

export const dynamic = "force-dynamic";

const WEEK_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

type WeekPageProps = {
  params: Promise<{ weekKey: string }>;
};

export async function generateMetadata({
  params,
}: WeekPageProps): Promise<Metadata> {
  const { weekKey } = await params;
  if (!WEEK_KEY_PATTERN.test(weekKey)) {
    return createPageMetadata("/news", { index: false });
  }

  const result = await safeFetchConvexQuery(api.news.getDigestByWeekKey, {
    weekKey,
  });

  if (result.ok && result.data && result.data.status === "completed") {
    return createNewsDigestMetadata(result.data as unknown as NewsDigest);
  }

  return createPageMetadata("/news", { index: false });
}

export default async function NewsWeekPage({ params }: WeekPageProps) {
  const { weekKey } = await params;
  if (!WEEK_KEY_PATTERN.test(weekKey)) {
    notFound();
  }

  const [digestResult, archiveResult] = await Promise.all([
    safeFetchConvexQuery(api.news.getDigestByWeekKey, { weekKey }),
    safeFetchConvexQuery(api.news.listDigests, { limit: 24 }),
  ]);

  if (
    digestResult.ok &&
    (!digestResult.data || digestResult.data.status !== "completed")
  ) {
    notFound();
  }

  const initialDigest = digestResult.ok
    ? (digestResult.data as unknown as NewsDigest | null)
    : undefined;

  return (
    <div className="space-y-6">
      {initialDigest ? (
        <JsonLd data={buildNewsArticleJsonLd(initialDigest)} />
      ) : null}
      <nav aria-label="Breadcrumb">
        <Link
          href="/news"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-cyan-200 transition-colors hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          All weekly digests
        </Link>
      </nav>
      <NewsDashboard
        selectedWeekKey={weekKey}
        initialDigest={initialDigest}
        initialArchiveDigests={
          archiveResult.ok
            ? (archiveResult.data as unknown as NewsDigest[])
            : undefined
        }
      />
    </div>
  );
}
