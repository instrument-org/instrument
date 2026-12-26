import { APP_NAME } from "@instrument-org/shared";
import {
  appCatalogChanges,
  fromWireError,
  liveRead,
} from "@instrument-org/workspace/electron";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { openExternal } from "@/electron-main/lib/open-external";
import { startAuthCallbackServer } from "@/electron-main/auth/server";
import {
  storeFileOpenIcon,
  storeFileOpenSvgIcon,
} from "@/electron-main/lib/app-protocol";
import {
  APP_ICON_SIZE,
  getInstalledMacApps,
  getMacAppIconUrl,
  macAppsOpenedSince,
} from "@/electron-main/lib/file-open-target";
import { directoryIconFor } from "@/electron-main/lib/directory-icons";
import { allIconLooks, measureIconLooks } from "@/electron-main/lib/icon-looks";
import { IconLooksSchema } from "@/shared/icon-look";
import { canSaveKeys, KEYS_NOT_SAVABLE } from "@/electron-main/lib/key-file";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import { hostChanges } from "@/electron-main/lib/follow-host";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { base } from "@/electron-main/rpc/base";
import { appConnectionStore } from "@/electron-main/stores/workspace/app-connections";
import {
  getAppCredentials,
  setAppCredentials,
} from "@/electron-main/stores/workspace/app-credentials";
import { appOAuthStore } from "@/electron-main/stores/workspace/app-oauth";
import { getWorkspacePreferences } from "@/electron-main/stores/workspace/preferences";
import {
  forgetConnectBannerHosts,
  noteConnectBannerHost,
  noteReadyToSetUpClosed,
  readConnectBannerHosts,
  readReadyToSetUpClosed,
} from "@/electron-main/stores/workspace/state";
import {
  connectBannerEntry,
  connectBannerHostsOffering,
} from "@/electron-main/lib/connect-banner";
import {
  AppConnectionSchema,
  appHomeFor,
  appKeySlots,
  credentialOrigin,
  keyAddress,
  appSiteFor,
  appOffers,
  AppSlugSchema,
  boundTo,
  describeLocalLaunch,
  isPackageInDirectory,
  packageFirstPublished,
  catalogEntryIconApp,
  isDesktopAppOnly,
  isListedAddress,
  isOfferedOn,
  catalogEntriesFromBrowser,
  catalogEntriesOnThisMac,
  cloudServiceFolders,
  catalogEntryForApp,
  catalogEntryOfferedAt,
  catalogMacBundleIds,
  catalogKeyHelp,
  getAppCatalog,
  APP_NAME_MAX_LENGTH,
  accountLabel,
  ACCOUNT_NAME_MAX_LENGTH,
  type AccountLook,
  accountPictureSource,
  nextIconColor,
  catalogSignInKind,
  catalogWayIn,
  offersAnotherAccount,
  connectedElsewhereClauses,
  catalogEntryLocalServer,
  catalogOtherWays,
  directoryKeyWay,
  wayOfApp,
  bundledMacApp,
  macosRefusalError,
  type AppInfo,
  type AppOffer,
  type AppSlug,
  type AppTestReport,
  shownAppName,
  DeviceIdSchema,
  splitWay,
  unsendableKey,
  ChatIdSchema,
  type AppManifest,
  commandSignInFor,
  isConnected,
  isServicesOnlyApp,
  isWebAppAddress,
  isXApp,
} from "@instrument-org/workspace/electron";
import { byUse } from "@/shared/app-order";
import { appUse } from "@/electron-main/lib/app-use";
import { call, eventIterator, ORPCError } from "@orpc/server";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { focusAppWindow } from "@/electron-main/windows/foreground";
import {
  openStepsWindow,
  type StepsWindow,
} from "@/electron-main/windows/steps-window";
import { type BrowserWindow, net } from "electron";
import { createHash } from "node:crypto";
import { z } from "zod";

import { publisher } from "../publisher";
import { recordPersonAction } from "../../lib/actions";
import {
  announceConnected,
  appName,
  appOAuthRedirectUrl,
} from "../../lib/apps";
import {
  AppStatusSchema,
  settleConnection,
  statusOf,
} from "../../lib/app-connection";
import {
  expectSignIn,
  settleSignIn,
} from "@/electron-main/browser-view/history-intents";
import { usedInBrowser } from "@/electron-main/browser-view/browser-sites";
import { readSiteNames } from "@/electron-main/browser-view/site-names";
import { siteAppName } from "@/electron-main/lib/site-app-name";
import {
  finishSignInCookies,
  startSignInCookies,
} from "@/electron-main/browser-view/sign-in-cookies";

/**
 * A saved key shows the day it was saved, and its last four characters where
 * it is long enough that four give little of it away. Never more of it.
 */
const AppKeySchema = z.object({
  endsIn: z.string().optional(),
  isSaved: z.boolean(),
  label: z.string().optional(),
  savedAt: z.number().optional(),
});

const SHOWN_OF_KEY = 4;
const SHORTEST_KEY_SHOWN = 16;

/** An app's keys as they may be shown; one saved for another address counts as none. */
function shownKeys(
  slug: string,
  manifest: AppManifest,
): z.output<typeof AppKeySchema>[] {
  const slots = appKeySlots(manifest);
  if (slots.length === 0) {
    return [];
  }
  const stored = getAppCredentials(slug);
  const origin = credentialOrigin(manifest);
  return slots.map(({ label }) => {
    const named = label === undefined ? {} : { label };
    const key = stored.find((entry) => entry.label === label);
    const value = boundTo(key, origin);
    if (key === undefined || value === undefined) {
      return { ...named, isSaved: false };
    }
    return {
      ...named,
      ...(value.length < SHORTEST_KEY_SHOWN
        ? {}
        : { endsIn: value.slice(-SHOWN_OF_KEY) }),
      isSaved: true,
      ...(key.savedAt === undefined ? {} : { savedAt: key.savedAt }),
    };
  });
}

/**
 * How an account is told from the service's others: the name the person gave
 * it and the mark on the app's icon, chosen or found.
 */
const AccountLookSchema = z.object({
  /** The color its icon wears, or would if it were given one. */
  color: z.string(),
  emoji: z.string().optional(),
  icon: z.string().optional(),
  /** Whether the mark, or none at all, was chosen rather than found. */
  isChosen: z.boolean(),
  name: z.string().optional(),
  /** The address of its picture as it is drawn. */
  picture: z.string().optional(),
  /** With no picture of its own, the site whose icon marks it: its company's, from its email. */
  site: z.string().optional(),
});

const AppListItemBaseSchema = z.object({
  /** Which account of the service the app is signed in as, when the agent or the user named it. */
  account: z.string().optional(),
  look: AccountLookSchema,
  connection: AppConnectionSchema.optional(),
  /**
   * Where a key or sign-in given now would go: the card shows it and sends it
   * back with the key, so the user approves the place along with the secret.
   */
  credentialOrigin: z.string(),
  /** The service's other addresses the key would go to, shown and sent back the same way. */
  credentialHosts: z.array(z.string()).optional(),
  /** The service's other addresses its saved key goes to as things stand. */
  keyHosts: z.array(z.string()).optional(),
  /**
   * Where the app is connected on the workspace's other computers while it
   * isn't here, as words: "connected on Sam's MacBook Air as sam@example.com".
   */
  elsewhere: z.string().optional(),
  /**
   * The workspace's other computers the app is connected on while it isn't
   * here, by name ("Mac Studio"), for Ready to set up. An app connected
   * nowhere here has the ones any of its connections is on.
   */
  connectedOn: z.array(z.string()).optional(),
  /** API base URL, MCP server URL, or the package a local server runs from. */
  endpoint: z.string(),
  hasCredential: z.boolean(),
  /** The keys its setup asks for, in its order, with what may be shown of the one saved. */
  keys: z.array(AppKeySchema),
  /** Not connected on any computer since it was set up: Your apps leaves it out, and its service's page finds it. */
  neverConnected: z.boolean().optional(),
  /** Its page offers another way to connect it than the sign-in it waits on. */
  hasOtherWays: z.boolean().optional(),
  /** The signed-in web app, for the page's primary action. */
  home: z.string().optional(),
  /** The app's own icon, else its Mac app's for a local server that drives one, else the directory's; drawn in place of the site's. */
  icon: z.string().optional(),
  /** What the app is called on screen (`shownAppName`): a second account's numbered name reads as the service's. */
  name: z.string(),
  /** The directory's slug for the service the app reaches, shared by every app of that service. */
  service: z.string().optional(),
  /** The service's origin, for its icon. */
  site: z.string().optional(),
  slug: z.string(),
  status: AppStatusSchema,
  /** Whether its key goes to an address the app directory does not list for the service. */
  unlisted: z.literal(true).optional(),
});

/**
 * For an app opened with a key, what the directory calls the key, and where
 * the user makes one and what to do there when it is made on a page.
 */
const KeyHelpSchema = z
  .object({
    keyName: z.string().optional(),
    page: z.string().optional(),
    steps: z.string().optional(),
  })
  .optional();

const AppConnectionItemSchema = z.discriminatedUnion("type", [
  AppListItemBaseSchema.extend({
    authKind: z.enum([
      "basic",
      "bearer",
      "header",
      "keys",
      "none",
      "oauth",
      "query",
    ]),
    keyHelp: KeyHelpSchema,
    type: z.literal("api"),
  }),
  AppListItemBaseSchema.extend({
    authKind: z.enum(["bearer", "header", "keys", "none", "oauth"]),
    keyHelp: KeyHelpSchema,
    type: z.literal("mcp"),
  }),
  AppListItemBaseSchema.extend({
    authKind: z.enum(["env", "keys", "none"]),
    /** One of the Mac's own apps, on the server the app ships for it: nothing to install. */
    bundled: z.boolean(),
    /** Whether the server is a program inside an installed app, which nothing installs. */
    inApp: z.boolean(),
    /** Whether what it runs is one the app directory names, or the app's own. */
    inDirectory: z.boolean(),
    keyHelp: KeyHelpSchema,
    /** What runs on this computer, in words. */
    runs: z.string(),
    type: z.literal("mcp-local"),
  }),
  AppListItemBaseSchema.extend({
    /** The command a chat runs, as it is typed. */
    command: z.string(),
    /** Whether connecting it gives chats the sign-in the command has, as `gh` does (`commandSignIn`). */
    givesSignIn: z.boolean(),
    type: z.literal("cli"),
  }),
  AppListItemBaseSchema.extend({
    /** For an app on X's site, the plan its search runs on, which signs in apart from the site. */
    plan: z.literal("grok").optional(),
    /** The page its sign-in opens in the window's browser. */
    signIn: z.string(),
    type: z.literal("web"),
  }),
]);

