import { type WorkspaceAppsConfig } from "../../types";
import {
  accountPictureUrl,
  publicPictureUrl,
} from "@instrument-org/shared/app-icon";
import { byUse } from "@instrument-org/shared/app-order";
import { z } from "zod";

import { type DeviceId } from "../../schemas/device-id";
import { workspacePlaces } from "../workspace-places";
import { accountLabel } from "./account";
import {
  type AccountLook,
  accountLooks,
  accountPictureSource,
  nextIconColor,
} from "./account-look";
import { AppStatusSchema, statusOf } from "./app-status";
import { withAccount } from "./app-title";
import { splitWay } from "./app-ways";
import {
  catalogEntryForApp,
  catalogKeyHelp,
  isListedAddress,
  appBundleFor,
  isPackageInDirectory,
} from "./catalog";
import { directoryKeyWay } from "./catalog-setups";
import { commandSignInFor, isServicesOnlyApp } from "./command-sign-ins";
import { isConnected } from "./connection";
import { AppConnectionSchema } from "./connection-record";
import {
  keyOrigins,
  otherKeyHosts,
  sentAppKeys,
  shownAppKeys,
} from "./credential-origin";
import { readDirectoryIcons } from "./directory-icon";
import {
  computersConnectedOn,
  connectedElsewhereClauses,
  signInsOn,
} from "./elsewhere";
import { findAppIcon, pictureVersion } from "./icon";
import { appIconUrl } from "./icon-address";
import {
  connectingAsksMacos,
  connectionsAsMacosSays,
  macAppFoldersToChoose,
} from "./mac-app";
import { type AppManifest } from "./manifest";
import { describeLocalLaunch } from "./mcp/local-server";
import { type AppOffer, appOffers } from "./offers";
import { credentialOrigin } from "./origin-bound";
import { appHomeFor, appSiteFor } from "./site";
import {
  type AppInfo,
  listApps,
  listServicesToSetUp,
  listWays,
  removedApps,
} from "./store";
import { isXApp } from "./x-site";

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
  /** What the app is called, its service's name for each account of one (`appTitle`). */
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
    /** Whether connecting it has the person choose the app's folder in the Mac's own panel. */
    asksForFolder: z.boolean(),
    /** Whether connecting it has macOS ask the person, so a failure is macOS refusing. */
    asksMacos: z.boolean(),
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

/** An app a list shows, or one of its further connections (`ways`). */
export type AppListItem = z.output<typeof AppConnectionItemSchema> & {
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

/** An account's look as the window draws it. */
function lookFor(
  app: AppInfo,
  account: string | undefined,
  look: AccountLook | undefined,
  nextColor: string,
): z.output<typeof AccountLookSchema> {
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
      return {
        ...named,
        ...(look?.picture && {
          picture: accountPictureUrl({
            slug: app.slug,
            version: pictureVersion(look.picture),
          }),
        }),
        isChosen: true,
      };
    }
    case undefined: {
      const source = accountPictureSource(app, account);
      if (source === undefined || "site" in source) {
        return { ...named, ...source, isChosen: false };
      }
      return {
        ...named,
        isChosen: false,
        picture: publicPictureUrl(source.picture),
      };
    }
  }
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

export const AppListSchema = z.object({
  apps: z.array(AppListItemSchema),
  /**
   * Command lines that give chats their sign-in and are no app of their own
   * in a list: one beside another app of its service, or not connected here.
   * Their service's page and the card asking for them show them.
   */
  commandLines: z.array(AppListItemSchema),
  /**
   * The Mac's own apps, by their slugs in the directory, set up or not, that
   * connecting has the person choose the folder of in the Mac's own panel.
   */
  foldersToChoose: z.array(z.string()),
  invalid: z.array(z.object({ message: z.string(), slug: z.string() })),
  /** What the removed apps whose account was known were called, by slug: "Mercury · Northwind". */
  removed: z.record(z.string(), z.string()),
  /** The directory's services the person means to set up on this computer, oldest first. */
  toSetUp: z.array(z.string()),
  /**
   * How much each app is used, by slug, an AI's by its service's (`appUse`):
   * the order `apps` is in. Empty until it is first worked out.
   */
  use: z.record(z.string(), z.number()),
});

/** The apps the workspace lists, as every window draws them. */
export type AppList = z.output<typeof AppListSchema>;

const withHosts = (credentialHosts: string[]) =>
  credentialHosts.length === 0 ? {} : { credentialHosts };

const withKeyHosts = (keyHosts: string[]) =>
  keyHosts.length === 0 ? {} : { keyHosts };

/**
 * The further addresses of an app's service its key goes to: those one given
 * now would go to as well (`given`), and those the saved one goes to
 * (`saved`), none where no key is saved.
 */
async function keyHostsOf(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  { manifest, slug }: AppInfo,
) {
  const own = credentialOrigin(manifest);
  const saved =
    manifest.type === "api" &&
    (await sentAppKeys(apps, slug, manifest)).length > 0
      ? (await keyOrigins(apps, slug, manifest)).filter(
          (origin) => origin !== own,
        )
      : [];
  return { given: await otherKeyHosts(apps, slug, manifest), saved };
}

/** The directory's shipped icons, by slug, each the file it is in, read once. */
let shippedIcons: Promise<Map<string, string>> | undefined;

