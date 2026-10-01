import { describe, expect, it } from "vitest";
import { flattenFolders, type FolderItem } from "./folder-tree";

const folder = (id: string, parentId: string | null = null): FolderItem => ({
  id,
  name: id,
  parentId,
  projectCount: 0,
});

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
