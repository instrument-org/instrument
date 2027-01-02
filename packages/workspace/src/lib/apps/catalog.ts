import {
  APP_CATEGORY_IDS,
  APP_FAMILY_IDS,
  searchDirectory,
} from "@instrument-org/shared/app-directory";
import { createHash } from "node:crypto";
import { isEqual, omit } from "radashi";
import { z } from "zod";

import { publisher } from "../../rpc/publisher";
import { APP_SCRIPTS_FORMAT, AppScriptsSchema } from "../mac-apps/app-scripts";
import { COMPUTER_SETTINGS_FORMAT } from "../computer-settings/apps";
import { splitWay } from "./app-ways";
import { AppConnectionStatusSchema } from "./connection-status";
import { isLoopbackHost } from "./app-address";
import { APP_PROGRAM_PATH, isBundleAddress, packageName } from "./manifest";

import catalogSeed from "@instrument-org/directory/catalog-seed.json";

/** The variable an interface's `auth` of `env:<VAR>` names. */
function authVariable(auth: string | undefined): string | undefined {
  return /^env:([a-z_]\w*)$/i.exec(auth ?? "")?.[1];
}

/** One way the directory knows of reaching a service, by its `format`. */
const CatalogInterfaceSchema = z.object({
  /**
   * The arguments a server on this machine is started with: a program
   * inside an installed app (`format: "mcp-app"` with a `program`), or a
   * package (`format: "mcp-local"`).
   */
  args: z.array(z.string()).optional(),
  /**
   * How the interface is signed in to, or where its key rides. For a server
   * that runs on this machine (`format: "mcp-local"`, or `"mcp-app"` with a
   * `program`), `env:<VAR>` where it reads a key from that variable of its
   * environment: the app is set up to take the key on its card, under what
   * `keyName` calls it.
   */
  auth: z.string().optional(),
  /**
   * For the Mac's own app (`format: "mac-app"`), which app; for a program
   * inside an installed app (`format: "mcp-app"`), the app it is in; for a
   * package that runs on this machine (`format: "mcp-local"`), the Mac app
   * it drives, when it drives one; for a Mac app's scripts (`format:
   * "app-scripts"`), the app they drive; for the settings of the computer
   * (`format: "computer-settings"`), what the bundled server for them is
   * known by.
   */
  bundleId: z.string().optional(),
  /**
   * For `auth: "oauth-client"`, the client Instrument registered with the
   * vendor, used with PKCE, so the id is no secret. Its sign-in comes
   * back through our API's relay, the only https redirect the vendor
   * accepts.
   */
  clientId: z.string().optional(),
  /**
   * For a vendor that lets a client register on the spot only with a
   * callback it has approved: Instrument gives our API's relay, at
   * `/oauth/<slug>/callback`. With `auth: "oauth-client"`, the address
   * the vendor was asked to approve and has not yet.
   */
  callback: z.literal("relay").optional(),
  /**
   * For `auth: "oauth-client"`, that the vendor reads Instrument's client
   * metadata document, which stands in for a client it issued.
   */
  clientDocument: z.literal(true).optional(),
  /**
   * Why a service Instrument has no client for takes only a client it
   * issued or approved, and where one is asked for, when there is such a
   * place.
   */
  approval: z
    .object({ askAt: z.string().optional(), why: z.string() })
    .optional(),
  /**
   * For a `clientId` whose vendor wants the client's secret at its token
   * endpoint even with PKCE, where the code is redeemed and the token
   * refreshed: `"api"` is our API's `/oauth/<slug>/token`, which adds
   * the secret it holds and passes the request on to the vendor.
   */
  tokenExchange: z.literal("api").optional(),
  /**
   * For a `clientId`, the scopes its sign-in asks for, space-separated,
   * when the server's own list offers more than the app needs.
   */
  scope: z.string().optional(),
  /**
   * For a `clientId`, what else its authorization page is opened with,
   * such as what the vendor needs before it issues a refresh token.
   */
  authorizationParams: z.record(z.string(), z.string()).optional(),
  /**
   * For a `clientId` on a plain API rather than an MCP server, which
   * publishes no sign-in metadata of its own: the vendor's authorization
   * page. Such a sign-in redeems its code at our API, so it goes with
   * `tokenExchange: "api"`.
   */
  authorizationEndpoint: z.string().optional(),
  /**
   * For a service whose way in is its Chrome extension in the window's
   * browser (`format: "extension"`), that the vendor's desktop app
   * pairs with the extension and unlocks it, over native messaging or a
   * local socket. Said only: whether the app takes this browser is
   * asked of the app once the extension runs.
   */
  desktopApp: z.literal(true).optional(),
  endpoint: z.string().optional(),
  /**
   * The service's other addresses that take the same key or sign-in, each
   * an origin: where it uploads files, say (`https://uploads.github.com`).
   */
  hosts: z.array(z.string()).optional(),
  /**
   * How the service is reached. A format a build does not know still
   * reads, so a new one ships in rows of a category older builds do not
   * know, which they drop: `extension`, a password manager added from
   * the Chrome Web Store, came with Passwords.
   */
  format: z.string(),
  /**
   * For a key or token, the page where the account holder makes one. A
   * key is offered as the way in only with it, since a key the user
   * cannot find (a bot token that takes building an app first) strands
   * them at the card.
   */
  keyPage: z.string().optional(),
  /** For the settings of the computer (`format: "computer-settings"`), the system whose settings they are. */
  platform: z.enum(["darwin", "win32"]).optional(),
  /** What the service calls its key, such as `token`, where it is not a key. */
  keyName: z.string().optional(),
  /** What to do on `keyPage`, in a sentence the key card shows. */
  keySteps: z.string().optional(),
  /**
   * For a server an installed app ships inside itself (`format:
   * "mcp-app"`), the program's path inside the app, from `Contents`. It
   * speaks MCP over stdio and runs outside the sandbox, as the app it
   * belongs to does, so it is started only from an app signed by `teamId`.
   */
  program: z.string().regex(APP_PROGRAM_PATH).optional(),
  /**
   * What the person does before this answers, in order: installing the
   * app, turning on a setting in it. The app is connected once each one
   * checks out.
   */
  steps: z.array(z.lazy(() => AppStepSchema)).optional(),
  /**
   * For a server a Mac app's developer ships as a download of its own
   * (`format: "mcp-bundle"`), the address of its `.mcpb` file. Any version's
   * file of a GitHub release will do: the newest one is what is installed
   * (`app-bundle.ts`), held to who signed the installed app (`bundleId`).
   */
  bundle: z.object({ url: z.string().refine(isBundleAddress) }).optional(),
  /** For `format: "mcp-app"`, the Apple developer team that signs the app. */
  teamId: z
    .string()
    .regex(/^[A-Z0-9]{10}$/)
    .optional(),
  /**
   * What the person may still do once this is connected, each a step with
   * a button and nothing to check: choosing what the account shares, on the
   * service's own page.
   */
  thenSteps: z.array(z.lazy(() => AppStepSchema)).optional(),
  /**
   * For a server an app on this computer has (`format: "mcp-app"`), that
   * it is offered among the entry's other ways and is never the first: it
   * takes something most accounts lack, such as a paid seat.
   */
  otherWay: z.literal(true).optional(),
  /** For the Mac's own app or a command on this computer (`cli`), what a task can and cannot do in it, said before it tries. */
  limits: z.string().optional(),
  name: z.string(),
  /** For a server that runs on this machine, what to install. */
  package: z.string().optional(),
  runtime: z.enum(["node", "python"]).optional(),
  /**
   * For a Mac app whose only way in is its scripting (`format:
   * "app-scripts"`), the scripts the Instrument team wrote for it, each one
   * tool of the app: a chat names a script and gives its values, and never
   * writes one. They run outside the sandbox, so they are read only from
   * the directory this build ships (`applyServedAppCatalog`), under the
   * entry's slug as the server's name.
   */
  scripts: AppScriptsSchema.optional(),
  /** For a Chrome extension, its id on the Chrome Web Store, which is the id the browser runs it under. */
  storeId: z
    .string()
    .regex(/^[a-p]{32}$/)
    .optional(),
});

/** Whether an address is plain http on this computer, where an app serves its own. */
function isLoopbackAddress(address: string): boolean {
  const url = URL.parse(address);
  return url?.protocol === "http:" && isLoopbackHost(url.hostname);
}

