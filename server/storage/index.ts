import "server-only";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "@/server/env";

export * from "./keys";

export const DERIVED_MEDIA_CACHE_CONTROL = "public, max-age=3600";

export const DEFAULT_LINK_TTL_SECONDS = 3600;
export const MAX_DELETE_BATCH = 1000;

const globalForStorage = globalThis as unknown as { storage?: S3Client };

export function storageConfigured() {
  const { R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  return Boolean(R2_ENDPOINT && R2_ACCESS_KEY_ID && R2_SECRET_ACCESS_KEY && R2_BUCKET);
}

function config() {
  const { R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  if (!R2_ENDPOINT || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET) {
    throw new Error(
      "File storage is not configured: set R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET",
    );
  }
  return {
    endpoint: R2_ENDPOINT,
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
    bucket: R2_BUCKET,
  };
}

function client() {
  if (!globalForStorage.storage) {
    const { endpoint, accessKeyId, secretAccessKey } = config();
    globalForStorage.storage = new S3Client({
      region: "auto",
      endpoint,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }
  return globalForStorage.storage;
}

const bucket = () => config().bucket;

export function contentDisposition(fileName: string, type: "attachment" | "inline" = "attachment") {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export function presignPut(
  key: string,
  options: { contentType: string; contentLength?: number; expiresIn?: number },
) {
  return getSignedUrl(
    client(),
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      ContentType: options.contentType,
      ContentLength: options.contentLength,
    }),
    {
      expiresIn: options.expiresIn ?? DEFAULT_LINK_TTL_SECONDS,
      signableHeaders: new Set(["content-type"]),
    },
  );
}

export function presignGet(
  key: string,
  options: {
    downloadName?: string;
    cacheControl?: string;
    expiresIn?: number;
    signedAt?: Date;
  } = {},
) {
  return getSignedUrl(
    client(),
    new GetObjectCommand({
      Bucket: bucket(),
      Key: key,
      ResponseContentDisposition: options.downloadName
        ? contentDisposition(options.downloadName)
        : undefined,
      ResponseCacheControl: options.cacheControl,
    }),
    {
      expiresIn: options.expiresIn ?? DEFAULT_LINK_TTL_SECONDS,
      signingDate: options.signedAt,
    },
  );
}

export async function readObjectStart(key: string, length: number) {
  const { Body } = await client().send(
    new GetObjectCommand({ Bucket: bucket(), Key: key, Range: `bytes=0-${length - 1}` }),
  );
  return Body ? Body.transformToByteArray() : new Uint8Array();
}

export async function createMultipartUpload(key: string, contentType: string) {
  const { UploadId } = await client().send(
    new CreateMultipartUploadCommand({ Bucket: bucket(), Key: key, ContentType: contentType }),
  );
  if (!UploadId) throw new Error(`Storage returned no upload id for ${key}`);
  return UploadId;
}

export function presignUploadPart(
  key: string,
  uploadId: string,
  partNumber: number,
  expiresIn = DEFAULT_LINK_TTL_SECONDS,
) {
  return getSignedUrl(
    client(),
    new UploadPartCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      PartNumber: partNumber,
    }),
    { expiresIn },
  );
}

export async function completeMultipartUpload(
  key: string,
  uploadId: string,
  parts: { partNumber: number; etag: string }[],
) {
  await client().send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      MultipartUpload: {
        Parts: [...parts]
          .sort((a, b) => a.partNumber - b.partNumber)
          .map((part) => ({ PartNumber: part.partNumber, ETag: part.etag })),
      },
    }),
  );
}

export async function abortMultipartUpload(key: string, uploadId: string) {
  await client().send(
    new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId }),
  );
}

export function storageErrorOf(err: unknown) {
  if (!(err instanceof S3ServiceException)) return null;
  return { code: err.name, status: err.$metadata.httpStatusCode };
}

export async function headObject(key: string) {
  try {
    const result = await client().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return {
      size: result.ContentLength ?? 0,
      contentType: result.ContentType,
      etag: result.ETag,
    };
  } catch (err) {
    if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 404) return null;
    throw err;
  }
}

export async function deleteObjects(keys: string[]) {
  const unique = [...new Set(keys)];
  for (let i = 0; i < unique.length; i += MAX_DELETE_BATCH) {
    const batch = unique.slice(i, i + MAX_DELETE_BATCH);
    const { Errors } = await client().send(
      new DeleteObjectsCommand({
        Bucket: bucket(),
        Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
      }),
    );
    if (Errors?.length) {
      const failed = Errors.map((e) => `${e.Key}: ${e.Code}`).join(", ");
      throw new Error(`Failed to delete ${Errors.length} storage object(s): ${failed}`);
    }
  }
}

export async function deletePrefix(prefix: string) {
  if (!prefix.endsWith("/")) throw new Error(`Invalid storage prefix: ${JSON.stringify(prefix)}`);
  let deleted = 0;
  for (;;) {
    const { Contents } = await client().send(
      new ListObjectsV2Command({ Bucket: bucket(), Prefix: prefix, MaxKeys: MAX_DELETE_BATCH }),
    );
    const keys = (Contents ?? []).flatMap((item) => (item.Key ? [item.Key] : []));
    if (!keys.length) return deleted;
    await deleteObjects(keys);
    deleted += keys.length;
  }
}
