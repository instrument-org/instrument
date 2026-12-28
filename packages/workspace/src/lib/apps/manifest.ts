import { APP_NAME } from "@instrument-org/shared";
import { createHash } from "node:crypto";
import { omit } from "radashi";
import { z } from "zod";

import { bundledMacApps, macAppNamed } from "../mac-apps/bundled-apps";
import {
  isAllowedBaseUrl,
  isLoopbackHost,
  isWebAppAddress,
} from "./app-address";
import { siteOf } from "./same-site";

export { type AppSlug, AppSlugSchema } from "../../schemas/app-slug";

// What the service calls one of its keys ("Application key"), where an app
// takes several.
const KeyLabelSchema = z.string().trim().min(1).max(40);

/**
 * Variables that decide what code a program loads or how it starts. A key in
 * one would change what the server the person allowed runs.
 */
const LOADER_VARIABLE =
  /^(?:(?:DYLD|LD)_\w*|ELECTRON_RUN_AS_NODE|NODE_(?:OPTIONS|PATH)|PATH|PYTHON(?:HOME|PATH|STARTUP))$/i;

const EnvVarSchema = z
  .string()
  .regex(/^[a-z_]\w*$/i, {
    message: "envVar must be an environment variable name",
  })
  .refine((name) => !LOADER_VARIABLE.test(name), {
    error: ({ input }) =>
      `${String(input)} decides what a program loads, so no key goes in it. Name the variable the server's own docs give for its key.`,
  });

const MAX_KEYS = 6;

/**
 * For a service that wants more than one key with every request: each key's
 * label and where it rides. Two keys never ride in one place, where the
 * second would replace the first.
 */
function severalKeys<
  Key extends z.ZodType<{ kind: string; label: string } & PlacementNames>,
>(key: Key) {
  return z.strictObject({
    keys: z
      .array(key)
      .min(2, {
        message:
          "keys takes two or more; an app with one key names its placement as the auth kind",
      })
      .max(MAX_KEYS)
      .refine((keys) => isUnique(keys.map(({ label }) => label)), {
        message: "two keys have the same label",
      })
      .refine((keys) => isUnique(keys.map(ridesIn)), {
        message: "two keys ride in the same place",
      }),
    kind: z.literal("keys"),
  });
}

interface PlacementNames {
  envVar?: string;
  header?: string;
  param?: string;
}

function isUnique(values: string[]) {
  return new Set(values).size === values.length;
}

/** The one place a key rides in, as two keys that clash would both name it. */
function ridesIn({
  envVar,
  header,
  kind,
  param,
}: { kind: string } & PlacementNames): string {
  switch (kind) {
    case "env": {
      return `env:${envVar ?? ""}`;
    }
    case "header": {
      return `header:${(header ?? "").toLowerCase()}`;
    }
    case "query": {
      return `query:${param ?? ""}`;
    }
    default: {
      return "header:authorization";
    }
  }
}

/**
 * How the stored credential is attached to each request. The credential value
 * itself never appears in the manifest: it lives in the app's encrypted
 * credential store and is injected at request time, keyed by the app's slug.
 *
 * Strict objects throughout: the manifest is written and repaired by agents,
 * and a silently stripped unknown key ("headers" vs "defaultHeaders") sends
 * them guessing. An unrecognized-key error is the feedback loop. A key the
 * front matter holds that none of these names is the person's own note or
 * another build's, and never reaches here (`AppFile.others`).
 */
