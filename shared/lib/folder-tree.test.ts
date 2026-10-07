import { describe, expect, it } from "vitest";
import { flattenFolders, folderDeleteMessage, type FolderItem } from "./folder-tree";

const folder = (
  id: string,
  parentId: string | null = null,
  projectCount = 0,
  sizeBytes = 0,
): FolderItem => ({ id, name: id, parentId, projectCount, sizeBytes });

describe("flattenFolders", () => {
  it("lists children right after their parent with growing depth", () => {
    const rows = flattenFolders([
      folder("Brand"),
      folder("Client"),
      folder("Social"),
      folder("Northwind", "Client"),
      folder("Halcyon", "Client"),
      folder("Teaser", "Northwind"),
    ]);
    expect(rows.map((row) => `${row.depth}:${row.id}`)).toEqual([
      "0:Brand",
      "0:Client",
      "1:Northwind",
      "2:Teaser",
      "1:Halcyon",
      "0:Social",
    ]);
  });

  it("returns nothing for no folders", () => {
    expect(flattenFolders([])).toEqual([]);
  });
});

describe("folderDeleteMessage", () => {
  const rows = flattenFolders([
    folder("Client", null, 2, 400_000_000),
    folder("Northwind", "Client", 3, 800_000_000),
    folder("Teaser", "Northwind"),
    folder("Empty"),
    folder("Loose", null, 1, 5_000_000),
    folder("Nested", null),
    folder("Inner", "Nested"),
  ]);

  it("counts everything inside, subfolders included", () => {
    expect(folderDeleteMessage(rows, "Client")).toBe(
      "It contains 2 folders and 5 projects (1.2 GB of media). Everything inside will be deleted. This can’t be undone.",
    );
  });

  it("uses singular words and skips empty parts", () => {
    expect(folderDeleteMessage(rows, "Loose")).toBe(
      "It contains 1 project (5 MB of media). Everything inside will be deleted. This can’t be undone.",
    );
    expect(folderDeleteMessage(rows, "Nested")).toBe(
      "It contains 1 folder. Everything inside will be deleted. This can’t be undone.",
    );
  });

  it("only warns that it can't be undone for an empty folder", () => {
    expect(folderDeleteMessage(rows, "Empty")).toBe("This can’t be undone.");
  });
});