/** A connection an app's page can add beside the one it has (`appOffers`). */
const AppOfferSchema = z.object({
  adds: z.string().optional(),
  id: z.string(),
  keyName: z.string().optional(),
  kind: z.enum(["key", "sign-in"]),
}) satisfies z.ZodType<AppOffer>;

type AppListItem = z.output<typeof AppConnectionItemSchema> & {
  /** Whether any connection of the app works here: its own, or a further one. */
  connectedHere: boolean;
  /** The connections its page can add; none while it is connected nowhere here. */
  offers: AppOffer[];
  /** Its further connections, each an app as far as its key, sign-in and status go. */
  ways: AppListItem[];
};

const AppListItemSchema: z.ZodType<AppListItem> = AppConnectionItemSchema.and(
  z.object({
    connectedHere: z.boolean(),
    offers: z.array(AppOfferSchema),
    ways: z.array(z.lazy(() => AppListItemSchema)),
  }),
);

/**
 * The app's own icon, else its Mac app's, else the icon the directory's entry
 * for the service it reaches is drawn with; none leaves the site's to draw.
 */
async function iconFor(app: {
  manifest: AppManifest;
  slug: AppSlug;
}): Promise<{ icon?: string }> {
  const own = await hostClient()
    .internal.appStore.findAppIcon({ slug: app.slug })
    .catch(() => undefined);
  const url = own
    ? await storedOwnIcon(own)
    : app.manifest.type !== "web" && app.manifest.macApp
      ? await getMacAppIconUrl(app.manifest.macApp).catch(() => null)
      : null;
  if (url) {
    return { icon: url };
  }
  const entry = catalogEntryForApp(app.slug, app.manifest);
  const directory = entry ? await catalogIconFor(entry) : undefined;
  return directory ? { icon: directory } : {};
}

/**
 * Where an app's own icon is stored to be drawn, by its bytes: `list` reads
 * again on every change to any app, and only a changed icon needs decoding
 * and resizing again. A failure is dropped so the next read
 * tries again.
 */
const ownIcons = new Map<string, Promise<null | string>>();

/** Drawn at 44px in the dialog that changes it, and far smaller everywhere else. */
const ACCOUNT_PICTURE_SIZE = 128;

/** An account's look as the window draws it. */
async function lookFor(
  app: AppInfo,
  account: string | undefined,
  look: AccountLook | undefined,
  nextColor: string,
): Promise<z.output<typeof AccountLookSchema>> {
  const named = {
    color: nextColor,
    ...(look?.name !== undefined && { name: look.name }),
  };
  const mark = look?.mark;
  switch (mark?.type) {
    case "emoji": {
      return { ...named, emoji: mark.emoji, isChosen: true };
    }
    case "icon": {
      return { ...named, color: mark.color, icon: mark.icon, isChosen: true };
    }
    case "none": {
      return { ...named, isChosen: true };
    }
    case "picture": {
      const url = look?.picture && (await storedOwnIcon(look.picture));
      return { ...named, ...(url && { picture: url }), isChosen: true };
    }
    case undefined: {
      const source = accountPictureSource(app, account);
      if (source === undefined || "site" in source) {
        return { ...named, ...source, isChosen: false };
      }
      const picture = publicPicture(source.picture);
      return { ...named, ...(picture && { picture }), isChosen: false };
    }
  }
}

/** Pictures a service shows to anyone, by address: null once one could not be had. */
const publicPictures = new Map<string, null | string>();

/**
 * A picture at a public address, once it is here. The list never waits on
 * the network for one: it is read again when the picture arrives, and one
 * that could not be had is not asked for again until the next launch.
 */
function publicPicture(address: string): string | undefined {
  const known = publicPictures.get(address);
  if (known === undefined) {
    publicPictures.set(address, null);
    void fetchPicture(address).then((url) => {
      if (url !== null) {
        publicPictures.set(address, url);
        publisher.publish("apps.account-pictures-changed", null);
      }
    });
  }
  return known ?? undefined;
}

