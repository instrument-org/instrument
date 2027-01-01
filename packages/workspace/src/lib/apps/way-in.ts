import {
  type AppCatalogEntry,
  type AppBundle,
  type AppProgram,
  catalogEntryCli,
  catalogEntryAppBundle,
  catalogEntryComputerSettings,
  catalogEntryAppProgram,
  catalogEntryExtension,
  catalogEntryLocalServer,
  catalogEntryAppServer,
  catalogEntryMacApp,
  catalogEntryMcpEndpoint,
  catalogEntryScriptedApp,
  catalogEntrySignedInApi,
  isDesktopAppOnly,
} from "./catalog";
import { type CalledAppManifest } from "./manifest";

/** How a service is reached: one decision, shared by the index and the detail. */
export type CatalogWayIn =
  | { auth: string; endpoint: string; kind: "api"; test?: string }
  | { command: string; kind: "cli" }
  | { auth?: string; endpoint: string; kind: "mcp" }
  | { bundleId: string; kind: "mac-app"; name: string }
  | { desktopApp: boolean; kind: "extension"; storeId: string }
  | { kind: "web"; signIn?: string; url: string }
  | {
      args: string[];
      /** The variable the server reads its key from, where it takes one. */
      envVar?: string;
      kind: "local";
      macApp?: string;
      package: string;
      runtime: "node" | "python";
    }
  | { bundleId: string; envVar?: string; kind: "app-bundle"; url: string }
  | { bundleId: string; envVar?: string; kind: "app-program"; program: string }
  | { bundleId: string; kind: "app-scripts"; name: string }
  | { bundleId: string; kind: "computer-settings"; name: string };

/**
 * Where a keyed surface's key rides, as the --auth the command takes, or
 * undefined when the surface has no key to ride at all.
 *
 * The directory's own words ("api_key", "pat") say only that a key exists, and
 * a bearer header is what most of them mean, so those keep the default. An
 * entry that names the placement outright carries it through instead, which is
 * the difference between a set-up line that connects and one that spends the
 * conversation on 401s.
 */
export function catalogKeyPlacement(
  auth: string | undefined,
): string | undefined {
  if (auth === undefined) {
    return undefined;
  }
  if (["api_key", "pat", "token"].includes(auth)) {
    return "bearer";
  }
  try {
    return parseAuth(auth, "api").kind === "none" ? undefined : auth;
  } catch {
    return undefined;
  }
}

/**
 * How a service is reached, decided once so the index and the detail cannot
 * disagree about it: a hosted server, an API Instrument's own client signs
 * in to, a server that runs here, the server an app on this computer ships
 * (inside itself or as a download) or serves, the scripts the directory has
 * for a Mac app, the settings of this computer, then an API a key opens. A
 * service with
 * none of those (every way in wants a sign-in client of the user's own,
 * which the card cannot make) is set up as a web app at its home, rather than
 * handed a set-up line of placeholders that no --auth the command takes can
 * fill. A service added as a Chrome extension is reached only through it,
 * by the person, and nothing is set up for it; nor for one worked through
 * a command on this computer, which the agent runs as it is.
 */
