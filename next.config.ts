import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [{ source: "/editor", destination: "/editor/index.html" }];
  },
};

export default nextConfig;