async function fetchPicture(address: string): Promise<null | string> {
  try {
    const response = await net.fetch(address, {
      credentials: "omit",
      signal: AbortSignal.timeout(10_000),
    });
    if (
      !response.ok ||
      response.headers.get("content-type")?.startsWith("image/") !== true
    ) {
      return null;
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return await storeFileOpenIcon(
      bytes.toString("base64"),
      ACCOUNT_PICTURE_SIZE,
    );
  } catch {
    return null;
  }
}

function storedOwnIcon(own: { bytes: Uint8Array; fileName: string }) {
  const key = `${own.fileName}:${createHash("sha256").update(own.bytes).digest("hex")}`;
  const cached = ownIcons.get(key);
  if (cached) {
    return cached;
  }
  const bytes = Buffer.from(own.bytes);
  const pending = (
    own.fileName === "icon.svg"
      ? storeFileOpenSvgIcon(bytes)
      : storeFileOpenIcon(bytes.toString("base64"), APP_ICON_SIZE)
  ).catch(() => null);
  ownIcons.set(key, pending);
  void pending.then((url) => {
    if (url === null && ownIcons.get(key) === pending) {
      ownIcons.delete(key);
    }
  });
  return pending;
}

/** The icon of the Mac app an entry is drawn as (`catalogEntryIconApp`), where it is installed. */
async function macAppIconFor(
  entry: ReturnType<typeof getAppCatalog>[number],
): Promise<string | undefined> {
  const bundleId = catalogEntryIconApp(entry);
  return bundleId
    ? ((await getMacAppIconUrl(bundleId).catch(() => null)) ?? undefined)
    : undefined;
}

/**
 * What the key for an app opened with one is called and where it is made,
 * when the directory knows, and whether it lists the address the key goes to.
 */
function keyHelpFor(
  slug: string,
  manifest: AppManifest,
): { keyHelp?: ReturnType<typeof catalogKeyHelp>; unlisted?: true } {
  if (
    manifest.type === "web" ||
    manifest.type === "cli" ||
    manifest.auth.kind === "none" ||
    manifest.auth.kind === "oauth"
  ) {
    return {};
  }
  const keyHelp = catalogKeyHelp(
    slug,
    manifest.type === "mcp-local" ? manifest.package : manifest.url,
  );
  return {
    ...(keyHelp && { keyHelp }),
    ...(manifest.type !== "mcp-local" &&
      !isListedAddress(catalogEntryForApp(slug, manifest), manifest.url) && {
        unlisted: true,
      }),
  };
}

function withService(service: string | undefined): { service?: string } {
  return service === undefined ? {} : { service };
}

const AppListSchema = z.object({
  apps: z.array(AppListItemSchema),
  /**
   * Command lines that give chats their sign-in and are no app of their own
   * in a list: one beside another app of its service, or not connected here.
   * Their service's page and the card asking for them show them.
   */
  commandLines: z.array(AppListItemSchema),
  invalid: z.array(z.object({ message: z.string(), slug: z.string() })),
  /** The directory's services the person means to set up on this computer, oldest first. */
  toSetUp: z.array(z.string()),
  /**
   * How much each app is used, by slug, an AI's by its service's (`appUse`):
   * the order `apps` is in. Empty until it is first worked out.
   */
  use: z.record(z.string(), z.number()),
});

const withHosts = (credentialHosts: string[]) =>
  credentialHosts.length === 0 ? {} : { credentialHosts };

const withKeyHosts = (keyHosts: string[]) =>
  keyHosts.length === 0 ? {} : { keyHosts };

const list = base.output(AppListSchema).handler(async () => {
  const host = hostClient().internal;
  const [{ apps, invalid }, ways] = await Promise.all([
    host.appStore.listApps(),
    host.appStore.listWays(),
  ]);
  const connections = await host.apps.connectionsAsMacosSays({
    apps,
    connections: await appConnectionStore.list(),
  });
  const computers = await host.apps.computersConnectedOn({ apps });
  const elsewhere = connectedElsewhereClauses(computers);
  const looks = await host.apps.accountLooks({ apps });
  const keyHosts = await host.apps.keyHosts({ apps: [...apps, ...ways] });
  const nextColor = nextIconColor(looks.values());
  const items = await Promise.all(
    [...apps, ...ways].map(async (app) => {
      const connection = connections[app.slug];
      const status = statusOf(connection, app.manifestHash);
      const elsewhereClause =
        status === "connected" ? undefined : elsewhere.get(app.slug);
      const entry = catalogEntryForApp(app.slug, app.manifest);
      const signIn = commandSignInFor(app.manifest);
      const account = accountLabel(app, connection);
      const listed = {
        ...(account ? { account } : {}),
        look: await lookFor(
          app,
          account,
          looks.get(splitWay(app.slug).app),
          nextColor,
        ),
        connection,
        credentialOrigin: credentialOrigin(app.manifest),
        ...withHosts(keyHosts.get(app.slug)?.given ?? []),
        ...withKeyHosts(keyHosts.get(app.slug)?.saved ?? []),
        ...(elsewhereClause === undefined
          ? {}
          : {
              connectedOn: (computers.get(app.slug) ?? []).map(
                ({ computer }) => computer,
              ),
              elsewhere: elsewhereClause,
            }),
        hasCredential: getAppCredentials(app.slug).length > 0,
        keys: shownKeys(app.slug, app.manifest),
        ...(app.neverConnected && { neverConnected: true }),
        ...(app.neverConnected &&
          splitWay(app.slug).way === undefined &&
          (app.manifest.type === "api" || app.manifest.type === "mcp") &&
          entry !== undefined &&
          directoryKeyWay(entry) !== undefined && { hasOtherWays: true }),
        home: appHomeFor(app.slug, app.manifest),
        ...(await iconFor(app)),
        name:
          signIn !== undefined && isServicesOnlyApp(signIn, apps)
            ? (entry?.name ?? app.name)
            : shownAppName(app.name, entry?.name),
        ...withService(entry?.slug),
        site: appSiteFor(app.slug, app.manifest),
        slug: app.slug,
        status,
      };
      const { manifest } = app;
      switch (manifest.type) {
        case "api": {
          return {
            ...listed,
            authKind: manifest.auth.kind,
            endpoint: manifest.url,
            ...keyHelpFor(app.slug, manifest),
            type: manifest.type,
          };
        }
        case "cli": {
          return {
            ...listed,
            command: manifest.command,
            givesSignIn: signIn !== undefined,
            endpoint: manifest.command,
            type: manifest.type,
          };
        }
        case "mcp": {
          return {
            ...listed,
            authKind: manifest.auth.kind,
            endpoint: manifest.url,
            ...keyHelpFor(app.slug, manifest),
            type: manifest.type,
          };
        }
        case "mcp-local": {
          return {
            ...listed,
            authKind: manifest.auth.kind,
            bundled: manifest.runtime === "bundled",
            endpoint: manifest.package,
            inApp: manifest.runtime === "app",
            inDirectory:
              manifest.runtime === "app" ||
              manifest.runtime === "bundled" ||
              isPackageInDirectory({
                package: manifest.package,
                runtime: manifest.runtime,
              }),
            ...keyHelpFor(app.slug, manifest),
            runs: describeLocalLaunch(manifest, app.name),
            type: manifest.type,
          };
        }
        case "web": {
          // A web app has no auth binding: the user signs in on the site.
          return {
            ...listed,
            endpoint: manifest.url,
            ...(isXApp(manifest) && { plan: "grok" as const }),
            signIn: manifest.signIn ?? manifest.url,
            type: manifest.type,
          };
        }
      }
    }),
  );
  const connectionOf = new Map(items.map((item) => [item.slug, item]));
  const itemOf = (app: AppInfo): AppListItem[] => {
    const item = connectionOf.get(app.slug);
    if (item === undefined) {
      return [];
    }
    const further = ways
      .filter(
        ({ slug }) => slug !== app.slug && splitWay(slug).app === app.slug,
      )
      .flatMap(itemOf);
    const connectedHere = [item, ...further].some(
      ({ status }) => status === "connected",
    );
    const connectedOn = [item, ...further].flatMap(
      (each) => each.connectedOn ?? [],
    );
    return [
      {
        ...item,
        connectedOn:
          connectedHere || connectedOn.length === 0
            ? undefined
            : [...new Set(connectedOn)],
        connectedHere,
        offers:
          connectedHere && splitWay(app.slug).way === undefined
            ? appOffers(app)
            : [],
        ways: further,
      },
    ];
  };
  const isCommandLine = ({ manifest, manifestHash, slug }: AppInfo) => {
    const signIn = commandSignInFor(manifest);
    return (
      signIn !== undefined &&
      (!isConnected(connections[slug], manifestHash) ||
        !isServicesOnlyApp(signIn, apps))
    );
  };
  const use = appUse();
  return {
    apps: byUse(use, apps.filter((app) => !isCommandLine(app)).flatMap(itemOf)),
    commandLines: apps.filter(isCommandLine).flatMap(itemOf),
    invalid,
    toSetUp: await host.appStore.listServicesToSetUp(),
    use,
  };
});

/**
 * Each change to the apps the workspace lists, followed through each run of
 * its host process, a new run counting as one (`hostChanges`), until
 * `signal` aborts.
 */
function appListChanges(signal: AbortSignal | undefined) {
  return hostChanges({
    open: (host, opened) =>
      host.internal.apps.appListChanges(undefined, { signal: opened }),
    signal: signal ?? new AbortController().signal,
    what: "the apps' changes",
  });
}

/** Fires each time macOS restyles its apps' icons, until `signal` aborts. */
function macIconRestyles(signal: AbortSignal | undefined) {
  return publisher.subscribe("apps.mac-icons-restyled", { signal });
}

const live = {
  list: base.output(eventIterator(AppListSchema)).handler(async function* ({
    context,
    signal,
  }) {
    yield* liveRead({
      changes: [
        await appListChanges(signal),
        macIconRestyles(signal),
        publisher.subscribe("apps.account-pictures-changed", { signal }),
        publisher.subscribe("apps.use-updated", { signal }),
      ],
      read: () => call(list, {}, { context, signal }),
    });
  }),
  /**
   * Where each of the workspace's apps stands on another of its computers,
   * as that computer last published it: its status there, the account, and
   * whether it stands for the app's setup as it is here (`current`), since
   * one on an earlier setup may be for another site. An app with several
   * connections is one row, connected where any of them is. Apps not in the
   * workspace's store are left out.
   */
  signInsOn: base
    .input(z.object({ device: DeviceIdSchema }))
    .output(
      eventIterator(
        z.array(
          z.object({
            account: z.string().optional(),
            current: z.boolean(),
            slug: z.string(),
            status: z.string(),
          }),
        ),
      ),
    )
    .handler(async function* ({ input, signal }) {
      const host = hostClient().internal;
      yield* liveRead({
        changes: [await appListChanges(signal)],
        read: async () => {
          const [{ apps }, ways, standings] = await Promise.all([
            host.appStore.listApps(),
            host.appStore.listWays(),
            host.apps.signInsOn({ device: input.device }),
          ]);
          return apps.flatMap(({ slug }) => {
            const stood = [...apps, ...ways].flatMap((each) => {
              const standing = standings.get(each.slug);
              return standing && splitWay(each.slug).app === slug
                ? [
                    {
                      ...(standing.account === undefined
                        ? {}
                        : { account: standing.account }),
                      current: standing.manifestHash === each.manifestHash,
                      slug,
                      status: standing.status,
                    },
                  ]
                : [];
            });
            const shown =
              stood.find(
                (each) => each.current && each.status === "connected",
              ) ?? stood[0];
            return shown ? [shown] : [];
          });
        },
      });
    }),
  /**
   * The directory: what the product knows how to reach before anyone
   * connects it, each service with the icon the build ships for it, if any.
   * Read from main's own copy, which answers before the workspace starts,
   * again only when a served copy changes it or macOS restyles icons.
   */
  catalog: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [appCatalogChanges(signal), macIconRestyles(signal)],
      read: readCatalog,
    });
  }),
  /**
   * `catalog` with only what a screen draws a service by (its name, site,
   * home and icon) and what the address field finds it by (its other names,
   * how much it is used and whether it is hidden), for the window's shell,
   * which names apps everywhere and reads none of the rest. A tenth of the
   * whole directory's size. Built from the entries and their icons alone,
   * without the card details `catalog` works out.
   */
  catalogMarks: base.handler(async function* ({ signal }) {
    yield* liveRead({
      changes: [appCatalogChanges(signal), macIconRestyles(signal)],
      read: () =>
        Promise.all(
          getAppCatalog().map(async (entry) => {
            const { aliases, domain, home, name, rank, slug, tier } = entry;
            const icon = await catalogIconFor(entry);
            return {
              ...(aliases === undefined ? {} : { aliases }),
              domain,
              ...(home === undefined ? {} : { home }),
              ...(icon === undefined ? {} : { icon }),
              name,
              // Whether its menu offers to connect another account.
              offersAnotherAccount: offersAnotherAccount(entry),
              ...(rank === undefined ? {} : { rank }),
              slug,
              tier,
            };
          }),
        ),
    });
  }),
  /**
   * The app step whose card of steps is up beside the other app, for the
   * card in the window that waits on it; null when none is.
   */
  stepsCard: base
    .output(
      eventIterator(
        z.object({ index: z.number(), slug: z.string() }).nullable(),
      ),
    )
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("apps.steps-card-changed", { signal })],
        read: () =>
          stepsCard ? { index: stepsCard.index, slug: stepsCard.slug } : null,
      });
    }),
};

/** The directory, each entry with the icon it is drawn with. */
function readCatalog() {
  return withIcons(getAppCatalog());
}

/** The slugs of directory entries whose card details threw, reported once each. */
const reportedEntries = new Set<string>();

/**
 * Directory entries with the icons they are drawn with, leaving out one
 * whose card details throw, so one entry this build cannot read costs only
 * its own card.
 */
async function withIcons(entries: ReturnType<typeof getAppCatalog>) {
  const cards = await Promise.all(
    entries.map(async (entry) => {
      try {
        return await withIcon(entry);
      } catch (error) {
        if (!reportedEntries.has(entry.slug)) {
          reportedEntries.add(entry.slug);
          captureServerException(error, {
            area: "apps",
            data: { slug: entry.slug },
          });
        }
        return undefined;
      }
    }),
  );
  return cards.filter((card) => card !== undefined);
}

/**
 * The directory's services a search means without naming them, most likely
 * first, each with its icon as `catalog` gives it. Empty when no provider
 * reaches the decision model.
 */
const catalogByMeaning = base
  .input(z.object({ query: z.string() }))
  .handler(async ({ input, signal }) => {
    const meant = await hostClient().internal.apps.searchAppCatalogByMeaning(
      {
        activity: { purpose: "app-search", surface: "apps" },
        query: input.query,
      },
      { signal },
    );
    return withIcons(meant);
  });

/**
 * The directory's services the person uses in the in-app browser, most
 * recently used first, each by its slug and the host it was used on: read
 * from the history when the Apps page asks, never as pages load. A service
 * counts once it was used on three days in the last thirty, so a site looked
 * at once is left to the banner over its page.
 */
const fromBrowser = base
  .output(z.array(z.object({ host: z.string(), slug: z.string() })))
  .handler(() =>
    catalogEntriesFromBrowser(
      usedInBrowser(Date.now() - 30 * 24 * 60 * 60 * 1000),
      {
        minDays: 3,
      },
    ),
  );

/** How each app icon known before any is drawn sits on its plate (`icon-looks.ts`). */
const iconLooks = base.output(IconLooksSchema).handler(() => allIconLooks());

/** How the icons at these addresses sit on their plates, measured where none is known (`icon-looks.ts`). */
const measureIcons = base
  .input(z.object({ keys: z.array(z.string()).max(500) }))
  .output(IconLooksSchema)
  .handler(({ input }) => measureIconLooks(input.keys));

/**
 * The directory's services found on this computer: those whose app for macOS
 * is installed, most used first, each by its slug and that app's icon, then
 * those that keep a folder in step here. Asked when the Apps page asks, once
 * per session, and never stored.
 */
