export function EmptyPage({ title, description }: { title: string; description: string }) {
  return (
    <section className="grid gap-6">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      <div className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
        {description}
      </div>
    </section>
  );
}