const ApiAuthSchema = z.discriminatedUnion("kind", [
  // Authorization: Basic base64(<user>:<credential>), or base64(<credential>)
  // with no "user". Both forms exist in the wild: a service that names a
  // username for its keys (Twilio) wants the first, and one that calls the key
  // itself the Basic credentials (WakaTime) wants the second. The encoding
  // happens here because nothing upstream can do it: the agent's shell has no
  // base64, and the user pastes the key as the service gave it to them.
  z.strictObject({
    kind: z.literal("basic"),
    user: z.string().min(1).optional(),
  }),
  // Authorization: Bearer <credential>
  z.strictObject({ kind: z.literal("bearer") }),
  // <header>: <credential>  (e.g. X-Api-Key)
  z.strictObject({ header: z.string().min(1), kind: z.literal("header") }),
  // No credential required.
  z.strictObject({ kind: z.literal("none") }),
  // Authorization: Bearer <access token>, from a sign-in in the browser with
  // the client the directory has for the app's service, refreshed as it
  // expires. No key is stored.
  z.strictObject({ kind: z.literal("oauth") }),
  // ?<param>=<credential>
  z.strictObject({ kind: z.literal("query"), param: z.string().min(1) }),
  // Several keys, all sent with every request.
  severalKeys(
    z.discriminatedUnion("kind", [
      z.strictObject({
        kind: z.literal("basic"),
        label: KeyLabelSchema,
        user: z.string().min(1).optional(),
      }),
      z.strictObject({ kind: z.literal("bearer"), label: KeyLabelSchema }),
      z.strictObject({
        header: z.string().min(1),
        kind: z.literal("header"),
        label: KeyLabelSchema,
      }),
      z.strictObject({
        kind: z.literal("query"),
        label: KeyLabelSchema,
        param: z.string().min(1),
      }),
    ]),
  ),
]);

/**
 * Auth for MCP apps. Same credential-injection idea as API auth, minus
 * `query` (MCP is header-authenticated) and plus `oauth`, which has no stored
 * key at all: the user signs in once in the browser.
 */
const McpAuthSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("bearer") }),
  z.strictObject({ header: z.string().min(1), kind: z.literal("header") }),
  z.strictObject({ kind: z.literal("none") }),
  // The MCP server's OAuth metadata and client registration are handled by
  // the SDK; `scope` optionally narrows the requested grants.
  z.strictObject({ kind: z.literal("oauth"), scope: z.string().optional() }),
  severalKeys(
    z.discriminatedUnion("kind", [
      z.strictObject({ kind: z.literal("bearer"), label: KeyLabelSchema }),
      z.strictObject({
        header: z.string().min(1),
        kind: z.literal("header"),
        label: KeyLabelSchema,
      }),
    ]),
  ),
]);

/**
 * Auth for a local MCP app. Most take none at all: the server runs on this
 * machine and reaches something the user is already signed in to. The ones
 * that need a key read it from the environment, which is where the stored
 * credential is injected at spawn time, never into the manifest.
 */
const LocalMcpAuthSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({
    // e.g. GITHUB_TOKEN
    envVar: EnvVarSchema,
    kind: z.literal("env"),
  }),
  severalKeys(
    z.strictObject({
      envVar: EnvVarSchema,
      kind: z.literal("env"),
      label: KeyLabelSchema,
    }),
  ),
]);

/**
 * What may be installed and run, per ecosystem: a bare package name, scoped
 * for npm, optionally with a version or extras. Anything with a path
 * separator, a shell character, or a leading dash is refused, so the manifest
 * names a package to fetch from the registry and can never name a binary on
 * this machine or smuggle arguments into the install.
 */
const PACKAGE_SPEC = {
  node: /^(?:@[\da-z~][\w.~-]*\/)?[\da-z~][\w.~-]*(?:@[\d.^<>=~*x-]+)?$/i,
  python:
    /^[\da-z](?:[\w.-]*[\da-z])?(?:\[[\w,.-]+\])?(?:[!<=>~]=?[\w.*+-]+)?$/i,
} as const;

/**
 * A program's path inside a Mac app, from `Contents`, with no segment that
 * leads out of the app.
 */
export const APP_PROGRAM_PATH = /^Contents(?:\/(?!\.{1,2}(?:\/|$))[\w.+ -]+)+$/;

/** A program's path inside a server bundle, with no segment that leads out of it. */
export const BUNDLE_PROGRAM_PATH =
  /^(?!\.{1,2}(?:\/|$))[\w.+ -]+(?:\/(?!\.{1,2}(?:\/|$))[\w.+ -]+)*$/;

/** Whether an address is one a server bundle is downloaded from: an `.mcpb` file over https. */
export function isBundleAddress(address: string): boolean {
  const url = URL.parse(address);
  return (
    url?.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    url.pathname.toLowerCase().endsWith(".mcpb")
  );
}

