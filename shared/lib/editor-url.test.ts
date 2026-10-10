import { describe, expect, it } from "vitest";
import { editorUrl, isEditorUrl } from "./editor-url";

describe("editorUrl", () => {
  it("opens the project in the editor page", () => {
    expect(editorUrl("cmabc123")).toBe("/editor?project=cmabc123");
  });

  it("encodes the project id", () => {
    expect(editorUrl("a b&c")).toBe("/editor?project=a+b%26c");
  });
});

describe("isEditorUrl", () => {
  it("matches the editor page with or without a query or trailing slash", () => {
    expect(isEditorUrl("/editor")).toBe(true);
    expect(isEditorUrl("/editor?project=x")).toBe(true);
    expect(isEditorUrl("/editor/?project=x")).toBe(true);
  });

  it("does not match other pages", () => {
    expect(isEditorUrl("/")).toBe(false);
    expect(isEditorUrl("/editorial")).toBe(false);
    expect(isEditorUrl("/projects?editor=1")).toBe(false);
  });
});
