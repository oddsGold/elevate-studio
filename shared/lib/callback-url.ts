export const DEFAULT_CALLBACK_URL = "/";

export function safeCallbackUrl(value: string | string[] | null | undefined) {
  const url = Array.isArray(value) ? value[0] : value;
  if (!url || !url.startsWith("/") || url.startsWith("//") || url.includes("\\")) {
    return DEFAULT_CALLBACK_URL;
  }
  return url;
}
