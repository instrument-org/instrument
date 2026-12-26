/**
 * The person's apps in the order every list of them has: most used first by
 * `use` (a score by slug), then by name.
 */
export function byUse<App extends { name: string; slug: string }>(
  use: Record<string, number> | undefined,
  apps: readonly App[],
): App[] {
  const scoreOf = ({ slug }: App) => use?.[slug] ?? 0;
  return apps.toSorted(
    (a, b) =>
      scoreOf(b) - scoreOf(a) ||
      a.name.localeCompare(b.name) ||
      a.slug.localeCompare(b.slug),
  );
}
