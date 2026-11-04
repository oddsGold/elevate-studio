import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject, deleteProject } from "@/server/modules/projects";
import { deleteObjects } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { POST as completeDerived } from "./[id]/assets/[assetId]/derived/complete/route";
import { POST as presignDerived } from "./[id]/assets/[assetId]/derived/presign/route";
import { PATCH as patchAssetMeta } from "./[id]/assets/[assetId]/meta/route";
import { POST as processAsset } from "./[id]/assets/[assetId]/process/route";
import { DELETE as deleteProxyRange } from "./[id]/assets/[assetId]/proxies/[rangeId]/route";
import { POST as requestProxies } from "./[id]/assets/[assetId]/proxies/route";
import { DELETE as deleteAsset } from "./[id]/assets/[assetId]/route";
import { GET as listAssets } from "./[id]/assets/route";
import { POST as completeData } from "./[id]/data/complete/route";
import { POST as presignData } from "./[id]/data/presign/route";
import { POST as completePoster } from "./[id]/poster/complete/route";
import { POST as presignPoster } from "./[id]/poster/presign/route";
import { GET as getProject, PATCH as patchProject } from "./[id]/route";
import { DELETE as leaveSession, POST as touchSession } from "./[id]/session/route";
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

const uploaded: string[] = [];

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("editor projects API", () => {
  it("requires a session", async () => {
    const responses = await Promise.all([
      listProjects(request("/api/editor/projects"), noParams),
      createProjectRoute(request("/api/editor/projects", { method: "POST", body: {} }), noParams),
      getProject(request("/api/editor/projects/x"), withId("x")),
      listAssets(request("/api/editor/projects/x/assets"), withId("x")),
      deleteAsset(request("/api/editor/projects/x/assets/y", { method: "DELETE" }), {
        params: Promise.resolve({ id: "x", assetId: "y" }),
      }),
      patchAssetMeta(
        request("/api/editor/projects/x/assets/y/meta", { method: "PATCH", body: { tags: [] } }),
        { params: Promise.resolve({ id: "x", assetId: "y" }) },
      ),
      presignDerived(
        request("/api/editor/projects/x/assets/y/derived/presign", { method: "POST" }),
        {
          params: Promise.resolve({ id: "x", assetId: "y" }),
        },
      ),
      completeDerived(
        request("/api/editor/projects/x/assets/y/derived/complete", { method: "POST" }),
        { params: Promise.resolve({ id: "x", assetId: "y" }) },
      ),
      processAsset(request("/api/editor/projects/x/assets/y/process", { method: "POST" }), {
        params: Promise.resolve({ id: "x", assetId: "y" }),
      }),
      requestProxies(
        request("/api/editor/projects/x/assets/y/proxies", {
          method: "POST",
          body: { mode: "full" },
        }),
        { params: Promise.resolve({ id: "x", assetId: "y" }) },
      ),
      deleteProxyRange(request("/api/editor/projects/x/assets/y/proxies/z", { method: "DELETE" }), {
        params: Promise.resolve({ id: "x", assetId: "y", rangeId: "z" }),
      }),
      patchProject(request("/api/editor/projects/x", { method: "PATCH", body: {} }), withId("x")),
      presignData(request("/api/editor/projects/x/data/presign", { method: "POST" }), withId("x")),
      completeData(
        request("/api/editor/projects/x/data/complete", { method: "POST" }),
        withId("x"),
      ),
      presignPoster(
        request("/api/editor/projects/x/poster/presign", { method: "POST" }),
        withId("x"),
      ),
      completePoster(
        request("/api/editor/projects/x/poster/complete", { method: "POST" }),
        withId("x"),
      ),
      touchSession(request("/api/editor/projects/x/session", { method: "POST" }), withId("x")),
      leaveSession(request("/api/editor/projects/x/session", { method: "DELETE" }), withId("x")),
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
      dataRevision: 0,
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
      const assets = await listAssets(request(`/api/editor/projects/${id}/assets`), withId(id));
      expect(opened.status).toBe(404);
      expect(patched.status).toBe(404);
      expect(assets.status).toBe(404);
    }
    expect((await prisma.project.findUniqueOrThrow({ where: { id: theirs.id } })).name).toBe(
      "Theirs",
    );
  });

  it("lists the project's files", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const response = await listAssets(
      request(`/api/editor/projects/${project.id}/assets`),
      withId(project.id),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ assets: [] });
  });

  it("answers 400 for tags that are not a list and 404 for a missing file", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const params = { params: Promise.resolve({ id: project.id, assetId: "missing" }) };
    const path = `/api/editor/projects/${project.id}/assets/missing/meta`;

    const invalid = await patchAssetMeta(request(path, { method: "PATCH", body: {} }), params);
    expect(invalid.status).toBe(400);
    const missing = await patchAssetMeta(
      request(path, { method: "PATCH", body: { tags: ["a"] } }),
      params,
    );
    expect(missing.status).toBe(404);
  });

  it("answers 404 when processing a missing file", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");

    const response = await processAsset(
      request(`/api/editor/projects/${project.id}/assets/missing/process`, { method: "POST" }),
      { params: Promise.resolve({ id: project.id, assetId: "missing" }) },
    );

    expect(response.status).toBe(404);
  });

  it("answers 400 for an invalid proxy request and 404 for a missing file", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const params = { params: Promise.resolve({ id: project.id, assetId: "missing" }) };
    const path = `/api/editor/projects/${project.id}/assets/missing/proxies`;

    const invalid = await requestProxies(request(path, { method: "POST", body: {} }), params);
    expect(invalid.status).toBe(400);
    const missing = await requestProxies(
      request(path, { method: "POST", body: { mode: "full" } }),
      params,
    );
    expect(missing.status).toBe(404);
    const missingRange = await deleteProxyRange(request(`${path}/missing`, { method: "DELETE" }), {
      params: Promise.resolve({ id: project.id, assetId: "missing", rangeId: "missing" }),
    });
    expect(missingRange.status).toBe(404);
  });

  it("answers 400 for an invalid derived file request and 404 for a missing file", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const params = { params: Promise.resolve({ id: project.id, assetId: "missing" }) };
    const base = `/api/editor/projects/${project.id}/assets/missing/derived`;

    const invalid = await Promise.all([
      presignDerived(request(`${base}/presign`, { method: "POST", body: {} }), params),
      completeDerived(
        request(`${base}/complete`, { method: "POST", body: { kind: "thumb", r2Key: "x" } }),
        params,
      ),
    ]);
    for (const response of invalid) expect(response.status).toBe(400);

    const missing = await Promise.all([
      presignDerived(
        request(`${base}/presign`, {
          method: "POST",
          body: { kind: "proxy", mimeType: "video/mp4" },
        }),
        params,
      ),
      completeDerived(
        request(`${base}/complete`, { method: "POST", body: { kind: "proxy", r2Key: "x" } }),
        params,
      ),
    ]);
    for (const response of missing) expect(response.status).toBe(404);
  });

  it("answers 404 when deleting a missing file", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const response = await deleteAsset(
      request(`/api/editor/projects/${project.id}/assets/missing`, { method: "DELETE" }),
      { params: Promise.resolve({ id: project.id, assetId: "missing" }) },
    );
    expect(response.status).toBe(404);
  });

  it("saves project data and serves it on the next open", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const base = `/api/editor/projects/${project.id}`;

    const presigned = await presignData(
      request(`${base}/data/presign`, { method: "POST", body: { baseRevision: 0 } }),
      withId(project.id),
    );
    expect(presigned.status).toBe(200);
    const { url, r2Key } = await presigned.json();
    uploaded.push(r2Key);

    const data = { schemaVersion: 12, project: { id: project.id, name: "Promo" } };
    const put = await fetch(url, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(data),
    });
    expect(put.status).toBe(200);

    const completed = await completeData(
      request(`${base}/data/complete`, {
        method: "POST",
        body: { r2Key, baseRevision: 0, schemaVersion: 12, durationMs: 4000, clipCount: 2 },
      }),
      withId(project.id),
    );
    expect(completed.status).toBe(200);
    expect((await completed.json()).project).toMatchObject({
      projectDataR2Key: r2Key,
      dataRevision: 1,
      schemaVersion: 12,
      durationMs: 4000,
    });

    const opened = await (await getProject(request(base), withId(project.id))).json();
    expect(await (await fetch(opened.projectDataUrl)).json()).toEqual(data);

    const stale = await presignData(
      request(`${base}/data/presign`, { method: "POST", body: { baseRevision: 0 } }),
      withId(project.id),
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ code: "REVISION_CONFLICT", currentRevision: 1 });
  });

  it("takes the project cover from the editor", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const base = `/api/editor/projects/${project.id}`;

    const presigned = await presignPoster(
      request(`${base}/poster/presign`, { method: "POST", body: { mimeType: "image/jpeg" } }),
      withId(project.id),
    );
    expect(presigned.status).toBe(200);
    const { url, r2Key, expiresIn } = await presigned.json();
    uploaded.push(r2Key);
    expect(expiresIn).toBe(300);

    const put = await fetch(url, {
      method: "PUT",
      headers: { "content-type": "image/jpeg" },
      body: Buffer.from(mediaFile("jpg", 500)),
    });
    expect(put.status).toBe(200);

    const completed = await completePoster(
      request(`${base}/poster/complete`, { method: "POST", body: { r2Key } }),
      withId(project.id),
    );
    expect(completed.status).toBe(200);
    expect((await completed.json()).project).toMatchObject({ posterR2Key: r2Key });

    const opened = await (await getProject(request(base), withId(project.id))).json();
    expect(opened.project.posterR2Key).toBe(r2Key);

    const wrongType = await presignPoster(
      request(`${base}/poster/presign`, { method: "POST", body: { mimeType: "image/gif" } }),
      withId(project.id),
    );
    const noKey = await completePoster(
      request(`${base}/poster/complete`, { method: "POST", body: {} }),
      withId(project.id),
    );
    expect(wrongType.status).toBe(400);
    expect(noKey.status).toBe(400);
  });

  it("answers 400 when the revision is missing", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const base = `/api/editor/projects/${project.id}`;

    const presigned = await presignData(
      request(`${base}/data/presign`, { method: "POST" }),
      withId(project.id),
    );
    const completed = await completeData(
      request(`${base}/data/complete`, { method: "POST", body: { r2Key: "x" } }),
      withId(project.id),
    );
    expect(presigned.status).toBe(400);
    expect(completed.status).toBe(400);
  });

  it("tells a tab when the project is open in another one", async () => {
    const user = await signIn();
    const project = await createProject(user.id, "Promo");
    const path = `/api/editor/projects/${project.id}/session`;
    const touch = (sessionId: string) =>
      touchSession(request(path, { method: "POST", body: { sessionId } }), withId(project.id));

    expect(await (await touch("tab-a")).json()).toEqual({ othersActive: false, otherCount: 0 });
    expect(await (await touch("tab-b")).json()).toEqual({ othersActive: true, otherCount: 1 });

    const left = await leaveSession(
      request(path, { method: "DELETE", body: { sessionId: "tab-a" } }),
      withId(project.id),
    );
    expect(left.status).toBe(200);
    expect(await left.json()).toEqual({ ok: true });
    expect(await (await touch("tab-b")).json()).toEqual({ othersActive: false, otherCount: 0 });

    const missing = await touchSession(request(path, { method: "POST" }), withId(project.id));
    expect(missing.status).toBe(400);
    const theirs = await touchSession(
      request("/api/editor/projects/missing/session", {
        method: "POST",
        body: { sessionId: "tab-a" },
      }),
      withId("missing"),
    );
    expect(theirs.status).toBe(404);
  });
});