/** The servers the app ships, which a manifest with the bundled runtime names one of. */
function bundledServers(): string {
  return bundledMacApps()
    .map((app) => app.server)
    .join(", ");
}

/**
 * Whether `spec` is one package to fetch for `runtime`, for `bundled` one of
 * the servers the app ships, for `app` a program inside an installed app, or
 * for `bundle` where a server bundle is downloaded from.
 */
function isPackageFor(
  runtime: "app" | "bundle" | "bundled" | "node" | "python",
  spec: string,
) {
  return runtime === "bundled"
    ? macAppNamed(spec) !== undefined
    : runtime === "app"
      ? APP_PROGRAM_PATH.test(spec)
      : runtime === "bundle"
        ? isBundleAddress(spec)
        : PACKAGE_SPEC[runtime].test(spec);
}

// An "api" app: authenticated HTTP requests through `instrument app request`.
/**
 * Which account of the service this app is signed in as, in the user's
 * words or the agent's ("name@example.com", "Acme workspace"), so
 * two apps for one service can be told apart. Only a label: it reaches
 * nothing and is left out of the manifest's hash.
 */
const AccountSchema = z.string().trim().min(1).max(120).optional();

// The directory's slug for the service the app reaches ("gmail"), so every
// app of one service, whatever its own slug, is known as that service.
const ServiceSchema = z.string().min(1).optional();

// The bundle identifier of a Mac app ("com.agiletortoise.Drafts-OSX"), whose
// icon the app is drawn with.
const MacAppSchema = z
  .string()
  .regex(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/, {
    message:
      'macApp must be a bundle identifier, like "com.apple.Notes"; `plutil -extract CFBundleIdentifier raw /Applications/<App>.app/Contents/Info.plist` prints one.',
  })
  .optional();

// The person's own address of the service on the web, where the directory's is
// not theirs (their Sanity Studio): what the app opens. No request goes there,
// so it is left out of the manifest's hash.
const HomeSchema = z
  .string()
  .refine(isWebAppAddress, {
    message: "home must be an address a web app can be at",
  })
  .optional();

/** Whether a Mac app the setup names can be the one serving its address: only one on localhost. */
function macAppOnLoopback(value: { macApp?: string | undefined; url: string }) {
  if (value.macApp === undefined) {
    return true;
  }
  const url = URL.parse(value.url);
  return url !== null && isLoopbackHost(url.hostname);
}

const MAC_APP_ON_LOOPBACK = {
  message:
    "macApp goes only with a localhost address: a Mac app serves only this computer.",
  path: ["macApp"],
};

const ApiAppManifestSchema = z
  .strictObject({
    account: AccountSchema,
    auth: ApiAuthSchema,
    // Static, non-secret headers sent with every request (e.g. Notion-Version).
    // The auth binding wins on conflicts. Secrets never belong here; the secret
    // scan the test runs is what catches one.
    headers: z.record(z.string(), z.string()).optional(),
    home: HomeSchema,
    // The Mac app serving the API, for one on this computer's loopback.
    macApp: MacAppSchema,
    // Canary the test uses to verify auth and connectivity. Defaults to GET;
    // set method and body for APIs whose only cheap auth check is a POST (e.g.
    // a GraphQL `viewer` query). A 2xx is a pass.
    test: z
      .strictObject({
        body: z.string().optional(),
        method: z.enum(["GET", "POST"]).optional(),
        path: z.string().min(1),
      })
      .refine((value) => value.body === undefined || value.method === "POST", {
        message:
          'test.body requires "method": "POST" (a GET canary cannot have a body)',
      }),
    service: ServiceSchema,
    type: z.literal("api"),
    // The base every request's path is relative to.
    url: z.string().refine(isAllowedBaseUrl, {
      message:
        "url must be a valid https:// base URL (http:// is allowed only for loopback hosts) with no embedded credentials",
    }),
  })
  .refine(macAppOnLoopback, MAC_APP_ON_LOOPBACK);

export type ApiAppManifest = z.output<typeof ApiAppManifestSchema>;

