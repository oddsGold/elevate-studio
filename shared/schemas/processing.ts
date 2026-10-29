import { z } from "zod";

export const MAX_JOB_ERROR_LENGTH = 2000;
export const MAX_CLAIMED_JOBS = 10;

export const PROXY_OUTPUTS = ["high", "medium", "low", "audio"] as const;
export type ProxyOutput = (typeof PROXY_OUTPUTS)[number];

const dimension = z.number().int().positive().max(100_000);

export const mediaSummarySchema = z.object({
  durationMs: z.number().int().nonnegative().max(2_147_483_647),
  width: dimension.optional(),
  height: dimension.optional(),
});

export type MediaSummary = z.infer<typeof mediaSummarySchema>;

export const jobCompleteSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("succeeded"),
    media: mediaSummarySchema.optional(),
    outputs: z.array(z.enum(PROXY_OUTPUTS)).max(PROXY_OUTPUTS.length).optional(),
  }),
  z.object({
    status: z.literal("deferred"),
    reason: z.literal("LONG_FILE"),
    media: mediaSummarySchema,
  }),
  z.object({ status: z.literal("failed"), error: z.string().min(1).max(MAX_JOB_ERROR_LENGTH) }),
]);

export type JobComplete = z.infer<typeof jobCompleteSchema>;

export const jobClaimSchema = z.object({
  jobIds: z.array(z.string().min(1)).min(1).max(MAX_CLAIMED_JOBS),
});

export type JobClaim = z.infer<typeof jobClaimSchema>;

export const jobHeartbeatSchema = jobClaimSchema;

const rangeMs = z.number().int().nonnegative().max(2_147_483_647);

export const proxyRequestSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("full") }),
  z.object({ mode: z.literal("range"), inMs: rangeMs, outMs: rangeMs }),
]);

export type ProxyRequest = z.infer<typeof proxyRequestSchema>;

export type JobHeartbeat = z.infer<typeof jobHeartbeatSchema>;
