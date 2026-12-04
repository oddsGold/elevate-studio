import "server-only";
import { z } from "zod";
import { prisma } from "@/server/db";
import { badRequest, notFound } from "@/server/http/errors";

const emailSchema = z.email().toLowerCase();

const hasPassword = {
  accounts: { where: { providerId: "credential", password: { not: null } }, select: { id: true } },
};

function emailOf(email: string) {
  const parsed = emailSchema.safeParse(email.trim());
  if (!parsed.success) throw badRequest("Invalid email");
  return parsed.data;
}

async function userOf(email: string) {
  const user = await prisma.user.findUnique({
    where: { email: emailOf(email) },
    select: { id: true, email: true, role: true, emailVerified: true, ...hasPassword },
  });
  if (!user) throw notFound("Account");
  return user;
}

export async function grantAdmin(email: string) {
  const user = await userOf(email);
  if (user.role !== "ADMIN") {
    await prisma.user.update({ where: { id: user.id }, data: { role: "ADMIN" } });
  }
  return {
    email: user.email,
    alreadyAdmin: user.role === "ADMIN",
    emailVerified: user.emailVerified,
    hasPassword: user.accounts.length > 0,
  };
}

export async function revokeAdmin(email: string) {
  const user = await userOf(email);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { role: "USER" } }),
    prisma.adminSession.deleteMany({ where: { userId: user.id } }),
  ]);
  return { email: user.email, wasAdmin: user.role === "ADMIN" };
}

export async function listAdmins() {
  const admins = await prisma.user.findMany({
    where: { role: "ADMIN" },
    select: {
      email: true,
      emailVerified: true,
      twoFactorEnabled: true,
      createdAt: true,
      ...hasPassword,
    },
    orderBy: { createdAt: "asc" },
  });
  return admins.map(({ accounts, ...admin }) => ({ ...admin, hasPassword: accounts.length > 0 }));
}
