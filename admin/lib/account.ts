import type { Permission } from "@/server/modules/admins/permissions";

export type Account = {
  name: string;
  email: string;
  root: boolean;
  roleName: string;
  owner: boolean;
  permissions: readonly Permission[];
};
