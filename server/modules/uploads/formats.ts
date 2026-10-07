import "server-only";
import { fileTypeFromBuffer } from "file-type";
import type { AssetKind } from "@/server/generated/prisma/client";
import { fileExtension } from "@/server/storage";

export const CONTENT_CHECK_BYTES = 4100;

type Format = { kind: AssetKind; extensions: string[]; mimeTypes: string[] };

const FORMATS: Format[] = [
  { kind: "VIDEO", extensions: ["mp4"], mimeTypes: ["video/mp4"] },
  { kind: "VIDEO", extensions: ["mov"], mimeTypes: ["video/quicktime"] },
  { kind: "VIDEO", extensions: ["webm"], mimeTypes: ["video/webm"] },
  { kind: "AUDIO", extensions: ["mp3"], mimeTypes: ["audio/mpeg", "audio/mp3"] },
  {
    kind: "AUDIO",
    extensions: ["wav"],
    mimeTypes: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  },
  { kind: "IMAGE", extensions: ["jpg", "jpeg"], mimeTypes: ["image/jpeg"] },
  { kind: "IMAGE", extensions: ["png"], mimeTypes: ["image/png"] },
  { kind: "IMAGE", extensions: ["webp"], mimeTypes: ["image/webp"] },
  { kind: "IMAGE", extensions: ["gif"], mimeTypes: ["image/gif"] },
];

// What file-type reports for the formats above. MP4 files with the M4V brand
// and animated PNGs are still MP4 and PNG.
const DETECTED_KINDS = new Map<string, AssetKind>([
  ["video/mp4", "VIDEO"],
  ["video/x-m4v", "VIDEO"],
  ["video/quicktime", "VIDEO"],
  ["video/webm", "VIDEO"],
  ["audio/mpeg", "AUDIO"],
  ["audio/wav", "AUDIO"],
  ["image/jpeg", "IMAGE"],
  ["image/png", "IMAGE"],
  ["image/apng", "IMAGE"],
  ["image/webp", "IMAGE"],
  ["image/gif", "IMAGE"],
]);

export const SUPPORTED_EXTENSIONS = FORMATS.flatMap((format) => format.extensions);

export function assetKindOf(mimeType: string, filename: string): AssetKind | null {
  const format = FORMATS.find((f) => f.mimeTypes.includes(mimeType));
  if (!format) return null;
  const extension = fileExtension(filename);
  const sameKind = FORMATS.some((f) => f.kind === format.kind && f.extensions.includes(extension));
  return sameKind ? format.kind : null;
}

// A MOV named .mp4 is fine; an MP3 or a PDF named .mp4 is not.
export async function checkContent(kind: AssetKind, head: Uint8Array) {
  const detected = await fileTypeFromBuffer(head);
  const detectedType = detected?.mime ?? null;
  const ok = detectedType !== null && DETECTED_KINDS.get(detectedType) === kind;
  return { ok, detectedType };
}
