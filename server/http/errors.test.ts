import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  payloadTooLarge,
  paymentRequired,
  toErrorResponse,
  unauthorized,
} from "./errors";

describe("toErrorResponse", () => {
  it.each([
    [unauthorized(), 401, "Unauthorized"],
    [forbidden(), 403, "Forbidden"],
    [notFound("Project"), 404, "Project not found"],
    [badRequest("Missing projectId"), 400, "Missing projectId"],
    [paymentRequired("Subscription required"), 402, "Subscription required"],
    [payloadTooLarge("Storage quota exceeded"), 413, "Storage quota exceeded"],
  ])("maps ApiError to its status and { error }", async (err, status, message) => {
    const res = toErrorResponse(err);
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: message });
  });

  it("merges details into the body", async () => {
    const res = toErrorResponse(conflict("Revision mismatch", { currentRevision: 7 }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Revision mismatch", currentRevision: 7 });
  });

  it("maps ZodError to 400 with issue paths", async () => {
    const parsed = z.object({ name: z.string() }).safeParse({ name: 1 });
    const res = toErrorResponse(parsed.error);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("Invalid request");
    expect(body.issues[0].path).toBe("name");
  });

  it("hides unexpected errors behind a generic 500", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = toErrorResponse(new Error("db password is hunter2"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Internal server error" });
    log.mockRestore();
  });
});
