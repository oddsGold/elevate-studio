import { describe, expect, it } from "vitest";
import { DEFAULT_PROJECT_NAME, projectNameSchema } from "./project";

describe("projectNameSchema", () => {
  it("trims the name", () => {
    expect(projectNameSchema.parse("  Promo  ")).toBe("Promo");
  });

  it.each(["", "   "])("falls back to the default name for %j", (value) => {
    expect(projectNameSchema.parse(value)).toBe(DEFAULT_PROJECT_NAME);
  });

  it("accepts 100 characters and rejects 101", () => {
    expect(projectNameSchema.safeParse("x".repeat(100)).success).toBe(true);
    expect(projectNameSchema.safeParse("x".repeat(101)).success).toBe(false);
  });
});
