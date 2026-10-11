import "server-only";
import type { ProcessingJob } from "@/server/generated/prisma/client";

export type DispatchedJob = Pick<ProcessingJob, "id" | "assetId" | "type">;

export async function dispatchJobs(jobs: DispatchedJob[]): Promise<void> {
  void jobs;
}
