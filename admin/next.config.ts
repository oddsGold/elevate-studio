import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const platformRoot = fileURLToPath(new URL("..", import.meta.url));

const nextConfig: NextConfig = {
  turbopack: { root: platformRoot },
  outputFileTracingRoot: platformRoot,
};

export default nextConfig;
