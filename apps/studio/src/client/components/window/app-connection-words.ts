import { type RPCOutput } from "@/client/rpc/client";

type App = RPCOutput["apps"]["list"]["apps"][number];

/** Whether an app has several connections to show, or one its page can add. */
export function hasSeveral(app: Pick<App, "offers" | "ways">): boolean {
  return app.ways.length > 0 || app.offers.length > 0;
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

/**
 * What Remove takes with an app, from what is saved here: "its sign-in",
 * "its key" or both. Undefined where nothing is.
 */
export function savedWithApp(app: App): string | undefined {
  const connections = [app, ...app.ways];
  const keys = connections.reduce(
    (count, each) =>
      count + each.keys.filter((key) => isKeyed(each) && key.isSaved).length,
    0,
  );
  const hasSignIn = connections.some(
    (each) =>
      each.status === "connected" &&
      (each.type === "web" ||
        (each.type !== "cli" && each.authKind === "oauth")),
  );
  const saved = [
    ...(hasSignIn ? ["sign-in"] : []),
    ...(keys > 0 ? [keys > 1 ? "keys" : "key"] : []),
  ];
  return saved.length === 0 ? undefined : `its ${saved.join(" and ")}`;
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

/** What one of an app's connections is titled where it has several. */
export function connectionTitle(connection: App): string {
  return connection.type === "web"
    ? "Website"
    : connection.type === "cli"
      ? "Command line"
      : isKeyed(connection)
        ? keyTitle(connection)
        : "Direct connection";
}

/** A word with its article: "a token", "an API key". */
export function withArticle(word: string): string {
  return `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
}
