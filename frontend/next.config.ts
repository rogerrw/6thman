import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  async rewrites() {
    const api = process.env.FASTAPI_URL || "http://127.0.0.1:8000";
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
  webpack: (config) => {
    config.resolve.alias["@theme-catalog"] = path.join(__dirname, "../shared/theme.json");
    return config;
  },
};

export default nextConfig;
