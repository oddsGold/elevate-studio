import "server-only";
import { prisma, type Db } from "@/server/db";
import type { Prisma } from "@/server/generated/prisma/client";
import { ApiError, conflict, notFound } from "@/server/http/errors";
import { markAssetDeleted } from "@/server/modules/assets";
import { assetsProcessing } from "@/server/modules/processing";
import { markProjectsDeleted } from "@/server/modules/projects/removal";
import { headObject, presignGet, storageConfigured } from "@/server/storage";

export const PROJECT_SORTS = ["changed", "opened", "size", "created"] as const;
export type ProjectSortKey = (typeof PROJECT_SORTS)[number];

export const PROJECT_PAGE_SIZES = [25, 50, 100] as const;
export const DEFAULT_PROJECT_PAGE_SIZE = 50;
export const DEFAULT_PROJECT_SORT = "-changed";
export const DOWNLOAD_LINK_SECONDS = 300;

export type ProjectListQuery = {
  q?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
};

function isOneOf<T extends string>(values: readonly T[], value: string): value is T {
  return (values as readonly string[]).includes(value);
}

function single(value: string | string[] | undefined) {
  const text = Array.isArray(value) ? value[0] : value;
  return text?.trim() || undefined;
}

export function parseProjectQuery(
  params: Record<string, string | string[] | undefined>,
): ProjectListQuery {
  const sort = single(params.sort);
  const pageSize = Number(single(params.limit));
  const page = Math.floor(Number(single(params.page)));
  return {
    q: single(params.q),
    sort: sort && isOneOf(PROJECT_SORTS, sort.replace(/^-/, "")) ? sort : DEFAULT_PROJECT_SORT,
    pageSize: (PROJECT_PAGE_SIZES as readonly number[]).includes(pageSize)
      ? pageSize
      : DEFAULT_PROJECT_PAGE_SIZE,
    page: page > 0 ? page : 1,
  };
}

export function projectQueryParams(query: ProjectListQuery) {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.sort && query.sort !== DEFAULT_PROJECT_SORT) params.set("sort", query.sort);
  if (query.pageSize && query.pageSize !== DEFAULT_PROJECT_PAGE_SIZE) {
    params.set("limit", String(query.pageSize));
  }
  if (query.page && query.page > 1) params.set("page", String(query.page));
  return params;
}

function whereOf(q: string | undefined): Prisma.ProjectWhereInput {
  const text = q?.trim();
  return {
    deletedAt: null,
    ...(text && {
      OR: [
        { id: text },
        { name: { contains: text, mode: "insensitive" } },
        { owner: { email: { contains: text, mode: "insensitive" } } },
      ],
    }),
  };
}

function orderOf(sort: string | undefined): Prisma.ProjectOrderByWithRelationInput[] {
  const value = sort ?? DEFAULT_PROJECT_SORT;
  const key = value.replace(/^-/, "");
  const direction = value.startsWith("-") ? "desc" : "asc";
  const column: Record<ProjectSortKey, Prisma.ProjectOrderByWithRelationInput> = {
    changed: { updatedAt: direction },
    opened: { lastOpenedAt: { sort: direction, nulls: "last" } },
    size: { sizeBytes: direction },
    created: { createdAt: direction },
  };
  return [isOneOf(PROJECT_SORTS, key) ? column[key] : column.changed, { id: "asc" }];
}

const liveAssets = { where: { deletedAt: null } } satisfies Prisma.Project$assetsArgs;

export async function listAdminProjects(query: ProjectListQuery) {
  const pageSize = query.pageSize ?? DEFAULT_PROJECT_PAGE_SIZE;
  const where = whereOf(query.q);
  const total = await prisma.project.count({ where });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page ?? 1), pages);
  const rows = await prisma.project.findMany({
    where,
    orderBy: orderOf(query.sort),
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true,
      name: true,
      sizeBytes: true,
      createdAt: true,
      updatedAt: true,
      lastOpenedAt: true,
      owner: { select: { id: true, email: true, name: true } },
      _count: { select: { assets: liveAssets } },
    },
  });
  const projects = rows.map(({ _count, ...project }) => ({ ...project, files: _count.assets }));
  return { projects, total, page, pages, pageSize };
}

