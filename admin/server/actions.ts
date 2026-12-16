import "server-only";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { prisma } from "@/server/db";
import { actionErrorMessage } from "@/server/http/action-error";
import { ApiError, unauthorized } from "@/server/http/errors";
import {
  auditReason,
  recordAudit,
  requestInfo,
  type AuditActor,
  type AuditDetails,
  type AuditTarget,
  type Db,
} from "@/server/modules/admin-audit";
import type { AuditAction } from "@/server/modules/admin-audit/catalog";
import { can, getAdmin, type Admin, type AdminAccess } from "@admin/server/session";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

export type AdminActionOptions = {
  access: AdminAccess;
  action: AuditAction;
  reason?: string | null;
  timeoutMs?: number;
};

export type AdminTaskResult<T> = { data: T; target?: AuditTarget; details?: AuditDetails };

export function auditActor(admin: Admin): AuditActor {
  return {
    kind: "ADMIN",
    id: admin.id,
    email: admin.email,
    name: admin.name,
    role: admin.roleName,
  };
}

export async function runAdminAction<T>(
  { access, action, reason, timeoutMs }: AdminActionOptions,
  task: (context: { admin: Admin; db: Db }) => Promise<AdminTaskResult<T>>,
): Promise<ActionResult<T>> {
  try {
    const admin = await getAdmin();
    if (!admin || !admin.twoFactorEnabled) throw unauthorized();
    if (!can(admin, access)) throw new ApiError(403, "Your role doesn't allow this");
    const auditedReason = auditReason(action, reason);
    const request = requestInfo(await headers());
    const data = await prisma.$transaction(
      async (db) => {
        const result = await task({ admin, db });
        if (admin.root) return result.data;
        await recordAudit(db, {
          actor: auditActor(admin),
          action,
          target: result.target,
          reason: auditedReason,
          details: result.details,
          request,
        });
        return result.data;
      },
      timeoutMs ? { timeout: timeoutMs, maxWait: timeoutMs } : undefined,
    );
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: actionErrorMessage(err) };
  }
}