const onThisMac = base
  .output(z.array(z.object({ icon: z.string().optional(), slug: z.string() })))
  .handler(async () => {
    const installed = await getInstalledMacApps(catalogMacBundleIds()).catch(
      () => new Set<string>(),
    );
    const [apps, folders] = await Promise.all([
      Promise.all(
        catalogEntriesOnThisMac(installed).map(async ({ bundleId, slug }) => {
          const icon = await getMacAppIconUrl(bundleId).catch(() => null);
          return icon === null ? { slug } : { icon, slug };
        }),
      ),
      cloudServiceFolders().catch(() => []),
    ]);
    const known = new Set(apps.map((app) => app.slug));
    const inFolders = new Set(
      folders
        // A Mac has iCloud's folders whether or not the person uses iCloud Drive.
        .filter(
          ({ service }) =>
            !(process.platform === "darwin" && service === "icloud"),
        )
        .map(({ service }) => service),
    );
    return [
      ...apps,
      ...[...inFolders]
        .filter((slug) => !known.has(slug))
        .map((slug) => ({ slug })),
    ];
  });

/**
 * The directory's services, by slug, whose app for macOS is installed here
 * and was opened in the last week. Empty off macOS.
 */
const openedOnThisMac = base.output(z.array(z.string())).handler(async () => {
  const opened = await macAppsOpenedSince(
    catalogMacBundleIds(),
    Date.now() - 7 * 24 * 60 * 60 * 1000,
  ).catch(() => new Set<string>());
  return catalogEntriesOnThisMac(opened).map(({ slug }) => slug);
});

/**
 * What the banner over a page offers to add, when it offers anything
 * (`connectBannerEntry`): the directory's service, by its slug, as it is
 * drawn, what connecting it gets the person (for an AI service's card),
 * how it signs in, and the host it is offered on.
 */
const connectBannerAt = base
  .input(z.object({ url: z.string() }))
  .output(
    z
      .object({
        benefit: z.string().optional(),
        host: z.string(),
        icon: z.string().optional(),
        name: z.string(),
        signInKind: z.enum(["sign-in", "web"]).optional(),
        site: z.string(),
        slug: z.string(),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const { apps: present } = await hostClient().internal.appStore.listApps();
    const entry = connectBannerEntry({
      address: input.url,
      hostsShownOn: readConnectBannerHosts(),
      isOn: getWorkspacePreferences().get("suggestApps"),
      servicesWithApps: new Set(
        present.flatMap(
          (app) => catalogEntryForApp(app.slug, app.manifest)?.slug ?? [],
        ),
      ),
    });
    if (entry === undefined) {
      return null;
    }
    const icon = await catalogIconFor(entry);
    const signInKind = catalogSignInKind(catalogWayIn(entry));
    return {
      ...(entry.benefit === undefined ? {} : { benefit: entry.benefit }),
      host: new URL(input.url).hostname,
      ...(icon === undefined ? {} : { icon }),
      name: entry.name,
      ...(signInKind === undefined ? {} : { signInKind }),
      site: `https://${entry.domain}`,
      slug: entry.slug,
    };
  });

/**
 * The directory's service whose web app a page is in, for the site card,
 * whether or not the workspace has an app of it and whatever the banner did:
 * as it is drawn, what connecting it gets the person, and how it signs in.
 */
const serviceAt = base
  .input(z.object({ url: z.string() }))
  .output(
    z
      .object({
        benefit: z.string().optional(),
        icon: z.string().optional(),
        name: z.string(),
        signInKind: z.enum(["sign-in", "web"]).optional(),
        site: z.string(),
        slug: z.string(),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const entry = catalogEntryOfferedAt(input.url);
    if (entry === undefined) {
      return null;
    }
    const icon = await catalogIconFor(entry);
    const signInKind = catalogSignInKind(catalogWayIn(entry));
    return {
      ...(entry.benefit === undefined ? {} : { benefit: entry.benefit }),
      ...(icon === undefined ? {} : { icon }),
      name: entry.name,
      ...(signInKind === undefined ? {} : { signInKind }),
      site: `https://${entry.domain}`,
      slug: entry.slug,
    };
  });

const WebAppAddressSchema = z.string().refine(isWebAppAddress);

/**
 * What Add on the card of a site the directory doesn't list names its app
 * (`siteAppName`): the site's own name, read from the page open at the
 * address, else its domain's.
 */
const siteNameAt = base
  .input(z.object({ url: WebAppAddressSchema }))
  .output(z.string())
  .handler(async ({ input }) =>
    siteAppName({
      host: new URL(input.url).hostname,
      ...(await readSiteNames(input.url)),
    }),
  );

/**
 * Add on the card of a site the directory doesn't list: a web app at the
 * site's origin under the name the card shows, put in the workspace's apps
 * at once, as the directory's Add does, waiting on nothing.
 */
const addSite = base
  .input(
    z.object({
      name: z.string().trim().min(1).max(120),
      url: WebAppAddressSchema,
    }),
  )
  .output(z.object({ slug: z.string() }))
  .handler(async ({ input }) => {
    const host = hostClient().internal;
    const { slug } = await host.apps.setUpSite(input);
    await host.apps.addAppToWorkspace({ slug });
    await host.appStore.appChanged({ slug });
    return { slug };
  });

/** The banner offering to add an app showed on a host, so it doesn't show there again unless the host is forgotten. */
const connectBannerShown = base
  .input(z.object({ host: z.string().min(1) }))
  .handler(({ input }) => {
    noteConnectBannerHost(input.host);
  });

/** The banner's Add didn't add its service, so the banner can show on the host again. */
const connectBannerFailed = base
  .input(z.object({ host: z.string().min(1) }))
  .handler(({ input }) => {
    forgetConnectBannerHosts([input.host]);
  });

/** A directory entry with the icon it is drawn with. */
async function withIcon(entry: ReturnType<typeof getAppCatalog>[number]) {
  const way = catalogWayIn(entry);
  const keyWay = directoryKeyWay(entry);
  const localServer = catalogEntryLocalServer(entry);
  return {
    ...entry,
    // The Chrome extension its page adds, for a service reached only
    // through one.
    ...(way.kind === "extension" && {
      extension: { desktopApp: way.desktopApp, storeId: way.storeId },
    }),
    // Reached only through an app on this computer, so its maker's site is
    // not its to open.
    ...(isDesktopAppOnly(entry) && { desktopAppOnly: true }),
    // Whether setup and the Apps page suggest it on this computer; the
    // entry stays for an app already set up from it.
    offeredHere: isOfferedOn(entry),
    icon: await catalogIconFor(entry),
    // How Connect on the service's page will sign in, so its card names
    // the step it starts before anything is set up.
    signInKind: catalogSignInKind(way),
    // The key its card offers instead of that sign-in, where it lists one.
    ...(keyWay && { keyWay }),
    // What its page lists under that sign-in before anything is set up.
    otherWays: catalogOtherWays(entry),
    // Whether its page and the Apps search offer to connect another account.
    offersAnotherAccount: offersAnotherAccount(entry),
    // The server on this computer its Connect would run, which its card
    // says before anything is set up.
    ...(localServer && { localServer }),
  };
}

/**
 * The icon a directory entry is drawn with: the one the build ships for it, or
 * its Mac app's. An app connected from the entry falls back to the same one,
 * so the service looks the same before and after it is connected.
 */
async function catalogIconFor(
  entry: ReturnType<typeof getAppCatalog>[number],
): Promise<string | undefined> {
  return (await directoryIconFor(entry.slug)) ?? (await macAppIconFor(entry));
}

const InspectorToolSchema = z.object({
  description: z.string(),
  isRead: z.boolean(),
  name: z.string(),
  /** Every parameter, required first. */
  params: z.array(
    z.object({
      description: z.string().optional(),
      enum: z.array(z.string()).optional(),
      name: z.string(),
      required: z.boolean(),
      type: z.string().optional(),
    }),
  ),
  title: z.string().optional(),
});

/** An MCP app's tools as the inspector reads them: which ones only read, and what each takes. */
const inspect = base
  .input(z.object({ slug: AppSlugSchema }))
  .output(z.array(InspectorToolSchema))
  .handler(async ({ errors, input, signal }) => {
    const listed = await inspectorAnswer({
      answer: await hostClient().internal.apps.listMcpTools(
        { slug: input.slug },
        { signal },
      ),
      errors,
      signal,
    });
    return listed.map((tool) => {
      const schema = (tool.inputSchema ?? {}) as {
        properties?: Record<
          string,
          { description?: string; enum?: unknown[]; type?: unknown }
        >;
        required?: string[];
      };
      const required = new Set(schema.required ?? []);
      const params = Object.entries(schema.properties ?? {})
        .map(([name, property]) => ({
          description: property.description,
          enum: Array.isArray(property.enum)
            ? property.enum.filter(
                (value): value is string => typeof value === "string",
              )
            : undefined,
          name,
          required: required.has(name),
          type: typeof property.type === "string" ? property.type : undefined,
        }))
        .toSorted((a, b) => Number(b.required) - Number(a.required));
      return {
        description: tool.description,
        isRead: tool.isRead,
        name: tool.name,
        params,
        title: tool.annotations?.title,
      };
    });
  });

/**
 * Run one tool for the inspector. Refused unless the server marks it as a
 * read, checked here against a fresh listing rather than trusted from the
 * page.
 */
const read = base
  .input(
    z.object({
      args: z.record(z.string(), z.unknown()).default({}),
      slug: AppSlugSchema,
      tool: z.string(),
    }),
  )
  .output(
    z.object({
      /** Pictures the tool returned, as data: URLs. */
      images: z.array(z.string()),
      isError: z.boolean(),
      ms: z.number(),
      text: z.string(),
    }),
  )
  .handler(async ({ errors, input, signal }) => {
    const answer = await inspectorAnswer({
      answer: await hostClient().internal.apps.callMcpTool(
        { args: input.args, slug: input.slug, tool: input.tool },
        { signal },
      ),
      errors,
      signal,
    });
    if (answer.isError) {
      // A tool that refuses may be an app no longer serving: a step undone
      // again puts the app back on its steps, and its page asks for them.
      await hostClient().internal.apps.stepUndoneAfterFailedCall(
        { slug: input.slug },
        { signal },
      );
    }
    return answer;
  });

type InspectorAnswer = Awaited<
  ReturnType<
    ReturnType<typeof hostClient>["internal"]["apps"][
      | "callMcpTool"
      | "listMcpTools"]
  >
>;

/**
 * What an MCP app answered the inspector, or the error the window hears for
 * why it could not, with the app's connection settled to match.
 */
async function inspectorAnswer<A extends InspectorAnswer>({
  answer,
  errors,
  signal,
}: {
  answer: A;
  errors: {
    API_ERROR: (options: { cause?: unknown; message: string }) => Error;
    NOT_FOUND: (options: { message: string }) => Error;
    UNAUTHORIZED: (options: { message: string }) => Error;
  };
  signal?: AbortSignal;
}): Promise<Extract<A, { kind: "answered" }>["value"]> {
  switch (answer.kind) {
    case "answered": {
      return answer.value;
    }
    case "not-found": {
      throw errors.NOT_FOUND({ message: answer.message });
    }
    case "needs-key": {
      // A key that is gone from the store, or held for another address than
      // the manifest names now, leaves the app needing a key: the page asks
      // for one, and nothing is captured as a fault.
      await settleConnection(answer.slug, {
        error: answer.message.slice(0, 300),
        status: "needs-key",
      });
      throw errors.UNAUTHORIZED({ message: answer.message });
    }
    case "failed": {
      const { error, slug } = answer;
      // A server that refuses the sign-in or key the app holds has
      // disconnected it (an expired or revoked sign-in), so the app says so
      // and its page asks again, instead of reading as connected with nothing
      // working behind it. No chat hears of it until someone writes.
      if (error.reason === "unauthorized") {
        await settleConnection(slug, {
          error: error.message.slice(0, 300),
          status: answer.authKind === "oauth" ? "needs-sign-in" : "needs-key",
        });
        throw errors.UNAUTHORIZED({ message: error.message });
      }
      // A server that knows who is asking and refuses anyway (HTTP 403) is
      // missing a permission on its side: the sign-in or key stands, so the app
      // stays as it is and the page shows what the server said.
      if (error.reason === "forbidden") {
        throw new ORPCError("FORBIDDEN", {
          cause: error.cause && fromWireError(error.cause),
          message: error.message,
        });
      }
      // A server that is not there may be an app whose step is undone again
      // (the app quit, its setting turned off): the app goes back on its
      // steps, and its page asks for them.
      await hostClient().internal.apps.stepUndoneAfterFailedCall(
        { reason: error.reason, slug },
        { signal },
      );
      // Carried as the cause so a server that is not there (a desktop app's
      // local server while the app is closed, a service that is down) is
      // known as a network failure: the page offers a retry, and nothing is
      // captured as a fault.
      throw errors.API_ERROR({
        cause: error.cause && fromWireError(error.cause),
        message: error.message,
      });
    }
  }
}

/**
 * Refuse a key or a sign-in when the app's manifest no longer sends it where
 * the card said it would. The manifest is the agent's to rewrite, and the
 * place is half of what the user approved. Every list re-reads, so the card
 * shows the new place for the user to confirm.
 */
async function requireShownOrigin({
  errors,
  origin,
  slug,
}: {
  errors: {
    API_ERROR: (options: { message: string }) => Error;
    NOT_FOUND: (options: { message: string }) => Error;
  };
  origin: string;
  slug: string;
}): Promise<void> {
  const loaded = await hostClient().internal.appStore.loadApp({ slug });
  if (loaded.app === undefined) {
    throw errors.NOT_FOUND({ message: loaded.error.message });
  }
  const current = credentialOrigin(loaded.app.manifest);
  if (current !== origin) {
    await hostClient().internal.appStore.appChanged({ slug });
    throw errors.API_ERROR({
      message: `The app now points at ${current} instead of ${origin}. Check the new address before going on.`,
    });
  }
}

/** An app answered on a card or a page: the chat, for a card, which hears the answer. */
const AnsweredOnCardSchema = z.object({
  /** The chat whose card this was answered on, which hears the answer. */
  chatId: ChatIdSchema.optional(),
  slug: AppSlugSchema,
});

/**
 * Start a sign-in. Hands the authorization page's address back rather than
 * opening it: the window opens it in its own browser, where the callback
 * lands too.
 */
const startOAuth = base
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      /** Where the page opens, so the callback can land the right way. */
      opensIn: z.enum(["app", "external"]).default("app"),
      /** The server origin the card showed the user. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .output(
    z.discriminatedUnion("status", [
      z.object({ status: z.literal("connected") }),
      z.object({ status: z.literal("refused") }),
      /** Set up again from the directory, on its site: the sign-in to start is the site's. */
      z.object({ status: z.literal("set-up-again") }),
      z.object({ status: z.literal("started"), url: z.string() }),
    ]),
  )
  .handler(async ({ errors, input, signal }) => {
    // An app already set up on its site, by a press on another control drawn
    // before the window saw the change, signs in there too, whatever origin
    // the control still showed.
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug: input.slug });
    if (loaded.app !== undefined && loaded.app.manifest.type === "web") {
      return { status: "set-up-again" as const };
    }
    await requireShownOrigin({
      errors,
      origin: input.origin,
      slug: input.slug,
    });
    if (input.chatId !== undefined) {
      await host.chatInfo.waitInChat({
        chatId: input.chatId,
        slug: input.slug,
      });
    }
    if (
      await host.apps.setUpAgainIfUnreachable({ slug: input.slug }, { signal })
    ) {
      return { status: "set-up-again" as const };
    }
    // The callback server is what the provider sends the browser back to, so
    // it has to be up, on a port this redirect names, before the flow starts.
    await startAuthCallbackServer();
    const result = await host.apps.beginMcpOAuth({
      opensIn: input.opensIn,
      redirectUrl: appOAuthRedirectUrl(),
      slug: input.slug,
    });
    if (result.error !== undefined) {
      // A sign-in that cannot start is as much news as one that finished:
      // the conversation asked for it, and is the one to say what now.
      await settleConnection(input.slug, {
        ...(result.error.reason === "client-refused" && { ended: "refused" }),
        error: result.error.message,
        status: "failed",
      });
      // The card says it, from the record just written.
      if (result.error.reason === "client-refused") {
        return { status: "refused" as const };
      }
      // Carried as the cause so a sign-in that could not start because the
      // network is down is not captured as a fault.
      throw errors.API_ERROR({
        cause: result.error.cause && fromWireError(result.error.cause),
        message: result.error.message,
      });
    }
    if (result.begun.alreadyConnected) {
      await announceConnected(input.slug);
      return { status: "connected" as const };
    }
    if (input.opensIn === "app") {
      // The window opens the page in its own browser; the pages the sign-in
      // goes through there are kept out of history until it lands.
      expectSignIn(input.slug, result.begun.authorizationUrl);
    }
    return { status: "started" as const, url: result.begun.authorizationUrl };
  });

