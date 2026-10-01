export function FieldHint({ error, children }: { error?: boolean; children: React.ReactNode }) {
  return <p className={`text-xs ${error ? "text-red-600" : "text-muted"}`}>{children}</p>;
}