export function catalogWayIn(entry: AppCatalogEntry): CatalogWayIn {
  const extension = catalogEntryExtension(entry);
  if (extension) {
    return { kind: "extension", ...extension };
  }
  const mcp = catalogEntryMcpEndpoint(entry);
  const mcpSurface = entry.interfaces.find(
    (candidate) => candidate.endpoint === mcp,
  );
  // A server that wants no sign-in, or a key rather than one, says so,
  // since an MCP app defaults to a sign-in card.
  const placement =
    mcpSurface?.auth === "none"
      ? "none"
      : catalogKeyPlacement(mcpSurface?.auth);
  const isKey =
    placement === "bearer" || placement?.startsWith("header:") === true;
  if (mcp && !isKey) {
    return placement === "none"
      ? { auth: placement, endpoint: mcp, kind: "mcp" }
      : { endpoint: mcp, kind: "mcp" };
  }
  // A server that wants a key is a way in only when the directory knows
  // where the user makes one; otherwise the next way in is tried.
  if (mcp && placement !== undefined && mcpSurface?.keyPage !== undefined) {
    return { auth: placement, endpoint: mcp, kind: "mcp" };
  }
  // An API a sign-in with Instrument's own client opens comes next: like a
  // hosted server's sign-in, the user gives nothing but the go-ahead.
  const signedInApi = catalogEntrySignedInApi(entry);
  if (signedInApi) {
    return {
      auth: "oauth",
      endpoint: signedInApi,
      kind: "api",
      test: entry.apiGuide?.test,
    };
  }
  const local = catalogEntryLocalServer(entry);
  if (local) {
    return { kind: "local", ...local };
  }
  // The app on this computer, by the server it ships inside itself or
  // serves while it runs, unless the entry keeps it to its other ways.
  const onThisComputer = catalogEntryAppServer(entry);
  if (onThisComputer !== undefined && onThisComputer.otherWay !== true) {
    const inApp = catalogEntryAppProgram(entry);
    if (onThisComputer.program !== undefined && inApp) {
      return appProgramWayIn(inApp);
    }
    const bundle = catalogEntryAppBundle(entry);
    if (onThisComputer.bundle !== undefined && bundle) {
      return appBundleWayIn(bundle);
    }
    if (onThisComputer.endpoint !== undefined) {
      return {
        auth: catalogKeyPlacement(onThisComputer.auth) ?? "none",
        endpoint: onThisComputer.endpoint,
        kind: "mcp",
      };
    }
  }
  // The app on this computer again, by the scripts the directory has for it.
  const scripted = catalogEntryScriptedApp(entry);
  if (scripted) {
    return {
      bundleId: scripted.bundleId,
      kind: "app-scripts",
      name: scripted.name,
    };
  }
  const settings = catalogEntryComputerSettings(entry);
  if (settings) {
    return {
      bundleId: settings.bundleId,
      kind: "computer-settings",
      name: settings.name,
    };
  }
  for (const surface of entry.interfaces) {
    if (
      surface.format === "mcp" ||
      surface.endpoint === undefined ||
      surface.keyPage === undefined
    ) {
      continue;
    }
    const auth = catalogKeyPlacement(surface.auth);
    if (auth !== undefined) {
      return {
        auth,
        endpoint: surface.endpoint,
        kind: "api",
        test: entry.apiGuide?.test,
      };
    }
  }
  const macApp = catalogEntryMacApp(entry);
  if (macApp) {
    return { bundleId: macApp.bundleId, kind: "mac-app", name: macApp.name };
  }
  // A command on this computer is set up nowhere: the agent runs it.
  const cli = catalogEntryCli(entry);
  if (cli) {
    return { kind: "cli", ...cli };
  }
  return {
    kind: "web",
    url: entry.home ?? `https://${entry.domain}`,
    ...(entry.signIn ? { signIn: entry.signIn } : {}),
  };
}

/**
 * Whether a second account of the service can be added on the web: its
 * vendor's browser session signs in several at once, with a page for
 * adding one (`addAccount`) and an address for each (`accountHome`). Every
 * web app of a workspace shares one browser session, so a second web
 * account of any other site opens as the first.
 */
export function addsAccountOnWeb(
  entry: Pick<AppCatalogEntry, "accountHome" | "addAccount">,
): boolean {
  return entry.addAccount !== undefined && entry.accountHome !== undefined;
}

/**
 * Whether the service has accounts: it is worked on its site, or a sign-in
 * or a key opens it. An app on this computer, and a server that takes no
 * sign-in, has none.
 */
export function hasAccounts(entry: AppCatalogEntry): boolean {
  if (isDesktopAppOnly(entry)) {
    return false;
  }
  const way = catalogWayIn(entry);
  switch (way.kind) {
    case "api":
    case "web": {
      return true;
    }
    case "local": {
      return way.envVar !== undefined;
    }
    case "mcp": {
      return way.auth !== "none";
    }
    case "app-bundle":
    case "app-program":
    case "app-scripts":
    case "cli":
    case "computer-settings":
    case "extension":
    case "mac-app": {
      return false;
    }
  }
}

/**
 * Whether the service offers to connect another account beside one already
 * here: each sign-in or key is an account of its own, and one set up on the
 * web is only where `addsAccountOnWeb` says. A second app of a service with
 * no accounts would be a copy of the first.
 */
export function offersAnotherAccount(entry: AppCatalogEntry): boolean {
  return (
    hasAccounts(entry) &&
    (catalogWayIn(entry).kind !== "web" || addsAccountOnWeb(entry))
  );
}

/** The server an app ships inside itself as a way in, with the variable its key goes in. */
export function appProgramWayIn({
  bundleId,
  envVar,
  program,
}: AppProgram): Extract<CatalogWayIn, { kind: "app-program" }> {
  return {
    bundleId,
    ...(envVar !== undefined && { envVar }),
    kind: "app-program",
    program,
  };
}

/** The server an app's developer ships as a download as a way in, with the variable its key goes in. */
export function appBundleWayIn({
  bundleId,
  envVar,
  url,
}: AppBundle): Extract<CatalogWayIn, { kind: "app-bundle" }> {
  return {
    bundleId,
    ...(envVar !== undefined && { envVar }),
    kind: "app-bundle",
    url,
  };
}

/**
 * The way in a key opens, for a service the directory reaches by a sign-in
 * and lists a key for as well: a key the account holder makes on the
 * service's own page (`keyPage`), for a server, or for an API whose guide
 * the directory has. It is offered beside the sign-in, for someone whose
 * sign-in will not do, such as an organization that blocks the app.
 * Undefined for a service reached any other way first, or with no such key.
 * `keyName` is what the service calls the key.
 */
