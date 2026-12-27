import type { NextConfig } from "next";

// Cache Components is left off on purpose: almost every NEXORA screen is
// per-user, permission-checked data, so pages render dynamically per request.
// See docs/ARCHITECTURE.md ("Rendering") before turning it on. The per-request CSP nonce also needs dynamic rendering.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // PDF generation (quotations, estimates, organisation preview) reads the Barlow fonts and the BBM mark from disk at runtime,
  // so every server route bundle includes them (serverless hosts such as Netlify or Vercel ship only traced files).
  outputFileTracingIncludes: { "/**": ["./src/server/pdf/fonts/*.ttf", "./src/server/pdf/bbm-mark.png"] },
  serverExternalPackages: ["pdf-lib", "@pdf-lib/fontkit"],
  // Lead imports upload files of up to 5 MB through a server action; the default 1 MB limit crashed the
  // Import page on bigger files. 6 MB is also Netlify's request limit for functions.
  experimental: { serverActions: { bodySizeLimit: "6mb" } },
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
          // Browsers ignore HSTS over plain http, so this is safe locally and enforced on the hosted domain.
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
