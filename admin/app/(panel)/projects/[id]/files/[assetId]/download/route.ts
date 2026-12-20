import { headers } from "next/headers";
import { prisma } from "@/server/db";
import { actionErrorCode } from "@/server/http/action-error";
import { ApiError } from "@/server/http/errors";
import { recordAudit, requestInfo } from "@/server/modules/admin-audit";
import { adminDownloadLink } from "@/server/modules/admin-projects";
import { formatBytes } from "@/shared/lib/format";
import type { DownloadProblem } from "@admin/components/projects/download-problems";
import { auditActor } from "@admin/server/actions";
import { can, getAdmin } from "@admin/server/session";

function backToProject(projectId: string, problem: DownloadProblem | null, assetId: string) {
  const query = problem ? `?${new URLSearchParams({ download: problem, file: assetId })}` : "";
  return new Response(null, {
    status: 303,
    headers: { Location: `/projects/${projectId}${query}`, "Cache-Control": "no-store" },
  });
}

function problemOf(err: unknown, where: string): DownloadProblem | null {
  const code = actionErrorCode(err);
  if (code === "FILE_MISSING") {
    console.warn(`Download of ${where}: the original is missing from storage`, err);
    return "missing";
  }
  if (code === "STORAGE_NOT_CONFIGURED") {
    console.error(`Download of ${where}: file storage is not configured`);
    return "storage";
  }
  // Deleted meanwhile or still uploading: the project page shows the current state.
  if (err instanceof ApiError && (err.status === 404 || err.status === 409)) return null;
  console.error(`Download of ${where} failed:`, err);
  return "failed";
}

export async function GET(
  _request: Request,
  { params }: RouteContext<"/projects/[id]/files/[assetId]/download">,
) {
  const admin = await getAdmin();
  if (!admin || !admin.twoFactorEnabled || !can(admin, "projects.download")) {
    return new Response("Not found", { status: 404 });
  }

  const { id, assetId } = await params;
  let link: Awaited<ReturnType<typeof adminDownloadLink>>;
  try {
    link = await adminDownloadLink(id, assetId);
  } catch (err) {
    return backToProject(id, problemOf(err, `file ${assetId} of project ${id}`), assetId);
  }

  if (!admin.root) {
    await recordAudit(prisma, {
      actor: auditActor(admin),
      action: "project.downloadFile",
      target: { type: "user", id: link.ownerId, label: link.ownerEmail },
      details: {
        project: link.project.name || "Untitled",
        projectId: link.project.id,
        file: link.asset.name,
        size: formatBytes(Number(link.asset.sizeBytes)),
      },
      request: requestInfo(await headers()),
    });
  }

  return new Response(null, {
    status: 303,
    headers: { Location: link.url, "Cache-Control": "no-store" },
  });
}
