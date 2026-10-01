import { randomUUID } from "node:crypto";
import { prisma } from "@/server/db";

export async function resetDatabase() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
  `;
  if (tables.length === 0) return;
  const list = tables.map(({ tablename }) => `"${tablename}"`).join(", ");
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`);
}

export function createUser(data: { email?: string; storageUsedBytes?: bigint } = {}) {
  const id = randomUUID();
  return prisma.user.create({
    data: {
      id,
      name: "",
      email: data.email ?? `${id}@example.com`,
      emailVerified: true,
      storageUsedBytes: data.storageUsedBytes,
    },
  });
}
