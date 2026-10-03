import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject, deleteProject } from "@/server/modules/projects";
import { createUser, resetDatabase } from "@/test/db";
import { GET as getProject, PATCH as patchProject } from "./[id]/route";
import { GET as listProjects, POST as createProjectRoute } from "./route";

const auth = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/server/auth", () => ({
  auth: {
    api: {
      getSession: async () => (auth.userId ? { user: { id: auth.userId }, session: {} } : null),
    },
  },
}));

function request(path: string, init: { method?: string; body?: unknown } = {}) {
  return new NextRequest(`http://localhost${path}`, {
    method: init.method ?? "GET",
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

const noParams = { params: Promise.resolve({}) };
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

async function signIn() {
  const user = await createUser();
  auth.userId = user.id;
  return user;
}

beforeEach(async () => {
  auth.userId = null;
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("editor projects API", () => {
  it("requires a session", async () => {
    const responses = await Promise.all([
      listProjects(request("/api/editor/projects"), noParams),
      createProjectRoute(request("/api/editor/projects", { method: "POST", body: {} }), noParams),
      getProject(request("/api/editor/projects/x"), withId("x")),
      patchProject(request("/api/editor/projects/x", { method: "PATCH", body: {} }), withId("x")),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "Unauthorized" });
    }
  });

  it("creates a project in the S1 shape", async () => {
    const user = await signIn();
    const response = await createProjectRoute(
      request("/api/editor/projects", { method: "POST", body: { name: "Promo" } }),
      noParams,
    );
    expect(response.status).toBe(201);

    const { project } = await response.json();
    expect(project).toEqual({
      id: expect.any(String),
      name: "Promo",
      ownerId: user.id,
      channelId: null,
      taskId: null,
      resultFieldName: null,
      projectDataR2Key: null,
      schemaVersion: null,
      summaryFingerprint: null,
      posterR2Key: null,
      durationMs: null,
      lastExportR2Key: null,
      lastExportAt: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
  });

  it("creates an untitled project without a body", async () => {
    await signIn();
    const response = await createProjectRoute(
      new NextRequest("http://localhost/api/editor/projects", { method: "POST" }),
      noParams,
    );
    expect(response.status).toBe(201);
    expect((await response.json()).project.name).toBe("Untitled project");
  });

  it("lists own projects with the recently opened first", async () => {
    const user = await signIn();
    const other = await createUser();
    const first = await createProject(user.id, "First");
    const second = await createProject(user.id, "Second");
    const removed = await createProject(user.id, "Removed");
    await deleteProject(user.id, removed.id);
    await createProject(other.id, "Not mine");

    await getProject(request(`/api/editor/projects/${first.id}`), withId(first.id));

    const response = await listProjects(request("/api/editor/projects"), noParams);
    const { projects } = await response.json();
    expect(projects.map((p: { id: string }) => p.id)).toEqual([first.id, second.id]);
  });

  it("opens a project without a data link until the project has data", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Opened");

    const response = await getProject(
      request(`/api/editor/projects/${project.id}`),
      withId(project.id),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      project: { id: project.id, name: "Opened" },
      projectDataUrl: null,
      exportDownloadUrl: null,
    });
  });

  it("updates the name and duration and ignores other fields", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Before");

    const response = await patchProject(
      request(`/api/editor/projects/${project.id}`, {
        method: "PATCH",
        body: { name: "After", durationMs: 12_500, taskId: "t1", ownerId: "someone" },
      }),
      withId(project.id),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).project).toMatchObject({
      name: "After",
      durationMs: 12_500,
      taskId: null,
      ownerId: user.id,
    });
  });

  it("rejects an invalid duration", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Project");
    const response = await patchProject(
      request(`/api/editor/projects/${project.id}`, {
        method: "PATCH",
        body: { durationMs: "long" },
      }),
      withId(project.id),
    );
    expect(response.status).toBe(400);
  });

  it("answers 404 for other people's, deleted and missing projects", async () => {
    const user = await signIn();
    const other = await createUser();
    const theirs = await createProject(other.id, "Theirs");
    const removed = await createProject(user.id, "Removed");
    await deleteProject(user.id, removed.id);

    for (const id of [theirs.id, removed.id, "missing"]) {
      const opened = await getProject(request(`/api/editor/projects/${id}`), withId(id));
      const patched = await patchProject(
        request(`/api/editor/projects/${id}`, { method: "PATCH", body: { name: "Hacked" } }),
        withId(id),
      );
      expect(opened.status).toBe(404);
      expect(patched.status).toBe(404);
    }
    expect((await prisma.project.findUniqueOrThrow({ where: { id: theirs.id } })).name).toBe(
      "Theirs",
    );
  });
});
