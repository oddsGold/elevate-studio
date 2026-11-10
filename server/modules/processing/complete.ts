import "server-only";
import { prisma } from "@/server/db";
import type { Asset, ProcessingJobType } from "@/server/generated/prisma/client";
import { notFound, unprocessable } from "@/server/http/errors";
import {
  type DerivedField,
  PROCESSED_FILES,
  PROXY_FILES,
  PROXY_RANGE_LEVELS,
  type ProxyRangeLevel,
  proxyRangeKey,
  proxyRangeKeys,
  saveDerivedKeys,
  saveProxyRange,
} from "@/server/modules/assets/derived";
import { assetDerivedKey, deleteObjects, headObject } from "@/server/storage";
import {
  jobCompleteSchema,
  type MediaSummary,
  PROXY_OUTPUTS,
  type ProxyOutput,
} from "@/shared/schemas/processing";
import { dropProxyRanges } from "./range";
import { closeJobUsage } from "./usage";

export const PROCESSING_OUTPUTS: Partial<
  Record<ProcessingJobType, (typeof PROCESSED_FILES)[keyof typeof PROCESSED_FILES]>
> = {
  THUMBNAIL: PROCESSED_FILES.thumbnail,
  WAVEFORM: PROCESSED_FILES.waveform,
};

const ACTIVE = ["QUEUED", "RUNNING"] as const;

export const MAX_JOB_ATTEMPTS = 3;

export function processingOutputKey(
  asset: Pick<Asset, "id" | "projectId" | "ownerId">,
  type: ProcessingJobType,
) {
  const output = PROCESSING_OUTPUTS[type];
  return output ? assetDerivedKey(asset.ownerId, asset.projectId, asset.id, output.name) : null;
}

async function finishJob(
  id: string,
  data: { status: "SUCCEEDED" | "DEFERRED" | "FAILED" | "CANCELLED"; error?: string | null },
) {
  await prisma.processingJob.updateMany({
    where: { id, status: { in: [...ACTIVE] } },
    data: { ...data, finishedAt: new Date() },
  });
  const job = await prisma.processingJob.findUnique({
    where: { id },
    select: { id: true, status: true },
  });
  return job ?? { id, status: data.status };
}

async function retryJob(id: string, error: string) {
  const { count } = await prisma.processingJob.updateMany({
    where: {
      id,
      status: { in: [...ACTIVE] },
      attempts: { lt: MAX_JOB_ATTEMPTS },
      asset: { deletedAt: null },
    },
    data: { status: "QUEUED", error, dispatchedAt: new Date() },
  });
  return count > 0 ? { id, status: "QUEUED" as const } : null;
}

const mediaFields = (media: MediaSummary | undefined) =>
  media
    ? { durationMs: media.durationMs, width: media.width ?? null, height: media.height ?? null }
    : {};

async function requireUploaded(key: string, output: ProxyOutput) {
  if (!(await headObject(key))) {
    throw unprocessable("Job result was not uploaded", { code: "OUTPUT_MISSING", output });
  }
}

async function completeProxyJob(
  job: { id: string; asset: Asset },
  outputs: ProxyOutput[],
  media: MediaSummary | undefined,
) {
  const { asset } = job;
  if (!outputs.some((name) => name !== "audio")) {
    throw unprocessable("Proxy job made no video", { code: "OUTPUT_MISSING" });
  }
  const keys: Partial<Record<DerivedField, string | null>> = {};
  for (const name of PROXY_OUTPUTS) {
    const file = PROXY_FILES[name];
    const key = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, file.name);
    if (outputs.includes(name)) await requireUploaded(key, name);
    keys[file.field] = outputs.includes(name) ? key : null;
  }
  const saved = await saveDerivedKeys(asset, keys, mediaFields(media));
  if (!saved) return finishJob(job.id, { status: "CANCELLED" });
  const finished = await finishJob(job.id, { status: "SUCCEEDED", error: null });
  await dropProxyRanges(asset);
  return finished;
}

