import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ActivityDataAttribution,
  KnownWalletBadge,
} from "@/components/activity/trading-activity-dashboard";
import { TradingMethodology } from "@/components/activity/trading-methodology";
import { DAO_TREASURY_ADDRESS } from "@/data/pythReserveAddresses";

const WINTERMUTE_OWNER = "44P5Ct5JkPz76Rs2K6juC65zXMpFRDrHatxcASJ4Dyra";

describe("/activity compliance attributions & wallet labels", () => {
  it("renders always-visible attribution links and Solscan ownership caveat outside collapsed details", () => {
    const html = renderToStaticMarkup(<ActivityDataAttribution />);

    expect(html).not.toContain("<details");
    expect(html).toContain('href="https://www.geckoterminal.com/"');
    expect(html).toContain("Powered by GeckoTerminal");
    expect(html).toContain('href="https://dexscreener.com/"');
    expect(html).toContain("DexScreener");
    expect(html).toContain('href="https://defillama.com/"');
    expect(html).toContain("DeFiLlama");
    expect(html).toContain('href="https://www.helius.dev/"');
    expect(html).toContain("Helius");
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(
      "Wallet labels sourced from Solscan public attributions — not proof of beneficial ownership.",
    );
  });

  it("renders KnownWalletBadge as a Solscan source link with beneficial ownership caveat when source exists", () => {
    const html = renderToStaticMarkup(
      <KnownWalletBadge address={WINTERMUTE_OWNER} />,
    );

    expect(html).toContain("<a ");
    expect(html).toContain(
      `href="https://solscan.io/account/${WINTERMUTE_OWNER}"`,
    );
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("does not establish beneficial ownership");
    expect(html).toContain("Wintermute");
  });

  it("renders KnownWalletBadge as plain span when no external source URL exists", () => {
    const html = renderToStaticMarkup(
      <KnownWalletBadge address={DAO_TREASURY_ADDRESS} />,
    );

    expect(html).toContain("<span ");
    expect(html).not.toContain("<a ");
    expect(html).toContain("Pyth DAO Reserve");
  });

  it("documents USDS, USD1, DeFiLlama (coins.llama.fi), and outbound source links in methodology", () => {
    const html = renderToStaticMarkup(<TradingMethodology />);

    expect(html).toContain("USDC, USDT, PYUSD, USDG, USDS, or USD1");
    expect(html).toContain("coins.llama.fi");
    expect(html).toContain('href="https://www.geckoterminal.com/"');
    expect(html).toContain('href="https://dexscreener.com/"');
    expect(html).toContain('href="https://defillama.com/"');
    expect(html).toContain('href="https://www.helius.dev/"');
    expect(html).toContain("do not establish beneficial ownership");
  });
});
