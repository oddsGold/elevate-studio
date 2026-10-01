import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("keeps a custom font size next to a text colour", () => {
    expect(cn("text-ui", "text-danger-text")).toBe("text-ui text-danger-text");
  });

  it("lets a later font size or colour win", () => {
    expect(cn("text-ui", "text-ui-lg")).toBe("text-ui-lg");
    expect(cn("text-muted", "text-foreground")).toBe("text-foreground");
  });

  it("knows the custom radius and shadow tokens", () => {
    expect(cn("rounded-ui", "rounded-ui-lg")).toBe("rounded-ui-lg");
    expect(cn("shadow-menu", "shadow-modal")).toBe("shadow-modal");
  });
});
