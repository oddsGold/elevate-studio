import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/server/db";
import { ApiError } from "@/server/http/errors";
import { createUser, resetDatabase } from "@/test/db";
import {
  OWNER_ROLE_ID,
  addAdmin,
  adminAccess,
  createRole,
  deleteRole,
  getRole,
  grantAdmin,
  listAdmins,
  listRoles,
  removeAdmin,
  revokeAdmin,
  roleByName,
  roleChanges,
  setAdminRole,
  updateRole,
} from ".";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function status(promise: Promise<unknown>) {
  const err = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  expect(err).toBeInstanceOf(ApiError);
  return (err as ApiError).status;
}

function session(userId: string) {
  return {
    id: crypto.randomUUID(),
    token: crypto.randomUUID(),
    userId,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

describe("roles", () => {
  it("always has the built-in owner role first", async () => {
    await createRole({ name: "Support" });
    expect(await listRoles()).toMatchObject([
      { id: OWNER_ROLE_ID, name: "Owner", builtIn: true, admins: 0 },
      { name: "Support", builtIn: false },
    ]);
  });

  it("creates a role and keeps only known permissions", async () => {
    const role = await createRole({
      name: "  Support  ",
      description: "Answers users",
      permissions: ["users.view", "users.view", "made.up", "usage.adjust"],
    });
    expect(await getRole(role.id)).toMatchObject({
      name: "Support",
      description: "Answers users",
      permissions: ["users.view", "usage.adjust"],
    });
  });

  it("refuses an empty, too long or taken name", async () => {
    await createRole({ name: "Support" });
    await expect(createRole({ name: " " })).rejects.toThrow("Enter a role name");
    await expect(createRole({ name: "x".repeat(41) })).rejects.toThrow("at most 40 characters");
    expect(await status(createRole({ name: "support" }))).toBe(409);
    expect(await status(createRole({ name: "OWNER" }))).toBe(409);
  });

  it("updates a role, but never the owner role", async () => {
    const role = await createRole({ name: "Support", permissions: ["users.view"] });
    await updateRole(role.id, { name: "Helpdesk", permissions: ["users.view", "users.notes"] });
    expect(await getRole(role.id)).toMatchObject({
      name: "Helpdesk",
      permissions: ["users.view", "users.notes"],
    });
    expect(await status(updateRole(OWNER_ROLE_ID, { name: "Boss" }))).toBe(403);
  });

  it("deletes a free role, not the owner role or one in use", async () => {
    const free = await createRole({ name: "Viewer" });
    const used = await createRole({ name: "Support" });
    const admin = await createUser();
    await grantAdmin(admin.email, used.id);

    expect(await deleteRole(free.id)).toEqual({ id: free.id, name: "Viewer" });
    expect(await status(deleteRole(used.id))).toBe(409);
    expect(await status(deleteRole(OWNER_ROLE_ID))).toBe(403);
    expect(await status(deleteRole("missing"))).toBe(404);
  });

  it("describes what changed in a role", () => {
    expect(
      roleChanges(
        { name: "Support", description: "", permissions: ["users.view", "dashboard.view"] },
        { name: "Helpdesk", description: "", permissions: ["users.view", "users.export"] },
      ),
    ).toEqual({
      name: { from: "Support", to: "Helpdesk" },
      permissionsAdded: ["users.export"],
      permissionsRemoved: ["dashboard.view"],
    });
    expect(
      roleChanges(
        { name: "A", description: "x", permissions: [] },
        { name: "A", description: "x", permissions: [] },
      ),
    ).toEqual({});
  });

  it("finds a role by name in any case", async () => {
    const role = await createRole({ name: "Support" });
    expect((await roleByName(" support ")).id).toBe(role.id);
    expect((await roleByName("owner")).id).toBe(OWNER_ROLE_ID);
    expect(await status(roleByName("nobody"))).toBe(404);
  });
});

describe("admins", () => {
  it("makes an existing account an admin with a role, by email in any case", async () => {
    const user = await createUser({ email: "owner@example.com" });
    expect(await grantAdmin(" Owner@Example.com ", OWNER_ROLE_ID)).toMatchObject({
      alreadyAdmin: false,
      role: "Owner",
    });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      role: "ADMIN",
      adminRoleId: OWNER_ROLE_ID,
    });
    expect(await grantAdmin("owner@example.com", OWNER_ROLE_ID)).toMatchObject({
      alreadyAdmin: true,
    });
  });

  it("refuses an email without an account or an unknown role", async () => {
    const user = await createUser();
    expect(await status(grantAdmin("nobody@example.com", OWNER_ROLE_ID))).toBe(404);
    expect(await status(grantAdmin("not-an-email", OWNER_ROLE_ID))).toBe(400);
    expect(await status(grantAdmin(user.email, "missing"))).toBe(404);
  });

  it("adds only people who are not admins yet", async () => {
    const user = await createUser();
    await addAdmin(user.email, OWNER_ROLE_ID);
    expect(await status(addAdmin(user.email, OWNER_ROLE_ID))).toBe(409);
  });

  it("changes the role of an admin", async () => {
    const support = await createRole({ name: "Support", permissions: ["users.view"] });
    const owner = await createUser();
    const helper = await createUser();
    await grantAdmin(owner.email, OWNER_ROLE_ID);
    await grantAdmin(helper.email, OWNER_ROLE_ID);

    expect(await setAdminRole(helper.id, support.id)).toEqual({
      id: helper.id,
      email: helper.email,
      role: "Support",
      previousRole: "Owner",
      changed: true,
    });
    expect(await adminAccess(helper.id)).toEqual({
      roleName: "Support",
      owner: false,
      permissions: ["users.view"],
    });
    expect(await status(setAdminRole("missing", support.id))).toBe(404);
  });

  it("keeps at least one owner", async () => {
    const support = await createRole({ name: "Support" });
    const owner = await createUser();
    await grantAdmin(owner.email, OWNER_ROLE_ID);

    expect(await status(setAdminRole(owner.id, support.id))).toBe(409);
    expect(await status(removeAdmin(owner.id))).toBe(409);
    expect(await status(revokeAdmin(owner.email))).toBe(409);
    expect(await status(grantAdmin(owner.email, support.id))).toBe(409);

    const second = await createUser();
    await grantAdmin(second.email, OWNER_ROLE_ID);
    await setAdminRole(owner.id, support.id);
    expect(await adminAccess(owner.id)).toMatchObject({ owner: false });
  });

  it("takes the role away and signs the person out of the admin only", async () => {
    const owner = await createUser();
    const user = await createUser({ email: "helper@example.com" });
    await grantAdmin(owner.email, OWNER_ROLE_ID);
    await grantAdmin(user.email, OWNER_ROLE_ID);
    await prisma.adminSession.create({ data: session(user.id) });
    await prisma.session.create({ data: session(user.id) });

    expect(await removeAdmin(user.id)).toMatchObject({ wasAdmin: true });
    expect(await prisma.user.findUnique({ where: { id: user.id } })).toMatchObject({
      role: "USER",
      adminRoleId: null,
    });
    expect(await prisma.adminSession.count({ where: { userId: user.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(1);
    expect(await adminAccess(user.id)).toBeNull();
    expect(await status(removeAdmin(user.id))).toBe(404);
  });

  it("lists only admins with their role", async () => {
    await createUser({ email: "user@example.com" });
    const admin = await createUser({ email: "owner@example.com" });
    await grantAdmin(admin.email, OWNER_ROLE_ID);
    expect(await listAdmins()).toMatchObject([
      { email: "owner@example.com", adminRole: { id: OWNER_ROLE_ID, name: "Owner" } },
    ]);
  });

  it("gives an owner every permission and others only their role's", async () => {
    const viewer = await createRole({ name: "Viewer", permissions: ["dashboard.view"] });
    const owner = await createUser();
    const watcher = await createUser();
    const plain = await createUser();
    await grantAdmin(owner.email, OWNER_ROLE_ID);
    await grantAdmin(watcher.email, viewer.id);

    expect(await adminAccess(owner.id)).toMatchObject({ roleName: "Owner", owner: true });
    expect(await adminAccess(watcher.id)).toEqual({
      roleName: "Viewer",
      owner: false,
      permissions: ["dashboard.view"],
    });
    expect(await adminAccess(plain.id)).toBeNull();
  });

  it("tells whether the account has a password", async () => {
    const google = await createUser({ email: "google@example.com" });
    await prisma.account.create({
      data: { id: crypto.randomUUID(), accountId: "g-1", providerId: "google", userId: google.id },
    });
    expect(await grantAdmin(google.email, OWNER_ROLE_ID)).toMatchObject({ hasPassword: false });

    await prisma.account.create({
      data: {
        id: crypto.randomUUID(),
        accountId: google.id,
        providerId: "credential",
        userId: google.id,
        password: "hash",
      },
    });
    expect(await grantAdmin(google.email, OWNER_ROLE_ID)).toMatchObject({ hasPassword: true });
    expect(await listAdmins()).toMatchObject([{ email: google.email, hasPassword: true }]);
  });
});
