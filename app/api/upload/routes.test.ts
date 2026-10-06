import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/server/db";
import { createProject } from "@/server/modules/projects";
import { deleteObjects } from "@/server/storage";
import { createUser, resetDatabase } from "@/test/db";
import { mediaFile } from "@/test/media";
import { POST as abort } from "./abort/route";
import { POST as complete } from "./complete/route";
import { POST as presign } from "./presign/route";

const auth = vi.hoisted(() => ({ userId: null as string | null }));

vi.mock("@/server/auth", () => ({
  auth: {
    api: {
      getSession: async () => (auth.userId ? { user: { id: auth.userId }, session: {} } : null),
    },
  },
}));

const noParams = { params: Promise.resolve({}) };
const uploaded: string[] = [];

function request(path: string, body?: unknown) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

beforeEach(async () => {
  auth.userId = null;
  await resetDatabase();
});

afterAll(async () => {
  await deleteObjects(uploaded);
  await prisma.$disconnect();
});

describe("upload API", () => {
  it("requires a session", async () => {
    for (const handler of [presign, complete, abort]) {
      const response = await handler(request("/api/upload/x", {}), noParams);
      expect(response.status).toBe(401);
    }
  });

  it("uploads a file in the Elevate 2.0 format", async () => {
    const user = await createUser();
    auth.userId = user.id;
    const project = await createProject(user.id, "Promo");
    const body = mediaFile("mp3");

    const presigned = await presign(
      request("/api/upload/presign", {
        filename: "voice.mp3",
        mimeType: "audio/mpeg",
        fileSize: body.length,
        targetType: "editor-asset",
        targetId: project.id,
      }),
      noParams,
    );
    expect(presigned.status).toBe(200);
    const { uploadId, presignedUrl, r2Key, multipart } = await presigned.json();
    uploaded.push(r2Key);
    expect(multipart).toBe(false);

    const put = await fetch(presignedUrl, {
      method: "PUT",
      body,
      headers: { "content-type": "audio/mpeg" },
    });
    expect(put.status).toBe(200);

    const completed = await complete(request("/api/upload/complete", { uploadId }), noParams);
    expect(completed.status).toBe(200);
    expect(await completed.json()).toEqual({
      fileId: expect.any(String),
      filename: "voice.mp3",
      fileSize: body.length,
      mimeType: "audio/mpeg",
    });

    const again = await abort(request("/api/upload/abort", { uploadId }), noParams);
    expect(again.status).toBe(409);
  });

  it("aborts an upload", async () => {
    const user = await createUser();
    auth.userId = user.id;
    const project = await createProject(user.id, "Promo");
    const presigned = await presign(
      request("/api/upload/presign", {
        filename: "a.png",
        mimeType: "image/png",
        fileSize: 10,
        targetType: "editor-asset",
        targetId: project.id,
      }),
      noParams,
    );
    const { uploadId, r2Key } = await presigned.json();
    uploaded.push(r2Key);

    const aborted = await abort(request("/api/upload/abort", { uploadId }), noParams);
    expect(aborted.status).toBe(200);
    expect(await aborted.json()).toEqual({ success: true });
  });

  it("answers 400 for an invalid body", async () => {
    const user = await createUser();
    auth.userId = user.id;
    for (const handler of [presign, complete, abort]) {
      const response = await handler(request("/api/upload/x"), noParams);
      expect(response.status).toBe(400);
    }
  });
});