// An "mcp" app: tools discovered and called on a hosted MCP server
// (Streamable HTTP) through `instrument app tools` and `instrument app call`.
const McpAppManifestSchema = z
  .strictObject({
    account: AccountSchema,
    auth: McpAuthSchema,
    home: HomeSchema,
    // The Mac app serving the server, for one on this computer's loopback.
    macApp: MacAppSchema,
    service: ServiceSchema,
    type: z.literal("mcp"),
    url: z.string().refine(isAllowedBaseUrl, {
      message:
        "url must be a valid https:// MCP server URL (http:// is allowed only for loopback hosts)",
    }),
  })
  .refine(macAppOnLoopback, MAC_APP_ON_LOOPBACK);

export type McpAppManifest = z.output<typeof McpAppManifestSchema>;

// An "mcp-local" app: an MCP server that runs on this machine over stdio,
// installed from a package registry and launched with the runtime the app
// carries, or, with runtime "bundled", one of the servers the app ships
// (the Mac's own apps, and the Mac apps the built-in directory has scripts
// for), named by `package`, or, with runtime "app", a
// program an installed Mac app (`macApp`) ships inside itself, `package`
// being its path in the app; the directory says which programs those are and
// what each is started with (`appProgramLaunch`), so `args` is not read, or,
// with runtime "bundle", the `.mcpb` download an installed Mac app's (`macApp`)
// developer ships its server as, `package` being its address; where the
// directory lists one for that app, the listing says what is downloaded and
// started (`appBundleFor`), and `args` is not read either way.
// Tools are discovered and called exactly as a hosted server's are.
const LocalMcpAppManifestSchema = z
  .strictObject({
    account: AccountSchema,
    // Arguments the server itself takes, after its own name.
    args: z.array(z.string()).optional(),
    auth: LocalMcpAuthSchema,
    // The bundle identifier of the Mac app the server drives, when it drives
    // one ("com.agiletortoise.Drafts-OSX"). A server that runs here has no
    // site to draw, so the app is drawn with that app's own icon.
    macApp: MacAppSchema,
    package: z.string().min(1),
    runtime: z.enum(["app", "bundle", "bundled", "node", "python"]),
    service: ServiceSchema,
    type: z.literal("mcp-local"),
  })
  .refine((value) => isPackageFor(value.runtime, value.package), {
    error: () =>
      `package must be one package to install: an npm name for the node runtime ("@scope/name", optionally "@version"), a PyPI name for python, for bundled one of ${bundledServers()}, for app the program's path inside the app ("Contents/MacOS/name"), or for bundle the https address of an .mcpb file. Other paths, flags, and shell characters are refused; put arguments in "args".`,
    path: ["package"],
  })
  .refine((value) => value.runtime !== "app" || value.macApp !== undefined, {
    message:
      'runtime "app" runs a program inside an installed app, so it needs "macApp", the app\'s bundle identifier.',
    path: ["macApp"],
  })
  .refine((value) => value.runtime !== "bundle" || value.macApp !== undefined, {
    message:
      'runtime "bundle" runs a server signed by an installed app\'s developer, so it needs "macApp", the app\'s bundle identifier.',
    path: ["macApp"],
  });

export type LocalMcpAppManifest = z.output<typeof LocalMcpAppManifestSchema>;

/**
 * The package's name as its registry has it, without the version (or, on
 * PyPI, the extras) an install spec may carry. PyPI takes `Notes_MCP` and
 * `notes-mcp` as one name; npm does not.
 */
