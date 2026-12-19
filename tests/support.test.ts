import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppFooter } from "@/components/app-footer";
import { SupportCardContent } from "@/components/support-card-content";
import {
  SUPPORT_QR_SRC,
  SUPPORT_SOLANA_ADDRESS,
  SUPPORT_SOLSCAN_URL,
} from "@/lib/support";

describe("voluntary community support", () => {
  it("defines the exact Solana tip address and Solscan account URL", () => {
    expect(SUPPORT_SOLANA_ADDRESS).toBe(
      "3YTuW6tC1fWKVVxtubQjC2DZVv8GGNLni4Ko8UdiQiEo"
    );
    expect(SUPPORT_SOLSCAN_URL).toBe(
      "https://solscan.io/account/3YTuW6tC1fWKVVxtubQjC2DZVv8GGNLni4Ko8UdiQiEo"
    );
  });

  it("renders full address, Solscan verification link, static QR, token pills, and non-affiliation disclosure", () => {
    const html = renderToStaticMarkup(
      createElement(SupportCardContent, { variant: "page" })
    );

    expect(html).toContain(SUPPORT_SOLANA_ADDRESS);
    expect(html).toContain(`href="${SUPPORT_SOLSCAN_URL}"`);
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain(`src="${SUPPORT_QR_SRC}"`);
    expect(html).toContain("SOL");
    expect(html).toContain("PYTH");
    expect(html).toContain("USDC");
    expect(html).toContain("+ SPL tokens");
    expect(html).toContain("Send only on the Solana network.");
    expect(html).toContain("NOT affiliated with the Pyth DAO");
  });

  it("links to /about#support in the footer without linking to removed routes", () => {
    const html = renderToStaticMarkup(createElement(AppFooter));

    expect(html).toContain('href="/about#support"');
    expect(html).toContain(">Support<");
    expect(html).not.toContain("/pythenians");
    expect(html).not.toContain("/news");
  });
});
