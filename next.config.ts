import type { NextConfig } from "next";

// Cache Components is left off on purpose: almost every NEXORA screen is
// per-user, permission-checked data, so pages render dynamically per request.
// See docs/ARCHITECTURE.md ("Rendering") before turning it on.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // PDF generation reads the Barlow fonts and the BBM mark from disk at runtime.
  outputFileTracingIncludes: { "/api/sales/**": ["./src/server/pdf/fonts/*.ttf", "./src/server/pdf/bbm-mark.png"] },
  serverExternalPackages: ["pdf-lib", "@pdf-lib/fontkit"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
