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
  applicationName: "Sightline",
  verification: {
    google: "R6I4YyG4_hy7Xm_ZXhoXrk7yeLFonsMdz8ebMjJAHI8",
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/sightline-mark.svg", type: "image/svg+xml" },
      { url: "/sightline-96.png", sizes: "96x96", type: "image/png" },
    ],
    apple: [
      { url: "/sightline-192.png", sizes: "192x192", type: "image/png" },
      { url: "/sightline-512.png", sizes: "512x512", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Sightline",
  },
  formatDetection: {
    telephone: false,
  },
  other: {
    "msapplication-TileColor": "#0D1014",
    "msapplication-tap-highlight": "no",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0D1014",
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
              background: "#151921",
              color: "#F3F1EC",
              border: "1px solid rgba(232,236,244,0.16)",
            },
            success: {
              style: {
                background: "#132626",
                color: "#8CE6DD",
                border: "1px solid rgba(79,209,197,0.35)",
              },
              iconTheme: {
                primary: "#4FD1C5",
                secondary: "#0B0D11",
              },
            },
            error: {
              style: {
                background: "#29161D",
                color: "#FDA4AF",
                border: "1px solid rgba(251,113,133,0.35)",
              },
              iconTheme: {
                primary: "#FB7185",
                secondary: "#0B0D11",
              },
            },
          }}
        />
        <Analytics />
      </body>
    </html>
  );
}
