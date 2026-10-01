import { describe, expect, it } from "vitest";
import { DEFAULT_FOLDER_NAME, folderNameSchema } from "./folder";

describe("folderNameSchema", () => {
  it("trims the name and falls back to the default", () => {
    expect(folderNameSchema.parse("  Client work ")).toBe("Client work");
    expect(folderNameSchema.parse("   ")).toBe(DEFAULT_FOLDER_NAME);
  });

  it("rejects names longer than 100 characters", () => {
    expect(folderNameSchema.safeParse("x".repeat(101)).success).toBe(false);
  });
});
