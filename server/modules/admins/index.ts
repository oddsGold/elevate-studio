import "server-only";
import { z } from "zod";
import { prisma } from "@/server/db";
import { badRequest, conflict, forbidden, notFound } from "@/server/http/errors";
import type { AuditDetails, Db } from "@/server/modules/admin-audit";
import { knownPermissions } from "./permissions";

export const OWNER_ROLE_ID = "owner";

const OWNER_ROLE = {
  id: OWNER_ROLE_ID,
  name: "Owner",
  description: "Every permission, including roles and admins.",
  builtIn: true,
};

const emailSchema = z.email().toLowerCase();

const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a role name")
    .max(40, "The role name must be at most 40 characters"),
  description: z
    .string()
    .trim()
    .max(200, "The description must be at most 200 characters")
    .default(""),
  permissions: z.array(z.string()).default([]),
});

export type RoleInput = z.input<typeof roleSchema>;

const hasPassword = {
  accounts: { where: { providerId: "credential", password: { not: null } }, select: { id: true } },
};

const adminWhere = { role: "ADMIN" };

function emailOf(email: string) {
  const parsed = emailSchema.safeParse(email.trim());
  if (!parsed.success) throw badRequest("Invalid email");
  return parsed.data;
}

async function userOf(email: string, db: Db) {
  const user = await db.user.findUnique({
    where: { email: emailOf(email) },
    select: {
      id: true,
      email: true,
      role: true,
      adminRoleId: true,
      adminRole: { select: { name: true } },
      emailVerified: true,
      ...hasPassword,
    },
  });
  if (!user) throw notFound("Account");
  return user;
}

export async function ensureOwnerRole(db: Db = prisma) {
  return db.adminRole.upsert({
    where: { id: OWNER_ROLE_ID },
    create: OWNER_ROLE,
    update: {},
  });
}

async function roleOf(roleId: string, db: Db) {
  if (roleId === OWNER_ROLE_ID) return ensureOwnerRole(db);
  const role = await db.adminRole.findUnique({ where: { id: roleId } });
  if (!role) throw notFound("Role");
  return role;
}

export async function roleByName(name: string) {
  if (name.trim().toLowerCase() === OWNER_ROLE.name.toLowerCase()) return ensureOwnerRole();
  const role = await prisma.adminRole.findFirst({
    where: { name: { equals: name.trim(), mode: "insensitive" } },
  });
  if (!role) throw notFound("Role");
  return role;
}

async function assertNameFree(db: Db, name: string, exceptId?: string) {
  const taken = await db.adminRole.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      ...(exceptId && { id: { not: exceptId } }),
    },
    select: { id: true },
  });
  if (taken || name.toLowerCase() === OWNER_ROLE.name.toLowerCase()) {
    throw conflict("A role with this name already exists");
  }
}

async function assertOwnerStays(userId: string, db: Db) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { role: true, adminRoleId: true },
  });
  if (user?.role !== "ADMIN" || user.adminRoleId !== OWNER_ROLE_ID) return;
  const owners = await db.user.count({ where: { ...adminWhere, adminRoleId: OWNER_ROLE_ID } });
  if (owners <= 1) throw conflict("There must be at least one owner");
}

export async function listRoles() {
  await ensureOwnerRole();
  const roles = await prisma.adminRole.findMany({
    include: { _count: { select: { users: { where: adminWhere } } } },
    orderBy: [{ builtIn: "desc" }, { name: "asc" }],
  });
  return roles.map(({ _count, permissions, ...role }) => ({
    ...role,
    permissions: knownPermissions(permissions),
    admins: _count.users,
  }));
}

export async function getRole(roleId: string, db: Db = prisma) {
  const role = await roleOf(roleId, db);
  return { ...role, permissions: knownPermissions(role.permissions) };
}

type RoleSnapshot = { name: string; description: string; permissions: readonly string[] };

export function roleChanges(before: RoleSnapshot, after: RoleSnapshot): AuditDetails {
  const added = knownPermissions(after.permissions).filter(
    (permission) => !before.permissions.includes(permission),
  );
  const removed = knownPermissions(before.permissions).filter(
    (permission) => !after.permissions.includes(permission),
  );
  return {
    ...(before.name !== after.name && { name: { from: before.name, to: after.name } }),
    ...(before.description !== after.description && {
      description: { from: before.description, to: after.description },
    }),
    ...(added.length > 0 && { permissionsAdded: added }),
    ...(removed.length > 0 && { permissionsRemoved: removed }),
  };
}

export async function createRole(input: RoleInput, db: Db = prisma) {
  const data = roleSchema.parse(input);
  await assertNameFree(db, data.name);
  return db.adminRole.create({
    data: { ...data, permissions: knownPermissions(data.permissions) },
  });
}