/** The platforms a step can be for, by the names the directory writes. */
const StepPlatformSchema = z.enum(["mac", "windows", "linux"]);

export type StepPlatform = z.output<typeof StepPlatformSchema>;

/**
 * What says a step is done, from a closed set this build implements: an
 * entry composes these and cannot extend them.
 */
const StepCheckSchema = z.union([
  /** The app is installed: its bundle id on macOS. */
  z.object({ app: z.string() }),
  /** The command is found on the agent shell's PATH. */
  z.object({ command: z.string() }),
  /**
   * The entry's own command, run in the agent's shell, exits 0 and its
   * output has, or lacks, the text.
   */
  z.object({
    has: z.string().optional(),
    lacks: z.string().optional(),
    run: z.string(),
  }),
  /** A path under the home folder is there and the app can read it. */
  z.object({ file: z.string() }),
  /** Something on this computer answers at the address, whatever it answers. */
  z.object({ answers: z.string().refine(isLoopbackAddress) }),
  /** The app's connection has this status. */
  z.object({ connection: AppConnectionStatusSchema }),
]);

export type StepCheck = z.output<typeof StepCheckSchema>;

/**
 * What a step's button does, from a closed set this build implements, as
 * `StepCheckSchema` is.
 */
const StepActionSchema = z.union([
  /** Opens a page. */
  z.object({ open: z.url({ protocol: /^https$/ }) }),
  /** Brings the app up, by its bundle id on macOS. */
  z.object({ openApp: z.string() }),
  /** The sign-in button. */
  z.object({ signIn: z.literal(true) }),
  /** The key field, tested on arrival. */
  z.object({ key: z.literal(true) }),
  /** The site's sign-in and its Done button. */
  z.object({ site: z.literal(true) }),
  /** The go-ahead for a server that runs here. */
  z.object({ allowRun: z.literal(true) }),
  /** Adds the folders to this computer's permission rules as allowed. */
  z.object({ allowFolders: z.array(z.string()) }),
  /** A Done button, for a step nothing can check. */
  z.object({ confirm: z.literal(true) }),
]);

type StepAction = z.output<typeof StepActionSchema>;

/**
 * One line of a step taken in another app: what to do there, a line more
 * about it, and the keys of a shortcut for it that the app's maker
 * documents, held key first.
 */
const StepLineSchema = z.object({
  detail: z.string().optional(),
  keys: z.array(z.string()).optional(),
  text: z.string(),
});

/** One thing the person does on a way. */
export type AppStep = {
  action?: StepAction;
  check?: StepCheck;
  /**
   * The step line by line, in the words of the app it opens, for the card
   * that stands beside that app's window while the person takes it. `text`
   * says the same in one sentence.
   */
  inApp?: z.output<typeof StepLineSchema>[];
  /** The words on the step's button, where the action's own would not say enough. */
  label?: string;
  /** The platforms the step is for; left out, every platform. */
  on?: StepPlatform[];
  text: string;
};

/**
 * A step as the directory writes it. Builds older than a check or action
 * read the directory too, so a step whose check or action this build does
 * not know is read as a plain `confirm` step with no check, rather than
 * costing the entry; a platform it does not know is dropped from `on`, and
 * a step left with none is for no platform this build runs on.
 */
const AppStepSchema = z
  .object({
    action: z.unknown().optional(),
    check: z.unknown().optional(),
    inApp: z.unknown().optional(),
    label: z.string().optional(),
    on: z.array(z.string()).optional(),
    text: z.string(),
  })
  .transform(({ action, check, inApp, label, on, text }): AppStep => {
    const platforms = on?.flatMap((name) => {
      const platform = StepPlatformSchema.safeParse(name);
      return platform.success ? [platform.data] : [];
    });
    const knownCheck = StepCheckSchema.optional().safeParse(check);
    const knownAction = StepActionSchema.optional().safeParse(action);
    // Lines this build can't read are left out, and the step is told by its
    // one sentence.
    const lines = z.array(StepLineSchema).optional().safeParse(inApp);
    const step = {
      text,
      ...(lines.success && lines.data && { inApp: lines.data }),
      ...(label !== undefined && { label }),
      ...(platforms && { on: platforms }),
    };
    if (!knownCheck.success || !knownAction.success) {
      return { ...step, action: { confirm: true } };
    }
    return {
      ...step,
      ...(knownAction.data && { action: knownAction.data }),
      ...(knownCheck.data && { check: knownCheck.data }),
    };
  });

/** One route to a connected app: a sign-in, a token, a command on this computer. */
const AppWaySchema = z.object({
  /** Stable: the agent and a stored choice name a way by it. */
  id: z.string(),
  label: z.string(),
  /** One sentence under the label, for one the label doesn't explain. */
  line: z.string().optional(),
  /**
   * What the connected app is. Left out only by the `agent` way, which
   * hands the setup to a chat.
   */
  reach: CatalogInterfaceSchema.optional(),
  steps: z.array(AppStepSchema),
});

export type AppWay = z.output<typeof AppWaySchema>;

/**
 * A service's API beside its other ways in, whole enough to add to an app
 * with nothing looked up. A field of the entry rather than one of its
 * `interfaces`: an interface with a `keyPage` comes before the site, so
 * listing one there would change how builds that know only interfaces set
 * the service up (`catalogWayIn`).
 */
const CatalogApiSchema = z.object({
  /**
   * What it does that the service's other ways in do not, as a phrase that
   * starts with a verb: "Attach files to tasks and duplicate tasks".
   */
  adds: z.string(),
  /** Where its key goes, in the words an interface's `auth` uses: `pat`, `token`, `header:X-Figma-Token`. */
  auth: z.string(),
  /** What a request has to get right, as `apiGuide.conventions`. */
  conventions: z.string(),
  endpoint: z.string(),
  /** The endpoints a request reaches for, as `apiGuide.endpoints`. */
  endpoints: z.string(),
  /** Headers every request needs, none of them secret. */
  headers: z.record(z.string(), z.string()).optional(),
  /** The service's other addresses that take the same key, as an interface's `hosts`. */
  hosts: z.array(z.string()).optional(),
  /** What the service calls its key: `personal access token`. */
  keyName: z.string(),
  /** The page where the account holder makes one. */
  keyPage: z.string(),
  /** What to do on `keyPage`, in a sentence or two the key card shows. */
  keySteps: z.string().optional(),
  /** The cheap request that proves a key. */
  test: z.object({
    /** Where the answer names the account the key is for, as a path of keys: `data.email`. */
    account: z.string().optional(),
    body: z.unknown().optional(),
    method: z.enum(["GET", "POST"]).optional(),
    path: z.string(),
  }),
});

/**
 * A service the directory knows how to reach, one product per entry. Seed data
 * is curated by hand and checked in, so the directory works offline and
 * instantly.
 */
