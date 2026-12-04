import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

config({ quiet: true });

if (process.env.DATABASE_URL) {
  const url = new URL(process.env.DATABASE_URL);
  if (!url.pathname.endsWith("_test")) url.pathname = `${url.pathname}_test`;
  process.env.DATABASE_URL = url.toString();
}

if (process.env.R2_BUCKET && !process.env.R2_BUCKET.endsWith("-test")) {
  process.env.R2_BUCKET = `${process.env.R2_BUCKET}-test`;
}

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
      "@admin": fileURLToPath(new URL("./admin", import.meta.url)),
      "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    include: ["**/*.test.ts", "**/*.test.tsx"],
    exclude: [
      "node_modules/**",
      ".next/**",
      "media-worker/**",
      "admin/node_modules/**",
      "admin/.next/**",
    ],
    globalSetup: ["./test/global-setup.ts"],
    fileParallelism: false,
  },
});
