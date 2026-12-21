import "server-only";
import { env } from "@/server/env";
import { sendEmail } from "@/server/mail";
import { layout } from "@/server/modules/auth/emails";
import { formatBytes } from "@/shared/lib/format";
import type { FilesDeletionCause } from "./rules";

const ENDED: Record<FilesDeletionCause, string> = {
  SUBSCRIPTION: "Your ElevateStudio subscription has ended.",
  FREE_ACCESS: "Your free access to ElevateStudio has ended.",
};

const FOOTER = "If you think this is a mistake, contact support.";

function dayOf(date: Date) {
  return date.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function plansAction() {
  return { label: "See plans", url: new URL("/pricing", env.BETTER_AUTH_URL).toString() };
}

export async function sendFilesDeletionNotice(
  email: string,
  { at, cause }: { at: Date; cause: FilesDeletionCause },
  { reminder }: { reminder: boolean },
) {
  const when = reminder ? "tomorrow" : `on ${dayOf(at)}`;
  await sendEmail({
    to: email,
    subject: `Your ElevateStudio projects will be deleted ${when}`,
    ...layout(
      `${ENDED[cause]} Your projects and files are kept until ${dayOf(at)} (UTC) and then deleted for good. Until then you can open your projects and download what you need. Subscribe before then to keep everything.`,
      plansAction(),
      FOOTER,
    ),
  });
}

export async function sendFilesDeletedNotice(
  email: string,
  { cause, projects, bytes }: { cause: FilesDeletionCause; projects: number; bytes: bigint },
) {
  const what = projects === 1 ? "1 project" : `${projects} projects`;
  await sendEmail({
    to: email,
    subject: "Your ElevateStudio projects were deleted",
    ...layout(
      `${ENDED[cause]} As we wrote before, your ${what} and their files (${formatBytes(Number(bytes))}) were deleted. Your account stays — subscribe to start new projects.`,
      plansAction(),
      FOOTER,
    ),
  });
}
