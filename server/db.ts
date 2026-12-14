import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/server/generated/prisma/client";
import { env } from "@/server/env";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createPrismaClient() {
  const adapter = new PrismaPg({ connectionString: env.DATABASE_URL });
  return new PrismaClient({ adapter });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export type Db = Prisma.TransactionClient | PrismaClient;

export function inTransaction<T>(db: Db, task: (tx: Prisma.TransactionClient) => Promise<T>) {
  return "$transaction" in db ? db.$transaction(task) : task(db);
}