const AppCatalogEntryFieldsSchema = z.object({
  /**
   * Where people's own copies of the service live besides its `domain` and
   * `home`, each an origin whose first label may be `*` for the part that is
   * theirs (`https://*.sanity.studio`). The service is recognized there
   * (`catalogEntryFinder`), and added from there is set up at that address
   * (`knownAddressAt`).
   */
  addresses: z.array(z.string()).optional(),
  /**
   * The service's API, to add beside whatever else an app of it is set up
   * on (`catalogApi`). One this build cannot read is dropped rather than
   * costing the entry.
   */
  api: z
    .unknown()
    .transform((raw) => CatalogApiSchema.safeParse(raw).data)
    .optional(),
  /**
   * For a service reached through its REST API, what its guide needs beyond
   * the description: the endpoints a request reaches for, what a request has
   * to get right, and the cheap GET that proves a key. An MCP server's tools
   * describe themselves, so an entry reached that way has none.
   */
  apiGuide: z
    .object({
      conventions: z.string(),
      endpoints: z.string(),
      test: z.string(),
    })
    .optional(),
  /**
   * Left out only by an entry builds before `homePathOnly` must not read
   * (see there), which they require it of. `app` is an app on this
   * computer that has the account itself, reached by its command: builds
   * before the `cli` way do not know the type and skip the entry, which
   * they would otherwise set up as the service's website. `automation` is
   * a Mac app the person lets Instrument control, worked by the directory's
   * scripts for it (`format: "app-scripts"`): builds before that format do
   * not know the type and skip the entry the same way, so an entry with
   * such an interface has to name it, and is not read without it.
   * `app_key` is a key the app on this computer shows the person, which its
   * server on this machine reads from its environment (`auth: "env:<VAR>"`):
   * builds before that would set the server up with no key, so an entry
   * with such an interface names it the same way. `app_bundle` is an app on
   * this computer whose server is a download of its own (`format:
   * "mcp-bundle"`), which builds before the format would set up as the
   * service's website, so such an entry names it the same way too.
   * `computer_settings` is the computer the app is on, which has no account
   * (`format: "computer-settings"`), named the same way for the same reason.
   */
  authMethods: z
    .array(
      z.object({
        label: z.string(),
        note: z.string().optional(),
        type: z.enum([
          "api_key",
          "app",
          "app_bundle",
          "app_key",
          "automation",
          "computer_settings",
          "oauth2",
          "pat",
          "token",
        ]),
      }),
    )
    .default([]),
  /** Other names a person calls the product by: "jira" for Atlassian, "excel" for OneDrive. */
  aliases: z.array(z.string()).optional(),
  /**
   * The service's terms bar an app from asking people for their keys, so
   * none is ever asked for (`catalogApi`). A key someone already gave is
   * theirs to go on using.
   */
  barsUserKeys: z.literal(true).optional(),
  /**
   * What connecting the service lets the app do for the person, as the words
   * that finish "Connect <name> to": "track your orders, start
   * returns and find past purchases". The banner over the service's site
   * says it.
   */
  benefit: z.string().optional(),
  /**
   * The service's Chrome extension, offered on its page beside its way in
   * for the person to add to the window's browser; chats are reached as
   * the interfaces say. Its own field rather than an interface: builds
   * before `format: "extension"` count an entry with any interface as no
   * website, and later ones reach an entry with that interface only
   * through it, while every build drops a field it does not know.
   */
  browserExtension: z
    .object({
      /** What the extension does for the person, in a sentence its card shows. */
      description: z.string(),
      /** Its id on the Chrome Web Store, which is the id the browser runs it under. */
      storeId: z.string().regex(/^[a-p]{32}$/),
    })
    .optional(),
  category: z.literal(APP_CATEGORY_IDS),
  /**
   * The service's own site for a country, by its two-letter code, where the
   * one at `home` is another country's (Amazon's for Germany, amazon.de):
   * `home` and `signIn` there, on a computer whose region setting names that
   * country (`catalogEntryInCountry`). A country's site with no `signIn` is
   * signed in to from its `home`. A site on a host of its own is in
   * `addresses` as well, where a build that doesn't know this field, and a
   * computer set to another country, recognize it.
   */
  countries: z
    .record(
      z.string().regex(/^[A-Z]{2}$/),
      z.object({ home: z.string(), signIn: z.string().optional() }),
    )
    .optional(),
  description: z.string(),
  docsUrl: z.string().optional(),
  domain: z.string(),
  /**
   * Everyday requests a person might make of the agent once the service is
   * connected, phrased the way they would type them. The app's page offers
   * them as one-press asks.
   */
  examples: z.array(z.string()).optional(),
  /** The vendor whose products sign in together, when it has several. */
  family: z.literal(APP_FAMILY_IDS).optional(),
  /** The signed-in web app, which a press on the service opens; the front page only where that is the product. Without one, the press opens the service's page in Instrument. */
  home: z.string().optional(),
  /**
   * Whether only the web app's path belongs to this service. Builds before
   * this field drop it and claim the whole host for the entry (every Google
   * search for Google Maps), so such an entry leaves out `authMethods`, which
   * those builds require, and they skip it.
   */
  homePathOnly: z.boolean().optional(),
  /**
   * What differs off the Mac (`catalogEntryOn`): for a Mac-only entry, the
   * web app that reaches the same service there (iCloud's page for Apple's
   * own apps), standing in for the Mac app; and the tagline and description
   * said there, where the listed ones speak of the Mac. Kept apart from the
   * listed fields so a build that does not know it reads the entry as the
   * Mac's.
   */
  offMac: z
    .object({
      description: z.string().optional(),
      home: z.string().optional(),
      tagline: z.string().optional(),
    })
    .optional(),
  /**
   * Where signing in on the web starts, when that is not `home`: signed out,
   * a service's home is often its marketing page, with the sign-in a click
   * away the user should not have to find.
   */
  signIn: z.string().optional(),
  /**
   * Where signing in a second account on the web starts, for a vendor whose
   * browser session holds several at once: the vendor's own "add another
   * account" page, since its sign-in page goes straight to the account
   * already signed in.
   */
  addAccount: z.string().optional(),
  /**
   * The web app as one signed-in account sees it, with `{account}` where the
   * account goes, for a vendor whose session holds several: the address that
   * keeps a second account's tasks in that account rather than the first.
   */
  accountHome: z.string().optional(),
  /**
   * What the account in `accountHome` has to be for the address to reach
   * it: "email" where only the full address works, since a vendor that
   * accepts a short name at its sign-in may still open its first account
   * for one in the address.
   */
  accountHomeTakes: z.literal("email").optional(),
  /**
   * Where the service shows an account's picture to anyone, with `{account}`
   * where its name there goes: what marks the account until the person
   * chooses something else.
   */
  accountPicture: z.string().optional(),
  /**
   * The ways in, tried in the order `instrument app catalog` describes: a hosted MCP
   * server, one that runs here, an API a key opens, the Mac's own app, a
   * command on this computer that `ways` names (`cli`), and last the web
   * app at `home`. A Chrome extension comes before all of
   * them, since an entry that lists one is reached only through it; one
   * offered beside another way in is `browserExtension`.
   */
  interfaces: z.array(CatalogInterfaceSchema),
  /**
   * The ways to connect the service, in the order they are offered, where
   * the directory writes them; without them they are read from
   * `interfaces` (`catalogWays`). A way this build cannot read is dropped
   * rather than costing the entry.
   */
  ways: z
    .array(z.unknown())
    .transform((ways) =>
      ways.flatMap((raw) => {
        const way = AppWaySchema.safeParse(raw);
        return way.success ? [way.data] : [];
      }),
    )
    .optional(),
  /**
   * The bundle ids the vendor's own app for macOS goes by, its older or App
   * Store builds included: what tells the Apps page that the person has the
   * service's app on this Mac. It describes only, and has no say in how the
   * service connects; the Mac's own app as a way in is an interface
   * (`format: "mac-app"`).
   */
  macBundleIds: z.array(z.string()).optional(),
  name: z.string(),
  /**
   * The kinds of thing a person can ask for with the service, listed on its
   * page under `title`, each with a Phosphor icon by its name.
   */
  offers: z
    .object({
      kinds: z.array(
        z.object({ icon: z.string(), line: z.string(), name: z.string() }),
      ),
      title: z.string(),
    })
    .optional(),
  /**
   * Position in public usage (the better of Zapier's app popularity and the
   * Claude connector directory's order), hand-set for the Mac's own apps;
   * lower is used more. Orders browsing and breaks ties in search.
   */
  rank: z.number().optional(),
  /**
   * The server's name in the official MCP Registry, when the vendor publishes
   * one there: what the registry sync joins on to report a changed endpoint.
   */
  registryName: z.string().optional(),
  slug: z.string(),
  tagline: z.string(),
  /** Featured leads the Apps page; hidden is found only by its name. */
  tier: z.enum(["featured", "hidden", "listed"]),
});

/**
 * An entry as a build reads it: its fields, and the auth method that keeps
 * it from builds that would set it up wrong: `automation` for one with a Mac
 * app's scripts (`format: "app-scripts"`), `app_key` for one whose server on
 * this machine reads a key from its environment, `app_bundle` for one whose
 * server is a download (`format: "mcp-bundle"`), `computer_settings` for one
 * that changes the computer's settings.
 */
