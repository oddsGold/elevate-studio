import type { SystemSwitchKey } from "@/server/generated/prisma/client";

export const SWITCH_NOTE_MAX_LENGTH = 200;

export const SWITCH_INFO: Record<
  SystemSwitchKey,
  { title: string; on: string; off: string; turnOn: string }
> = {
  SIGNUP_CLOSED: {
    title: "Close sign-up",
    on: "Nobody can create an account, with email, Google or Apple. People who already have an account sign in as usual.",
    off: "Anyone can create an account.",
    turnOn: "Close sign-up",
  },
  UPLOADS_PAUSED: {
    title: "Pause new uploads",
    on: "Nobody can start uploading a new file. Uploads already started finish, and projects keep saving.",
    off: "People upload files as usual.",
    turnOn: "Pause uploads",
  },
  PROCESSING_PAUSED: {
    title: "Pause processing",
    on: "New proxies, thumbnails and waveforms wait in the queue. Jobs already running finish. When you turn it off, the queue starts within 2 minutes.",
    off: "Files are processed as usual.",
    turnOn: "Pause processing",
  },
  MAINTENANCE: {
    title: "Maintenance mode",
    on: "People see a maintenance page on the site, and the editor gets a maintenance error. Admins can still use the site. Payments, scheduled jobs and processing keep working.",
    off: "The site works as usual.",
    turnOn: "Turn on maintenance",
  },
};