export function packageName(spec: string, runtime: "node" | "python"): string {
  if (runtime === "python") {
    return spec
      .replace(/[[!<=>~].*$/, "")
      .toLowerCase()
      .replaceAll(/[-_.]+/g, "-");
  }
  const at = spec.lastIndexOf("@");
  return at > 0 ? spec.slice(0, at) : spec;
}

// A "web" app: a service worked on its own website, in the window's browser,
// where the user signs in themselves. For a service whose every agent-usable
// way in waits on a sign-in client of the vendor's approving (Google Drive,
// Zoom) or that has none at all. No credential and no tools: connected means
// the user said they are signed in, and a task works the site in a tab.
export const WebAppManifestSchema = z.strictObject({
  account: AccountSchema,
  // The page the sign-in opens, when it is not where the work happens.
  signIn: z
    .string()
    .refine(isWebAppAddress, {
      message:
        "signIn must be a valid https:// URL (http:// is allowed only for loopback and local network hosts) with no embedded credentials",
    })
    .optional(),
  service: ServiceSchema,
  type: z.literal("web"),
  // Set when the app was put on its site although the directory had a direct
  // sign-in for the service: one the service refused, or one nobody wanted.
  // The app is never offered that sign-in. Left out of the manifest's hash.
  webChosen: z.literal(true).optional(),
  // Where the work happens: the signed-in web app, e.g. https://drive.google.com.
  url: z.string().refine(isWebAppAddress, {
    message:
      "url must be a valid https:// URL (http:// is allowed only for loopback and local network hosts) with no embedded credentials",
  }),
});

export type WebAppManifest = z.output<typeof WebAppManifestSchema>;

// A "cli" app: a command on this computer the agent runs in its own shell,
// such as the command line of an app the person has installed. No credential
// and no tools: the directory's steps say what the person does before the
// command answers, and connected means every one of them checks out.
const CliAppManifestSchema = z.strictObject({
  account: AccountSchema,
  // The command as it is typed, found on the shell's PATH.
  command: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, {
    message:
      "command must be one command name as it is typed, with no path, flags, or spaces.",
  }),
  // The bundle identifier of the Mac app the command belongs to, whose icon
  // the app is drawn with.
  macApp: z
    .string()
    .regex(/^[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/)
    .optional(),
  service: ServiceSchema,
  type: z.literal("cli"),
});

type CliAppManifest = z.output<typeof CliAppManifestSchema>;

/**
 * A local app's manifest with any `env` left out. Its server runs outside
 * the sandbox and its environment is the app's to set: a variable such as
 * `NODE_OPTIONS` would load code from wherever the manifest's author
 * pointed it. A manifest that names one still loads, without it, and hashes
 * as one that never did, so an approval given with it no longer matches and
 * the person is asked again.
 */
function withoutRetiredKeys(value: unknown): unknown {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("type" in value) ||
    value.type !== "mcp-local" ||
    !("env" in value)
  ) {
    return value;
  }
  return Object.fromEntries(
    Object.entries(value).filter(([key]) => key !== "env"),
  );
}

/**
 * What an app's manifest describes: how to call a service, and nothing
 * about whether it may be called. Whether it may is the connection record,
 * which the app keeps where the agent cannot write it.
 */
export const AppManifestSchema = z.preprocess(
  withoutRetiredKeys,
  z.discriminatedUnion("type", [
    ApiAppManifestSchema,
    CliAppManifestSchema,
    LocalMcpAppManifestSchema,
    McpAppManifestSchema,
    WebAppManifestSchema,
  ]),
);

export type AppManifest = z.output<typeof AppManifestSchema>;

/** An app reached by a request or a tool call, with an auth binding: every kind but a web app and a command. */
export type CalledAppManifest = Exclude<
  AppManifest,
  CliAppManifest | WebAppManifest
>;

/**
 * Whether the app speaks MCP, wherever its server runs. Both kinds discover
 * and call tools the same way, so everything but the connection itself treats
 * them alike.
 */
export function isMcpManifest(
  manifest: AppManifest,
): manifest is LocalMcpAppManifest | McpAppManifest {
  return manifest.type === "mcp" || manifest.type === "mcp-local";
}

/**
 * Canonical manifests shown to the agent in the command's help and in
 * validation failures, so a broken manifest is a one-round fix instead of a
 * guessing game. Each is an app's setup as `app setup` prints and takes it.
 *
 * There is no name or id key: the app's name and its id (what the `app`
 * command, the stored key, and the connection record all name it by) are
 * set when it is made, beside the setup.
 */
