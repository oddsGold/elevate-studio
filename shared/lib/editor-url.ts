export const EDITOR_PATH = "/editor";

export function editorUrl(projectId: string) {
  return `${EDITOR_PATH}?${new URLSearchParams({ project: projectId })}`;
}

export function isEditorUrl(url: string) {
  return (
    url === EDITOR_PATH || url.startsWith(`${EDITOR_PATH}?`) || url.startsWith(`${EDITOR_PATH}/`)
  );
}
