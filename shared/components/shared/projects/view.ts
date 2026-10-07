export type ProjectsView = "grid" | "list";

export const PROJECTS_VIEW_COOKIE = "projects-view";

export function parseProjectsView(value: string | undefined): ProjectsView {
  return value === "list" ? "list" : "grid";
}

export function rememberProjectsView(view: ProjectsView) {
  document.cookie = `${PROJECTS_VIEW_COOKIE}=${view}; path=/; samesite=lax`;
}