export function catalogKeyWayIn(
  entry: AppCatalogEntry,
):
  | undefined
  | { keyName: string; way: Extract<CatalogWayIn, { kind: "api" | "mcp" }> } {
  if (catalogSignInKind(catalogWayIn(entry)) !== "sign-in") {
    return undefined;
  }
  for (const surface of entry.interfaces) {
    const { endpoint, keyPage } = surface;
    const auth = catalogKeyPlacement(surface.auth);
    if (endpoint === undefined || keyPage === undefined || auth === undefined) {
      continue;
    }
    const keyName =
      surface.keyName ?? (surface.auth === "api_key" ? "API key" : "key");
    if (surface.format === "mcp") {
      if (auth === "bearer" || auth.startsWith("header:")) {
        return { keyName, way: { auth, endpoint, kind: "mcp" } };
      }
    } else if (entry.apiGuide?.test !== undefined) {
      return {
        keyName,
        way: { auth, endpoint, kind: "api", test: entry.apiGuide.test },
      };
    }
  }
  return undefined;
}

/**
 * How a service set up from this way in is signed in to, when it is: on its
 * own site in the window's browser (`web`), or through the service's sign-in
 * page (`sign-in`). Undefined for a way in that takes a key, the go-ahead to
 * run, or nothing.
 */
export function catalogSignInKind(
  way: CatalogWayIn,
): "sign-in" | "web" | undefined {
  if (way.kind === "web") {
    return "web";
  }
  if (way.kind === "mcp") {
    return way.auth === undefined || way.auth === "oauth"
      ? "sign-in"
      : undefined;
  }
  return way.kind === "api" && way.auth === "oauth" ? "sign-in" : undefined;
}

/**
 * The --auth an app takes, as its manifest's auth binding: what each kind
 * of app accepts, with the default it falls back to and the words that say
 * what went wrong.
 */
export function parseAuth(
  raw: string | undefined,
  type: "api" | "mcp" | "mcp-local",
): CalledAppManifest["auth"] {
  const value =
    raw?.trim() ||
    (type === "mcp" ? "oauth" : type === "mcp-local" ? "none" : "bearer");
  if (type === "mcp-local") {
    if (value === "none") {
      return { kind: "none" };
    }
    const env = /^env:(.+)$/.exec(value);
    if (env?.[1]) {
      return { envVar: env[1].trim(), kind: "env" };
    }
    throw new Error(
      `a local server takes none, or env:<VAR> when it reads a key from its environment (got "${value}").`,
    );
  }
  if (value === "oauth") {
    return { kind: "oauth" };
  }
  if (value === "bearer" || value === "none") {
    return { kind: value };
  }
  const basic = /^basic(?::(.+))?$/.exec(value);
  if (basic) {
    if (type === "mcp") {
      throw new Error(
        "basic is for API apps. An MCP app takes oauth, bearer, header:<Name>, or none.",
      );
    }
    const user = basic[1]?.trim();
    return user ? { kind: "basic", user } : { kind: "basic" };
  }
  const header = /^header:(.+)$/.exec(value);
  if (header?.[1]) {
    return { header: header[1].trim(), kind: "header" };
  }
  const query = /^query:(.+)$/.exec(value);
  if (query?.[1]) {
    if (type === "mcp") {
      throw new Error("an MCP app cannot take its key in the query string.");
    }
    return { kind: "query", param: query[1].trim() };
  }
  throw new Error(
    `--auth takes ${
      type === "mcp"
        ? "oauth, bearer, header:<Name>, or none"
        : "oauth (only where the directory's set-up line says so), bearer, basic, basic:<user>, header:<Name>, query:<param>, or none"
    } (got "${value}").`,
  );
}

/**
 * The --auth values an app is made with. One is its only key's placement, or
 * how it is signed in to; several are one labeled placement each
 * ("API key=header:DD-API-KEY").
 */
export function parseAuths(raw: string[], type: "api" | "mcp" | "mcp-local") {
  const labeled = raw.map((value) => /^\s*([^=:]+?)\s*=(.+)$/.exec(value));
  if (raw.length < 2 && labeled.every((match) => match === null)) {
    return parseAuth(raw[0], type);
  }
  if (raw.length < 2) {
    throw new Error(
      `--auth takes a label only where the service wants several keys, one --auth for each (got "${raw.join('", "')}").`,
    );
  }
  const keys = labeled.map((match) => {
    const [, label, placement] = match ?? [];
    if (label === undefined || placement === undefined) {
      throw new Error(
        `each of several --auth values is '<Label>=<placement>', the label being the service's name for that key, as --auth 'API key=header:X-Api-Key' (got "${raw.join('", "')}").`,
      );
    }
    const auth = parseAuth(placement, type);
    if (auth.kind === "none" || auth.kind === "oauth" || auth.kind === "keys") {
      throw new Error(
        `"${label}" needs where its key rides, and "${placement.trim()}" is not a place a key rides.`,
      );
    }
    return { ...auth, label };
  });
  return { keys, kind: "keys" as const };
}
