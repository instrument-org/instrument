/**
 * Where a service ready to set up came from: an app of the workspace's
 * connected on another of its computers, picked in setup (the To set up
 * list), installed on this computer, or used in this browser.
 */
export type ReadyFrom = "browser" | "computer" | "elsewhere" | "setup";

/** A service ready to set up, with where it was found. */
export interface ReadyService<T> {
  /** For one connected elsewhere, the workspace's app of the service, by slug. */
  app?: string;
  /** For one connected elsewhere, the computers it is connected on, by name. */
  connectedOn?: readonly string[];
  entry: T;
  from: ReadyFrom;
  /** Drawn in place of the directory's icon: the icon of the app installed here. */
  icon?: string;
}

/**
 * The services ready to set up, each once, under the first place it was
 * found: connected on another computer, then picked in setup, then
 * installed on this computer, then used in this browser. One whose row the
 * person closed is left out, unless they picked it, which they did after.
 */
export function readyToSetUp<T extends { slug: string }>({
  closed,
  connectedElsewhere = [],
  fromBrowser,
  onThisComputer,
  picked = [],
}: {
  closed: readonly string[];
  connectedElsewhere?: readonly {
    app: string;
    connectedOn: readonly string[];
    entry: T;
  }[];
  fromBrowser: readonly T[];
  onThisComputer: readonly { entry: T; icon?: string | undefined }[];
  picked?: readonly T[];
}): ReadyService<T>[] {
  const listed = new Set<string>();
  const ready: ReadyService<T>[] = [];
  const add = (service: ReadyService<T>) => {
    if (!listed.has(service.entry.slug)) {
      listed.add(service.entry.slug);
      ready.push(service);
    }
  };
  const isOpen = ({ slug }: T) => !closed.includes(slug);
  for (const { app, connectedOn, entry } of connectedElsewhere) {
    if (isOpen(entry)) {
      add({ app, connectedOn, entry, from: "elsewhere" });
    }
  }
  for (const entry of picked) {
    add({ entry, from: "setup" });
  }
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
 * The few the first page shows: every one connected on another computer and
 * every one picked in setup, then one from this computer ahead of the sites,
 * so each kind found is seen before a second of any.
 */
export function readyShownFirst<T>(
  ready: readonly ReadyService<T>[],
  count = 3,
): ReadyService<T>[] {
  const from = (where: ReadyFrom) =>
    ready.filter((service) => service.from === where);
  const [first, ...others] = from("computer");
  return [
    ...from("elsewhere"),
    ...from("setup"),
    ...(first === undefined ? [] : [first]),
    ...from("browser"),
    ...others,
  ].slice(0, count);
}

/**
 * The services on the To set up list (`toSetUp`, picked in setup) that
 * the workspace has no app for yet, in the list's order. One with an app,
 * connected or still waiting on something, is the person's own and shows
 * there; a service the directory doesn't list is left out.
 */
export function pickedToSetUp<T extends { slug: string }>({
  apps,
  listed,
  toSetUp,
}: {
  apps: readonly {
    neverConnected?: boolean | undefined;
    service?: string | undefined;
  }[];
  listed: readonly T[];
  toSetUp: readonly string[];
}): T[] {
  return toSetUp.flatMap((slug) => {
    const entry = listed.find((candidate) => candidate.slug === slug);
    const isOwn = apps.some(
      (app) => app.service === slug && app.neverConnected !== true,
    );
    return entry === undefined || isOwn ? [] : [entry];
  });
}

/**
 * The services the line under a new tab's box is about: the ones picked in
 * setup alone while any are left, and otherwise every one ready.
 */
export function setUpLineServices<T>(
  ready: readonly ReadyService<T>[],
): readonly ReadyService<T>[] {
  const picked = ready.filter((service) => service.from === "setup");
  return picked.length > 0 ? picked : ready;
}

/**
 * The words of the line under a new tab's box, for the services it is about
 * (`setUpLineServices`): up to two named and the rest counted, the ones
 * found here as apps the person uses.
 */
export function setUpLineWords(
  services: readonly ReadyService<{ name: string }>[],
): string {
  const isPicked = services.some((service) => service.from === "setup");
  const named = services.slice(0, 2).map((service) => service.entry.name);
  const verb = isPicked ? "Finish setting up" : "Set up";
  const more = services.length - named.length;
  if (more === 0) {
    return `${verb} ${named.join(" and ")}`;
  }
  const found = isPicked ? "" : more === 1 ? " app you use" : " apps you use";
  return `${verb} ${named.join(", ")} and ${more} more${found}`;
}