export const AppCatalogEntrySchema = AppCatalogEntryFieldsSchema.refine(
  (entry) =>
    entry.interfaces.every(
      (surface) => surface.format !== APP_SCRIPTS_FORMAT,
    ) || entry.authMethods.some((method) => method.type === "automation"),
  {
    error: `an entry with an "${APP_SCRIPTS_FORMAT}" interface names an "automation" auth method, so builds before the format skip it`,
    path: ["authMethods"],
  },
)
  .refine(
    (entry) =>
      entry.interfaces.every(
        (surface) => authVariable(surface.auth) === undefined,
      ) || entry.authMethods.some((method) => method.type === "app_key"),
    {
      error:
        'an entry with an "env:" key names an "app_key" auth method, so builds that would start its server without the key skip it',
      path: ["authMethods"],
    },
  )
  .refine(
    (entry) =>
      entry.interfaces.every((surface) => surface.format !== "mcp-bundle") ||
      entry.authMethods.some((method) => method.type === "app_bundle"),
    {
      error:
        'an entry with an "mcp-bundle" interface names an "app_bundle" auth method, so builds before the format skip it',
      path: ["authMethods"],
    },
  )
  .refine(
    (entry) =>
      entry.interfaces.every(
        (surface) => surface.format !== COMPUTER_SETTINGS_FORMAT,
      ) ||
      entry.authMethods.some((method) => method.type === "computer_settings"),
    {
      error: `an entry with a "${COMPUTER_SETTINGS_FORMAT}" interface names a "computer_settings" auth method, so builds before the format skip it`,
      path: ["authMethods"],
    },
  );

export type AppCatalogEntry = z.output<typeof AppCatalogEntrySchema>;

/**
 * The directory as the seed holds it and our API serves it, both assembled
 * from the directory package's `services/` (`assemble-directory.ts`). `revision` is when
 * its entries last changed, as an ISO time, so a build can tell a served
 * copy older than its own; `entriesHash` is a digest of the entries. Entries stay
 * unknown here and are read one at a time, so one a build cannot read costs
 * that entry rather than the directory.
 */
const AppCatalogDocumentSchema = z.object({
  entries: z.array(z.unknown()),
  entriesHash: z.string(),
  revision: z.iso.datetime(),
});

/** What `entriesHash` holds for a directory's entries. */
export function appCatalogEntriesHash(entries: unknown[]): string {
  return createHash("sha256")
    .update(JSON.stringify(entries))
    .digest("hex")
    .slice(0, 16);
}

type Catalog = { entries: AppCatalogEntry[]; revision: string };
type BuiltInCatalog = Catalog & { entriesHash: string };

let builtIn: BuiltInCatalog | undefined;
let served: Catalog | undefined;

/** The directory this build ships, parsed and validated once. */
function builtInCatalog(): BuiltInCatalog {
  if (builtIn === undefined) {
    const document = AppCatalogDocumentSchema.parse(catalogSeed);
    builtIn = {
      entries: z.array(AppCatalogEntrySchema).parse(document.entries),
      entriesHash: document.entriesHash,
      revision: document.revision,
    };
  }
  return builtIn;
}

/** The revision of the directory this build ships. */
export function builtInAppCatalogRevision(): string {
  return builtInCatalog().revision;
}

/**
 * Use a directory our API served in place of the built-in one, so a fix to
 * the directory reaches builds already installed. One older than the
 * built-in is refused, since it would undo what this build shipped with,
 * unless its entries are the built-in's: a release build's revision is its
 * own commit's time (`directoryRevision`), so the served copy of the
 * entries it shipped reads as older and changes nothing, and an account's
 * copy of those entries is used. An
 * entry this build cannot read keeps the built-in entry of the same slug,
 * when there is one, rather than dropping the service. A Mac app's scripts
 * are never taken from a served entry (`withBuiltInScripts`).
 */
export function applyServedAppCatalog(
  document: unknown,
): "older" | "same" | "unreadable" | "used" {
  const parsed = AppCatalogDocumentSchema.safeParse(document);
  if (!parsed.success) {
    return "unreadable";
  }
  const own = builtInCatalog();
  if (Date.parse(parsed.data.revision) < Date.parse(own.revision)) {
    if (appCatalogEntriesHash(parsed.data.entries) === own.entriesHash) {
      return "same";
    }
    // An account's copy (a sign-in client open to the people trying it) is
    // the directory's entries with that client laid over them, under the
    // directory's own `entriesHash`, so one made from the entries this build
    // shipped is used whatever its revision.
    if (parsed.data.entriesHash !== own.entriesHash) {
      return "older";
    }
  }
  const entries = parsed.data.entries.flatMap((raw) => {
    const entry = AppCatalogEntrySchema.safeParse(raw);
    const read = entry.success
      ? withBuiltInScripts(entry.data, own.entries)
      : undefined;
    if (read) {
      return [read];
    }
    const slug = z.object({ slug: z.string() }).safeParse(raw);
    const fallback = slug.success
      ? own.entries.find((candidate) => candidate.slug === slug.data.slug)
      : undefined;
    return fallback ? [fallback] : [];
  });
  if (entries.length === 0) {
    return "unreadable";
  }
  // A copy with the entries already in use (the one kept from the last
  // launch, served again after a sign-in) changes nothing a reader shows.
  const changed = !isEqual(entries, listedCatalog());
  served = { entries, revision: parsed.data.revision };
  if (changed) {
    publisher.publish("app.catalogChanged", null);
  }
  return "used";
}

/** Fires each time the app directory changes, until `signal` aborts. */
export function appCatalogChanges(signal: AbortSignal | undefined) {
  return publisher.subscribe("app.catalogChanged", { signal });
}

/**
 * A served entry with a Mac app's scripts as this build ships them. The
 * directory our API serves is not signed and a script runs outside the
 * sandbox, so an `app-scripts` interface a served entry carries, in its
 * interfaces or as a written way's reach, is replaced whole by the built-in
 * entry's for the same slug: a served copy can neither add a script nor
 * change one, nor the app or the steps that go with it. Undefined where
 * this build ships no scripts for the slug, which leaves the entry one this
 * build cannot read.
 */
function withBuiltInScripts(
  entry: AppCatalogEntry,
  builtInEntries: AppCatalogEntry[],
): AppCatalogEntry | undefined {
  const carriesScripts = (surface: CatalogInterface | undefined) =>
    surface?.format === APP_SCRIPTS_FORMAT;
  if (
    !entry.interfaces.some(carriesScripts) &&
    entry.ways?.some((way) => carriesScripts(way.reach)) !== true
  ) {
    return entry;
  }
  const shipped = builtInEntries
    .find((candidate) => candidate.slug === entry.slug)
    ?.interfaces.find(carriesScripts);
  if (shipped === undefined) {
    return undefined;
  }
  return {
    ...entry,
    interfaces: entry.interfaces.map((surface) =>
      carriesScripts(surface) ? shipped : surface,
    ),
    ...(entry.ways && {
      ways: entry.ways.map((way) =>
        carriesScripts(way.reach) ? { ...way, reach: shipped } : way,
      ),
    }),
  };
}

/** Back to the built-in directory, for tests. */
export function resetServedAppCatalog(): void {
  served = undefined;
}

/**
 * The entry's own MCP server that runs on this machine, when it has one: for
 * a service with no cloud API, this is the only way in.
 */
export function catalogEntryLocalServer(entry: AppCatalogEntry):
  | undefined
  | {
      args: string[];
      /** The variable the server reads its key from, where it takes one. */
      envVar?: string;
      /** The Mac app the server drives, by its bundle id. */
      macApp?: string;
      package: string;
      runtime: "node" | "python";
    } {
  const surface = entry.interfaces.find(
    (candidate) => candidate.format === "mcp-local" && candidate.package,
  );
  return surface?.package
    ? {
        args: surface.args ?? [],
        ...keyVariableOf(surface),
        ...(surface.bundleId !== undefined && { macApp: surface.bundleId }),
        package: surface.package,
        runtime: surface.runtime ?? "node",
      }
    : undefined;
}

export type CatalogInterface = AppCatalogEntry["interfaces"][number];

/**
 * The variable a server that runs on this machine reads its key from, where
 * its interface says it takes one (`auth: "env:<VAR>"`).
 */
export function keyVariableOf(surface: CatalogInterface): { envVar?: string } {
  const envVar = authVariable(surface.auth);
  return envVar === undefined ? {} : { envVar };
}

/** A server an installed app ships inside itself, as the directory names it. */
export type AppProgram = {
  args: string[];
  bundleId: string;
  /** The variable the program reads its key from, where it takes one. */
  envVar?: string;
  /** The program's path inside the app, from `Contents`. */
  program: string;
  teamId: string;
};

