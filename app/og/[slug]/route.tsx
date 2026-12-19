import { ImageResponse } from "next/og";
import { SEO_PAGES, ogSlugToPath, OG_SLUGS } from "@/lib/seo";

// Prerendered at build time: one PNG per page, so link previews on X,
// Telegram, Discord, etc. show the Sightline mark and that page's own title.
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return OG_SLUGS.map((slug) => ({ slug }));
}

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const path = ogSlugToPath(slug);
  if (!path) return new Response("Not found", { status: 404 });

  const page = SEO_PAGES[path];
  const [headline] = page.title.split(" | ");

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          position: "relative",
          padding: "64px 76px 56px 76px",
          background: "linear-gradient(155deg, #0B0D11 0%, #101318 60%, #0D1014 100%)",
          color: "#F3F1EC",
        }}
      >
        {/* Top 4px Brass -> Teal accent bar */}
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: 4,
            background: "linear-gradient(90deg, #E6B85C 0%, #4FD1C5 100%)",
          }}
        />

        {/* Subtle Brass radial glow (top-right) */}
        <div
          style={{
            position: "absolute",
            top: -120,
            right: -120,
            width: 560,
            height: 560,
            borderRadius: 9999,
            background:
              "radial-gradient(circle, rgba(230, 184, 92, 0.14) 0%, rgba(230, 184, 92, 0) 68%)",
          }}
        />

        {/* Subtle Teal radial glow (bottom-left) */}
        <div
          style={{
            position: "absolute",
            bottom: -140,
            left: -100,
            width: 520,
            height: 520,
            borderRadius: 9999,
            background:
              "radial-gradient(circle, rgba(79, 209, 197, 0.11) 0%, rgba(79, 209, 197, 0) 68%)",
          }}
        />

        {/* Top header row */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            width: "100%",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            <svg
              width="68"
              height="68"
              viewBox="0 0 40 40"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                d="M5 17.5V10L10 5H30L35 10V14.5H29V11.2L27.8 10H12.2L11 11.2V17.5H5Z"
                fill="#E6B85C"
              />
              <path
                d="M35 22.5V30L30 35H10L5 30V25.5H11V28.8L12.2 30H27.8L29 28.8V22.5H35Z"
                fill="#4FD1C5"
              />
              <path
                d="M14.2 23.6L23.6 14.2L26.2 16.8L16.8 26.2Z"
                fill="#F3F1EC"
              />
              <circle cx="20.2" cy="20.2" r="1.45" fill="#0D1014" />
            </svg>
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
              <div
                style={{
                  fontSize: 38,
                  fontWeight: 700,
                  letterSpacing: -0.8,
                  lineHeight: 1.05,
                  color: "#F3F1EC",
                }}
              >
                Sightline
              </div>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  letterSpacing: 3.2,
                  color: "#E6B85C",
                }}
              >
                BY SCPTECH
              </div>
            </div>
          </div>

          <div
            style={{
              display: "flex",
              alignItems: "center",
              padding: "10px 20px",
              borderRadius: 9999,
              border: "1px solid rgba(232, 236, 244, 0.14)",
              background: "rgba(21, 25, 33, 0.85)",
              fontSize: 17,
              fontWeight: 500,
              color: "#A6ADBC",
              letterSpacing: 0.4,
            }}
          >
            Unofficial · Pyth Network
          </div>
        </div>

        {/* Center headline + description */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 20,
            maxWidth: 1020,
          }}
        >
          <div
            style={{
              fontSize: headline.length > 46 ? 54 : 64,
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: -1.5,
              color: "#F3F1EC",
            }}
          >
            {headline}
          </div>
          <div
            style={{
              fontSize: 25,
              lineHeight: 1.42,
              color: "#A6ADBC",
              maxWidth: 960,
            }}
          >
            {page.description}
          </div>
        </div>

        {/* Bottom row: sightline.scptech.xyz safely on bottom-right so X's bottom-left overlay pill never covers it */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            width: "100%",
            paddingTop: 18,
            borderTop: "1px solid rgba(232, 236, 244, 0.08)",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 10,
              fontSize: 24,
              fontWeight: 600,
              letterSpacing: 0.3,
              color: "#4FD1C5",
            }}
          >
            sightline.scptech.xyz
          </div>
        </div>
      </div>
    ),
    { width: 1200, height: 630 },
  );
}
