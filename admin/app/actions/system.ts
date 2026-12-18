"use server";

import type { SystemSwitchKey } from "@/server/generated/prisma/client";
import { badRequest } from "@/server/http/errors";
import { setSwitch, SWITCH_KEYS } from "@/server/modules/system";
import { SWITCH_INFO, SWITCH_NOTE_MAX_LENGTH } from "@/server/modules/system/catalog";
import { runAdminAction } from "@admin/server/actions";

function switchKey(value: string): SystemSwitchKey {
  const key = SWITCH_KEYS.find((item) => item === value);
  if (!key) throw badRequest("Unknown switch");
  return key;
}

export async function setSwitchAction(
  value: string,
  on: boolean,
  reason: string,
  note: string | null = null,
) {
  return runAdminAction(
    {
      access: "system.switches",
      action: on ? "system.switchOn" : "system.switchOff",
      reason,
    },
    async ({ admin, db }) => {
      const key = switchKey(value);
      await setSwitch(db, { key, on, note, byUserId: admin.root ? null : admin.id });
      const text = on && key === "MAINTENANCE" ? note?.trim().slice(0, SWITCH_NOTE_MAX_LENGTH) : "";
      return {
        data: null,
        target: { type: "switch" as const, id: key, label: SWITCH_INFO[key].title },
        ...(text && { details: { note: text } }),
      };
    },
  );
}
