import "server-only";
import { prisma, type Db } from "@/server/db";
import type { SystemSwitchKey } from "@/server/generated/prisma/client";
import { ApiError } from "@/server/http/errors";
import { SWITCH_NOTE_MAX_LENGTH } from "./catalog";

export const SWITCH_KEYS = [
  "SIGNUP_CLOSED",
  "UPLOADS_PAUSED",
  "PROCESSING_PAUSED",
  "MAINTENANCE",
] as const satisfies readonly SystemSwitchKey[];

export const SWITCHES_CACHE_MS = 10_000;
export const PROCESSING_RESUME_GRACE_MS = 2 * 3600_000;

export const SIGNUP_CLOSED_MESSAGE = "Sign-up is closed for now. Please try again later.";
export const UPLOADS_PAUSED_MESSAGE = "New uploads are paused for now. Please try again later.";
export const MAINTENANCE_MESSAGE = "ElevateStudio is down for maintenance. Please try again later.";

export type SystemSwitches = {
  signupClosed: boolean;
  uploadsPaused: boolean;
  processingPaused: boolean;
  processingResumedAt: Date | null;
  maintenance: { note: string | null } | null;
};

const OFF: SystemSwitches = {
  signupClosed: false,
  uploadsPaused: false,
  processingPaused: false,
  processingResumedAt: null,
  maintenance: null,
};

let cached: { at: number; value: Promise<SystemSwitches> } | null = null;

async function loadSwitches(): Promise<SystemSwitches> {
  const rows = await prisma.systemSwitch.findMany();
  const row = (key: SystemSwitchKey) => rows.find((item) => item.key === key);
  const on = (key: SystemSwitchKey) => Boolean(row(key)?.onAt);
  return {
    signupClosed: on("SIGNUP_CLOSED"),
    uploadsPaused: on("UPLOADS_PAUSED"),
    processingPaused: on("PROCESSING_PAUSED"),
    processingResumedAt: row("PROCESSING_PAUSED")?.offAt ?? null,
    maintenance: on("MAINTENANCE") ? { note: row("MAINTENANCE")?.note ?? null } : null,
  };
}

export function getSwitches({ fresh = false } = {}): Promise<SystemSwitches> {
  const now = Date.now();
  if (!fresh && cached && now - cached.at < SWITCHES_CACHE_MS) return cached.value;
  const value = loadSwitches().catch((err: unknown) => {
    console.error("Emergency switches not read:", err);
    cached = null;
    return OFF;
  });
  cached = { at: now, value };
  return value;
}

export function maintenanceError(note: string | null) {
  return new ApiError(503, MAINTENANCE_MESSAGE, { code: "MAINTENANCE", note });
}

export async function assertUploadsOpen() {
  if ((await getSwitches()).uploadsPaused) {
    throw new ApiError(503, UPLOADS_PAUSED_MESSAGE, { code: "UPLOADS_PAUSED" });
  }
}

export async function processingPaused() {
  return (await getSwitches()).processingPaused;
}

export function processingResumedRecently(switches: SystemSwitches, now: Date) {
  const resumedAt = switches.processingResumedAt;
  return Boolean(resumedAt && now.getTime() - resumedAt.getTime() < PROCESSING_RESUME_GRACE_MS);
}

export async function listSwitches(db: Db = prisma) {
  const rows = await db.systemSwitch.findMany();
  const ids = rows.flatMap((row) => (row.changedById ? [row.changedById] : []));
  const people = await db.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true },
  });
  return SWITCH_KEYS.map((key) => {
    const row = rows.find((item) => item.key === key);
    const by = people.find((person) => person.id === row?.changedById);
    return {
      key,
      on: Boolean(row?.onAt),
      onAt: row?.onAt ?? null,
      offAt: row?.offAt ?? null,
      note: row?.note ?? null,
      changedBy: row?.changedById ? (by ? by.name || by.email : "Deleted admin") : null,
    };
  });
}

export async function setSwitch(
  db: Db,
  {
    key,
    on,
    note,
    byUserId,
  }: { key: SystemSwitchKey; on: boolean; note?: string | null; byUserId: string | null },
  now = new Date(),
) {
  const current = await db.systemSwitch.findUnique({ where: { key } });
  if (Boolean(current?.onAt) === on) {
    throw new ApiError(409, on ? "This switch is already on" : "This switch is already off");
  }
  const text = key === "MAINTENANCE" && on ? note?.trim().slice(0, SWITCH_NOTE_MAX_LENGTH) : null;
  const data = on
    ? { onAt: now, note: text || null, changedById: byUserId }
    : { onAt: null, offAt: now, note: null, changedById: byUserId };
  await db.systemSwitch.upsert({ where: { key }, create: { key, ...data }, update: data });

  if (key === "PROCESSING_PAUSED" && !on) {
    await db.processingJob.updateMany({
      where: { status: "QUEUED" },
      data: { dispatchedAt: new Date(0) },
    });
  }
  cached = null;
}