export async function updateRole(roleId: string, input: RoleInput, db: Db = prisma) {
  const role = await roleOf(roleId, db);
  if (role.builtIn) throw forbidden();
  const data = roleSchema.parse(input);
  await assertNameFree(db, data.name, role.id);
  return db.adminRole.update({
    where: { id: role.id },
    data: { ...data, permissions: knownPermissions(data.permissions) },
  });
}

export async function deleteRole(roleId: string, db: Db = prisma) {
  const role = await roleOf(roleId, db);
  if (role.builtIn) throw forbidden();
  const admins = await db.user.count({ where: { adminRoleId: role.id } });
  if (admins > 0) {
    throw conflict(
      admins === 1
        ? "One admin has this role. Give them another role first."
        : `${admins} admins have this role. Give them another role first.`,
    );
  }
  await db.adminRole.delete({ where: { id: role.id } });
  return { id: role.id, name: role.name };
}

export async function grantAdmin(email: string, roleId: string, db: Db = prisma) {
  const user = await userOf(email, db);
  const role = await roleOf(roleId, db);
  const alreadyAdmin = user.role === "ADMIN";
  const previousRole = alreadyAdmin ? (user.adminRole?.name ?? null) : null;
  if (alreadyAdmin && user.adminRoleId !== role.id) await assertOwnerStays(user.id, db);
  await db.user.update({
    where: { id: user.id },
    data: { role: "ADMIN", adminRoleId: role.id },
  });
  return {
    id: user.id,
    email: user.email,
    role: role.name,
    roleChanged: !alreadyAdmin || user.adminRoleId !== role.id,
    previousRole,
    alreadyAdmin,
    emailVerified: user.emailVerified,
    hasPassword: user.accounts.length > 0,
  };
}

export async function addAdmin(email: string, roleId: string, db: Db = prisma) {
  const user = await userOf(email, db);
  if (user.role === "ADMIN") throw conflict("This person is already an admin");
  return grantAdmin(user.email, roleId, db);
}

export async function setAdminRole(userId: string, roleId: string, db: Db = prisma) {
  const role = await roleOf(roleId, db);
  const user = await db.user.findFirst({
    where: { id: userId, ...adminWhere },
    select: { id: true, email: true, adminRoleId: true, adminRole: { select: { name: true } } },
  });
  if (!user) throw notFound("Admin");
  const changed = user.adminRoleId !== role.id;
  if (changed) {
    await assertOwnerStays(user.id, db);
    await db.user.update({ where: { id: user.id }, data: { adminRoleId: role.id } });
  }
  return {
    id: user.id,
    email: user.email,
    role: role.name,
    previousRole: user.adminRole?.name ?? null,
    changed,
  };
}

async function revoke(
  user: { id: string; email: string; role: string; adminRole: { name: string } | null },
  db: Db,
) {
  const wasAdmin = user.role === "ADMIN";
  if (wasAdmin) await assertOwnerStays(user.id, db);
  await db.user.update({ where: { id: user.id }, data: { role: "USER", adminRoleId: null } });
  await db.adminSession.deleteMany({ where: { userId: user.id } });
  return {
    id: user.id,
    email: user.email,
    wasAdmin,
    previousRole: wasAdmin ? (user.adminRole?.name ?? null) : null,
  };
}

export async function revokeAdmin(email: string, db: Db = prisma) {
  return revoke(await userOf(email, db), db);
}

export async function removeAdmin(userId: string, db: Db = prisma) {
  const user = await db.user.findFirst({
    where: { id: userId, ...adminWhere },
    select: { id: true, email: true, role: true, adminRole: { select: { name: true } } },
  });
  if (!user) throw notFound("Admin");
  return revoke(user, db);
}

export async function listAdmins() {
  const admins = await prisma.user.findMany({
    where: adminWhere,
    select: {
      id: true,
      name: true,
      email: true,
      emailVerified: true,
      twoFactorEnabled: true,
      createdAt: true,
      adminRole: { select: { id: true, name: true } },
      ...hasPassword,
    },
    orderBy: { createdAt: "asc" },
  });
  return admins.map(({ accounts, ...admin }) => ({ ...admin, hasPassword: accounts.length > 0 }));
}

export async function adminAccess(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, adminRole: { select: { id: true, name: true, permissions: true } } },
  });
  if (user?.role !== "ADMIN" || !user.adminRole) return null;
  return {
    roleName: user.adminRole.name,
    owner: user.adminRole.id === OWNER_ROLE_ID,
    permissions: knownPermissions(user.adminRole.permissions),
  };
}
