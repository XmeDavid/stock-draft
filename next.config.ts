import type { NextConfig } from "next";

/**
 * Next 16 only gzips a route handler's response when its Content-Type is set here. It stores the
 * headers a handler returns as arrays, and its compression filter ignores a Content-Type that is
 * not a string, so this JSON went out at full size. Only list routes that always answer with JSON.
 */
const compressedJsonRoutes = ["/api/draft", "/api/standings", "/api/standings/intraday", "/api/standings/profile"];

const nextConfig: NextConfig = {
  output: "standalone",
  headers: async () => compressedJsonRoutes.map((source) => ({
    source,
    headers: [{ key: "Content-Type", value: "application/json" }],
  })),
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "financialmodelingprep.com",
        port: "",
        pathname: "/image-stock/**",
        search: "",
      },
    ],
  },
};

export default nextConfig;