/** An interface as the program inside an installed app it names, when it names one whole. */
function appProgramOf(surface: CatalogInterface): AppProgram | undefined {
  const { bundleId, program, teamId } = surface;
  return surface.format === "mcp-app" &&
    bundleId !== undefined &&
    program !== undefined &&
    teamId !== undefined
    ? {
        args: surface.args ?? [],
        bundleId,
        ...keyVariableOf(surface),
        program,
        teamId,
      }
    : undefined;
}

/** The server an entry's app ships inside itself, when that is a way in to it. */
export function catalogEntryAppProgram(
  entry: AppCatalogEntry,
): AppProgram | undefined {
  return entry.interfaces.flatMap((surface) => appProgramOf(surface) ?? [])[0];
}

/**
 * Whether a command is the server an entry's app ships inside itself, which
 * the app starts and no shell runs, rather than a command the entry is
 * worked through.
 */
export function isAppServerCommand(
  entry: AppCatalogEntry,
  command: string,
): boolean {
  const program = catalogEntryAppProgram(entry)?.program;
  return (
    program !== undefined &&
    program.split("/").at(-1) === command &&
    catalogEntryCli(entry)?.command !== command
  );
}

/**
 * The program inside an installed app that the directory lists for the app
 * and path, with what it is started with and who signs it. Undefined for
 * any other program: only what the directory names is ever started from
 * inside another app.
 */
export function appProgramLaunch(
  bundleId: string,
  program: string,
): AppProgram | undefined {
  for (const entry of getAppCatalog()) {
    for (const surface of entry.interfaces) {
      const listed = appProgramOf(surface);
      if (listed?.bundleId === bundleId && listed.program === program) {
        return listed;
      }
    }
  }
  return undefined;
}

/** A server a Mac app's developer ships as an `.mcpb` download, as the directory names it. */
export type AppBundle = {
  args: string[];
  bundleId: string;
  /** The variable the server reads its key from, where it takes one. */
  envVar?: string;
  url: string;
};

/** An interface as the server download it names, when it names one whole. */
function appBundleOf(surface: CatalogInterface): AppBundle | undefined {
  const { bundle, bundleId } = surface;
  return surface.format === "mcp-bundle" &&
    bundle !== undefined &&
    bundleId !== undefined
    ? {
        args: surface.args ?? [],
        bundleId,
        ...keyVariableOf(surface),
        url: bundle.url,
      }
    : undefined;
}

/** The server an entry's app has as a download, when that is a way in to it. */
export function catalogEntryAppBundle(
  entry: AppCatalogEntry,
): AppBundle | undefined {
  return entry.interfaces.flatMap((surface) => appBundleOf(surface) ?? [])[0];
}

/** The server download the directory lists for a Mac app, by its bundle id. */
export function appBundleFor(bundleId: string): AppBundle | undefined {
  return getAppCatalog()
    .flatMap((entry) => entry.interfaces)
    .flatMap((surface) => appBundleOf(surface) ?? [])
    .find((listed) => listed.bundleId === bundleId);
}

/**
 * Whether an interface is a server an app on this computer serves while it
 * runs (`format: "mcp-app"` with an `endpoint`), at a loopback address: an
 * address anywhere else is not one an app here serves, and is not reached.
 */
export function isServedByApp(surface: CatalogInterface): boolean {
  return (
    surface.format === "mcp-app" &&
    surface.endpoint !== undefined &&
    isLoopbackAddress(surface.endpoint)
  );
}

/**
 * The server an entry's app on this computer has, when that is a way in to
 * it: one the app ships inside itself or as a download, or one it serves
 * while it runs.
 */
export function catalogEntryAppServer(
  entry: AppCatalogEntry,
): CatalogInterface | undefined {
  return entry.interfaces.find(
    (surface) =>
      appProgramOf(surface) !== undefined ||
      appBundleOf(surface) !== undefined ||
      isServedByApp(surface),
  );
}

/** The settings of the computer the app is on, for an entry that changes them, and the system they are of. */
export function catalogEntryComputerSettings(entry: AppCatalogEntry):
  | undefined
  | {
      bundleId: string;
      name: string;
      platform: "darwin" | "win32";
      reach: CatalogInterface;
    } {
  for (const reach of entry.interfaces) {
    const { bundleId, format, name, platform } = reach;
    if (
      format === COMPUTER_SETTINGS_FORMAT &&
      bundleId !== undefined &&
      platform !== undefined
    ) {
      return { bundleId, name, platform, reach };
    }
  }
  return undefined;
}

/**
 * The Mac app an entry is worked through by the scripts the directory has
 * for it (`format: "app-scripts"`), when it names the app and at least one
 * script. The scripts themselves are run from the built-in directory by the
 * entry's slug (`scriptedApps`), never from here.
 */
export function catalogEntryScriptedApp(
  entry: AppCatalogEntry,
): undefined | { bundleId: string; name: string; reach: CatalogInterface } {
  const reach = entry.interfaces.find(
    (surface) =>
      surface.format === APP_SCRIPTS_FORMAT &&
      surface.bundleId !== undefined &&
      surface.scripts !== undefined,
  );
  return reach?.bundleId === undefined
    ? undefined
    : { bundleId: reach.bundleId, name: reach.name, reach };
}

/**
 * Whether an interface's sign-in needs an OAuth client registered with the
 * vendor ahead of time (`auth: "oauth-client"`) and Instrument has none for
 * it: the server registers no client on the spot, or refuses Instrument's, and
 * reads no client metadata document, so the sign-in card cannot make one. Such
 * a server is skipped for the next way in.
 */
export function catalogInterfaceLacksClient(
  surface: CatalogInterface,
): boolean {
  return (
    surface.auth === "oauth-client" &&
    surface.clientId === undefined &&
    surface.clientDocument !== true
  );
}

/**
 * Whether an entry is a website and nothing else: a service with no server,
 * API or Mac app listed, which the user signs in to on its own site.
 */
export function isWebsiteEntry(entry: AppCatalogEntry): boolean {
  return entry.interfaces.length === 0;
}

/**
 * The entry's hosted MCP server, when it has one the sign-in card or a key
 * can open: the interface the agent should reach for first, since sign-in,
 * refresh, and the tool list all come with it.
 */
export function catalogEntryMcpEndpoint(
  entry: AppCatalogEntry,
): string | undefined {
  return entry.interfaces.find(
    (surface) =>
      surface.format === "mcp" &&
      surface.endpoint &&
      !catalogInterfaceLacksClient(surface),
  )?.endpoint;
}

function sameEndpoint(a: string, b: string | undefined): boolean {
  return a.replace(/\/+$/, "") === b?.replace(/\/+$/, "");
}

/** Whether an endpoint is one the directory knows needs a registered sign-in client it does not have. */
export function catalogEndpointNeedsClient(endpoint: string): boolean {
  return getAppCatalog().some((entry) =>
    entry.interfaces.some(
      (surface) =>
        catalogInterfaceLacksClient(surface) &&
        sameEndpoint(endpoint, surface.endpoint),
    ),
  );
}

/** Whether the directory lists an MCP server at exactly this endpoint. */
export function catalogListsMcpServer(endpoint: string): boolean {
  return getAppCatalog().some((entry) =>
    entry.interfaces.some(
      (surface) =>
        surface.format === "mcp" && sameEndpoint(endpoint, surface.endpoint),
    ),
  );
}

/** The listed service with an MCP server on the origin of this address, if one has. */
export function catalogMcpServiceAt(
  address: string,
): AppCatalogEntry | undefined {
  return getAppCatalog().find((entry) =>
    entry.interfaces.some(
      (surface) =>
        surface.format === "mcp" && sameOrigin(surface.endpoint, address),
    ),
  );
}

/**
 * The sign-in through our API's relay for an MCP server, when the directory
 * has one for exactly that endpoint: the service whose relay route it comes
 * back through, Instrument's own client where it is signed in to with one,
 * and what the directory says of its sign-in. A server whose client's secret
 * our API holds is answered without the client too: the API gives some clients
 * to some accounts only, and a sign-in made under one of those is still
 * refreshed at our API, with the client id saved with it, once another account
 * is signed in.
 * Matched on the endpoint rather than the app's slug, so the client is only
 * ever offered to the server it was issued for.
 */
