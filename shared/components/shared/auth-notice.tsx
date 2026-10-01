export type Notice = { kind: "error" | "info"; text: string };

export function AuthNotice({ notice }: { notice: Notice | null }) {
  if (!notice) return null;

  const styles =
    notice.kind === "error"
      ? "border-red-500/40 text-red-600"
      : "border-emerald-500/40 text-emerald-700 dark:text-emerald-400";

  return (
    <p
      role={notice.kind === "error" ? "alert" : "status"}
      className={`rounded-md border px-3 py-2 text-sm ${styles}`}
    >
      {notice.text}
    </p>
  );
}
