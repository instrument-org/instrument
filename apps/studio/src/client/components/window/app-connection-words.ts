import { type AppListItem as App } from "@instrument-org/workspace/client";

/** Whether an app has several connections to show, or one its page can add. */
export function hasSeveral(app: Pick<App, "offers" | "ways">): boolean {
  return app.ways.length > 0 || app.offers.length > 0;
}

/**
 * Whether an account has more than one way in to show: several connections,
 * or one to add, or its service's own sign-in and its site, worked in a tab.
 * One of the Mac's own apps, or a service with no site, has only the one.
 */
export function hasWaysIn(app: App): boolean {
  return hasSeveral(app) || hasSiteBeside(app);
}

/** Whether an app that connects directly has a site chats can work on too. */
export function hasSiteBeside(app: App): boolean {
  return (
    app.type !== "web" && app.type !== "mcp-local" && app.home !== undefined
  );
}

/**
 * An app's further connections to show. One its page offers, set up and never
 * given its key or sign-in, is still the offer, however far adding it got.
 */
export function furtherConnections(app: App): App[] {
  return app.ways.filter(
    (each) =>
      each.neverConnected !== true ||
      each.status === "connected" ||
      each.hasCredential ||
      !app.offers.some(({ id }) => each.slug === `${app.slug}.${id}`),
  );
}

/** Whether a connection is made with a key the person gives, rather than a sign-in. */
export function isKeyed(connection: App): boolean {
  return (
    connection.type !== "cli" &&
    connection.type !== "web" &&
    connection.authKind !== "none" &&
    connection.authKind !== "oauth"
  );
}

/** Whether a connection has something here to end: it works, or its key is saved. */
export function isSetUp(connection: App): boolean {
  return connection.status === "connected" || connection.hasCredential;
}

/** Every connection an app has set up here, each titled: what Check Connection tests. */
export function connectionsToCheck(
  app: App,
): { slug: string; title: string }[] {
  return [app, ...app.ways]
    .filter(
      (each) => isSetUp(each) || each.connection?.connectedAt !== undefined,
    )
    .map((each) => ({ slug: each.slug, title: connectionTitle(each) }));
}

/** How many keys an app has saved, over every connection of it. */
export function savedKeys(app: App): number {
  return [app, ...app.ways].reduce(
    (count, each) =>
      count + each.keys.filter((key) => isKeyed(each) && key.isSaved).length,
    0,
  );
}

/** What Remove or Disconnect deletes with an app, from what is saved here, and what adding or connecting it again takes. */
export function removalLine(
  app: App,
  name: string,
  verb: "add" | "connect" = "add",
): string {
  const connections = [app, ...app.ways];
  const hasSignIn = connections.some(
    (each) =>
      each.status === "connected" &&
      (each.type === "web" ||
        (each.type !== "cli" && each.authKind === "oauth")),
  );
  return removalWords({ hasSignIn, keys: savedKeys(app), name, verb });
}

/** The line under a question about removing something with `keys` keys and perhaps a sign-in saved. `name` is the app, left out for one connection of several. */
export function removalWords({
  hasSignIn,
  keys,
  name,
  verb = "add",
}: {
  hasSignIn: boolean;
  keys: number;
  name?: string;
  verb?: "add" | "connect";
}): string {
  const key = keys > 1 ? "keys" : "key";
  const again = name === undefined ? "connect again" : `${verb} ${name} again`;
  const anyTime = `You can ${verb} ${name ?? "it"} again any time.`;
  if (keys === 0) {
    return hasSignIn
      ? `The saved sign-in will be deleted. ${anyTime}`
      : anyTime;
  }
  return hasSignIn
    ? `The saved sign-in and ${key} will be deleted. You’ll need the ${key} to ${again}.`
    : `The saved ${key} will be deleted. You’ll need ${keys > 1 ? "them" : "it"} to ${again}.`;
}

/** What a connection's key is called, as a title ("Personal access token") or in the middle of a sentence. */
export function keyTitle(
  of: App | Pick<App["offers"][number], "keyName">,
  { isInSentence = false } = {},
): string {
  const keyName =
    "keyName" in of
      ? of.keyName
      : "type" in of && of.type !== "web" && of.type !== "cli"
        ? of.keys.length > 1
          ? "keys"
          : of.keyHelp?.keyName
        : undefined;
  if (isInSentence) {
    return keyName ?? "key";
  }
  return keyName === undefined || keyName === "key"
    ? "API key"
    : keyName === "keys"
      ? "API keys"
      : `${keyName.charAt(0).toUpperCase()}${keyName.slice(1)}`;
}

/** What an app's own sign-in, worked without its site, is titled. */
export const DIRECT_CONNECTION = "Direct connection";

/** What one of an app's connections is titled where it has several. */
export function connectionTitle(connection: App): string {
  return connection.type === "web"
    ? "Website"
    : connection.type === "cli"
      ? "Command line"
      : isKeyed(connection)
        ? keyTitle(connection)
        : DIRECT_CONNECTION;
}

/** A word with its article: "a token", "an API key". */
export function withArticle(word: string): string {
  return `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
}
