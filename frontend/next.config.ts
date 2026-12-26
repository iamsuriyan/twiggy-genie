import type { NextConfig } from "next";

const apiOrigin = process.env.API_INTERNAL_ORIGIN || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Critical: never 308-redirect /mcp or /mcp/ (redirects drop Authorization headers on MCP clients).
  skipTrailingSlashRedirect: true,
  poweredByHeader: false,
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Stops other sites framing the app to trick a signed-in user into confirming an order.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
        ],
      },
    ];
  },
  async rewrites() {
    if (process.env.NODE_ENV === "production" && !process.env.API_INTERNAL_ORIGIN) {
      // Production routing between Next.js and FastAPI is handled by root vercel.json.
      return [];
    }
    return [
      { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
      { source: "/mcp", destination: `${apiOrigin}/mcp` },
      { source: "/mcp/", destination: `${apiOrigin}/mcp/` },
    ];
  },
};

export default nextConfig;
