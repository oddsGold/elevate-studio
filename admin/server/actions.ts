import "server-only";
import { revalidatePath } from "next/cache";
import { actionErrorMessage } from "@/server/http/action-error";
import { ApiError, unauthorized } from "@/server/http/errors";
import { can, getAdmin, type Admin, type AdminAccess } from "@admin/server/session";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

export async function runAdminAction<T>(
  access: AdminAccess,
  task: (admin: Admin) => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    const admin = await getAdmin();
    if (!admin || !admin.twoFactorEnabled) throw unauthorized();
    if (!can(admin, access)) throw new ApiError(403, "Your role doesn't allow this");
    const data = await task(admin);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: actionErrorMessage(err) };
  }
}
