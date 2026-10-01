import "server-only";
import { revalidatePath } from "next/cache";
import { actionErrorMessage } from "@/server/http/action-error";
import { unauthorized } from "@/server/http/errors";
import { getSession } from "@/server/session";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

export async function runAction<T>(task: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const session = await getSession();
    if (!session) throw unauthorized();
    const data = await task(session.user.id);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: actionErrorMessage(err) };
  }
}
