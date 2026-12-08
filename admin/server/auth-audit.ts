import "server-only";
import { prisma } from "@/server/db";
import {
  recordAudit,
  requestInfo,
  type AuditActor,
  type AuditDetails,
} from "@/server/modules/admin-audit";
import type { AuditAction } from "@/server/modules/admin-audit/catalog";

async function record(
  actor: AuditActor,
  action: AuditAction,
  headers: Headers | null | undefined,
  details?: AuditDetails,
) {
  try {
    await recordAudit(prisma, { actor, action, details, request: requestInfo(headers) });
  } catch (error) {
    console.error(`Admin activity log: failed to record ${action}`, error);
  }
}

export async function recordAdminEvent(
  action: AuditAction,
  userId: string,
  headers: Headers | null | undefined,
  details?: AuditDetails,
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, name: true, adminRole: { select: { name: true } } },
  });
  if (!user) return;
  await record(
    {
      kind: "ADMIN",
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.adminRole?.name ?? null,
    },
    action,
    headers,
    details,
  );
}