async function completeRangeJob(
  job: { id: string; asset: Asset; proxyRangeId: string | null },
  outputs: ProxyOutput[],
  media: MediaSummary | undefined,
) {
  const { asset, proxyRangeId } = job;
  if (!proxyRangeId) return finishJob(job.id, { status: "CANCELLED" });
  if (!outputs.some((name) => name !== "audio")) {
    throw unprocessable("Proxy job made no video", { code: "OUTPUT_MISSING" });
  }
  const keys = {} as Record<ProxyRangeLevel, string | null>;
  for (const level of PROXY_RANGE_LEVELS) {
    const key = proxyRangeKey(asset, proxyRangeId, level);
    if (outputs.includes(level)) await requireUploaded(key, level);
    keys[level] = outputs.includes(level) ? key : null;
  }
  const audioKey = assetDerivedKey(
    asset.ownerId,
    asset.projectId,
    asset.id,
    PROXY_FILES.audio.name,
  );
  if (outputs.includes("audio")) await requireUploaded(audioKey, "audio");

  if (!(await saveProxyRange(asset, proxyRangeId, keys))) {
    await deleteObjects(proxyRangeKeys(asset, proxyRangeId));
    return finishJob(job.id, { status: "CANCELLED" });
  }
  const current = await prisma.asset.findFirst({ where: { id: asset.id, deletedAt: null } });
  if (current) {
    const audio =
      outputs.includes("audio") && !current.audioProxyKey ? { audioProxyKey: audioKey } : {};
    const known = current.durationMs ? {} : mediaFields(media);
    if (Object.keys(audio).length > 0 || Object.keys(known).length > 0) {
      await saveDerivedKeys(current, audio, known);
    }
  }
  return finishJob(job.id, { status: "SUCCEEDED", error: null });
}

export async function completeProcessingJob(jobId: string, input: unknown) {
  const finished = await finishProcessingJob(jobId, input);
  await closeJobUsage([finished.id]);
  return finished;
}

async function finishProcessingJob(jobId: string, input: unknown) {
  const result = jobCompleteSchema.parse(input);
  const job = await prisma.processingJob.findUnique({
    where: { id: jobId },
    include: { asset: true },
  });
  if (!job) throw notFound("Job");
  if (!(ACTIVE as readonly string[]).includes(job.status))
    return { id: job.id, status: job.status };

  if (result.status === "failed") {
    return (
      (await retryJob(job.id, result.error)) ??
      finishJob(job.id, { status: "FAILED", error: result.error })
    );
  }

  const { asset } = job;
  if (result.status === "deferred" && job.type !== "PROXY") {
    throw unprocessable("Only proxy jobs can be deferred", { code: "JOB_TYPE_UNSUPPORTED" });
  }
  if (asset.deletedAt) {
    if (job.proxyRangeId) await deleteObjects(proxyRangeKeys(asset, job.proxyRangeId));
    return finishJob(job.id, { status: "CANCELLED" });
  }

  if (result.status === "deferred") {
    await prisma.asset.updateMany({
      where: { id: asset.id, deletedAt: null },
      data: mediaFields(result.media),
    });
    return finishJob(job.id, { status: "DEFERRED", error: null });
  }
  if (job.type === "PROXY") return completeProxyJob(job, result.outputs ?? [], result.media);
  if (job.type === "PROXY_RANGE") {
    return completeRangeJob(job, result.outputs ?? [], result.media);
  }

  const output = PROCESSING_OUTPUTS[job.type];
  if (!output) {
    throw unprocessable("This job type can't be completed yet", { code: "JOB_TYPE_UNSUPPORTED" });
  }

  const key = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, output.name);
  if (!(await headObject(key))) {
    throw unprocessable("Job result was not uploaded", { code: "OUTPUT_MISSING" });
  }

  const keys: Partial<Record<DerivedField, string>> = { [output.field]: key };
  if (job.type === "THUMBNAIL") {
    const poster = PROCESSED_FILES.poster;
    const posterKey = assetDerivedKey(asset.ownerId, asset.projectId, asset.id, poster.name);
    if (await headObject(posterKey)) keys[poster.field] = posterKey;
  }
  const saved = await saveDerivedKeys(asset, keys);
  if (!saved) return finishJob(job.id, { status: "CANCELLED" });
  return finishJob(job.id, { status: "SUCCEEDED", error: null });
}
