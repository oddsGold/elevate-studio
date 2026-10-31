export const MAX_RUNPOD_JOBS = 10;

export function runpodJobIds(input: unknown) {
  const jobIds =
    typeof input === "object" && input !== null
      ? (input as Record<string, unknown>).jobIds
      : undefined;
  if (
    !Array.isArray(jobIds) ||
    jobIds.length === 0 ||
    jobIds.length > MAX_RUNPOD_JOBS ||
    !jobIds.every((id) => typeof id === "string" && id.length > 0 && id.length <= 64)
  ) {
    throw new Error("Job ids are invalid");
  }
  return jobIds as string[];
}
