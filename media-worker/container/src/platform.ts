import { createHmac } from "node:crypto";

export const TIMESTAMP_HEADER = "x-elevate-timestamp";
export const SIGNATURE_HEADER = "x-elevate-signature";
export const MAX_ERROR_LENGTH = 2000;

const ATTEMPTS = 3;
const RETRY_DELAY_MS = 1000;

export type JobType = "THUMBNAIL" | "WAVEFORM" | "PROXY" | "PROXY_RANGE";
export type ProxyOutputName = "high" | "medium" | "low" | "audio";
export type Upload = { url: string; contentType: string };

export type ClaimedJob =
  | { id: string; type: "THUMBNAIL"; upload: Upload; poster?: Upload }
  | { id: string; type: "WAVEFORM"; upload: Upload }
  | { id: string; type: "PROXY"; full: boolean; uploads: Record<ProxyOutputName, Upload> }
  | {
      id: string;
      type: "PROXY_RANGE";
      startMs: number;
      endMs: number;
      uploads: Record<Exclude<ProxyOutputName, "audio">, Upload> & { audio?: Upload };
    };

export type Claim = {
  asset: { id: string; kind: "VIDEO" | "AUDIO" | "IMAGE"; sizeBytes: number };
  source: string | null;
  jobs: ClaimedJob[];
};

export type MediaSummary = { durationMs: number; width?: number; height?: number };

export type JobResult =
  | { status: "succeeded"; media?: MediaSummary; outputs?: ProxyOutputName[] }
  | { status: "deferred"; reason: "LONG_FILE"; media: MediaSummary }
  | { status: "failed"; error: string };

export function signRequest(secret: string, timestamp: string, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

class RequestError extends Error {
  readonly retry: boolean;

  constructor(message: string, retry: boolean) {
    super(message);
    this.retry = retry;
  }
}

export function platformClient(baseUrl: string, secret: string, retryDelayMs = RETRY_DELAY_MS) {
  async function send(path: string, payload: unknown) {
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    let response: Response;
    try {
      response = await fetch(new URL(path, baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [TIMESTAMP_HEADER]: timestamp,
          [SIGNATURE_HEADER]: signRequest(secret, timestamp, body),
        },
        body,
      });
    } catch (err) {
      throw new RequestError(`${path} is unreachable: ${(err as Error).message}`, true);
    }
    if (!response.ok) {
      const text = (await response.text()).slice(0, 500);
      throw new RequestError(
        `${path} answered ${response.status}: ${text}`,
        response.status >= 500,
      );
    }
    return response.json();
  }

  async function post(path: string, payload: unknown) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await send(path, payload);
      } catch (err) {
        if (!(err instanceof RequestError) || !err.retry || attempt >= ATTEMPTS) throw err;
        await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
      }
    }
  }

  return {
    claim: (jobIds: string[]) => post("/api/internal/jobs/claim", { jobIds }) as Promise<Claim>,
    heartbeat: async (jobIds: string[]) => {
      try {
        await send("/api/internal/jobs/heartbeat", { jobIds });
      } catch (err) {
        console.error("Heartbeat was not accepted", (err as Error).message);
      }
    },
    complete: (jobId: string, result: JobResult) =>
      post(`/api/internal/jobs/${encodeURIComponent(jobId)}/complete`, result),
  };
}