/**
 * The user stopped a sign-in that was started: the flow is torn down, so its
 * callback is refused. A sign-in that was still waiting is recorded as
 * stopped, which wakes the chat that asked with the way on (the web, or
 * another try) and puts both on the card. A decline is "Not now", not this.
 */
const cancelOAuth = base
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ input }) => {
    settleSignIn(input.slug);
    const host = hostClient().internal;
    const state = await appOAuthStore.getState(input.slug);
    // Read before the flow is torn down, which forgets it.
    const waiting =
      state !== undefined &&
      (await host.appSignIns.pendingSignIn({ state })) === input.slug;
    if (state !== undefined) {
      await host.appSignIns.cancelMcpOAuth({ state });
    }
    await appOAuthStore.clearTransient(input.slug);
    if (waiting) {
      // The user changed their mind, which nobody needs to hear about.
      await settleConnection(input.slug, { status: "needs-sign-in" });
    }
  });

/** A key as the user gives it, under its label where the app takes several. */
const GivenKeySchema = z.object({
  label: z.string().optional(),
  value: z.string().min(1),
});

/** Refuses keys the app does not take, that cannot be sent, or that cannot be kept. */
function requireKeepable(
  manifest: AppManifest,
  given: z.output<typeof GivenKeySchema>[],
) {
  const slots = appKeySlots(manifest);
  for (const { label, value } of given) {
    const slot = slots.find((entry) => entry.label === label);
    if (slot === undefined) {
      throw new ORPCError("BAD_REQUEST", {
        message:
          "The app asks for different keys than it did. Check which ones before going on.",
      });
    }
    const unsendable = unsendableKey(slot.placement, value);
    if (unsendable !== undefined) {
      throw new ORPCError("BAD_REQUEST", { message: unsendable });
    }
  }
  if (!canSaveKeys()) {
    throw new ORPCError("BAD_REQUEST", { message: KEYS_NOT_SAVABLE });
  }
}

function keptKeys(
  given: z.output<typeof GivenKeySchema>[],
  origin: string,
  hosts: string[],
): Parameters<typeof setAppCredentials>[1] {
  const savedAt = Date.now();
  return given.map((key) => ({
    ...key,
    ...(hosts.length > 0 && { hosts }),
    origin,
    savedAt,
  }));
}

/**
 * Refuses keys whose card or page did not name every address they would go
 * to beside the app's own, and answers those it did, to be kept with them.
 */
async function requireShownHosts({
  errors,
  manifest,
  shown,
  slug,
}: {
  errors: { API_ERROR: (options: { message: string }) => Error };
  manifest: AppManifest;
  shown: string[];
  slug: AppSlug;
}): Promise<string[]> {
  const host = hostClient().internal;
  const keyHosts = await host.apps.keyHosts({ apps: [{ manifest, slug }] });
  const asked = keyHosts.get(slug)?.given ?? [];
  if (asked.some((address) => !shown.includes(address))) {
    await host.appStore.appChanged({ slug });
    throw errors.API_ERROR({
      message: `The app now sends its key to ${asked.join(" and ")} too. Check the new address before going on.`,
    });
  }
  return asked;
}

/**
 * An app's keys, straight into the encrypted store, then the test: the agent
 * wrote the manifest and asked, and a green test is what turns the keys into
 * a connection. The agent hears the outcome, never a key. A key left out
 * stays the one already saved.
 *
 * One given over a key already saved is tested first, and a key the service
 * refuses replaces nothing, so a bad paste leaves the app as it was and only
 * the card or page it was pasted on says so.
 */
