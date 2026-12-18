import type React from "react";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AppLayout } from "@/components/app-layout";
import { ConvexClientProvider } from "@/components/convex-provider";
import { PwaInstallProvider } from "@/components/pwa-install-context";
import { Analytics } from "@vercel/analytics/react";
import { Toaster } from "react-hot-toast";
import { uiSansFont, displayFont, monoFont } from "@/lib/fonts";
import { createPageMetadata, buildWebsiteJsonLd, SITE_URL } from "@/lib/seo";
import { JsonLd } from "@/components/json-ld";

export const metadata: Metadata = {
  ...createPageMetadata("/"),
  metadataBase: new URL(SITE_URL),
  applicationName: "Pyth Board",
  verification: {
    google: "R6I4YyG4_hy7Xm_ZXhoXrk7yeLFonsMdz8ebMjJAHI8",
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/pyth-96.png", sizes: "96x96", type: "image/png" },
    ],
    apple: [
      { url: "/pyth-192.png", sizes: "192x192", type: "image/png" },
      { url: "/pyth-512.png", sizes: "512x512", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Pyth Board",
  },
  formatDetection: {
    telephone: false,
  },
  other: {
    "msapplication-TileColor": "#8b5cf6",
    "msapplication-tap-highlight": "no",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#8b5cf6",
  colorScheme: "dark",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="dark">
      <body
        className={`${uiSansFont.className} ${uiSansFont.variable} ${displayFont.variable} ${monoFont.variable}`}
      >
        <JsonLd data={buildWebsiteJsonLd()} />
        <PwaInstallProvider>
          <ConvexClientProvider>
            <AppLayout>{children}</AppLayout>
          </ConvexClientProvider>
        </PwaInstallProvider>
        <Toaster
          position="bottom-right"
          toastOptions={{
            duration: 1000,
            style: {
              background: "#0f172a",
              color: "#f1f5f9",
              border: "1px solid #1e293b",
            },
            success: {
              style: {
                background: "#065f46",
                color: "#f1f5f9",
                border: "1px solid #047857",
              },
              iconTheme: {
                primary: "#f1f5f9",
                secondary: "#065f46",
              },
            },
            error: {
              style: {
                background: "#7f1d1d",
                color: "#f1f5f9",
                border: "1px solid #991b1b",
              },
              iconTheme: {
                primary: "#f1f5f9",
                secondary: "#7f1d1d",
              },
            },
          }}
        />
        <Analytics />
      </body>
    </html>
  );
}
