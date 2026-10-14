import { signedHeaders } from "./signature.ts";

export const MAX_ERROR_LENGTH = 2000;

export async function failJobs(
  platformUrl: string,
  secret: string,
  jobIds: string[],
  error: string,
) {
  const body = JSON.stringify({ status: "failed", error: error.slice(0, MAX_ERROR_LENGTH) });
  const unreported: string[] = [];
  for (const jobId of jobIds) {
    try {
      const response = await fetch(
        new URL(`/api/internal/jobs/${encodeURIComponent(jobId)}/complete`, platformUrl),
        { method: "POST", headers: await signedHeaders(secret, body), body },
      );
      if (response.status >= 500) unreported.push(jobId);
    } catch {
      unreported.push(jobId);
    }
  }
  return unreported;
}
