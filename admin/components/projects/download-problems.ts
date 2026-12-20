export const DOWNLOAD_PROBLEMS = ["missing", "storage", "failed"] as const;
export type DownloadProblem = (typeof DOWNLOAD_PROBLEMS)[number];

export function downloadProblemOf(value: unknown): DownloadProblem | null {
  return DOWNLOAD_PROBLEMS.find((problem) => problem === value) ?? null;
}

export function downloadProblemText(problem: DownloadProblem, fileName: string | undefined) {
  if (problem === "storage") {
    return "Downloads don't work right now: file storage is not configured.";
  }
  if (problem === "missing") {
    const file = fileName ? `"${fileName}"` : "The file";
    return `${file} can't be downloaded: the original is missing from storage.`;
  }
  return "The file couldn't be downloaded. Please try again.";
}