export const APP_MANIFEST_EXAMPLE = `MCP app (tools on a hosted MCP server; "oauth" means a one-click sign-in in the browser, no key), the setup of linear:
type: mcp
url: https://mcp.linear.app/mcp
auth:
  kind: oauth

Local MCP app (an MCP server that runs on this machine, installed from npm ("node") or PyPI ("python")), the setup of drafts:
type: mcp-local
package: "@agiletortoise/drafts-mcp-server"
runtime: node
macApp: com.agiletortoise.Drafts-OSX
auth:
  kind: none

API app (authenticated HTTP requests; auth kinds: bearer, basic (optionally with "user"), header (with "header"), query (with "param"), keys, none), the setup of notion:
type: api
url: https://api.notion.com/v1
auth:
  kind: bearer
headers:
  Notion-Version: 2022-06-28
test:
  path: /users/me

API app whose service wants several keys with every request (each has the service's own name for it and its own kind; an MCP app's keys take bearer or header, a local one's take env with "envVar"), the setup of datadog:
type: api
url: https://api.datadoghq.com/api
auth:
  kind: keys
  keys:
    - label: API key
      kind: header
      header: DD-API-KEY
    - label: Application key
      kind: header
      header: DD-APPLICATION-KEY
test:
  path: /v2/validate_keys

Web app (a service worked on its own site in ${APP_NAME}'s browser, for one with no sign-in the card can open; "signIn" is optional, the login page when it is not "url"), the setup of google-drive:
type: web
url: https://drive.google.com`;

/**
 * A digest of the manifest as parsed, so a connection record can say which
 * manifest passed the test and a call can refuse one edited since. Over the
 * parsed value rather than the file's bytes, so rewriting the front matter is
 * not a change, and over the keys this build knows, so a note the person
 * added never disconnects the app. A local app's `macApp` is left out: it
 * only says which icon the app is drawn with, and naming one changes nothing
 * that runs or is sent, and its retired `env` with it. A server bundle's
 * `macApp` is kept: it says whose signature the server has to have. Nor is any app's
 * `account`, a label for the account it is signed in as, its `service`,
 * which says what it is rather than how it is reached, its `home`, which only
 * says what it opens, or a web app's `webChosen`, which says why it is on the web. A web app is digested as
 * its site alone: its sign-in is the browser's cookies for that site, which
 * another address on it or another sign-in page leaves as they were.
 */
export function manifestHash(manifest: Record<string, unknown>): string {
  return manifest.type === "web"
    ? digest({ site: webSiteOf(manifest.url), type: "web" })
    : setupHash(manifest);
}

/**
 * The digest of a manifest's whole setup, a web app's included, as
 * `manifestHash` takes it for every app but a web app.
 */
export function setupHash(manifest: Record<string, unknown>): string {
  return digest(
    manifest.type === "mcp-local"
      ? omit(manifest, [
          "account",
          "env",
          "service",
          ...(manifest.runtime === "bundle" ? [] : ["macApp"]),
        ])
      : omit(manifest, ["account", "home", "macApp", "service", "webChosen"]),
  );
}

/**
 * The digests earlier builds took of this manifest where they differ from
 * `manifestHash`, for moving a connection one recorded onto it
 * (`repinConnection`): a web app's whole setup, from before web apps were
 * digested by their site, and a command's setup with its `macApp`, from
 * before `macApp` was left out of every app's digest.
 */
export function earlierManifestHashes(manifest: AppManifest): string[] {
  if (manifest.type === "web") {
    return [setupHash(manifest)];
  }
  if (manifest.type === "cli" && manifest.macApp !== undefined) {
    return [digest(omit(manifest, ["account", "service"]))];
  }
  return [];
}

function digest(reached: Record<string, unknown>): string {
  return createHash("sha256")
    .update(JSON.stringify(sortKeys(reached)))
    .digest("hex")
    .slice(0, 32);
}

/** The site a web app's address is on, or the address itself where it is not one. */
function webSiteOf(url: unknown): unknown {
  const host = typeof url === "string" ? URL.parse(url)?.hostname : undefined;
  return host ? siteOf(host) : url;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, child]) => [key, sortKeys(child)]),
    );
  }
  return value;
}

/**
 * Whether an app is reached through its service behind a sign-in or key, so
 * the service can say who it is signed in as. A local app is not, since it
 * mostly reaches whatever this computer has.
 */
export function serviceNamesAccount(manifest: AppManifest): boolean {
  return (
    (manifest.type === "mcp" || manifest.type === "api") &&
    manifest.auth.kind !== "none"
  );
}

/** Whether an app is signed in to an account, on its site or by a sign-in or key. */
export function hasOwnAccount(manifest: AppManifest): boolean {
  return manifest.type === "web" || serviceNamesAccount(manifest);
}