export type AdminProjectRow = Awaited<ReturnType<typeof listAdminProjects>>["projects"][number];

export async function getAdminProject(projectId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: {
      id: true,
      name: true,
      sizeBytes: true,
      durationMs: true,
      clipCount: true,
      dataRevision: true,
      createdAt: true,
      updatedAt: true,
      lastOpenedAt: true,
      folder: { select: { name: true } },
      owner: { select: { id: true, email: true, name: true } },
      assets: {
        where: { deletedAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          kind: true,
          originalName: true,
          mimeType: true,
          sizeBytes: true,
          derivedSizeBytes: true,
          durationMs: true,
          width: true,
          height: true,
          status: true,
          createdAt: true,
        },
      },
    },
  });
  if (!project) return null;
  const processing = await assetsProcessing(project.assets);
  return {
    ...project,
    assets: project.assets.map((asset) => ({
      ...asset,
      processing: asset.status === "READY" ? processing.get(asset.id)! : null,
    })),
  };
}

export type AdminProject = NonNullable<Awaited<ReturnType<typeof getAdminProject>>>;

// Without storage the database would change while the files stay in R2,
// so deleting and downloading stop before touching anything.
function requireStorage(message: string) {
  if (!storageConfigured()) {
    throw new ApiError(503, message, { code: "STORAGE_NOT_CONFIGURED" });
  }
}

async function liveProject(db: Db, projectId: string) {
  const project = await db.project.findFirst({
    where: { id: projectId, deletedAt: null },
    select: {
      id: true,
      name: true,
      ownerId: true,
      sizeBytes: true,
      owner: { select: { email: true } },
      _count: { select: { assets: liveAssets } },
    },
  });
  if (!project) throw notFound("Project");
  return project;
}

export async function deleteAdminProject(db: Db, projectId: string) {
  requireStorage("File storage is not configured. Nothing was deleted.");
  const project = await liveProject(db, projectId);
  const deleted = await markProjectsDeleted(db, project.ownerId, { id: project.id });
  if (deleted.length === 0) throw notFound("Project");
  return {
    id: project.id,
    name: project.name,
    ownerId: project.ownerId,
    ownerEmail: project.owner.email,
    files: project._count.assets,
    freedBytes: project.sizeBytes,
  };
}

async function liveAsset(db: Db, projectId: string, assetId: string) {
  const project = await liveProject(db, projectId);
  const asset = await db.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null },
  });
  if (!asset) throw notFound("File");
  if (asset.status !== "READY") {
    throw conflict("This file is still uploading", { code: "FILE_UPLOADING" });
  }
  return { project, asset };
}

export async function deleteAdminAsset(db: Db, projectId: string, assetId: string) {
  requireStorage("File storage is not configured. Nothing was deleted.");
  const { project, asset } = await liveAsset(db, projectId, assetId);
  const deleted = await markAssetDeleted(db, asset.id);
  if (!deleted) throw notFound("File");
  return {
    asset: deleted,
    project: { id: project.id, name: project.name },
    ownerId: project.ownerId,
    ownerEmail: project.owner.email,
    freedBytes: deleted.sizeBytes + deleted.derivedSizeBytes,
  };
}

export async function adminDownloadLink(projectId: string, assetId: string) {
  const { project, asset } = await liveAsset(prisma, projectId, assetId);
  requireStorage("File storage is not configured");
  if (!(await headObject(asset.sourceKey))) {
    throw new ApiError(404, "The original is missing from storage", {
      code: "FILE_MISSING",
      key: asset.sourceKey,
    });
  }
  const url = await presignGet(asset.sourceKey, {
    downloadName: asset.originalName,
    expiresIn: DOWNLOAD_LINK_SECONDS,
  });
  return {
    url,
    asset: { id: asset.id, name: asset.originalName, sizeBytes: asset.sizeBytes },
    project: { id: project.id, name: project.name },
    ownerId: project.ownerId,
    ownerEmail: project.owner.email,
  };
}
