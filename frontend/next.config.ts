import type { NextConfig } from "next";

const apiOrigin = process.env.API_INTERNAL_ORIGIN || "http://127.0.0.1:8000";

const nextConfig: NextConfig = {
  // Critical: never 308-redirect /mcp or /mcp/ (redirects drop Authorization headers on MCP clients).
  skipTrailingSlashRedirect: true,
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
