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
 * The services the line under a new tab's box takes turns naming, the ones
 * picked in setup first. One found only as an app installed here counts once
 * it was used lately (`usedLately`): many are installed that the person
 * never opens.
 */
export function setUpLineServices<T extends { slug: string }>(
  ready: readonly ReadyService<T>[],
  { usedLately }: { usedLately: readonly string[] },
): ReadyService<T>[] {
  const used = ready.filter(
    ({ entry, from }) => from !== "computer" || usedLately.includes(entry.slug),
  );
  return [
    ...used.filter(({ from }) => from === "setup"),
    ...used.filter(({ from }) => from !== "setup"),
  ];
}

/** The words of the line under a new tab's box, naming the services given. */
export function setUpLineWords(
  services: readonly ReadyService<{ name: string }>[],
): string {
  const isPicked = services.every(({ from }) => from === "setup");
  const names = services.map(({ entry }) => entry.name).join(" and ");
  return `${isPicked ? "Finish setting up" : "Set up"} ${names}`;
}
