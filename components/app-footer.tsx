import Link from "next/link";
import { Info } from "lucide-react";
import { navItems } from "@/lib/navigation";
import { cn } from "@/lib/utils";

export function AppFooter({ className }: { className?: string }) {
  return (
    <footer
      className={cn(
        "shrink-0 border-t border-[rgba(232,236,244,0.08)] bg-[#0D1014] px-5 py-5 shadow-[0_-16px_40px_rgba(4,6,10,0.28)] sm:px-6 sm:py-4 lg:px-8",
        className
      )}
    >
      <div className="space-y-3">
        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-medium text-[#A6ADBC] sm:text-xs"
        >
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="transition-colors hover:text-[#F3F1EC]"
            >
              {item.label}
            </Link>
          ))}
          <Link
            href="/about#support"
            className="transition-colors hover:text-[#F3F1EC]"
          >
            Support
          </Link>
        </nav>
        <div className="flex max-w-none items-start gap-3 sm:items-center sm:gap-4">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#4FD1C5]/10 text-[#4FD1C5] ring-1 ring-[#4FD1C5]/25 sm:h-9 sm:w-9">
            <Info className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </div>
          <p className="max-w-[1480px] text-[11px] font-medium leading-5 text-[#A6ADBC] sm:text-xs sm:leading-6 xl:max-w-none">
            Sightline (sightline.scptech.xyz, formerly pyth.scptech.xyz) is an
            independent, community-built Pyth Network analytics dashboard created
            by SCPTech. It is not developed, operated, endorsed, or verified by
            the Pyth Data Association, Douro Labs, or any Pyth Network data
            publisher. Data is provided as is, with no warranty as to accuracy
            or availability. PYTH is a trademark of the Pyth Data Association
            and is used here for identification purposes only.
          </p>
        </div>
      </div>
    </footer>
  );
}
