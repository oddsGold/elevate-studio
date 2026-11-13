import "server-only";
import { prisma } from "@/server/db";
import type {
  Asset,
  AssetKind,
  ProcessingJobStatus,
  ProcessingJobType,
} from "@/server/generated/prisma/client";
import { badRequest, conflict, notFound } from "@/server/http/errors";
import { requireOwnedProject } from "@/server/modules/projects";
import { proxyRequestSchema } from "@/shared/schemas/processing";
import { PROCESSING_OUTPUTS } from "./complete";
import { dispatchJobs } from "./dispatch";
import { hasProxies, queueProxyRange } from "./range";
import { runpodConfigured } from "./runpod";

const JOB_TYPES: Record<AssetKind, ProcessingJobType[]> = {
  VIDEO: ["THUMBNAIL", "WAVEFORM", "PROXY"],
  AUDIO: ["WAVEFORM"],
  IMAGE: [],
};

const ACTIVE: ProcessingJobStatus[] = ["QUEUED", "RUNNING"];

export type AssetProcessing = "pending" | "done" | "failed";

export function processingJobTypes(kind: AssetKind) {
  return JOB_TYPES[kind].filter((type) => type !== "PROXY" || runpodConfigured());
}

function needsProcessing(asset: Asset, type: ProcessingJobType) {
  if (type === "PROXY") return !hasProxies(asset) && !asset.durationMs;
  if (type === "THUMBNAIL") return !asset.thumbKey || !asset.posterKey;
  const output = PROCESSING_OUTPUTS[type];
  return Boolean(output && !asset[output.field]);
}

export async function queueAssetProcessing(
  asset: {
    id: string;
    projectId: string;
    ownerId: string;
    kind: AssetKind;
  },
  types = processingJobTypes(asset.kind),
  { full = false, billable = true }: { full?: boolean; billable?: boolean } = {},
) {
  if (types.length === 0) return [];

  const { created, waiting } = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${asset.id}))`;
    const active = await tx.processingJob.findMany({
      where: { assetId: asset.id, status: { in: ACTIVE } },
      select: { type: true },
    });
    const missing = types.filter((type) => !active.some((job) => job.type === type));
    if (full && types.includes("PROXY")) {
      await tx.processingJob.updateMany({
        where: { assetId: asset.id, type: "PROXY", status: "QUEUED" },
        data: { full: true },
      });
    }
    const waiting = await tx.processingJob.updateManyAndReturn({
      where: {
        assetId: asset.id,
        type: { in: types },
        status: "QUEUED",
        NOT: { type: "PROXY", runpodJobId: { not: null } },
      },
      data: { dispatchedAt: new Date() },
      select: { id: true, assetId: true, type: true },
    });
    const created = await tx.processingJob.createManyAndReturn({
      data: missing.map((type) => ({
        assetId: asset.id,
        projectId: asset.projectId,
        userId: asset.ownerId,
        type,
        full: full && type === "PROXY",
        billable,
      })),
      select: { id: true, assetId: true, type: true },
    });
    return { created, waiting };
  });

  const jobs = [...waiting, ...created];
  if (jobs.length > 0) await dispatchJobs(jobs);
  return created;
}

export function processingState(
  kind: AssetKind,
  latest: { type: ProcessingJobType; status: ProcessingJobStatus }[],
  rangePending = false,
): AssetProcessing {
  const jobs = latest.filter((job) => processingJobTypes(kind).includes(job.type));
  if (rangePending || jobs.some((job) => ACTIVE.includes(job.status))) return "pending";
  if (jobs.some((job) => job.status === "FAILED" || job.status === "CANCELLED")) return "failed";
  return "done";
}

export async function assetsProcessing(assets: Pick<Asset, "id" | "kind">[]) {
  const ids = assets.map((asset) => asset.id);
  const latest = await prisma.processingJob.findMany({
    where: { assetId: { in: ids }, type: { not: "PROXY_RANGE" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    distinct: ["assetId", "type"],
    select: { assetId: true, type: true, status: true },
  });
  const ranges = await prisma.processingJob.findMany({
    where: { assetId: { in: ids }, type: "PROXY_RANGE", status: { in: ACTIVE } },
    distinct: ["assetId"],
    select: { assetId: true },
  });
  return new Map(
    assets.map((asset) => [
      asset.id,
      processingState(
        asset.kind,
        latest.filter((job) => job.assetId === asset.id),
        ranges.some((job) => job.assetId === asset.id),
      ),
    ]),
  );
}

export async function reprocessProjectAsset(
  userId: string,
  projectId: string,
  assetId: string,
  { billable = true }: { billable?: boolean } = {},
) {
  const project = await requireOwnedProject(userId, projectId);
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
  });
  if (!asset) throw notFound("Asset");

  const missing = processingJobTypes(asset.kind).filter((type) => needsProcessing(asset, type));
  await queueAssetProcessing(asset, missing, { billable });
  const processing = (await assetsProcessing([asset])).get(asset.id)!;
  return { id: asset.id, processing };
}

export async function requestProjectAssetProxies(
  userId: string,
  projectId: string,
  assetId: string,
  input: unknown,
  { billable = true }: { billable?: boolean } = {},
) {
  const request = proxyRequestSchema.parse(input);
  const project = await requireOwnedProject(userId, projectId);
  const asset = await prisma.asset.findFirst({
    where: { id: assetId, projectId: project.id, deletedAt: null, status: "READY" },
  });
  if (!asset) throw notFound("Asset");
  if (asset.kind !== "VIDEO") {
    throw badRequest("Only video files have proxies", { code: "NOT_A_VIDEO" });
  }
  if (!runpodConfigured()) {
    throw conflict("Proxies are not made on the server", { code: "SERVER_PROXIES_OFF" });
  }

  if (request.mode === "range") {
    const queued = await queueProxyRange(asset, request, { billable });
    const processing = (await assetsProcessing([asset])).get(asset.id)!;
    const proxyRange = queued
      ? { id: queued.id, startMs: queued.startMs, endMs: queued.endMs, status: queued.status }
      : null;
    return { asset: { id: asset.id, processing }, proxyRange };
  }

  if (!hasProxies(asset)) await queueAssetProcessing(asset, ["PROXY"], { full: true, billable });
  const processing = (await assetsProcessing([asset])).get(asset.id)!;
  return { asset: { id: asset.id, processing } };
}

export { claimProcessingJobs } from "./claim";
export { recordJobHeartbeat } from "./heartbeat";
export { completeProcessingJob, processingOutputKey } from "./complete";
export {
  deleteProjectAssetProxyRange,
  dropProxyRanges,
  proxyRangeStatus,
  queueProxyRange,
} from "./range";
export type { ProxyRangeStatus } from "./range";
export { sweepProcessingJobs } from "./sweep";
