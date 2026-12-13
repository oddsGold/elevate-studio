import type { UserStatus } from "@/server/modules/admin-users";

export const STATUS_COLORS: Record<UserStatus, "success" | "warning" | "error" | "info" | "light"> =
  {
    TRIALING: "info",
    ACTIVE: "success",
    PAST_DUE: "error",
    CANCELED: "warning",
    EXPIRED: "light",
    FREE_ACCESS: "info",
    NONE: "light",
  };
