import Link from "next/link";
import { Info } from "lucide-react";
import { navItems } from "@/lib/navigation";
import { cn } from "@/lib/utils";

const attributionLinks = [
  { label: "CoinGecko", href: "https://www.coingecko.com/" },
  { label: "GeckoTerminal", href: "https://www.geckoterminal.com/" },
  { label: "DexScreener", href: "https://dexscreener.com/" },
  { label: "DeFiLlama", href: "https://defillama.com/" },
  { label: "Pyth Entropy", href: "https://entropy-explorer.pyth.network/" },
  { label: "dRPC", href: "https://drpc.org/" },
] as const;

export function AppFooter({ className }: { className?: string }) {
  return (
    <footer
      className={cn(
        "shrink-0 border-t border-[rgba(232,236,244,0.08)] bg-[#0D1014] px-5 py-4 shadow-[0_-16px_40px_rgba(4,6,10,0.28)] sm:px-6 sm:py-3.5 lg:px-8",
        className
      )}
    >
      <div className="space-y-2.5">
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
          <span
            aria-hidden="true"
            className="hidden h-3 w-px bg-[rgba(232,236,244,0.12)] sm:inline-block"
          />
          <Link
            href="/terms"
            className="transition-colors hover:text-[#F3F1EC]"
          >
            Terms
          </Link>
          <Link
            href="/privacy"
            className="transition-colors hover:text-[#F3F1EC]"
          >
            Privacy
          </Link>
          <Link
            href="/licenses"
            className="transition-colors hover:text-[#F3F1EC]"
          >
            Licenses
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
            or availability. PYTH is a trademark of the Pyth Data Association;
            all third-party token names and logos (including SOL, USDC, USDT,
            WBTC, WETH, JUP, RAY, ORCA, BONK, WIF, HNT, JitoSOL, mSOL, bSOL,
            cbBTC, PYUSD, USDS, USDG, USD1, C98, PUMP, and other displayed
            tokens) and DEX/aggregator names (including Orca, Raydium, Meteora,
            and Jupiter) are trademarks of their respective owners, used for
            identification purposes only. Market and on-chain data powered by{" "}
            {attributionLinks.map((source, index) => (
              <span key={source.href}>
                {index > 0 && index < attributionLinks.length - 1
                  ? ", "
                  : index === attributionLinks.length - 1
                    ? ", and "
                    : ""}
                <a
                  href={source.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[#D4DAE6] underline decoration-[rgba(232,236,244,0.28)] underline-offset-2 transition-colors hover:text-[#4FD1C5] hover:decoration-[#4FD1C5]/60"
                >
                  {source.label}
                </a>
              </span>
            ))}
            .
          </p>
        </div>
      </div>
    </footer>
  );
}
