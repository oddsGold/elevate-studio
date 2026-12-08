import "server-only";
import { revalidatePath } from "next/cache";
import { actionErrorCode, actionErrorMessage } from "@/server/http/action-error";
import { unauthorized } from "@/server/http/errors";
import { getSession } from "@/server/session";
import { ownUserId, type Viewer } from "@/server/viewer";

export type ActionResult<T = null> =
  { ok: true; data: T } | { ok: false; error: string; code?: string };

export async function runAction<T>(task: (userId: string) => Promise<T>): Promise<ActionResult<T>> {
  return runViewerAction((viewer) => task(ownUserId(viewer)));
}

export async function runViewerAction<T>(
  task: (viewer: Viewer) => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    const viewer = await getSession();
    if (!viewer) throw unauthorized();
    const data = await task(viewer);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: actionErrorMessage(err), code: actionErrorCode(err) };
  }
}
