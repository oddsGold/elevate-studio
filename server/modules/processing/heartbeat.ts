import "server-only";
import { prisma } from "@/server/db";
import { jobHeartbeatSchema } from "@/shared/schemas/processing";

export async function recordJobHeartbeat(input: unknown) {
  const { jobIds } = jobHeartbeatSchema.parse(input);
  const { count } = await prisma.processingJob.updateMany({
    where: { id: { in: [...new Set(jobIds)] }, status: "RUNNING" },
    data: { heartbeatAt: new Date() },
  });
  return { updated: count };
}
