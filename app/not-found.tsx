import Link from "next/link";
import { ArrowLeft, ArrowUpRight } from "lucide-react";

const SUGGESTED_ROUTES = [
  { href: "/reserve", label: "DAO Reserve" },
  { href: "/revenue", label: "Protocol Revenue" },
  { href: "/growth", label: "Network Growth" },
  { href: "/activity", label: "Trading Activity" },
  { href: "/entropy", label: "Pyth Entropy" },
] as const;

export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-start gap-6 py-12 sm:py-16">
      <p className="font-data text-[11px] uppercase tracking-[0.32em] text-[#E6B85C]/80">
        404 · Route Not Found
      </p>
      <h1 className="font-display text-3xl italic text-[#F3F1EC] sm:text-4xl">
        Page not found
      </h1>
      <p className="text-sm leading-relaxed text-[#A6ADBC] sm:text-base">
        The page you requested does not exist or may have moved. Return to the
        dashboard or jump directly to one of the public analytics views below.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/"
          className="inline-flex items-center gap-2 rounded-2xl bg-[#E6B85C] px-5 py-2.5 text-sm font-semibold text-[#0B0D11] transition-colors hover:bg-[#F5D58E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E6B85C]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          Back to Dashboard
        </Link>
        {SUGGESTED_ROUTES.map((route) => (
          <Link
            key={route.href}
            href={route.href}
            className="inline-flex items-center gap-1.5 rounded-2xl border border-[rgba(232,236,244,0.08)] bg-[#151921] px-4 py-2.5 text-sm text-[#F3F1EC]/90 transition-colors hover:border-[rgba(79,209,197,0.35)] hover:bg-[#1B202A] hover:text-[#F3F1EC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4FD1C5]"
          >
            {route.label}
            <ArrowUpRight className="h-3.5 w-3.5 text-[#4FD1C5]/80" aria-hidden />
          </Link>
        ))}
      </div>
    </div>
  );
}