const setCredential = base
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      keys: z.array(GivenKeySchema).min(1),
      /** The service's other addresses the card told the user they would go to. */
      hosts: z.array(z.string()).default([]),
      /** Where the card told the user the keys would go. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .output(
    z.object({
      /**
       * `refused` and `failed` kept the saved key in place of the one given,
       * and `refused-again` is the first of them where the service had
       * refused the saved one too. `saved` keeps the one given, whether or
       * not its test connected the app, which the app's connection says.
       */
      outcome: z.enum(["failed", "refused", "refused-again", "saved"]),
    }),
  )
  .handler(async ({ errors, input, signal }) => {
    // A key is approved for the origin the card showed, and goes nowhere
    // else: a manifest pointed elsewhere later asks again.
    await requireShownOrigin({
      errors,
      origin: input.origin,
      slug: input.slug,
    });
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug: input.slug });
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifest, manifestHash } = loaded.app;
    requireKeepable(manifest, input.keys);
    const hosts = await requireShownHosts({
      errors,
      manifest,
      shown: input.hosts,
      slug: input.slug,
    });
    // One saved for another address goes nowhere from here, so there is none to keep.
    const replaces = getAppCredentials(input.slug).some(
      (saved) =>
        saved.origin === input.origin &&
        input.keys.some(({ label }) => label === saved.label),
    );
    const tried = replaces
      ? await host.apps.runAppTest(
          { slug: input.slug, timeoutMs: 60_000, trying: input.keys },
          { signal },
        )
      : undefined;
    if (tried !== undefined) {
      const wasRefused =
        (await host.appStore.readConnection({ slug: input.slug }))
          ?.keyRefused === true;
      if (tried.keyRefused) {
        return { outcome: wasRefused ? "refused-again" : "refused" } as const;
      }
      // One that could not be tested replaces only a key known not to work.
      // The test took a moment, and the manifest is the agent's to rewrite.
      const now = await host.appStore.loadApp({ slug: input.slug });
      if (
        (!tried.passed && !wasRefused) ||
        now.app === undefined ||
        now.app.manifestHash !== manifestHash
      ) {
        return { outcome: "failed" } as const;
      }
    }
    if (input.chatId !== undefined) {
      await host.chatInfo.waitInChat({
        chatId: input.chatId,
        slug: input.slug,
      });
    }
    setAppCredentials(input.slug, keptKeys(input.keys, input.origin, hosts));
    await host.appConnections.forgetAccount({
      answered: tried?.account,
      slug: input.slug,
    });
    const report = tried?.passed
      ? tried
      : await host.apps.runAppTest(
          { slug: input.slug, timeoutMs: 60_000 },
          { signal },
        );
    if (report.passed) {
      await host.appStore.appChanged({
        happened: {
          detail: "the key was tested and works",
          event: "connected",
        },
        slug: input.slug,
      });
      return { outcome: "saved" } as const;
    }
    const failure = report.checks.find((check) => check.status === "fail");
    await host.appStore.appChanged({
      happened: {
        detail: failure?.detail.split("\n")[0],
        event: "failed",
      },
      slug: input.slug,
    });
    return { outcome: "saved" } as const;
  });

/**
 * The user lets an app's saved key go to further addresses of its service,
 * from the card that named them. Each is kept beside every key the app sends,
 * for the origin the card showed, so a new key asks again and a setup pointed
 * elsewhere sends to none of them. The key itself is untouched, and nothing
 * is asked of the service.
 */
const allowKeyHosts = base
  .input(
    z.object({
      /** The chat whose card this was answered on, which hears the answer. */
      chatId: ChatIdSchema.optional(),
      /** The further addresses the card named. */
      hosts: z.array(z.string()).min(1),
      /** Where the card found the key going already. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    const { chatId, hosts, origin, slug } = input;
    if (hosts.some((host) => keyAddress(host) !== host)) {
      throw new ORPCError("BAD_REQUEST", {
        message: "A key goes only to an https address on another computer.",
      });
    }
    await requireShownOrigin({ errors, origin, slug });
    const { appConnections, appStore, chatInfo } = hostClient().internal;
    if (chatId !== undefined) {
      await chatInfo.waitInChat({ chatId, hosts, slug });
    }
    // Read once nothing is left to wait for, so a key saved meanwhile is not
    // written over.
    const loaded = await appStore.loadApp({ slug });
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifest } = loaded.app;
    const labels = appKeySlots(manifest).map(({ label }) => label);
    const sent = getAppCredentials(slug).filter(
      (key) => key.origin === origin && labels.includes(key.label),
    );
    if (
      manifest.type !== "api" ||
      credentialOrigin(manifest) !== origin ||
      sent.length === 0 ||
      sent.length < labels.length
    ) {
      await appStore.appChanged({ slug });
      throw errors.API_ERROR({
        message: `${loaded.app.name} has no saved key to send there.`,
      });
    }
    setAppCredentials(
      slug,
      sent.map((key) => ({
        ...key,
        hosts: [...new Set([...(key.hosts ?? []), ...hosts])],
      })),
    );
    await appConnections.recordHostsAnswered({
      answer: "allowed",
      hosts,
      slug,
    });
    await appStore.appChanged({
      happened: { event: "connected", hosts },
      slug,
    });
  });

/**
 * A new key for a connected app, kept only once it passes the app's test:
 * until then the app goes on using the old one, so a bad paste disconnects
 * nothing. No chat hears of it, since nothing it uses has changed.
 */
const replaceCredential = base
  .input(
    z.object({
      key: GivenKeySchema,
      /** The service's other addresses the page told the user it would go to. */
      hosts: z.array(z.string()).default([]),
      /** Where the page told the user the key would go. */
      origin: z.string().min(1),
      slug: AppSlugSchema,
    }),
  )
  .output(
    z.object({
      outcome: z.enum(["failed", "refused", "replaced"]),
    }),
  )
  .handler(async ({ errors, input, signal }) => {
    const { key, origin, slug } = input;
    await requireShownOrigin({ errors, origin, slug });
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug });
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifestHash, manifest } = loaded.app;
    requireKeepable(manifest, [key]);
    const hosts = await requireShownHosts({
      errors,
      manifest,
      shown: input.hosts,
      slug,
    });
    const report = await host.apps.runAppTest(
      { slug, timeoutMs: 60_000, trying: [key] },
      { signal },
    );
    if (!report.passed) {
      return { outcome: report.keyRefused ? "refused" : "failed" } as const;
    }
    // The test took a moment, and the manifest is the agent's to rewrite.
    const now = await host.appStore.loadApp({ slug });
    if (now.app === undefined || now.app.manifestHash !== manifestHash) {
      return { outcome: "failed" } as const;
    }
    setAppCredentials(slug, keptKeys([key], origin, hosts));
    await host.appConnections.forgetAccount({ answered: report.account, slug });
    await host.appStore.appChanged({ slug });
    return { outcome: "replaced" } as const;
  });

/**
 * The user lets a local app's server run on this machine, from the card or
 * its page. The approval is pinned to the manifest they saw, so one that has
 * come to run something else since the words were shown is refused, and the
 * card shows what it runs now. The test that follows installs the package and
 * starts the server for the first time.
 */
const allow = base
  .input(
    AnsweredOnCardSchema.extend({
      /** What the card said would run (the list's `runs`), for a server it named. */
      allowedToRun: z.string().optional(),
    }),
  )
  .handler(async ({ errors, input, signal }) => {
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug: input.slug });
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifest, name } = loaded.app;
    if (
      manifest.type === "mcp-local" &&
      manifest.runtime !== "bundled" &&
      input.allowedToRun !== describeLocalLaunch(manifest, name)
    ) {
      await host.appStore.appChanged({ slug: input.slug });
      throw errors.API_ERROR({
        message: `${name} now runs ${describeLocalLaunch(manifest, name)}. Check that before you allow it.`,
      });
    }
    if (input.chatId !== undefined) {
      await host.chatInfo.waitInChat({
        chatId: input.chatId,
        slug: input.slug,
      });
    }
    return allowApp(input.slug, loaded.app, signal);
  });

/**
 * Lets the app's server run and tests it. One of the Mac's own apps asks
 * macOS first, raising its prompt while the person is here pressing
 * Connect, and stays unconnected when macOS keeps the app out.
 */
async function allowApp(
  slug: AppSlug,
  { manifest, manifestHash }: { manifest: AppManifest; manifestHash: string },
  signal: AbortSignal | undefined,
): Promise<AppTestReport> {
  const host = hostClient().internal;
  const macApp = bundledMacApp(manifest);
  if (
    macApp !== undefined &&
    (await host.apps.askMacosForBundledApp({ manifest })) === "denied"
  ) {
    const detail = macosRefusalError(macApp);
    await settleConnection(slug, { error: detail, status: "failed" });
    return {
      checks: [{ detail, name: "macos", status: "fail" }],
      passed: false,
      slug,
    };
  }
  await settleConnection(slug, {
    approvedManifestHash: manifestHash,
    status: "needs-approval",
  });
  const report = await host.apps.runAppTest(
    // An install from a registry runs the first time, so this waits on the
    // network rather than on a request to a service that is already up.
    { slug, timeoutMs: 180_000 },
    { signal },
  );
  const failure = report.checks.find((check) => check.status === "fail");
  // Allowed, and the server reads a key the user has yet to give: the same
  // card asks for it, so there is nothing to tell the chat yet.
  if (failure?.name === "credential") {
    return report;
  }
  await host.appStore.appChanged({
    happened: {
      detail: report.passed
        ? manifest.type === "cli"
          ? undefined
          : "its server was installed and started"
        : failure?.detail.split("\n")[0],
      event: report.passed ? "connected" : "failed",
    },
    slug,
  });
  return report;
}

/**
 * A web app's site opened in a tab of the window's browser for its sign-in,
 * or that tab shown again: the browser's cookies are read now, unless the
 * sign-in in that tab already read them, so the sign-in's end can name the
 * other sites it left cookies on.
 */
