import type { Project } from "@/server/generated/prisma/client";

export type EditorProjectDTO = {
  id: string;
  name: string;
  ownerId: string;
  channelId: null;
  taskId: null;
  resultFieldName: null;
  projectDataR2Key: string | null;
  dataRevision: number;
  schemaVersion: number | null;
  summaryFingerprint: null;
  posterR2Key: string | null;
  durationMs: number | null;
  lastExportR2Key: null;
  lastExportAt: null;
  createdAt: string;
  updatedAt: string;
};

export function toEditorProjectDTO(project: Project): EditorProjectDTO {
  return {
    id: project.id,
    name: project.name,
    ownerId: project.ownerId,
    channelId: null,
    taskId: null,
    resultFieldName: null,
    projectDataR2Key: project.dataKey,
    dataRevision: project.dataRevision,
    schemaVersion: project.schemaVersion,
    summaryFingerprint: null,
    posterR2Key: project.thumbKey,
    durationMs: project.durationMs,
    lastExportR2Key: null,
    lastExportAt: null,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
  };
}
