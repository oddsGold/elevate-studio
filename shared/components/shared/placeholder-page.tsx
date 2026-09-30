export function PlaceholderPage({ title, description }: { title: string; description?: string }) {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold">{title}</h1>
      {description && <p className="text-muted mt-3">{description}</p>}
    </main>
  );
}
