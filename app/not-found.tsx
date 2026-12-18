import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";

const SUGGESTED_ROUTES = [
  { href: "/reserve", label: "DAO Reserve" },
  { href: "/revenue", label: "Protocol Revenue" },
  { href: "/growth", label: "Network Growth" },
  { href: "/activity", label: "Trading Activity" },
  { href: "/news", label: "Weekly News" },
] as const;

export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-start gap-6 py-12 sm:py-16">
      <p className="font-data text-[11px] uppercase tracking-[0.32em] text-cyan-300/70">
        404 · Route Not Found
      </p>
      <h1 className="font-display text-3xl italic text-white sm:text-4xl">
        Page not found
      </h1>
      <p className="text-sm leading-relaxed text-white/70 sm:text-base">
        The page you requested does not exist or may have moved. Return to the
        dashboard or jump directly to one of the public analytics views below.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-2xl bg-[#6f4bd8] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7b57e3]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to Dashboard
        </Link>
        {SUGGESTED_ROUTES.map((route) => (
          <Link
            key={route.href}
            href={route.href}
            className="inline-flex items-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm text-white/85 transition-colors hover:border-white/25 hover:text-white"
          >
            {route.label}
            <ArrowUpRight className="h-3.5 w-3.5 text-cyan-300/80" aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}
