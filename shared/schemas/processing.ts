import { z } from "zod";

export const MAX_JOB_ERROR_LENGTH = 2000;
export const MAX_CLAIMED_JOBS = 10;

export const jobCompleteSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("succeeded") }),
  z.object({ status: z.literal("failed"), error: z.string().min(1).max(MAX_JOB_ERROR_LENGTH) }),
]);

export type JobComplete = z.infer<typeof jobCompleteSchema>;

export const jobClaimSchema = z.object({
  jobIds: z.array(z.string().min(1)).min(1).max(MAX_CLAIMED_JOBS),
});

export type JobClaim = z.infer<typeof jobClaimSchema>;
