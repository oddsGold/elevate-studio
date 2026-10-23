import "server-only";
import { env } from "@/server/env";

export const RUNPOD_API_URL = "https://api.runpod.ai/v2";
export const RUNPOD_TIMEOUT_MS = 5_000;

const LIVE = ["IN_QUEUE", "IN_PROGRESS"];

export function runpodConfigured() {
  return Boolean(env.RUNPOD_API_KEY && env.RUNPOD_ENDPOINT_ID && env.PROCESSING_HMAC_SECRET);
}

async function call(path: string, init: { method: "GET" | "POST"; body?: unknown }) {
  if (!env.RUNPOD_API_KEY || !env.RUNPOD_ENDPOINT_ID) throw new Error("Runpod is not configured");
  return fetch(`${RUNPOD_API_URL}/${env.RUNPOD_ENDPOINT_ID}${path}`, {
    method: init.method,
    headers: {
      authorization: `Bearer ${env.RUNPOD_API_KEY}`,
      ...(init.body ? { "content-type": "application/json" } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(RUNPOD_TIMEOUT_MS),
  });
}

export async function startRunpodJob(jobIds: string[]): Promise<string> {
  const response = await call("/run", { method: "POST", body: { input: { jobIds } } });
  if (!response.ok) throw new Error(`Runpod answered ${response.status}`);
  const { id } = (await response.json()) as { id?: unknown };
  if (typeof id !== "string" || !id) throw new Error("Runpod did not return a job id");
  return id;
}

export async function runpodJobAlive(runpodJobId: string): Promise<boolean> {
  const response = await call(`/status/${encodeURIComponent(runpodJobId)}`, { method: "GET" });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error(`Runpod answered ${response.status}`);
  const { status } = (await response.json()) as { status?: unknown };
  return typeof status === "string" && LIVE.includes(status);
}

export async function cancelRunpodJob(runpodJobId: string) {
  try {
    const response = await call(`/cancel/${encodeURIComponent(runpodJobId)}`, { method: "POST" });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Runpod answered ${response.status}`);
    }
  } catch (err) {
    console.error(`Failed to cancel Runpod job ${runpodJobId}:`, err);
  }
}
