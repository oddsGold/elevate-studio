import "server-only";
import { parseCookies } from "better-auth/cookies";
import { auth } from "@/server/auth";
import { prisma } from "@/server/db";
import { forbidden, notFound } from "@/server/http/errors";
import { markActive } from "@/server/modules/stats";
import { SERVICE_ACCOUNT_COOKIE, serviceAccountFromToken } from "@/server/service-account";

export type Viewer = {
  userId: string;
  email: string;
  name: string;
  image: string | null;
  role: "USER" | "ADMIN";
  serviceAccount: boolean;
  expiresAt: Date;
};

export async function viewerFrom(headers: Headers): Promise<Viewer | null> {
  const token = parseCookies(headers.get("cookie") ?? "").get(SERVICE_ACCOUNT_COOKIE);
  const serviceAccount = serviceAccountFromToken(token);
  if (serviceAccount) {
    return {
      userId: serviceAccount.id,
      email: serviceAccount.email,
      name: "Service account",
      image: null,
      role: "USER",
      serviceAccount: true,
      expiresAt: serviceAccount.expiresAt,
    };
  }

  const session = await auth.api.getSession({ headers });
  if (!session) return null;
  await markActive(session.user.id);
  return {
    userId: session.user.id,
    email: session.user.email,
    name: session.user.name,
    image: session.user.image ?? null,
    role: session.user.role === "ADMIN" ? "ADMIN" : "USER",
    serviceAccount: false,
    expiresAt: session.session.expiresAt,
  };
}

export async function actingUserId(viewer: Viewer, projectId: string) {
  if (!viewer.serviceAccount) return viewer.userId;
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: { ownerId: true },
  });
  if (!project) throw notFound("Project");
  return project.ownerId;
}

export async function projectsByActingUser(viewer: Viewer, projectIds: string[]) {
  if (!viewer.serviceAccount) return new Map([[viewer.userId, projectIds]]);
  const ids = [...new Set(projectIds)];
  const projects = await prisma.project.findMany({
    where: { id: { in: ids }, deletedAt: null },
    select: { id: true, ownerId: true },
  });
  if (projects.length !== ids.length) throw notFound("Project");
  const byOwner = new Map<string, string[]>();
  for (const { id, ownerId } of projects)
    byOwner.set(ownerId, [...(byOwner.get(ownerId) ?? []), id]);
  return byOwner;
}

export async function actingUploadUserId(viewer: Viewer, uploadId: string) {
  if (!viewer.serviceAccount) return viewer.userId;
  const upload = await prisma.upload.findUnique({
    where: { id: uploadId },
    select: { userId: true },
  });
  if (!upload) throw notFound("Upload");
  return upload.userId;
}

export function ownUserId(viewer: Viewer) {
  if (viewer.serviceAccount) throw forbidden();
  return viewer.userId;
}