export function catalogRelayedSignIn(
  endpoint: string,
):
  | undefined
  | (Pick<
      CatalogInterface,
      "authorizationParams" | "scope" | "tokenExchange"
    > & { clientId?: string; service: string }) {
  for (const entry of getAppCatalog()) {
    for (const surface of entry.interfaces) {
      if (
        surface.format === "mcp" &&
        ((surface.auth === "oauth-client" &&
          (surface.clientId !== undefined ||
            surface.tokenExchange === "api")) ||
          (surface.auth === "oauth" && surface.callback === "relay")) &&
        sameEndpoint(endpoint, surface.endpoint)
      ) {
        return {
          authorizationParams: surface.authorizationParams,
          clientId: surface.clientId,
          scope: surface.scope,
          service: entry.slug,
          tokenExchange: surface.tokenExchange,
        };
      }
    }
  }
  return undefined;
}

/** What an API app's sign-in with Instrument's own client needs to know. */
export type ApiSignInClient = {
  authorizationEndpoint: string;
  authorizationParams?: Record<string, string>;
  clientId: string;
  scope?: string;
  service: string;
};

/**
 * Whether an interface is a plain API Instrument signs in to with its own
 * client: one the directory gives a client id, the vendor's authorization
 * page, and our API's token route.
 */
export function catalogInterfaceSignsIn(
  surface: CatalogInterface,
): surface is CatalogInterface & {
  authorizationEndpoint: string;
  clientId: string;
  endpoint: string;
} {
  return (
    surface.format !== "mcp" &&
    surface.auth === "oauth-client" &&
    surface.clientId !== undefined &&
    surface.authorizationEndpoint !== undefined &&
    surface.endpoint !== undefined &&
    surface.tokenExchange === "api"
  );
}

/** The entry's API that a sign-in with Instrument's own client opens, when it has one. */
export function catalogEntrySignedInApi(
  entry: AppCatalogEntry,
): string | undefined {
  return entry.interfaces.find(catalogInterfaceSignsIn)?.endpoint;
}

/**
 * Instrument's own sign-in client for an API app: the one the directory
 * gives the app's service for exactly the app's base URL. Matched on the
 * service as well as the endpoint, since one API can serve several products
 * (Microsoft Graph is Outlook, OneDrive and Teams), each signing in for its
 * own scopes and coming back through its own relay route.
 */
export function catalogApiSignInClient(
  slug: string,
  manifest: { service?: string | undefined; type: "api"; url: string },
): ApiSignInClient | undefined {
  const entry = catalogEntryForApp(slug, manifest);
  const surface = entry?.interfaces
    .filter(catalogInterfaceSignsIn)
    .find((candidate) => sameEndpoint(manifest.url, candidate.endpoint));
  if (entry === undefined || surface === undefined) {
    return undefined;
  }
  return {
    authorizationEndpoint: surface.authorizationEndpoint,
    ...(surface.authorizationParams && {
      authorizationParams: surface.authorizationParams,
    }),
    clientId: surface.clientId,
    ...(surface.scope && { scope: surface.scope }),
    service: entry.slug,
  };
}

/** A service's API as an app is given it (`catalogApi`). */
export type CatalogApi = {
  adds?: string;
  /** Its `auth` as the directory writes it, or `oauth` for one Instrument's own client signs in to. */
  auth: string;
  conventions: string;
  endpoint: string;
  endpoints: string;
  headers?: Record<string, string>;
  /** What the service calls its key; none for one signed in to. */
  keyName?: string;
  keyPage?: string;
  keySteps?: string;
  test: {
    account?: string;
    body?: unknown;
    method?: "GET" | "POST";
    path: string;
  };
};

/**
 * The API the directory can add to an app of the service with nothing looked
 * up: the entry's `api`; else an interface with a key page, or one signed in
 * to with Instrument's own client, where the entry has the guide and test an
 * API needs. None where the service's terms bar asking people for keys.
 */
export function catalogApi(entry: AppCatalogEntry): CatalogApi | undefined {
  if (entry.barsUserKeys) {
    return undefined;
  }
  if (entry.api) {
    return entry.api;
  }
  if (entry.apiGuide === undefined) {
    return undefined;
  }
  const { conventions, endpoints, test } = entry.apiGuide;
  const guide = { conventions, endpoints, test: { path: test } };
  for (const surface of entry.interfaces) {
    const { auth, endpoint, format, keyName, keyPage, keySteps } = surface;
    if (
      format !== "mcp" &&
      endpoint !== undefined &&
      keyPage !== undefined &&
      auth !== undefined
    ) {
      return {
        ...guide,
        auth,
        endpoint,
        keyName: keyName ?? (auth === "api_key" ? "API key" : "key"),
        keyPage,
        ...(keySteps !== undefined && { keySteps }),
      };
    }
  }
  const signedIn = catalogEntrySignedInApi(entry);
  return signedIn === undefined
    ? undefined
    : { ...guide, auth: "oauth", endpoint: signedIn };
}

/** The service's API (`catalogApi`), where that is the one at the address. */
export function catalogApiAt(
  entry: AppCatalogEntry,
  address: string,
): CatalogApi | undefined {
  const api = catalogApi(entry);
  return api && sameEndpoint(address, api.endpoint) ? api : undefined;
}

/** The service's other addresses the directory lists for the API at an address's origin. */
export function catalogApiHosts(
  entry: AppCatalogEntry,
  address: string,
): string[] {
  const listed = [...entry.interfaces, ...(entry.api ? [entry.api] : [])];
  return listed.flatMap(({ endpoint, hosts = [] }) =>
    sameOrigin(endpoint, address) ? hosts : [],
  );
}

/**
 * Whether the directory lists an address for the service, so a card asking
 * for its key can say when it does not. A part an account fills in
 * (`{store}.myshopify.com`) matches any one name.
 */
