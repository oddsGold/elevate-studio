import { formatBytes } from "./format";

export type FolderItem = {
  id: string;
  name: string;
  parentId: string | null;
  projectCount: number;
  sizeBytes: number;
};

export type FolderRow = FolderItem & { depth: number };

export function flattenFolders(folders: FolderItem[]): FolderRow[] {
  const children = new Map<string | null, FolderItem[]>();
  for (const folder of folders) {
    const siblings = children.get(folder.parentId) ?? [];
    siblings.push(folder);
    children.set(folder.parentId, siblings);
  }

  const rows: FolderRow[] = [];
  const visit = (parentId: string | null, depth: number) => {
    for (const folder of children.get(parentId) ?? []) {
      rows.push({ ...folder, depth });
      visit(folder.id, depth + 1);
    }
  };
  visit(null, 0);
  return rows;
}

export function descendantsOf(rows: FolderRow[], id: string) {
  const start = rows.findIndex((row) => row.id === id);
  if (start === -1) return [];
  const result: FolderRow[] = [];
  for (let i = start + 1; i < rows.length && rows[i].depth > rows[start].depth; i++) {
    result.push(rows[i]);
  }
  return result;
}

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function folderDeleteMessage(rows: FolderRow[], id: string) {
  const folder = rows.find((row) => row.id === id);
  if (!folder) return "This can’t be undone.";
  const subfolders = descendantsOf(rows, id);
  const all = [folder, ...subfolders];
  const projects = all.reduce((sum, row) => sum + row.projectCount, 0);
  const bytes = all.reduce((sum, row) => sum + row.sizeBytes, 0);

  const parts = [
    subfolders.length > 0 && plural(subfolders.length, "folder"),
    projects > 0 && `${plural(projects, "project")} (${formatBytes(bytes)} of media)`,
  ].filter(Boolean);
  if (parts.length === 0) return "This can’t be undone.";
  return `It contains ${parts.join(" and ")}. Everything inside will be deleted. This can’t be undone.`;
}