/** Those in `dir`; none in a build without the folder, which draws every service from its site. */
function directoryIcons(dir: string | undefined) {
  if (dir === undefined) {
    return new Map<string, string>();
  }
  shippedIcons ??= readDirectoryIcons(dir).catch(() => new Map());
  return shippedIcons;
}

/** The apps the workspace lists, as every window draws them. */
export async function readAppList(apps: WorkspaceAppsConfig): Promise<AppList> {
  const places = workspacePlaces();
  const [{ apps: present, invalid }, ways] = await Promise.all([
    listApps(),
    listWays(),
  ]);
  const connections = await connectionsAsMacosSays(
    present,
    await apps.connections.list(),
  );
  const computers = await computersConnectedOn(present);
  const elsewhere = connectedElsewhereClauses(computers);
  const looks = await accountLooks(apps, present);
  const icons = {
    directoryIcons: await directoryIcons(places.directoryIconsDir),
    macIconStyle: apps.macIconStyle?.(),
  };
  const nextColor = nextIconColor(looks.values());
  const foldersToChoose = await macAppFoldersToChoose();
  const items = await Promise.all(
    [...present, ...ways].map(async (app) => {
      const connection = connections[app.slug];
      const status = statusOf(connection, app.manifestHash);
      const elsewhereClause =
        status === "connected" ? undefined : elsewhere.get(app.slug);
      const entry = catalogEntryForApp(app.slug, app.manifest);
      const signIn = commandSignInFor(app.manifest);
      const account = accountLabel(app, connection);
      const keyHosts = await keyHostsOf(apps, app);
      const shownKeys = await shownAppKeys(apps, app.slug, app.manifest);
      const ownIcon = await findAppIcon(app.slug);
      const icon = appIconUrl(
        { ...app, ownIconVersion: ownIcon && pictureVersion(ownIcon) },
        icons,
      );
      const listed = {
        ...(account ? { account } : {}),
        look: lookFor(
          app,
          account,
          looks.get(splitWay(app.slug).app),
          nextColor,
        ),
        connection,
        credentialOrigin: credentialOrigin(app.manifest),
        ...withHosts(keyHosts.given),
        ...withKeyHosts(keyHosts.saved),
        ...(elsewhereClause === undefined
          ? {}
          : {
              connectedOn: (computers.get(app.slug) ?? []).map(
                ({ computer }) => computer,
              ),
              elsewhere: elsewhereClause,
            }),
        hasCredential: shownKeys.hasKey,
        keys: shownKeys.keys,
        ...(app.neverConnected && { neverConnected: true }),
        ...(app.neverConnected &&
          splitWay(app.slug).way === undefined &&
          (app.manifest.type === "api" || app.manifest.type === "mcp") &&
          entry !== undefined &&
          directoryKeyWay(entry) !== undefined && { hasOtherWays: true }),
        home: appHomeFor(app.slug, app.manifest),
        ...(icon !== undefined && { icon }),
        name:
          signIn !== undefined && isServicesOnlyApp(signIn, present)
            ? (entry?.name ?? app.name)
            : app.name,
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
            asksForFolder:
              manifest.runtime === "bundled" &&
              foldersToChoose.includes(manifest.package),
            asksMacos: connectingAsksMacos(manifest),
            authKind: manifest.auth.kind,
            bundled: manifest.runtime === "bundled",
            endpoint: manifest.package,
            inApp: manifest.runtime === "app",
            inDirectory:
              manifest.runtime === "app" ||
              manifest.runtime === "bundled" ||
              (manifest.runtime === "bundle"
                ? manifest.macApp !== undefined &&
                  appBundleFor(manifest.macApp) !== undefined
                : isPackageInDirectory({
                    package: manifest.package,
                    runtime: manifest.runtime,
                  })),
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
        !isServicesOnlyApp(signIn, present))
    );
  };
  const use = apps.appUse?.() ?? {};
  return {
    apps: byUse(
      use,
      present.filter((app) => !isCommandLine(app)).flatMap(itemOf),
    ),
    commandLines: present.filter(isCommandLine).flatMap(itemOf),
    foldersToChoose,
    invalid,
    removed: Object.fromEntries(
      [...(await removedApps())].map(([slug, { account, name }]) => [
        slug,
        withAccount(name, account),
      ]),
    ),
    toSetUp: await listServicesToSetUp(),
    use,
  };
}

export const AppStandingsSchema = z.array(
  z.object({
    account: z.string().optional(),
    current: z.boolean(),
    slug: z.string(),
    status: z.string(),
  }),
);

/**
 * Where each of the workspace's apps stands on another of its computers,
 * as that computer last published it: its status there, the account, and
 * whether it stands for the app's setup as it is here (`current`), since
 * one on an earlier setup may be for another site. An app with several
 * connections is one row, connected where any of them is. Apps not in the
 * workspace's store are left out.
 */
export async function appStandingsOn(
  device: DeviceId,
): Promise<z.output<typeof AppStandingsSchema>> {
  const [{ apps }, ways, standings] = await Promise.all([
    listApps(),
    listWays(),
    signInsOn(device),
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
      stood.find((each) => each.current && each.status === "connected") ??
      stood[0];
    return shown ? [shown] : [];
  });
}
