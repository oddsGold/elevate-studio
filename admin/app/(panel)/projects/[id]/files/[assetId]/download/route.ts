import { headers } from "next/headers";
import { prisma } from "@/server/db";
import { recordAudit, requestInfo } from "@/server/modules/admin-audit";
import { adminDownloadLink } from "@/server/modules/admin-projects";
import { formatBytes } from "@/shared/lib/format";
import { auditActor } from "@admin/server/actions";
import { can, getAdmin } from "@admin/server/session";

export async function GET(
  _request: Request,
  { params }: RouteContext<"/projects/[id]/files/[assetId]/download">,
) {
  const admin = await getAdmin();
  if (!admin || !admin.twoFactorEnabled || !can(admin, "projects.download")) {
    return new Response("Not found", { status: 404 });
  }

  const { id, assetId } = await params;
  const link = await adminDownloadLink(id, assetId).catch(() => null);
  if (!link) return new Response("File not found", { status: 404 });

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
