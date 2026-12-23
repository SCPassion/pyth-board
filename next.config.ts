import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

const packageVersion = (
  JSON.parse(readFileSync("./package.json", "utf8")) as { version?: string }
).version ?? "0.7.0";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_APP_VERSION: packageVersion,
  },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "@radix-ui/react-dialog",
      "@radix-ui/react-label",
      "@radix-ui/react-slot",
    ],
  },
  // Turbopack configuration for development
  // Webpack config below is only used for production builds
  turbopack: {
    resolveExtensions: [".js", ".jsx", ".ts", ".tsx", ".json"],
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
    formats: ["image/webp", "image/avif"],
    minimumCacheTTL: 60,
  },
  compress: true,
  poweredByHeader: false,
  generateEtags: true,
  // Better chunk handling for Vercel deployment
  // Note: Webpack config is used for production builds, Turbopack is used for dev
  webpack: (config, { dev, isServer }) => {
    if (!dev && !isServer) {
      // Optimize chunk loading for production
      config.optimization = {
        ...config.optimization,
        splitChunks: {
          chunks: "all",
          minSize: 20000,
          maxSize: 244000,
          cacheGroups: {
            default: {
              minChunks: 2,
              priority: -20,
              reuseExistingChunk: true,
            },
            vendor: {
              test: /[\\/]node_modules[\\/]/,
              name: "vendors",
              priority: -10,
              chunks: "all",
            },
            pyth: {
              test: /[\\/]node_modules[\\/]@pythnetwork[\\/]/,
              name: "pyth",
              priority: 10,
              chunks: "all",
            },
            solana: {
              test: /[\\/]node_modules[\\/]@solana[\\/]/,
              name: "solana",
              priority: 10,
              chunks: "all",
            },
          },
        },
      };
    }
    return config;
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "pyth.scptech.xyz" }],
        destination: "https://sightline.scptech.xyz/:path*",
        permanent: true,
      },
    ];
  },
  // Add headers for better caching
  async headers() {
    const staticHeaders =
      process.env.NODE_ENV === "production"
        ? [
            {
              source: "/_next/static/(.*)",
              headers: [
                {
                  key: "Cache-Control",
                  value: "public, max-age=31536000, immutable",
                },
              ],
            },
          ]
        : [
            {
              source: "/_next/static/(.*)",
              headers: [
                {
                  key: "Cache-Control",
                  value: "no-store, must-revalidate",
                },
              ],
            },
          ];
    return [
      ...staticHeaders,
      {
        source: "/:path*.png",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/:path*.jpg",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/:path*.svg",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400, stale-while-revalidate=604800",
          },
        ],
      },
      {
        source: "/manifest.json",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=86400",
          },
          {
            key: "Content-Type",
            value: "application/manifest+json",
          },
          {
            key: "Access-Control-Allow-Origin",
            value: "*",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
