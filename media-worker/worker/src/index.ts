import { MediaJob, type Env } from "./media-job.ts";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifyRequest } from "./signature.ts";

export { MediaJob };

const MAX_JOBS_PER_REQUEST = 10;

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 64;

function parseDispatch(raw: string) {
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    return null;
  }
  const { assetId, jobIds } = (input ?? {}) as { assetId?: unknown; jobIds?: unknown };
  if (!isId(assetId) || !Array.isArray(jobIds)) return null;
  if (jobIds.length === 0 || jobIds.length > MAX_JOBS_PER_REQUEST || !jobIds.every(isId)) {
    return null;
  }
  return { assetId, jobIds: jobIds as string[] };
}

const error = (message: string, status: number) => Response.json({ error: message }, { status });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname !== "/jobs" || !env.PROCESSING_HMAC_SECRET) return error("Not found", 404);
    if (request.method !== "POST") return error("Method not allowed", 405);

    const body = await request.text();
    const signed = await verifyRequest({
      secret: env.PROCESSING_HMAC_SECRET,
      timestamp: request.headers.get(TIMESTAMP_HEADER),
      signature: request.headers.get(SIGNATURE_HEADER),
      body,
    });
    if (!signed) return error("Unauthorized", 401);

    const dispatch = parseDispatch(body);
    if (!dispatch) return error("Invalid job dispatch", 400);

    const result = await env.MEDIA_JOBS.getByName(dispatch.assetId).enqueue(dispatch.jobIds);
    return Response.json(result, { status: 202 });
  },
} satisfies ExportedHandler<Env>;
