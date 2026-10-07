import { describe, expect, it } from "vitest";
import { parseProjectsView } from "./view";

describe("parseProjectsView", () => {
  it("keeps the list view and falls back to the grid for anything else", () => {
    expect(parseProjectsView("list")).toBe("list");
    expect(parseProjectsView("grid")).toBe("grid");
    expect(parseProjectsView(undefined)).toBe("grid");
    expect(parseProjectsView("table")).toBe("grid");
  });
});
