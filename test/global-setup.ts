import { execSync } from "node:child_process";
import { Client } from "pg";

export default async function setup() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set for tests");

  const database = new URL(url).pathname.slice(1);
  const server = new URL(url);
  server.pathname = "/postgres";

  const client = new Client({ connectionString: server.toString() });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [
      database,
    ]);
    if (!rowCount) await client.query(`CREATE DATABASE "${database}"`);
  } finally {
    await client.end();
  }

  execSync("pnpm exec prisma migrate deploy", { stdio: "ignore" });
}