const startWebSignIn = base
  .input(
    z.object({
      /** Whether the window is loading the app's sign-in page in the tab; false for a tab already on its site. */
      loadsSignIn: z.boolean(),
      slug: AppSlugSchema,
      tab: z.string(),
    }),
  )
  .handler(({ input }) => {
    startSignInCookies(input.slug, input.tab, {
      loadsSignIn: input.loadsSignIn,
    });
  });

/**
 * "Done signing in" on an app's site: the user's word is all there is, since
 * nothing here can see a session in the browser. For a web app it is the
 * whole of the connection, pinned to the manifest as it stands, so a site the
 * agent moves the app to later asks again; the chat is woken the way a
 * finished sign-in wakes it, with the other sites the sign-in left cookies
 * on. For an app that connects directly it is only its site, seen signed in
 * by the person on this computer, and its connection stays as it is.
 */
const markWebSignedIn = base
  .input(AnsweredOnCardSchema)
  .handler(async ({ errors, input }) => {
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug: input.slug });
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifest, manifestHash } = loaded.app;
    if (manifest.type !== "web") {
      await host.apps.recordSiteSeen({
        seen: { by: "person", manifest, manifestHash, state: "signed-in" },
        slug: input.slug,
      });
      return;
    }
    if (input.chatId !== undefined) {
      await host.chatInfo.waitInChat({
        chatId: input.chatId,
        slug: input.slug,
      });
    }
    // The directory's addresses too, for an app set up before it named a
    // sign-in page.
    const entry = catalogEntryForApp(input.slug, manifest);
    const cookieSites = await finishSignInCookies(
      input.slug,
      [manifest.url, manifest.signIn, entry?.home, entry?.signIn].filter(
        (address) => address !== undefined,
      ),
    );
    await settleConnection(input.slug, {
      manifestHash: loaded.app.manifestHash,
      ...(cookieSites.length === 0 ? {} : { signInCookieSites: cookieSites }),
      status: "connected",
    });
  });

/**
 * Connect on a service the directory lists, with no conversation: the
 * directory's own way in, written as an app that waits on the user's
 * sign-in, key, or go-ahead, or connected outright when it wants none.
 * `signsIn` when it waits on a sign-in, which the press that set it up
 * starts. Answers `agent` when the directory cannot finish it alone, for the
 * caller to ask the agent instead. `way` names the one of the service's
 * ways to set it up on, where it is not the first: `site`, from a press on
 * the service's own page, sets a service that signs in directly up on its
 * site, and `token`, from "Use a key instead" on the service's page, sets
 * it up on the key the directory lists beside its sign-in. `add`,
 * from Add on that page, puts the app in the workspace's apps at once,
 * waiting on nothing: a chat that uses it looks at the site and asks for a
 * sign-in only if it loads signed out. `allowedToRun`, from Connect on a
 * card that said what the service's server would run on this computer, is
 * the go-ahead to run it: the app connects once whatever else it waits on
 * is done, with no card asking to allow it.
 */
const setUp = base
  .input(
    z.object({
      add: z.boolean().optional(),
      /** The page Add was pressed on (`setUpFromDirectory`). */
      address: z.string().optional(),
      /**
       * The person's go-ahead to run the service's server on this computer:
       * what the card they pressed Connect on said would run (the entry's
       * `localServer.runs`).
       */
      allowedToRun: z.string().optional(),
      slug: z.string(),
      way: z.string().optional(),
    }),
  )
  .output(
    z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("agent") }),
      z.object({
        kind: z.literal("set-up"),
        signsIn: z.boolean(),
        slug: z.string(),
      }),
    ]),
  )
  .handler(async ({ input, signal }) => {
    const host = hostClient().internal;
    const result = await host.apps.setUpFromDirectory(
      { address: input.address, slug: input.slug, way: input.way },
      { signal },
    );
    if (result.kind === "agent") {
      return result;
    }
    if (input.add === true) {
      await host.apps.addAppToWorkspace({ slug: result.slug });
      await host.apps.dropServiceToSetUp({ service: input.slug });
      await host.appStore.appChanged({ slug: result.slug });
    }
    const loaded = await host.appStore.loadApp({ slug: result.slug });
    const standing = (await host.appStore.readConnection({ slug: result.slug }))
      ?.status;
    if (loaded.app !== undefined && standing !== "connected") {
      const { manifest, manifestHash, name } = loaded.app;
      // A server that runs here is allowed by a Connect pressed on a card
      // that said what runs, and only for the setup those words describe:
      // any other press leaves the go-ahead to the app's own card.
      const isAllowedToRun =
        manifest.type === "mcp-local" &&
        manifest.runtime !== "bundled" &&
        input.allowedToRun === describeLocalLaunch(manifest, name);
      if (standing === "needs-steps") {
        // Nothing runs until the steps are done, when the test that follows
        // the last one finds the go-ahead on record.
        if (isAllowedToRun) {
          await settleConnection(result.slug, {
            approvedManifestHash: manifestHash,
            status: "needs-steps",
          });
        }
      } else if (isAllowedToRun || bundledMacApp(manifest) !== undefined) {
        // One of the Mac's own apps has nothing to give but the go-ahead,
        // and pressing Connect is that: macOS is asked and the app connected
        // now. One that waits on steps (a Mac app to install first) is asked
        // for on its card once they are done.
        await allowApp(result.slug, loaded.app, signal);
      }
    }
    const status = (await host.appStore.readConnection({ slug: result.slug }))
      ?.status;
    return { ...result, signsIn: status === "needs-sign-in" };
  });

/**
 * "Use a key instead" and "Sign in instead" on the set-up card of an app that
 * never connected: the app moved between the sign-in the directory reaches
 * its service by and the key it lists beside it.
 */
const switchWay = base
  .input(z.object({ slug: AppSlugSchema, to: z.enum(["sign-in", "token"]) }))
  .output(z.boolean())
  .handler(({ input }) =>
    hostClient().internal.apps.switchWayIn({ slug: input.slug, to: input.to }),
  );

/**
 * Add and Add key on an app's page: one more connection of the app
 * (`appOffers`), written beside the one it has and waiting on its sign-in or
 * key, which is given under the slug this answers. The app works on as it
 * did, whatever comes of it. `signsIn` when it waits on a sign-in, which the
 * press that added it starts.
 */
const addConnection = base
  .input(z.object({ id: z.string(), slug: AppSlugSchema }))
  .output(z.object({ signsIn: z.boolean(), slug: z.string() }))
  .handler(async ({ errors, input, signal }) => {
    const host = hostClient().internal;
    const added = await host.apps.addWay(
      { id: input.id, slug: input.slug },
      { signal },
    );
    if (added.kind !== "ready") {
      throw errors.API_ERROR({
        message:
          added.kind === "refused"
            ? added.message
            : `${await appName(input.slug)} has no other way to connect.`,
      });
    }
    await host.appStore.appChanged({ slug: added.slug });
    const status = (await host.appStore.readConnection({ slug: added.slug }))
      ?.status;
    return { signsIn: status === "needs-sign-in", slug: added.slug };
  });

/**
 * The person changing how an account looks: the name they call it by and the
 * mark on the app's icon. An email given to an account nobody has named says
 * which account it is, and is kept as that.
 */
const setLook = base
  .input(
    z.object({
      mark: z
        .discriminatedUnion("type", [
          z.object({ type: z.literal("none") }),
          z.object({ emoji: z.string().min(1), type: z.literal("emoji") }),
          z.object({ icon: z.string(), type: z.literal("icon") }),
          z.object({
            /** A square PNG, base64. */
            data: z.string().min(1),
            type: z.literal("picture"),
          }),
        ])
        .optional(),
      name: z.string().trim().max(ACCOUNT_NAME_MAX_LENGTH).optional(),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ input: { mark, name, slug } }) => {
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug });
    const isWhose =
      name !== undefined &&
      /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name) &&
      loaded.app !== undefined &&
      accountLabel(loaded.app, await host.appStore.readConnection({ slug })) ===
        undefined;
    if (isWhose) {
      await host.apps.nameAppAccount({ account: name, slug });
    }
    if (mark !== undefined || (name !== undefined && !isWhose)) {
      await host.apps.setAccountLook({
        change: {
          ...(mark && {
            mark:
              mark.type === "picture"
                ? {
                    bytes: Buffer.from(mark.data, "base64"),
                    type: "picture" as const,
                  }
                : mark,
          }),
          ...(name !== undefined && !isWhose && { name }),
        },
        slug,
      });
    }
    await host.appStore.appChanged({ slug });
  });

/** The person giving an app they added another name: refused for one the directory names. */
const rename = base
  .input(
    z.object({
      name: z.string().trim().min(1).max(APP_NAME_MAX_LENGTH),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ input }) => {
    const host = hostClient().internal;
    await host.apps.renameApp({ name: input.name, slug: input.slug });
    await host.appStore.appChanged({ slug: input.slug });
  });

/**
 * "Not now" on the card. A row asking for X's Grok plan turns the plan down
 * on the cards waiting on it, and leaves the app's own connection, which
 * is its site's. So does one asking for its saved key to go to further
 * addresses, which stays going where it went.
 */
const dismiss = base
  .input(
    z.object({
      /** For a row asking for the app's saved key to go to further addresses. */
      hosts: z.array(z.string()).min(1).optional(),
      /** For a row asking for the Grok plan the app's search runs on. */
      plan: z.literal("grok").optional(),
      slug: AppSlugSchema,
    }),
  )
  .handler(async ({ input }) => {
    if (input.plan !== undefined) {
      await hostClient().internal.appStore.appChanged({
        happened: { event: "declined", plan: input.plan },
        slug: input.slug,
      });
      return;
    }
    if (input.hosts !== undefined) {
      const { appConnections, appStore } = hostClient().internal;
      await appConnections.recordHostsAnswered({
        answer: "declined",
        hosts: input.hosts,
        slug: input.slug,
      });
      await appStore.appChanged({
        happened: { event: "declined", hosts: input.hosts },
        slug: input.slug,
      });
      return;
    }
    await settleConnection(input.slug, { status: "declined" });
  });

/**
 * Take the key or sign-in away; the app stays, for connecting again. An
 * app's slug ends every connection it has, and one connection's name
 * (`asana.api`, or `asana.tools` for the app's own) ends that one. The
 * person asked from the app's page, so the action log keeps it, by the
 * app's name.
 */
