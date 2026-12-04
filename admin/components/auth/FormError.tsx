export default function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="border-error-500 bg-error-50 text-error-600 dark:border-error-500/30 dark:bg-error-500/15 dark:text-error-400 rounded-lg border px-4 py-3 text-sm"
    >
      {message}
    </p>
  );
}
