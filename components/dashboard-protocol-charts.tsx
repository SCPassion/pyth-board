"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useQuery } from "convex/react";
import { ArrowUpRight } from "lucide-react";
import { api } from "@/convex/_generated/api";
import { ReservePythBoughtChart } from "@/components/reserve-pyth-bought-chart";
import { PriceFeedsPanel } from "@/components/price-feeds-panel";
import { RevenueTrendChart } from "@/components/revenue-trend-chart";
import { TradingActivityOverview } from "@/components/activity/trading-activity-overview";
import { EntropyDashboardOverview } from "@/components/entropy/entropy-dashboard-overview";
import { buildDouroRevenueSeries } from "@/lib/pyth-pro/history";

function RevenuePreview() {
  const reports = useQuery(api.pythPro.listReports, { limit: 24 });
  const data = useMemo(() => buildDouroRevenueSeries(reports ?? []), [reports]);

  return (
    <RevenueTrendChart data={data} compact isLoading={reports === undefined} />
  );
}

export function DashboardProtocolCharts() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {[
        {
          label: "Price feeds",
          chart: <PriceFeedsPanel compact />,
          href: "/growth",
          link: "Explore feed growth",
          spanFull: false,
        },
        {
          label: "On-chain buybacks",
          chart: <ReservePythBoughtChart compact />,
          href: "/reserve",
          link: "Explore the reserve",
          spanFull: false,
        },
        {
          label: "Revenue",
          chart: <RevenuePreview />,
          href: "/revenue",
          link: "Explore revenue",
          spanFull: false,
        },
        {
          label: "Trading activity",
          chart: <TradingActivityOverview />,
          href: "/activity",
          link: "Explore trading activity",
          spanFull: false,
        },
        {
          label: "Pyth Entropy",
          chart: <EntropyDashboardOverview />,
          href: "/entropy",
          link: "Explore Pyth Entropy",
          spanFull: true,
        },
      ].map(({ label, chart, href, link, spanFull }) => (
        <article
          key={href}
          aria-label={label}
          className={`group flex min-w-0 flex-col rounded-[24px] border border-[rgba(232,236,244,0.08)] bg-[#151921] p-5 shadow-[0_20px_50px_rgba(4,6,10,0.34)] transition-colors hover:border-[rgba(232,236,244,0.16)] sm:p-6 ${spanFull ? "lg:col-span-2" : ""}`}
        >
          <div className="min-w-0 flex-1">{chart}</div>
          <div className="mt-5 border-t border-[rgba(232,236,244,0.08)] pt-4">
            <Link
              href={href}
              className="inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-[#4FD1C5] transition-colors hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#4FD1C5]"
            >
              {link}{" "}
              <ArrowUpRight
                className="size-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                aria-hidden="true"
              />
            </Link>
          </div>
        </article>
      ))}
    </div>
  );
}