const disconnect = base
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ input }) => {
    const { appConnections, appStore } = hostClient().internal;
    const name = await actionName(input.slug);
    if (splitWay(input.slug).way === undefined) {
      await appConnections.disconnectWholeApp({ slug: input.slug });
    } else {
      const { app } = await appStore.loadApp({ slug: input.slug });
      await appConnections.disconnectApp({ slug: app?.slug ?? input.slug });
    }
    recordPersonAction({ did: "disconnected", kind: "app", name });
  });

/** An app as the action log names it, and one of its connections as the `app` command does too. */
async function actionName(slug: string): Promise<string> {
  const name = await appName(slug);
  return splitWay(slug).way === undefined
    ? name
    : `one connection to ${name} (${slug})`;
}

/**
 * The app out of the apps store, with everything the other stores hold about
 * it, and the hosts the connect banner offered its service on forgotten, so
 * the banner can offer it there again. One of its further connections goes
 * alone, and leaves the rest of the app as it is.
 */
const remove = base
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ input }) => {
    const host = hostClient().internal;
    const loaded = await host.appStore.loadApp({ slug: input.slug });
    const name = await actionName(input.slug);
    const entry =
      loaded.app !== undefined && splitWay(input.slug).way === undefined
        ? catalogEntryForApp(input.slug, loaded.app.manifest)
        : undefined;
    await host.appConnections.disconnectWholeApp({
      event: "removed",
      slug: input.slug,
    });
    await host.apps.forgetSharedLook({ slug: input.slug });
    await host.apps.removeApp({ slug: input.slug });
    await host.apps.removeLocalServer({ slug: input.slug });
    await host.appStore.appChanged({ slug: input.slug });
    recordPersonAction({ did: "removed", kind: "app", name });
    if (entry !== undefined) {
      forgetConnectBannerHosts(
        connectBannerHostsOffering({ entry, hosts: readConnectBannerHosts() }),
      );
    }
  });

/** Puts services aside to set up on this computer later, as setup's app step does. */
const addToSetUp = base
  .input(z.object({ services: z.array(z.string()) }))
  .handler(async ({ input }) => {
    await hostClient().internal.apps.addServicesToSetUp({
      services: input.services,
    });
  });

/** Takes a service off the To set up list, as closing its row picked in setup does. */
const dropToSetUp = base
  .input(z.object({ service: z.string().min(1) }))
  .handler(async ({ input }) => {
    await hostClient().internal.apps.dropServiceToSetUp({
      service: input.service,
    });
  });

/**
 * The services whose row under Ready to set up the person closed on this
 * computer, which the Apps page leaves out of what it found here.
 */
const readyToSetUpClosed = base
  .output(z.array(z.string()))
  .handler(() => readReadyToSetUpClosed());

/**
 * Closes a service's row under Ready to set up for good: off those put
 * aside to set up later, and never offered again for being found on this
 * computer or in its browser.
 */
const closeReadyToSetUp = base
  .input(z.object({ service: z.string().min(1) }))
  .handler(async ({ input }) => {
    noteReadyToSetUpClosed(input.service);
    await hostClient().internal.apps.dropServiceToSetUp({
      service: input.service,
    });
  });

/** The red/green loop, from the app's page. */
const test = base
  .input(z.object({ slug: AppSlugSchema }))
  .handler(async ({ input, signal }) => {
    const host = hostClient().internal;
    const report = await host.apps.runAppTest(
      { slug: input.slug, timeoutMs: 60_000 },
      { signal },
    );
    await host.appStore.appChanged({ slug: input.slug });
    return report;
  });

const execFileAsync = promisify(execFile);

/** A step of an app's way as its card draws it: its words, where it stands, and what its button does. */
const AppStepSchema = z.object({
  /** What the step's button does; none for a step with nothing to press. */
  action: z
    .discriminatedUnion("kind", [
      /** Opens a page, shown by its host beside the button. */
      z.object({ host: z.string(), kind: z.literal("open") }),
      z.object({ kind: z.literal("open-app") }),
      z.object({ kind: z.literal("confirm") }),
    ])
    .optional(),
  /** The step's place among its way's steps, which `takeStep` names it by. */
  index: z.number(),
  /** The button's words, where the directory gives them. */
  label: z.string().optional(),
  state: z.enum(["done", "later", "next"]),
  text: z.string(),
});

/** When the package an app's server is installed from was first published, or null where its registry does not say. */
const packagePublished = base
  .input(z.object({ slug: AppSlugSchema }))
  .output(z.number().nullable())
  .handler(async ({ input }) => {
    const loaded = await hostClient().internal.appStore.loadApp({
      slug: input.slug,
    });
    if (loaded.app === undefined) {
      return null;
    }
    const { manifest } = loaded.app;
    if (
      manifest.type !== "mcp-local" ||
      manifest.runtime === "app" ||
      manifest.runtime === "bundled"
    ) {
      return null;
    }
    return (
      (await packageFirstPublished(manifest.package, manifest.runtime)) ?? null
    );
  });

/**
 * The steps of the way an app was set up on, each as it stands on this
 * computer now, or none for an app with no steps. Reading them is what
 * connects an app whose steps are all done (`appSteps`), so the card asks
 * again when the window comes back to the front and on Check again.
 */
const steps = base
  .input(
    z.object({
      slug: AppSlugSchema,
      /** The steps with nothing to check whose button was pressed in this window. */
      taken: z.array(z.number()).optional(),
    }),
  )
  .output(z.array(AppStepSchema).optional())
  .handler(async ({ input, signal }) => {
    const states = await hostClient().internal.apps.appSteps(
      { slug: input.slug, taken: input.taken, timeoutMs: 60_000 },
      { signal },
    );
    return states?.map(({ index, state, step }) => {
      const { action } = step;
      const shown =
        action === undefined
          ? undefined
          : "open" in action
            ? { host: new URL(action.open).host, kind: "open" as const }
            : "openApp" in action
              ? { kind: "open-app" as const }
              : "confirm" in action
                ? { kind: "confirm" as const }
                : undefined;
      return {
        ...(shown && { action: shown }),
        index,
        ...(step.label !== undefined && { label: step.label }),
        state,
        text: step.text,
      };
    });
  });

/**
 * A press on a step's button: opens the page or the app the step names in
 * the directory. The window names only the step, never an address.
 */
const takeStep = base
  .input(z.object({ index: z.number(), slug: AppSlugSchema }))
  .handler(async ({ context, errors, input }) => {
    const loaded = await hostClient().internal.appStore.loadApp({
      slug: input.slug,
    });
    if (loaded.app === undefined) {
      throw errors.NOT_FOUND({ message: loaded.error.message });
    }
    const { manifest, name, slug } = loaded.app;
    const step = wayOfApp(slug, manifest, name)?.steps[input.index];
    const action = step?.action;
    if (step === undefined || action === undefined) {
      return;
    }
    if ("open" in action) {
      await openExternal(action.open);
    } else if ("openApp" in action && process.platform === "darwin") {
      await execFileAsync("/usr/bin/open", ["-b", action.openApp]);
      showStepBeside(action.openApp, step, {
        index: input.index,
        name,
        opener: getCallingWindow(context.webContentsId),
        slug,
      });
    }
  });

/** The card of steps that is up for a step taken in another app, with the app and the step. */
let stepsCard: undefined | { card: StepsWindow; index: number; slug: string };

/** Closes the card of steps beside the other app, for Cancel on the card in the window that waits on it. */
const closeStepsCard = base.handler(() => {
  stepsCard?.card.close();
});

/**
 * Puts the step's words beside the window of the app it was just opened in,
 * where the person takes it, until its check passes. Reading the steps is
 * what connects an app whose last step is done (`appSteps`), so the card
 * asking is what finishes the setup while the person is still in that app.
 */
function showStepBeside(
  bundleId: string,
  step: NonNullable<ReturnType<typeof wayOfApp>>["steps"][number],
  {
    index,
    name,
    opener,
    slug,
  }: {
    index: number;
    name: string;
    opener: BrowserWindow | null;
    slug: string;
  },
) {
  const title = `Connect ${name}`;
  const card = openStepsWindow(
    step.inApp ? { steps: step.inApp, title } : { line: step.text, title },
    {
      beside: { bundleId },
      onAction: (pressed) => {
        if (pressed === "back") {
          card?.close();
          focusAppWindow();
        }
      },
      onClosed: () => {
        if (stepsCard?.card === card) {
          stepsCard = undefined;
          publisher.publish("apps.steps-card-changed", null);
        }
      },
      opener,
      watch: async () => {
        // A step nothing can check is tried as done on each look, which
        // starts a server the person has let run. Only the app connecting
        // says it was.
        const states = await hostClient().internal.apps.appSteps({
          slug,
          timeoutMs: 60_000,
          ...(!step.check && { taken: [index] }),
        });
        const state = states?.find((each) => each.index === index);
        if (
          !states ||
          (state && (state.state !== "done" || step.check === undefined))
        ) {
          return undefined;
        }
        return {
          button: { action: "back", label: `Back to ${APP_NAME}` },
          // A connected app's list leaves out the steps that came before
          // it connected.
          done: state
            ? `Done. The next step is in ${APP_NAME}.`
            : `${name} is connected.`,
          ...(state && { isPartway: true }),
          title,
        };
      },
    },
  );
  if (card) {
    stepsCard = { card, index, slug };
    publisher.publish("apps.steps-card-changed", null);
  }
}

export const apps = {
  addConnection,
  addSite,
  addToSetUp,
  allow,
  allowKeyHosts,
  cancelOAuth,
  catalogByMeaning,
  connectBannerAt,
  connectBannerFailed,
  connectBannerShown,
  serviceAt,
  disconnect,
  dismiss,
  dropToSetUp,
  closeReadyToSetUp,
  closeStepsCard,
  fromBrowser,
  iconLooks,
  inspect,
  list,
  live,
  markWebSignedIn,
  measureIcons,
  onThisMac,
  openedOnThisMac,
  packagePublished,
  readyToSetUpClosed,
  read,
  remove,
  rename,
  setLook,
  replaceCredential,
  setCredential,
  setUp,
  siteNameAt,
  startOAuth,
  startWebSignIn,
  steps,
  switchWay,
  takeStep,
  test,
};
