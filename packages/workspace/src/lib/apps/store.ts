import { APP_NAME, WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import { err, ok, type Result } from "neverthrow";
import { createHash } from "node:crypto";
import path from "node:path";
import { omit } from "radashi";
import { z } from "zod";

import { type DeviceId, DeviceIdSchema } from "../records/device-id";
import { heldStore, type WorkspacePlace } from "../synced-store/held-stores";
import {
  openSyncedStore,
  type SyncedStore,
} from "../synced-store/synced-store";
import { type SyncedOp } from "../synced-store/synced-record";
import { macAppNamed } from "../mac-apps/bundled-apps";
import { getWorkspaceConfig } from "../workspace-config";
import { publisher } from "../../rpc/publisher";
import { APP_COMMAND } from "../../model-text/commands/app-command";
import { macAppGuide } from "../../model-text/guides/mac-app-guide";
import {
  type AppFile,
  appFileOf,
  isOwnSetupKey,
  unusedAppName,
} from "./app-file";
import { type AppCatalogEntry, catalogEntryForApp } from "./catalog";
import {
  type AppManifest,
  AppManifestSchema,
  manifestHash,
  type AppSlug,
  AppSlugSchema,
} from "./manifest";
import { isXApp } from "./x-site";
import { splitWay, WAY_WORDS, WAY_IDS, type WayId } from "./app-ways";

/**
 * The workspace's apps: the `apps` synced store (`docs/architecture/synced-stores.md`),
 * each device appending to its own `.instrument/devices/<device>/apps.jsonl`.
 * An app is one key, `app/<slug>`, whose value is its name, its setup (the
 * manifest, with every key this build does not read kept beside it) and its
 * guide; its own icon, when it has one, is a key of its own, `icon/<slug>`,
 * so a change to the guide never writes the icon's bytes again.
 *
 * The slug is the app's identity, since the credential store and the
 * connection record are keyed by it. Nothing writes an app but the
 * `instrument app` command, the Apps page, the launch that takes in the
 * folders earlier builds kept, and a Grok plan sign-in, which sets up X
 * where no app is on its site (`grokPlanSignedInHere`).
 *
 * A new app starts in this computer's own store (`localAppsStore`), of the
 * same shape and never synced, and moves to the workspace's once it
 * connects (`shareConnectedApp`), so one set up and left before connecting
 * reaches no other computer. Every read here looks in both, the workspace's
 * first, so an app is found by its slug wherever it is.
 */

/** The store's file name, before `.jsonl`. */
const APPS_DOMAIN = "apps";

const APP_PREFIX = "app/";
const ICON_PREFIX = "icon/";
const SIGN_IN_PREFIX = "sign-in/";
const TO_SET_UP_PREFIX = "to-set-up/";
/**
 * `connected/<slug>`: the app has connected on some computer since it was
 * set up, or the person added it to the workspace's apps from its site
 * (`addAppToWorkspace`), written once, the first time. A key of its own, so
 * a build that rewrites the app's own key never drops it.
 */
const CONNECTED_PREFIX = "connected/";
/**
 * In this computer's own store alone. `forgot/<slug>`: when the removal of
 * an app that this computer last dealt with was made, so each is dealt with
 * once. The other key says it has looked for removals before.
 */
const FORGOT_PREFIX = "forgot/";
const LOOKED_FOR_REMOVED_KEY = "looked-for-removed";

/**
 * An app's value in the store. Loose, so a field a newer build adds goes
 * back out as it came in when this build rewrites the app.
 */
const AppValueSchema = z.looseObject({
  guide: z.string().default(""),
  name: z.string().min(1),
  /** What `APP.md`'s front matter held but its `id`: the manifest, and any key this build does not read. */
  setup: z.record(z.string(), z.unknown()).default({}),
});

type AppValue = z.output<typeof AppValueSchema>;

const AppIconValueSchema = z.object({
  /** The icon's bytes, base64. */
  data: z.string().min(1),
  fileName: z.enum(["icon.svg", "icon.png"]),
});

export type AppIconValue = z.output<typeof AppIconValueSchema>;

export interface AppInfo {
  /** Kept on this computer alone: set up here and not connected yet. */
  local?: true;
  /**
   * Neither connected on any computer nor added by the person since it was
   * set up: one kept here alone, or one a build before this one shared
   * before it connected.
   */
  neverConnected?: true;
  manifest: AppManifest;
  /** What the connection record is pinned to: the manifest as the store has it. */
  manifestHash: string;
  /** What the person calls it. */
  name: string;
  /** The app's own slug, or the app's with one of its ways (`app-ways.ts`). */
  slug: AppSlug;
  /** The further ways its setup holds, where it is an app with any. */
  ways?: WayId[];
}

interface AppLoadError {
  message: string;
  reason: "invalid-manifest" | "invalid-slug" | "not-found";
}

/** The apps store of the workspace this process runs, or of the one `place` names. */
export function appsStore(place?: WorkspacePlace): Promise<SyncedStore> {
  return heldStore(APPS_DOMAIN, place);
}

/** This computer's own stores, by folder, each opened on first use. */
const localStores = new Map<string, Promise<SyncedStore>>();

/**
 * This computer's own apps store, in the workspace's machine folder: the
 * apps set up here that have not connected yet, and the services the person
 * means to set up here (`to-set-up/<service>`). Only this computer writes
 * it and no other reads it, so nothing in it is watched.
 */
export function localAppsStore(): Promise<SyncedStore> {
  const { deviceId, workspaceMachineDir } = getWorkspaceConfig();
  const devicesDir = path.join(
    workspaceMachineDir,
    WORKSPACE_MACHINE_ENTRIES.localApps,
  );
  let store = localStores.get(devicesDir);
  if (!store) {
    store = openSyncedStore({
      device: deviceId,
      devicesDir,
      domain: APPS_DOMAIN,
      watch: false,
    });
    localStores.set(devicesDir, store);
    // A store that failed to open is opened again by the next caller.
    store.catch(() => {
      if (localStores.get(devicesDir) === store) {
        localStores.delete(devicesDir);
      }
    });
  }
  return store;
}

/**
 * The store that has the app: the workspace's, or this computer's own while
 * the app has not connected.
 */
async function storeHolding(slug: AppSlug): Promise<SyncedStore | undefined> {
  const workspace = await appsStore();
  if (workspace.get(appKey(slug)) !== undefined) {
    return workspace;
  }
  const local = await localAppsStore();
  return local.get(appKey(slug)) === undefined ? undefined : local;
}

/** Whether the app is this computer's alone, set up here and not connected yet. */
export async function isLocalApp(slug: AppSlug): Promise<boolean> {
  return (await storeHolding(slug)) === (await localAppsStore());
}

/**
 * Makes the changes `make` answers for the store as it is, after every write
 * asked for before it has landed: the workspace's store unless `into` names
 * this computer's.
 */
async function writeApps<T>(
  make: (store: SyncedStore) => { ops: SyncedOp[]; result: T },
  into?: SyncedStore,
): Promise<T> {
  const store = into ?? (await appsStore());
  return store.exclusive(async () => {
    await store.caughtUp();
    const { ops, result } = make(store);
    await store.apply(ops);
    return result;
  });
}

function appValueOf(value: unknown): AppValue | undefined {
  const parsed = AppValueSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** An app's key in the store, which its ways share. */
export function appKey(slug: AppSlug): string {
  return `${APP_PREFIX}${splitWay(slug).app}`;
}

/** A further way as an app's setup holds it: its manifest, with a guide of its own. */
const WaySetupSchema = z.looseObject({ guide: z.string().default("") });

const WaysSchema = z.record(z.string(), z.unknown());

/** The further ways an app's setup holds, by id, each as it was found. */
function waysIn(setup: Record<string, unknown>): Record<string, unknown> {
  return WaysSchema.safeParse(setup.ways).data ?? {};
}

/**
 * What the store holds for an app, or for one of its further ways as if it
 * were an app: the app's name, and the way's own setup and guide.
 */
function valueIn(store: SyncedStore | undefined, slug: AppSlug) {
  const value = appValueOf(store?.get(appKey(slug)));
  const { way } = splitWay(slug);
  if (value === undefined || way === undefined) {
    return value;
  }
  const found = WaySetupSchema.safeParse(waysIn(value.setup)[way]);
  if (!found.success) {
    return undefined;
  }
  const { guide, ...setup } = found.data;
  return {
    guide,
    name: value.name,
    setup: {
      ...(value.setup.service !== undefined && {
        service: value.setup.service,
      }),
      ...setup,
    },
  };
}

/** Writes `value` for an app, or into its app for one of its ways. */
function setOp(store: SyncedStore, slug: AppSlug, value: AppValue): SyncedOp {
  const key = appKey(slug);
  const { app, way } = splitWay(slug);
  if (way === undefined) {
    return { key, t: "set", value };
  }
  const held = appValueOf(store.get(key));
  if (!held) {
    throw new Error(`No app is "${app}", so there is none to add a way to.`);
  }
  return {
    key,
    t: "set",
    value: {
      ...held,
      setup: {
        ...held.setup,
        ways: {
          ...waysIn(held.setup),
          [way]: { ...value.setup, guide: value.guide },
        },
      },
    },
  };
}

/** An app's icon's key in the store. */
function appIconKey(slug: AppSlug): string {
  return `${ICON_PREFIX}${splitWay(slug).app}`;
}

/** What the store holds for an app, read the way an `APP.md` was. */
function readValue(slug: string, value: AppValue) {
  return appFileOf(
    { ...value.setup, id: slug },
    { guide: value.guide, what: `${slug}'s setup` },
  );
}

/**
 * The value an app is written as: its name, its setup with every key found
 * with it kept, and its guide.
 */
function appValue({
  app,
  kept,
  name,
}: {
  app: AppFile;
  /** The value it replaces, whose fields this build does not write are kept. */
  kept?: AppValue;
  name: string;
}): AppValue {
  return {
    ...kept,
    guide: app.guide.trim(),
    name,
    setup: { ...app.others, ...app.manifest },
  };
}

/**
 * Every app in the store, by name. One whose setup this build cannot read is
 * returned separately, so callers (the Apps screen, `instrument app list`)
 * can say so instead of letting the app disappear.
 */
export async function listApps(): Promise<{
  apps: AppInfo[];
  invalid: { message: string; slug: string }[];
}> {
  const workspace = await appsStore();
  const local = await localAppsStore();
  const apps: AppInfo[] = [];
  const invalid: { message: string; slug: string }[] = [];
  const entries = [
    ...[...workspace.entries(APP_PREFIX)].map(
      ([key, raw]) => [key, raw, false] as const,
    ),
    // One the workspace has too, set up on another computer meanwhile, is
    // the workspace's.
    ...[...local.entries(APP_PREFIX)].flatMap(([key, raw]) =>
      workspace.get(key) === undefined ? [[key, raw, true] as const] : [],
    ),
  ];
  for (const [key, raw, isLocal] of entries) {
    const slug = key.slice(APP_PREFIX.length);
    const value = appValueOf(raw);
    if (!value) {
      invalid.push({ message: `"${slug}" has no name.`, slug });
      continue;
    }
    const read = readValue(slug, value);
    if (read.kind === "app") {
      apps.push({
        ...appInfoOf(value.name, read.app),
        ...(isLocal && { local: true as const }),
        ...((isLocal || !hasConnected(workspace, slug)) && {
          neverConnected: true as const,
        }),
      });
    } else if (read.kind === "invalid") {
      invalid.push({ message: read.message, slug });
    }
  }
  return {
    apps: apps.toSorted(
      (a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug),
    ),
    invalid: invalid.toSorted((a, b) => a.slug.localeCompare(b.slug)),
  };
}

/**
 * Whether the app has connected on any computer: its `connected/` key, or a
 * computer's published standing that says so, for one connected under a
 * build before the key and not since.
 */
function hasConnected(workspace: SyncedStore, slug: string): boolean {
  if (workspace.get(`${CONNECTED_PREFIX}${slug}`) !== undefined) {
    return true;
  }
  for (const [key, raw] of workspace.entries(SIGN_IN_PREFIX)) {
    if (
      key.endsWith(`/${slug}`) &&
      PublishedSignInSchema.safeParse(raw).data?.status === "connected"
    ) {
      return true;
    }
  }
  return false;
}

/** Records that the app has connected or was added, once: what keeps it listed should its sign-in lapse everywhere later. */
export async function markConnected(slug: AppSlug): Promise<void> {
  await writeApps((store) => ({
    ops: connectedMark(store, slug),
    result: undefined,
  }));
}

/**
 * The write that marks an app as having connected, where nothing has yet and
 * the workspace has the app: one kept here alone has nothing to mark.
 */
function connectedMark(store: SyncedStore, slug: AppSlug): SyncedOp[] {
  const key = `${CONNECTED_PREFIX}${splitWay(slug).app}`;
  return store.get(key) === undefined && store.get(appKey(slug)) !== undefined
    ? [{ key, t: "set", value: { at: Date.now() } }]
    : [];
}

/** One app by its id. */
export async function loadApp(
  rawSlug: string,
): Promise<Result<AppInfo, AppLoadError>> {
  const slugResult = AppSlugSchema.safeParse(rawSlug);
  if (!slugResult.success) {
    return err({
      message: `"${rawSlug}" is not an app id (lowercase letters, digits, and hyphens).`,
      reason: "invalid-slug",
    });
  }
  const slug = slugResult.data;
  const store = await storeHolding(slug);
  const value = valueIn(store, slug);
  if (!value) {
    const { app, way } = splitWay(slug);
    return err({
      message:
        way !== undefined && store !== undefined
          ? `"${app}" has no ${WAY_WORDS[way]} set up.`
          : `No app is "${slug}". \`${APP_COMMAND.name} list\` lists the apps set up here.`,
      reason: "not-found",
    });
  }
  const read = readValue(slug, value);
  const workspace = await appsStore();
  const isLocal = store !== workspace;
  return read.kind === "app"
    ? ok({
        ...appInfoOf(value.name, read.app),
        ...(isLocal && { local: true as const }),
        ...((isLocal || !hasConnected(workspace, slug)) && {
          neverConnected: true as const,
        }),
      })
    : err({
        message:
          read.kind === "invalid" ? read.message : `"${slug}" is not an app.`,
        reason: "invalid-manifest",
      });
}

/** The app's guide, or nothing where it has none. */
export async function readAppGuide(slug: AppSlug): Promise<null | string> {
  const value = valueIn(await storeHolding(slug), slug);
  const guide = value?.guide.trim() ?? "";
  return guide === "" ? null : `${guide}\n`;
}

/**
 * The app's setup as the store has it: the manifest and every key kept with
 * it, whether or not this build can read them as a manifest.
 */
export async function readAppSetup(
  slug: AppSlug,
): Promise<Record<string, unknown> | undefined> {
  return valueIn(await storeHolding(slug), slug)?.setup;
}

/** Writes the app's guide, keeping everything else about it. */
export async function writeAppGuide(slug: AppSlug, guide: string) {
  await writeApps(
    (store) => {
      const value = valueIn(store, slug);
      if (!value) {
        throw new Error(`No app is "${slug}", so there is no guide to write.`);
      }
      return {
        ops: [setOp(store, slug, { ...value, guide: guide.trim() })],
        result: undefined,
      };
    },
    await storeHolding(slug),
  );
}

/**
 * Writes the app's setup whole, keeping its name and guide: what `setup`
 * holds becomes the manifest, with any key the manifest does not have kept
 * beside it. Throws, writing nothing, for a setup that is not a manifest.
 */
export async function writeAppSetup(
  slug: AppSlug,
  setup: Record<string, unknown>,
): Promise<AppManifest> {
  return writeApps(
    (store) => {
      const value = valueIn(store, slug);
      if (!value) {
        throw new Error(`No app is "${slug}", so there is no setup to write.`);
      }
      const read = appFileOf(
        { ...omit(setup, ["id"]), id: slug },
        { guide: value.guide, what: "The setup" },
      );
      if (read.kind !== "app") {
        throw new Error(
          read.kind === "invalid" ? read.message : "the setup names no app.",
        );
      }
      return {
        ops: [
          setOp(
            store,
            slug,
            appValue({ app: read.app, kept: value, name: value.name }),
          ),
        ],
        result: read.app.manifest,
      };
    },
    await storeHolding(slug),
  );
}

/**
 * The prompts `guideSkeleton` leaves for the agent to answer, in one place so
 * the skeleton that writes them and the check that looks for them cannot drift
 * apart.
 */
const GUIDE_PROMPTS = {
  conventions:
    "Anything a request has to get right that the service does not say in its errors.",
  endpoints:
    "List the endpoints the work needs, with an example each: the method, the path relative to the base URL, the parameters, and what comes back. Pagination and rate limits go here too.",
  purpose: "What this app is for, in a sentence or two.",
} as const;

/**
 * Which of the skeleton's prompts an app still has to answer before it
 * connects.
 *
 * Only an API app's guide is read: it is what the first request in a task is
 * handed instead of its answer, so a folder that connects with the skeleton in
 * place spends that turn showing the agent the form it was asked to fill in.
 * An MCP app's tools describe themselves and nothing hands its guide to a
 * task, so it never waits on one.
 */
export function guidePlaceholdersLeft(
  manifest: AppManifest,
  guide: string,
): string[] {
  if (manifest.type !== "api") {
    return [];
  }
  return Object.values(GUIDE_PROMPTS).filter((prompt) =>
    guide.includes(prompt),
  );
}

/**
 * An app's first guide: what the directory says the service is for, and how
 * it is reached. An MCP app's is complete as written. An API app's carries
 * the directory's endpoints and conventions when it has them, and otherwise
 * the prompts the agent answers before connecting.
 *
 * It opens with no heading: the app's name is shown above it.
 */
export function guideSkeleton(
  manifest: AppManifest,
  entry?: AppCatalogEntry,
  slug = "<slug>",
): string {
  const tools = `\`${APP_COMMAND.name} tools <slug>\` lists what it can do, \`${APP_COMMAND.name} call <slug> <tool> '<json>'\` runs one.`;
  const macApp =
    manifest.type === "mcp-local" && manifest.runtime === "bundled"
      ? macAppNamed(manifest.package)
      : undefined;
  if (macApp) {
    return `${macAppGuide(macApp, slug)}\n`;
  }
  if (manifest.type === "cli") {
    const limits = entry?.interfaces.find(
      (surface) =>
        surface.format === "cli" && surface.name === manifest.command,
    )?.limits;
    return `${entry ? `${entry.description}\n\n` : ""}Worked through the \`${manifest.command}\` command on this computer, run in bash: \`${manifest.command} help\` lists what it can do. No \`${APP_COMMAND.name}\` call or request reaches it.${limits ? `\n\n${limits}` : ""}\n`;
  }
  const ownHome =
    "home" in manifest && manifest.home !== undefined
      ? ` On the web, the user's own is at ${manifest.home}.`
      : "";
  if (manifest.type !== "api") {
    const reach =
      manifest.type === "mcp-local"
        ? manifest.runtime === "app"
          ? `Reached through the server inside the app on this computer, which answers only while the app is installed: ${tools}`
          : `Runs on this machine from the ${manifest.runtime === "node" ? "npm" : "PyPI"} package ${manifest.package}: ${tools}`
        : isXApp(manifest)
          ? `Worked on the web at ${manifest.url}, where the user signs in in ${APP_NAME}'s browser, and searched with ${APP_NAME}'s own X tools on the user's Grok subscription: \`${APP_COMMAND.name} tools ${slug}\` lists them, \`${APP_COMMAND.name} call ${slug} search '{"query": "..."}'\` runs one.`
          : manifest.type === "web"
            ? `Worked on the web at ${manifest.url}, where the user signs in in ${APP_NAME}'s browser: a task opens the site in a tab and works there. No \`${APP_COMMAND.name}\` call or request reaches it.`
            : `Reached through its MCP server at ${manifest.url}: ${tools}${ownHome}`;
    const limits =
      manifest.type === "mcp"
        ? entry?.interfaces.find(
            (surface) =>
              surface.format === "mcp" &&
              surface.endpoint?.replace(/\/+$/, "") ===
                manifest.url.replace(/\/+$/, ""),
          )?.limits
        : undefined;
    return `${entry ? `${entry.description}\n\n` : ""}${reach}${limits ? `\n\n${limits}` : ""}\n`;
  }
  const guide = entry?.apiGuide;
  return `${entry?.description ?? GUIDE_PROMPTS.purpose}\n\nReached through its API at ${manifest.url}: \`${APP_COMMAND.name} request <slug> GET /path\`, a body after the path: \`POST /path '<json>'\`.${ownHome}\n\n## Endpoints\n\n${guide?.endpoints ?? GUIDE_PROMPTS.endpoints}\n\n## Conventions\n\n${guide?.conventions ?? GUIDE_PROMPTS.conventions}\n`;
}

/**
 * Names the account an app is signed in as, or clears the name, rewriting
 * its manifest and keeping its guide. The name is outside the manifest's
 * hash. Where the directory has an address for one account of the service
 * (`accountHome`), naming a web app's account also moves the app there, so
 * its tasks open that account rather than whichever the site shows first;
 * that changes the hash, so `nameAppAccount` carries the connection over.
 * Clearing the name leaves the address where it is.
 */
export async function setAppAccount(
  slug: AppSlug,
  account: string | undefined,
): Promise<AppManifest> {
  const current = (await requireApp(slug)).manifest;
  const rest = omit(current, ["account"]);
  if (account === undefined) {
    return writeManifest(slug, AppManifestSchema.parse(rest));
  }
  const entry =
    current.type === "web" ? catalogEntryForApp(slug, current) : undefined;
  const refused = accountNameRefusal(entry, account);
  if (refused !== undefined) {
    throw new AccountNameRefused(refused);
  }
  const accountHome = entry?.accountHome;
  return writeManifest(
    slug,
    AppManifestSchema.parse({
      ...rest,
      account,
      ...(accountHome
        ? { url: accountHome.replace("{account}", encodeURIComponent(account)) }
        : {}),
    }),
  );
}

/** A name `setAppAccount` turns down, with the words saying why. */
export class AccountNameRefused extends Error {}

/** A rename `renameApp` turns down, with the words saying why. */
export class AppRenameRefused extends Error {}

/** The longest name an app can be given. */
export const APP_NAME_MAX_LENGTH = 120;

/**
 * Gives an app another name, keeping everything else about it: its slug,
 * setup, guide, account and connection. Only an app the directory has no
 * entry for can be renamed; one it has (Gmail) keeps the directory's name,
 * and its accounts are told apart by their names (`setAppAccount`). Refuses
 * an empty name and one another app already has. Answers the name written.
 */
export async function renameApp(slug: AppSlug, raw: string): Promise<string> {
  const name = raw
    // eslint-disable-next-line no-control-regex -- control characters are what the pattern replaces
    .replaceAll(/[\u0000-\u001F\u007F]/g, " ")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (name === "") {
    throw new AppRenameRefused("An app’s name can’t be empty.");
  }
  if (name.length > APP_NAME_MAX_LENGTH) {
    throw new AppRenameRefused(
      `An app’s name can be at most ${APP_NAME_MAX_LENGTH.toString()} characters.`,
    );
  }
  const app = await requireApp(slug);
  const entry = catalogEntryForApp(slug, app.manifest);
  if (entry !== undefined) {
    throw new AppRenameRefused(
      `${slug} is ${entry.name} from the app directory, which keeps the directory's name. Two apps of one service are told apart by their accounts: \`${APP_COMMAND.name} account ${slug} '<account>'\`.`,
    );
  }
  const workspace = await appsStore();
  const local = await localAppsStore();
  const others = [workspace, local].flatMap((store) =>
    [...store.entries(APP_PREFIX)].flatMap(([key, value]) =>
      key === appKey(slug) ? [] : [appValueOf(value)?.name ?? ""],
    ),
  );
  if (others.some((other) => other.toLowerCase() === name.toLowerCase())) {
    throw new AppRenameRefused(`Another app is already called “${name}”.`);
  }
  await writeApps(
    (store) => {
      const value = appValueOf(store.get(appKey(slug)));
      if (!value) {
        throw new Error(`No app is "${slug}", so there is nothing to rename.`);
      }
      return {
        ops:
          value.name === name
            ? []
            : [{ key: appKey(slug), t: "set", value: { ...value, name } }],
        result: undefined,
      };
    },
    await storeHolding(slug),
  );
  return name;
}

/**
 * Why a name can't be an account's where the directory's address for one
 * account takes only a certain kind of name, or nothing where it can.
 */
function accountNameRefusal(
  entry:
    | { accountHome?: string; accountHomeTakes?: "email"; name: string }
    | undefined,
  account: string,
): string | undefined {
  if (
    entry?.accountHome === undefined ||
    entry.accountHomeTakes !== "email" ||
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account)
  ) {
    return undefined;
  }
  return `“${account}” isn’t an email address. ${entry.name} opens an account by its full email, such as name@example.com.`;
}

/**
 * Writes an app: its manifest over the setup it had, keeping the keys this
 * build does not read. An app already here keeps its name, whatever the
 * person has renamed it to, and keeps its guide unless `replacesGuide` says
 * the service is reached another way now. A new one takes `name`, numbered
 * where another app has that name, which is what a second account of one
 * service comes to. Answers the name the app has.
 */
export async function writeApp({
  guide,
  manifest,
  name,
  replacesGuide = false,
  slug,
}: {
  guide: string;
  manifest: AppManifest;
  /** What the app is called when it is new. */
  name: string;
  /** Writes the guide over one already there, for a manifest that reaches the service another way. */
  replacesGuide?: boolean;
  slug: AppSlug;
}): Promise<string> {
  // An app already in the workspace's store is written there; a new one
  // waits in this computer's own until it connects.
  const workspace = await appsStore();
  const local = await localAppsStore();
  const into = workspace.get(appKey(slug)) === undefined ? local : workspace;
  const other = into === local ? workspace : local;
  const takenElsewhere = [...other.entries(APP_PREFIX)].flatMap(
    ([key, value]) =>
      key === appKey(slug) ? [] : [appValueOf(value)?.name ?? ""],
  );
  return writeApps((store) => {
    const here = valueIn(store, slug);
    // Keys of the old setup this build reads are the new manifest's to say,
    // so one it leaves out goes; the rest stay as they were.
    const kept = Object.fromEntries(
      Object.entries(here?.setup ?? {}).filter(([key]) => !isOwnSetupKey(key)),
    );
    const taken = [
      ...takenElsewhere,
      ...[...store.entries(APP_PREFIX)].flatMap(([key, value]) =>
        key === appKey(slug) ? [] : [appValueOf(value)?.name ?? ""],
      ),
    ];
    const named =
      here?.name ??
      appValueOf(store.get(appKey(slug)))?.name ??
      unusedAppName(name, taken);
    const keptGuide = here === undefined || replacesGuide ? "" : here.guide;
    return {
      ops: [
        setOp(
          store,
          slug,
          appValue({
            app: {
              guide: keptGuide || guide,
              id: slug,
              manifest,
              ...(Object.keys(kept).length > 0 ? { others: kept } : {}),
            },
            ...(here ? { kept: here } : {}),
            name: named,
          }),
        ),
      ],
      result: named,
    };
  }, into);
}

/**
 * Takes the app, its icon and every computer's sign-in for it out of the
 * workspace's store, and out of this computer's own.
 */
export async function removeApp(slug: AppSlug): Promise<void> {
  const { app, way } = splitWay(slug);
  if (way !== undefined) {
    await writeApps(
      (store) => {
        const value = appValueOf(store.get(appKey(slug)));
        return {
          ops: value
            ? [
                {
                  key: appKey(slug),
                  t: "set",
                  value: {
                    ...value,
                    setup: {
                      ...value.setup,
                      ways: omit(waysIn(value.setup), [way]),
                    },
                  },
                },
              ]
            : [],
          result: undefined,
        };
      },
      await storeHolding(slug),
    );
    return;
  }
  await writeApps((store) => ({
    ops: [
      { key: appKey(slug), t: "del" },
      { key: appIconKey(slug), t: "del" },
      { key: `${CONNECTED_PREFIX}${slug}`, t: "del" },
      ...[...store.entries(SIGN_IN_PREFIX)].flatMap(([key]) =>
        splitWay(key.slice(key.lastIndexOf("/") + 1)).app === app
          ? [{ key, t: "del" as const }]
          : [],
      ),
    ],
    result: undefined,
  }));
  const local = await localAppsStore();
  await writeApps(
    () => ({
      ops: [
        { key: appKey(slug), t: "del" },
        { key: appIconKey(slug), t: "del" },
      ],
      result: undefined,
    }),
    local,
  );
}

/** A removal of an app from the workspace, by any computer, that this one has not dealt with. */
export interface AppRemoval {
  /** When it was made, by the clock of the computer that made it. */
  at: Date;
  slug: string;
}

/**
 * The removals this computer has yet to deal with (`forgetRemovedApps`), as
 * far as the workspace's store has read: a removal is a delete of the app's
 * key that was read, never a key that is not there. An app set up again
 * since has its removal here too. `isFirstLook` until this computer has
 * dealt with them once (`markRemovalsHandled`).
 */
export async function unhandledRemovals(): Promise<{
  isFirstLook: boolean;
  removals: AppRemoval[];
}> {
  const workspace = await appsStore();
  const local = await localAppsStore();
  const removals = [...workspace.deletions(APP_PREFIX)]
    .map(([key, at]) => ({ at, slug: key.slice(APP_PREFIX.length) }))
    .filter(({ at, slug }) => {
      const handled = ForgotSchema.safeParse(
        local.get(`${FORGOT_PREFIX}${slug}`),
      ).data;
      return handled === undefined || handled.at < at.getTime();
    });
  return {
    isFirstLook: local.get(LOOKED_FOR_REMOVED_KEY) === undefined,
    removals,
  };
}

const ForgotSchema = z.object({ at: z.number() });

/** Records that this computer has dealt with these removals, and has looked for them. */
export async function markRemovalsHandled(
  removals: readonly AppRemoval[],
): Promise<void> {
  const local = await localAppsStore();
  await writeApps(
    (store) => ({
      ops: [
        ...removals.map(({ at, slug }) => ({
          key: `${FORGOT_PREFIX}${slug}`,
          t: "set" as const,
          value: { at: at.getTime() },
        })),
        ...(store.get(LOOKED_FOR_REMOVED_KEY) === undefined
          ? [
              {
                key: LOOKED_FOR_REMOVED_KEY,
                t: "set" as const,
                value: { at: Date.now() },
              },
            ]
          : []),
      ],
      result: undefined,
    }),
    local,
  );
}

/** Whether the workspace, or this computer alone, has an app under the slug, readable or not. */
export async function hasApp(slug: string): Promise<boolean> {
  const key = `${APP_PREFIX}${slug}`;
  return [await appsStore(), await localAppsStore()].some(
    (store) => store.get(key) !== undefined,
  );
}

/**
 * Moves an app set up on this computer to the workspace's store once it
 * connects, its icon with it, so every computer has it from then on. An app
 * another computer put under the same slug meanwhile stays as it is: it is
 * the workspace's, and this computer's connection, pinned to the setup it
 * was made on, reads as changed until it is tested again.
 */
export async function shareConnectedApp(slug: AppSlug): Promise<void> {
  const local = await localAppsStore();
  const value = local.get(appKey(slug));
  if (value === undefined) {
    return;
  }
  const icon = local.get(appIconKey(slug));
  await writeApps((store) => ({
    ops:
      store.get(appKey(slug)) === undefined
        ? [
            { key: appKey(slug), t: "set", value },
            ...(icon === undefined
              ? []
              : [{ key: appIconKey(slug), t: "set" as const, value: icon }]),
          ]
        : [],
    result: undefined,
  }));
  await writeApps(
    () => ({
      ops: [
        { key: appKey(slug), t: "del" },
        { key: appIconKey(slug), t: "del" },
      ],
      result: undefined,
    }),
    local,
  );
}

/**
 * Puts an app set up on this computer in the workspace's apps before it
 * connects, for Add on its site: shared to every computer and kept listed
 * as a connection would make it, with its connection left as it is, so
 * nothing records a sign-in.
 */
export async function addAppToWorkspace(slug: AppSlug): Promise<void> {
  await shareConnectedApp(slug);
  await markConnected(slug);
}

/**
 * The directory's services the person means to set up on this computer,
 * by slug, oldest first: picked in setup, or put aside for later, and kept
 * until the service is connected or the person drops it.
 */
export async function listServicesToSetUp(): Promise<string[]> {
  const local = await localAppsStore();
  return [...local.entries(TO_SET_UP_PREFIX)]
    .map(([key, value]) => ({
      addedAt: z.object({ addedAt: z.number() }).safeParse(value).data?.addedAt,
      service: key.slice(TO_SET_UP_PREFIX.length),
    }))
    .toSorted((a, b) => (a.addedAt ?? 0) - (b.addedAt ?? 0))
    .map(({ service }) => service);
}

/** Adds services to those the person means to set up here; one already there keeps its place. */
export async function addServicesToSetUp(services: string[]): Promise<void> {
  const local = await localAppsStore();
  await writeApps(
    (store) => ({
      ops: services.flatMap((service) =>
        store.get(`${TO_SET_UP_PREFIX}${service}`) === undefined
          ? [
              {
                key: `${TO_SET_UP_PREFIX}${service}`,
                t: "set" as const,
                value: { addedAt: Date.now() },
              },
            ]
          : [],
      ),
      result: undefined,
    }),
    local,
  );
  publisher.publish("app.updated", null);
}

/** Takes a service off those the person means to set up here. */
export async function dropServiceToSetUp(service: string): Promise<void> {
  const local = await localAppsStore();
  await writeApps(
    (store) => ({
      ops:
        store.get(`${TO_SET_UP_PREFIX}${service}`) === undefined
          ? []
          : [{ key: `${TO_SET_UP_PREFIX}${service}`, t: "del" as const }],
      result: undefined,
    }),
    local,
  );
  publisher.publish("app.updated", null);
}

/**
 * Where an app stands on one computer, as that computer last wrote it, for
 * the others to read: a key per computer and app, `sign-in/<device>/<slug>`,
 * so each computer's word stands beside the others' rather than the newest
 * replacing them. Never a secret: the status, the account, and the manifest
 * it holds for. The credential and the record a call goes through on stay
 * on the computer (`connection.ts`).
 */
const PublishedSignInSchema = z.looseObject({
  account: z.string().optional(),
  manifestHash: z.string().optional(),
  status: z.string(),
  updatedAt: z.number(),
});

export type PublishedSignIn = z.output<typeof PublishedSignInSchema>;

function signInKey(device: DeviceId, slug: string): string {
  return `${SIGN_IN_PREFIX}${device}/${slug}`;
}

/**
 * Writes where an app stands on this computer, for the others to read; a
 * standing the store already has is left alone, so a launch that writes
 * every app's writes only what changed.
 */
export async function publishSignIn(
  device: DeviceId,
  slug: string,
  standing: PublishedSignIn,
): Promise<void> {
  const key = signInKey(device, slug);
  const store = await appsStore();
  await store.exclusive(async () => {
    const current = PublishedSignInSchema.safeParse(store.get(key));
    if (
      current.success &&
      current.data.status === standing.status &&
      current.data.account === standing.account &&
      current.data.manifestHash === standing.manifestHash
    ) {
      return;
    }
    await store.apply([{ key, t: "set", value: standing }]);
  });
}

/** The apps this computer has published a standing for, by slug. */
export async function signInsPublishedBy(device: DeviceId): Promise<string[]> {
  const prefix = signInKey(device, "");
  return [...(await appsStore()).entries(prefix).keys()].map((key) =>
    key.slice(prefix.length),
  );
}

/**
 * Takes back where an app stands on this computer where the computer has no
 * connection record for it, and does nothing where it has one. A standing that says connected may be all that
 * says the app ever was (`hasConnected`), so the app is marked first and
 * stays listed.
 */
export async function unpublishSignIn(
  device: DeviceId,
  slug: string,
): Promise<void> {
  const key = signInKey(device, slug);
  const store = await appsStore();
  await store.exclusive(async () => {
    const { connections } = getWorkspaceConfig().apps;
    if (
      store.get(key) === undefined ||
      (await connections.get(slug)) !== undefined
    ) {
      return;
    }
    const app = AppSlugSchema.safeParse(slug);
    const wasConnected =
      PublishedSignInSchema.safeParse(store.get(key)).data?.status ===
      "connected";
    await store.apply([
      ...(app.success && wasConnected ? connectedMark(store, app.data) : []),
      { key, t: "del" },
    ]);
  });
}

/** Where each app stands on every computer but this one, by slug. */
export async function signInsElsewhere(
  device: DeviceId,
): Promise<Map<string, (PublishedSignIn & { device: DeviceId })[]>> {
  const bySlug = new Map<string, (PublishedSignIn & { device: DeviceId })[]>();
  for (const [key, raw] of (await appsStore()).entries(SIGN_IN_PREFIX)) {
    const [other, slug] = key.slice(SIGN_IN_PREFIX.length).split("/");
    const parsed = PublishedSignInSchema.safeParse(raw);
    const known = DeviceIdSchema.safeParse(other);
    if (
      slug === undefined ||
      !parsed.success ||
      !known.success ||
      known.data === device
    ) {
      continue;
    }
    bySlug.set(slug, [
      ...(bySlug.get(slug) ?? []),
      { ...parsed.data, device: known.data },
    ]);
  }
  return bySlug;
}

/** The app's own icon, when it has one. */
export async function readAppIcon(
  slug: AppSlug,
): Promise<AppIconValue | undefined> {
  const parsed = AppIconValueSchema.safeParse(
    (await storeHolding(slug))?.get(appIconKey(slug)),
  );
  return parsed.success ? parsed.data : undefined;
}

/** Draws the app with this icon from now on. */
export async function writeAppIcon(
  slug: AppSlug,
  icon: AppIconValue,
): Promise<void> {
  const store = (await storeHolding(slug)) ?? (await appsStore());
  await store.exclusive(() =>
    store.apply([{ key: appIconKey(slug), t: "set", value: icon }]),
  );
}

/**
 * What the store holds for an app, its icon included, as one string that
 * changes when any of it does: what a chat's agent is told an app changed by.
 */
export async function appFingerprint(slug: AppSlug): Promise<string> {
  const store = await storeHolding(slug);
  return createHash("sha256")
    .update(
      JSON.stringify([
        store?.get(appKey(slug)) ?? null,
        store?.get(appIconKey(slug)) ?? null,
      ]),
    )
    .digest("base64url");
}

function appInfoOf(name: string, app: AppFile): AppInfo {
  const held = waysIn(app.others ?? {});
  const ways = WAY_IDS.filter((id) => id in held);
  return {
    manifest: app.manifest,
    manifestHash: manifestHash(app.manifest),
    name,
    slug: app.id,
    ...(ways.length > 0 && { ways }),
  };
}

/** The app, or why there is none to write to. */
async function requireApp(slug: AppSlug): Promise<AppInfo> {
  const loaded = await loadApp(slug);
  if (loaded.isErr()) {
    throw new Error(loaded.error.message);
  }
  return loaded.value;
}

/** Writes a manifest over the app's, keeping everything else about it. */
async function writeManifest(
  slug: AppSlug,
  manifest: AppManifest,
): Promise<AppManifest> {
  const into = await storeHolding(slug);
  await writeApps((store) => {
    const value = valueIn(store, slug);
    const read = value ? readValue(slug, value) : undefined;
    if (!value || read?.kind !== "app") {
      throw new Error(`"${slug}" is not an app.`);
    }
    return {
      ops: [
        setOp(
          store,
          slug,
          appValue({
            app: { ...read.app, manifest },
            kept: value,
            name: value.name,
          }),
        ),
      ],
      result: undefined,
    };
  }, into);
  return manifest;
}
