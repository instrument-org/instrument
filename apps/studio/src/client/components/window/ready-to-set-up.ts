/** Where a service ready to set up was found. */
export type ReadyFrom = "browser" | "computer" | "setup";

/** A service ready to set up, with where it was found. */
export interface ReadyService<T> {
  entry: T;
  from: ReadyFrom;
  /** Drawn in place of the directory's icon: the icon of the app installed here. */
  icon?: string;
}

/**
 * The services ready to set up, each once, under the first place it was
 * found: put aside in setup, then installed on this computer, then used in
 * this browser. One whose row the person closed is left out of what was
 * found here; one they put aside since is listed all the same, since
 * putting it aside asked for it.
 */
export function readyToSetUp<T extends { slug: string }>({
  closed,
  fromBrowser,
  onThisComputer,
  putAside,
}: {
  closed: readonly string[];
  fromBrowser: readonly T[];
  onThisComputer: readonly { entry: T; icon?: string | undefined }[];
  putAside: readonly T[];
}): ReadyService<T>[] {
  const listed = new Set<string>();
  const ready: ReadyService<T>[] = [];
  const add = (service: ReadyService<T>) => {
    if (!listed.has(service.entry.slug)) {
      listed.add(service.entry.slug);
      ready.push(service);
    }
  };
  for (const entry of putAside) {
    add({ entry, from: "setup" });
  }
  const isOpen = ({ slug }: T) => !closed.includes(slug);
  for (const { entry, icon } of onThisComputer) {
    if (isOpen(entry)) {
      add({ entry, from: "computer", ...(icon === undefined ? {} : { icon }) });
    }
  }
  for (const entry of fromBrowser.filter(isOpen)) {
    add({ entry, from: "browser" });
  }
  return ready;
}

/**
 * The few the first page shows: what the person put aside, then one from
 * this computer ahead of the sites, so each kind found is seen before a
 * second of any.
 */
export function readyShownFirst<T>(
  ready: readonly ReadyService<T>[],
  count = 3,
): ReadyService<T>[] {
  const from = (where: ReadyFrom) =>
    ready.filter((service) => service.from === where);
  const [first, ...others] = from("computer");
  return [
    ...from("setup"),
    ...(first === undefined ? [] : [first]),
    ...from("browser"),
    ...others,
  ].slice(0, count);
}