export function isListedAddress(
  entry: AppCatalogEntry | undefined,
  address: string,
): boolean {
  const url = URL.parse(address);
  const listed = [
    ...(entry?.interfaces ?? []),
    ...(entry?.api ? [entry.api] : []),
  ];
  return listed.some(({ endpoint, hosts = [] }) =>
    [endpoint, ...hosts].some((each) => {
      if (each === undefined || url === null) {
        return false;
      }
      const [, varying] = /^https:\/\/\{\w+\}(\.[^/{]+)/.exec(each) ?? [];
      return varying === undefined
        ? sameOrigin(each, address)
        : url.protocol === "https:" &&
            url.host.endsWith(varying) &&
            /^[\w-]+$/.test(url.host.slice(0, -varying.length));
    }),
  );
}

function sameOrigin(one: string | undefined, other: string): boolean {
  const origin = URL.parse(other)?.origin;
  return (
    one !== undefined &&
    origin !== undefined &&
    URL.parse(one)?.origin === origin
  );
}

/**
 * Where the key for an app's endpoint is made, and what to do there, when
 * the directory knows: what the key card shows beside the field, for the
 * address the directory lists the key at and no other. For a
 * server that runs on this machine, named by its package or its program,
 * and reads a key from its environment, what its interface calls the key;
 * there is no page for one the app itself shows.
 */
export function catalogKeyHelp(
  slug: string,
  endpoint: string,
): undefined | { keyName?: string; page?: string; steps?: string } {
  const entry = findCatalogEntry(splitWay(slug).app, endpoint);
  const interfaces = entry?.interfaces ?? [];
  const surface = [...(entry?.api ? [entry.api] : []), ...interfaces].find(
    (candidate) =>
      candidate.keyPage !== undefined &&
      sameOrigin(candidate.endpoint, endpoint),
  );
  if (surface?.keyPage) {
    return {
      ...(surface.keyName ? { keyName: surface.keyName } : {}),
      page: surface.keyPage,
      ...(surface.keySteps ? { steps: surface.keySteps } : {}),
    };
  }
  const keyName = interfaces.find(
    (candidate) =>
      (candidate.package === endpoint || candidate.program === endpoint) &&
      keyVariableOf(candidate).envVar !== undefined,
  )?.keyName;
  return keyName ? { keyName } : undefined;
}

/**
 * The directory's entry for an app being set up: the one its slug names, or
 * failing that the one whose endpoint it points at, since the agent picks the
 * slug and the endpoint comes from the directory's own set-up line.
 */
export function findCatalogEntry(
  slug: string,
  endpoint: string | undefined,
): AppCatalogEntry | undefined {
  const catalog = getAppCatalog();
  return (
    catalog.find((entry) => entry.slug === slug) ??
    (endpoint === undefined
      ? undefined
      : catalog.find(
          (entry) =>
            entry.api?.endpoint === endpoint ||
            entry.interfaces.some((surface) => surface.endpoint === endpoint),
        ))
  );
}

/**
 * Whether a path is a web app's path or below it, a whole segment at a time:
 * `/spreadsheets/d/abc` is within `/spreadsheets/`, `/spreadsheetsfoo` is
 * not, and every path is within `/`.
 */
function isPathWithin(pathname: string, appPath: string): boolean {
  const path = appPath.replace(/\/+$/, "");
  return path === "" || pathname === path || pathname.startsWith(`${path}/`);
}

/**
 * The directory's entry for a web address: the one whose signed-in web app
 * the address is in, the longest such app winning so a page of
 * docs.google.com/spreadsheets is Sheets and not Docs; failing that, the one
 * entry on the address's host, or known to live at the address
 * (`knownAddressAt`). A second account of a service lives at its
 * own address of the same site (mail.google.com/mail/u/1/), which is how it
 * is still that service.
 */
export function catalogEntryAt(address: string): AppCatalogEntry | undefined {
  const url = URL.parse(address);
  return url === null ? undefined : directoryEntryFinder()(url);
}

/** The directory's `catalogEntryFinder`, built once for each listing, since it reads every entry. */
const finderOf = new WeakMap<
  AppCatalogEntry[],
  ReturnType<typeof catalogEntryFinder>
>();

function directoryEntryFinder(): ReturnType<typeof catalogEntryFinder> {
  const catalog = getAppCatalog();
  const known = finderOf.get(catalog);
  if (known !== undefined) {
    return known;
  }
  const finder = catalogEntryFinder(catalog);
  finderOf.set(catalog, finder);
  return finder;
}

/**
 * The origin of an address that is at one of the `addresses` an entry's
 * service is known to live at; undefined anywhere else, its `domain` and
 * `home` included. A `*` stands for one label.
 */
export function knownAddressAt(
  entry: Pick<AppCatalogEntry, "addresses">,
  address: string,
): string | undefined {
  const url = URL.parse(address);
  if (url === null) {
    return undefined;
  }
  const isKnown = entry.addresses?.some((known) => {
    const at = URL.parse(known);
    return (
      at !== null &&
      at.protocol === url.protocol &&
      at.port === url.port &&
      (at.hostname.startsWith("*.")
        ? url.hostname.slice(url.hostname.indexOf(".")) === at.hostname.slice(1)
        : url.hostname === at.hostname)
    );
  });
  return isKnown === true ? url.origin : undefined;
}

/**
 * `catalogEntryAt` over a set of entries, for matching many addresses: each
 * entry's web app is read once, and an address looks only at the entries on
 * its host.
 */
export function catalogEntryFinder(
  catalog: readonly AppCatalogEntry[],
): (url: URL) => AppCatalogEntry | undefined {
  // Each host's web apps, the longest path first, its entries by their
  // domain or their web app, and the entries known at each address
  // (`knownAddressAt`).
  const appsOn = new Map<string, { entry: AppCatalogEntry; path: string }[]>();
  const entriesOn = new Map<string, Set<AppCatalogEntry>>();
  const knownAt = new Map<string, Set<AppCatalogEntry>>();
  const onHost = (host: string, entry: AppCatalogEntry) => {
    const entries = entriesOn.get(host) ?? new Set();
    entriesOn.set(host, entries.add(entry));
  };
  for (const entry of catalog) {
    // Its domain is the system's maker's, whose site is not the computer.
    if (catalogEntryComputerSettings(entry) !== undefined) continue;
    if (!entry.homePathOnly) onHost(entry.domain, entry);
    const home = URL.parse(entry.home ?? `https://${entry.domain}`);
    if (home !== null) {
      if (!entry.homePathOnly) onHost(home.host, entry);
      appsOn.set(home.host, [
        ...(appsOn.get(home.host) ?? []),
        { entry, path: home.pathname },
      ]);
    }
    // An address on a host another service has a web app on is still this
    // service's, outside that app's path.
    for (const address of entry.addresses ?? []) {
      const at = URL.parse(address);
      if (at === null) {
        continue;
      }
      const { host } = at;
      if (!host.startsWith("*.") && host !== home?.host) {
        appsOn.set(host, [...(appsOn.get(host) ?? []), { entry, path: "/" }]);
      }
      const known = addressKey(at, at.hostname);
      knownAt.set(known, (knownAt.get(known) ?? new Set()).add(entry));
    }
  }
  for (const apps of appsOn.values()) {
    apps.sort((a, b) => b.path.length - a.path.length);
  }
  return (url) => {
    const app = appsOn
      .get(url.host)
      ?.find(({ path }) => isPathWithin(url.pathname, path));
    if (app !== undefined) {
      return app.entry;
    }
    const parent = url.hostname.slice(url.hostname.indexOf("."));
    const entries =
      entriesOn.get(url.host) ??
      new Set([
        ...(knownAt.get(addressKey(url, url.hostname)) ?? []),
        ...(knownAt.get(addressKey(url, `*${parent}`)) ?? []),
      ]);
    return entries.size === 1 ? [...entries][0] : undefined;
  };
}

/** A key of all that `knownAddressAt` compares: an address's protocol and port, and `hostname`. */
function addressKey({ port, protocol }: URL, hostname: string): string {
  return `${protocol}//${hostname}:${port}`;
}

/**
 * Whether an entry is reached only through an app on this computer (the
 * Mac's own app, a Mac app's scripts, the computer's settings, a server the app ships or serves
 * itself, a package that drives a Mac app, or a command a way names,
 * `catalogEntryCli`), which no
 * site stands for, even where the directory names its maker's. A server the entry keeps to its other ways
 * (`otherWay`) is beside the site, so it does not count.
 */
export function isDesktopAppOnly(entry: AppCatalogEntry): boolean {
  const command = catalogEntryCli(entry)?.command;
  return (
    entry.interfaces.length > 0 &&
    entry.interfaces.every(
      (surface) =>
        surface.format === "mac-app" ||
        surface.format === APP_SCRIPTS_FORMAT ||
        ((surface.format === "mcp-app" || surface.format === "mcp-bundle") &&
          surface.otherWay !== true) ||
        surface.format === COMPUTER_SETTINGS_FORMAT ||
        (surface.format === "mcp-local" && surface.bundleId !== undefined) ||
        (surface.format === "cli" && surface.name === command),
    )
  );
}

/**
 * Whether an entry is reached only on a Mac: one of Apple's own apps, or one
 * whose every interface needs the Mac: the Mac's own app, a Mac app's
 * scripts, a program in or driving a Mac app (`bundleId`), or one whose
 * steps look for its app by the bundle id macOS knows it by.
 */
function isMacOnly(entry: AppCatalogEntry): boolean {
  return (
    entry.family === "apple" ||
    (entry.interfaces.length > 0 &&
      entry.interfaces.every(
        (surface) =>
          surface.format === "mac-app" ||
          surface.format === APP_SCRIPTS_FORMAT ||
          surface.bundleId !== undefined ||
          surface.steps?.some(
            (step) => step.check !== undefined && "app" in step.check,
          ) === true,
      ))
  );
}

/**
 * An entry as a platform reaches it. On the Mac it is as listed. Off the
 * Mac it says what `offMac` says there, and a Mac-only entry with a web app
 * (`offMac.home`, else `home`) is that web app alone, as an entry with no
 * interfaces is.
 */
function catalogEntryOn(
  entry: AppCatalogEntry,
  platform: NodeJS.Platform,
): AppCatalogEntry {
  const { offMac } = entry;
  if (offMac === undefined) {
    return platform === "darwin" ||
      entry.home === undefined ||
      !isMacOnly(entry)
      ? entry
      : { ...omit(entry, ["ways"]), interfaces: [] };
  }
  const listed = omit(entry, ["offMac"]);
  if (platform === "darwin") {
    return listed;
  }
  const said = {
    ...listed,
    ...(offMac.tagline !== undefined && { tagline: offMac.tagline }),
    ...(offMac.description !== undefined && {
      description: offMac.description,
    }),
  };
  const home = offMac.home ?? entry.home;
  return home === undefined || !isMacOnly(entry)
    ? said
    : { ...omit(said, ["ways"]), home, interfaces: [] };
}

/**
 * An entry as a computer set to a country reaches it: at that country's own
 * site where the directory names one (`countries`), and as listed anywhere
 * else. The site at the listed `home` joins `addresses`, so the service is
 * still recognized there and can be added from it.
 */
function catalogEntryInCountry(
  entry: AppCatalogEntry,
  country: string | undefined,
): AppCatalogEntry {
  const { countries, ...listed } = entry;
  const site = country === undefined ? undefined : countries?.[country];
  if (site === undefined) {
    return listed;
  }
  const listedOrigin = URL.parse(
    entry.home ?? `https://${entry.domain}`,
  )?.origin;
  const own = URL.parse(site.home)?.origin;
  const addresses = [
    ...(listedOrigin === undefined ? [] : [listedOrigin]),
    ...(entry.addresses ?? []),
  ].filter((address) => address !== own);
  return {
    // The listed site's page for a second account signs in to nothing here.
    ...omit(listed, ["addAccount", "signIn"]),
    ...site,
    ...(addresses.length > 0 && { addresses }),
  };
}

/**
 * Whether an entry is offered on a platform: what setup, the Apps page and
 * the agent's directory suggest. Off the Mac, a Mac-only entry is offered
 * only where it has a web app (`catalogEntryOn`); an app already set up
 * from one keeps its entry everywhere. A computer's settings are offered on
 * their own system.
 */
export function isOfferedOn(
  entry: AppCatalogEntry,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const settingsOf = catalogEntryComputerSettings(entry)?.platform;
  if (settingsOf !== undefined) {
    return platform === settingsOf;
  }
  return (
    platform === "darwin" ||
    (entry.offMac?.home ?? entry.home) !== undefined ||
    !isMacOnly(entry)
  );
}

/**
 * The directory's entry for an app already set up: the service its manifest
 * names, else the one its slug or address finds. Every app of one service
 * answers the same entry whatever its slug, so two Gmail accounts are both
 * Gmail.
 */
export function catalogEntryForApp(
  slug: string,
  manifest: { service?: string | undefined; type: string; url?: string },
): AppCatalogEntry | undefined {
  const catalog = getAppCatalog();
  const named =
    manifest.service === undefined
      ? undefined
      : catalog.find((entry) => entry.slug === manifest.service);
  return (
    named ??
    findCatalogEntry(
      splitWay(slug).app,
      manifest.type === "mcp" ? manifest.url : undefined,
    ) ??
    (manifest.type === "web" && manifest.url !== undefined
      ? catalogEntryAt(manifest.url)
      : undefined)
  );
}

/** Whether the directory names the package a server on this computer is installed from. */
export function isPackageInDirectory({
  package: spec,
  runtime,
}: {
  package: string;
  runtime: "node" | "python";
}): boolean {
  const name = packageName(spec, runtime);
  return getAppCatalog().some((entry) =>
    entry.interfaces.some(
      (surface) =>
        surface.package !== undefined &&
        (surface.runtime ?? "node") === runtime &&
        packageName(surface.package, runtime) === name,
    ),
  );
}

/**
 * What an app's manifest records of the directory service it is an app of:
 * the service, and for a web app the page its sign-in opens. Another account
 * of a service already here signs in at the vendor's page for adding one,
 * since its sign-in page goes straight to the account already signed in.
 */
export function serviceManifestFields(
  entry: AppCatalogEntry,
  { anotherAccount, web }: { anotherAccount: boolean; web: boolean },
): { service: string; signIn?: string } {
  const signIn = web
    ? anotherAccount
      ? (entry.addAccount ?? entry.signIn)
      : entry.signIn
    : undefined;
  return { service: entry.slug, ...(signIn ? { signIn } : {}) };
}

/**
 * The directory: the one our API served when there is one, else the
 * built-in, each entry as this platform reaches it (`catalogEntryOn`).
 */
export function getAppCatalog(): AppCatalogEntry[] {
  return reachedHere(listedCatalog());
}

let personCountry: string | undefined;

/**
 * The country this computer's region setting names, by its two-letter code,
 * which picks a service's own site for it (`catalogEntryInCountry`).
 * Undefined, as before it is set, is every service as listed.
 */
export function setAppCatalogCountry(country: string | undefined): void {
  personCountry = country;
}

/** The directory's entries as listed, before `catalogEntryOn`. */
function listedCatalog(): AppCatalogEntry[] {
  return served?.entries ?? builtInCatalog().entries;
}

/** Each listing's entries as a platform and country reach them, worked out once. */
const reachedOf = new WeakMap<
  AppCatalogEntry[],
  {
    country: string | undefined;
    entries: AppCatalogEntry[];
    platform: NodeJS.Platform;
  }
>();

function reachedHere(listed: AppCatalogEntry[]): AppCatalogEntry[] {
  const { platform } = process;
  const known = reachedOf.get(listed);
  const country = personCountry;
  if (known?.platform === platform && known.country === country) {
    return known.entries;
  }
  const entries = listed.map((entry) =>
    catalogEntryInCountry(catalogEntryOn(entry, platform), country),
  );
  reachedOf.set(listed, { country, entries, platform });
  return entries;
}

/**
 * Entries matching every word given, the ones the words name before the ones
 * that only mention them, then by use (`searchDirectory`). With no words, the
 * directory a person browses, most used first. Only entries offered on this
 * platform (`isOfferedOn`).
 */
export function searchAppCatalog(query: string): AppCatalogEntry[] {
  return searchDirectory(
    getAppCatalog().filter((entry) => isOfferedOn(entry)),
    query,
  );
}

/**
 * The Mac app an entry is worked through when that is its way in: the Mac's
 * own apps, and a service a Mac app reads (Gmail through Mail) until its own
 * sign-in client clears.
 */
export function catalogEntryMacApp(
  entry: AppCatalogEntry,
): undefined | { bundleId: string; name: string } {
  const surface = entry.interfaces.find(
    (candidate) => candidate.format === "mac-app" && candidate.bundleId,
  );
  return surface?.bundleId
    ? { bundleId: surface.bundleId, name: surface.name }
    : undefined;
}

/**
 * The Mac app an entry is drawn as, by its bundle identifier: the Mac's own
 * app for an entry that is that app (Apple Notes is drawn as Notes, Keynote
 * as Keynote though it is reached through the server inside it), and the
 * app an entry is reached only through on this computer (Proxyman, by the
 * server inside it). None for a service a Mac app merely reads, so Gmail is
 * not drawn as Mail.
 */
export function catalogEntryIconApp(
  entry: AppCatalogEntry,
): string | undefined {
  if (entry.family === "apple") {
    return catalogEntryMacApp(entry)?.bundleId ?? entry.macBundleIds?.[0];
  }
  return isDesktopAppOnly(entry)
    ? (entry.interfaces.find((surface) => surface.bundleId !== undefined)
        ?.bundleId ?? entry.macBundleIds?.[0])
    : undefined;
}

/**
 * The command on this computer an entry is worked through, when a way it
 * writes reaches the service that way (`cli`): an interface of that format
 * is a way only where `ways` names it: one such as `gh`, whose sign-in the
 * sandbox hides, is an app of its own (`commandSignIn`).
 */
export function catalogEntryCli(
  entry: AppCatalogEntry,
): undefined | { command: string } {
  const reach = entry.ways?.find((way) => way.reach?.format === "cli")?.reach;
  return reach ? { command: reach.name } : undefined;
}

/**
 * The Chrome extension an entry is added as when that is its way in: a
 * password manager, which fills passwords in the window's browser and which
 * no chat sets up. Its store id is the id the browser runs it under, so
 * whether the person has it is whether the browser runs that extension.
 */
export function catalogEntryExtension(
  entry: AppCatalogEntry,
): undefined | { desktopApp: boolean; storeId: string } {
  const surface = entry.interfaces.find(
    (candidate) => candidate.format === "extension" && candidate.storeId,
  );
  return surface?.storeId
    ? { desktopApp: surface.desktopApp === true, storeId: surface.storeId }
    : undefined;
}
