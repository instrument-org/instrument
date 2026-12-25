/**
 * An app as the list serves it, from the few fields a test names: what every
 * app there has (its keys, further connections and offers), and whether it
 * works here by any of its connections.
 */
export function listedApp<T extends object>(app: T) {
  const { status, ways = [] } = app as {
    status?: string;
    ways?: { status?: string }[];
  };
  return {
    connectedHere: [{ status }, ...ways].some(
      (each) => each.status === "connected",
    ),
    keys: [],
    offers: [],
    ways: [],
    ...app,
  };
}
