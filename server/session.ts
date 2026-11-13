import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { viewerFrom } from "@/server/viewer";

export async function getSession() {
  return viewerFrom(await headers());
}

export async function requireSession() {
  const viewer = await getSession();
  if (!viewer) redirect("/login");
  return viewer;
}

export async function requireUser() {
  const viewer = await requireSession();
  if (viewer.serviceAccount) redirect("/");
  return viewer;
}

export async function requireAdmin() {
  const viewer = await requireUser();
  if (viewer.role !== "ADMIN") notFound();
  return viewer;
}
