export type FolderItem = {
  id: string;
  name: string;
  parentId: string | null;
  projectCount: number;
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
