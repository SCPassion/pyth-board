import type { ReactNode } from "react";
import { JsonLd } from "@/components/json-ld";
import { buildPageJsonLd, createPageMetadata } from "@/lib/seo";

export const metadata = createPageMetadata("/reserve");

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <JsonLd data={buildPageJsonLd("/reserve")} />
      {children}
    </>
  );
}
