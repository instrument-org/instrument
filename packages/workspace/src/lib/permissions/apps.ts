import { APP_NAME } from "@instrument-org/shared";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { type ChatId } from "../../schemas/chat-id";
import { WINDOW_ID } from "../../schemas/window-id";
import { getCurrentDate } from "../get-current-date";
import { type Level } from "./places";
import { type Asker, askFirstNote } from "../chat/asks";
import { chatDenials } from "./denials";
import {
  type ChatAppGrant,
  readChatPermissions,
  updateChatPermissions,
} from "./rules";
import { PERMISSIONS_UNREAD } from "./permissions-file";
import { readablePermissionSettings } from "./rules";
import { PERMISSION_LEVEL_WORDS } from "../screen-words";

const execFileAsync = promisify(execFile);

/** Two spellings of an app's name are one app: `"Mail"` and `"mail "`. */
function sameApp(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Whether a grant or rule, by name and bundle id, is for `app`. */
function isFor(
  known: { bundleId?: string; name: string },
  app: string,
): boolean {
  return (
    sameApp(known.name, app) ||
    (known.bundleId !== undefined && sameApp(known.bundleId, app))
  );
}

/** Whether the person said not now to `app` in this chat. */
export async function appDenied(chatId: ChatId, app: string): Promise<boolean> {
  return (await chatDenials(chatId)).some(
    (denial) => denial.kind === "app" && sameApp(denial.target, app),
  );
}

/**
 * Whether the agent may use `app`, by its name or its bundle id, in this
 * chat: a rule in Settings › Permissions where there is one, an allow where
 * the chat holds a grant for it, and otherwise ask first. A grant only comes
 * from a card, which a closed app never shows, so a grant wins over the rule
 * as a folder's does.
 *
 * No app is open while the settings can't be read, since one may be closed.
 *
 * An app's grant covers every route to it: the command that drives it, and
 * any other way the agent acts on the app, which asks here by the app's
 * bundle id.
 */
async function appReach(chatId: ChatId, app: string): Promise<Level> {
  const settings = await readablePermissionSettings();
  if (settings === undefined) {
    return "never";
  }
  const rule = settings.apps.find((known) => isFor(known, app));
  // An Always allow, given in Settings or from any chat's card, outranks a
  // chat's earlier "Not now".
  if (rule?.level !== "allow" && (await appDenied(chatId, app))) {
    return "never";
  }
  if (chatId !== WINDOW_ID) {
    const grants = await chatAppGrants(chatId);
    if (grants.some((grant) => isFor({ ...grant, name: grant.app }, app))) {
      return "allow";
    }
  }
  return rule?.level ?? "ask";
}

/** A Mac app as its card names it, and as macOS knows it. */
export interface MacApp {
  bundleId: string;
  name: string;
}

/**
 * What an app's work goes through outside every sandbox, as Seatbelt names
 * it: a service macOS runs it in, or changing the person's preferences,
 * which macOS keeps for every program.
 */
export type AppService =
  | { kind: "global-name" | "xpc-service-name"; name: string }
  | { kind: "user-preference-write" };

/** The Mac's settings, which a command changes by writing the preferences they are kept in. */
export const SYSTEM_SETTINGS: MacApp = {
  bundleId: "com.apple.systempreferences",
  name: "System Settings",
};

/**
 * The person's apps that something other than our commands can reach: each
 * with the programs, by their path, that act through it and so ask for it
 * first (`path-program.ts`), and the services its work runs in, outside
 * every sandbox, which the Seatbelt profile closes until the chat may use it.
 */
export const REACHABLE_APPS: readonly {
  app: MacApp;
  /**
   * That connecting the app opens its services to commands too: its tools
   * change the same settings a command would.
   */
  connectedOpens?: true;
  programs: readonly string[];
  /** The Mac apps' server with tools for it, which do the programs' work once the person connects it. */
  server: string;
  services: readonly AppService[];
}[] = [
  {
    app: { bundleId: "com.apple.shortcuts", name: "Shortcuts" },
    programs: ["/usr/bin/shortcuts"],
    server: "shortcuts",
    // `shortcuts list` asks siriactionsd over VoiceShortcuts' service, and
    // without it fails with "Couldn't communicate with a helper application".
    // The daemon's own service, its runner, and the runner process
    // WorkflowKit starts are closed with it, so a program has no other way to
    // have a shortcut run.
    services: [
      { kind: "global-name", name: "com.apple.siri.VoiceShortcuts.xpc" },
      { kind: "global-name", name: "com.apple.siriactionsd.xpc" },
      {
        kind: "global-name",
        name: "com.apple.shortcuts.systemshortcutservice.runner",
      },
      {
        kind: "xpc-service-name",
        name: "com.apple.WorkflowKit.BackgroundShortcutRunner",
      },
    ],
  },
  {
    app: SYSTEM_SETTINGS,
    connectedOpens: true,
    // `defaults` reads as well, so it runs, and only its changes are refused.
    programs: [],
    server: "system-settings",
    services: [{ kind: "user-preference-write" }],
  },
];

/**
 * The services of every app in `REACHABLE_APPS` that `chatId` may not use.
 * `isConnected` answers whether the person connected the app a server name
 * names.
 */
export async function closedAppServices(
  chatId: ChatId,
  isConnected: (server: string) => Promise<boolean>,
): Promise<AppService[]> {
  const closed: AppService[] = [];
  for (const { app, connectedOpens, server, services } of REACHABLE_APPS) {
    const level = await appLevel(chatId, app);
    const isOpen =
      level === "allow" ||
      (level === "ask" &&
        connectedOpens === true &&
        (await isConnected(server)));
    if (!isOpen) {
      closed.push(...services);
    }
  }
  return closed;
}

/** How far the agent may use `app` in this chat, by its name, or its bundle id where the name asks. */
export async function appLevel(chatId: ChatId, app: MacApp): Promise<Level> {
  const byName = await appReach(chatId, app.name);
  return byName === "ask" ? appReach(chatId, app.bundleId) : byName;
}

/**
 * Why the agent may not use `app` in this chat yet, or undefined when it
 * may: the person said not now to it here, Settings › Permissions marks it
 * Not allowed, or nobody has answered for it yet, which the note tells
 * `asker` to ask for. A rule, a grant or a "not now" holds
 * whether it names the app or its bundle id. The card names the app, and so
 * does the rule an Always allow on it writes, which is how Settings lists it.
 */
export async function appRefusal(
  chatId: ChatId,
  app: MacApp,
  asker: Asker | undefined,
): Promise<string | undefined> {
  const level = await appLevel(chatId, app);
  if (level === "allow") {
    return undefined;
  }
  if (level === "never") {
    if ((await readablePermissionSettings()) === undefined) {
      return `${app.name} is closed: ${PERMISSIONS_UNREAD}`;
    }
    return (await appDenied(chatId, app.name)) ||
      (await appDenied(chatId, app.bundleId))
      ? `the person said not now to ${app.name} in this chat. Don't look for another way to use it.`
      : closedInSettings(app);
  }
  if (!asker) {
    return `using ${app.name} needs the person's yes first.`;
  }
  return askFirstNote(`using ${app.name}`, app.name);
}

function closedInSettings(app: MacApp): string {
  return `${app.name} is marked ${PERMISSION_LEVEL_WORDS.never} in Settings › Permissions, so ${APP_NAME} won't use it. Only they can change that setting.`;
}

/**
 * Why a connected app's tools may not act on `app`: Settings › Permissions
 * marks it Not allowed, or can't be read. Connecting the app is the yes to
 * everything else, so nothing here asks.
 */
export async function appClosedInSettings(
  app: MacApp,
): Promise<string | undefined> {
  const settings = await readablePermissionSettings();
  if (settings === undefined) {
    return `${app.name} is closed: ${PERMISSIONS_UNREAD}`;
  }
  return settings.apps.some(
    (rule) =>
      rule.level === "never" &&
      (isFor(rule, app.name) || isFor(rule, app.bundleId)),
  )
    ? closedInSettings(app)
    : undefined;
}

async function chatAppGrants(chatId: ChatId): Promise<ChatAppGrant[]> {
  return (await readChatPermissions(chatId)).appGrants;
}

/** Lets this chat use `app`. A grant already held stays as it was. */
export async function grantApp(chatId: ChatId, app: string): Promise<void> {
  const bundleId = await appBundleId(app);
  await updateChatPermissions(chatId, (held) => {
    if (
      held.appGrants.some((grant) => isFor({ ...grant, name: grant.app }, app))
    ) {
      return held;
    }
    return {
      ...held,
      appGrants: [
        ...held.appGrants,
        { app: app.trim(), bundleId, grantedAt: getCurrentDate() },
      ],
    };
  });
}

const bundleIds = new Map<string, Promise<string | undefined>>();

/**
 * An app's bundle id, from its name as its card names it: the app Spotlight
 * finds by that name, read from its own Info.plist. A name that already is
 * a bundle id answers itself; off macOS, or where no app goes by the name,
 * there is none.
 */
export function appBundleId(app: string): Promise<string | undefined> {
  const name = app.trim();
  if (/^[\w-]+(?:\.[\w-]+){2,}$/.test(name)) {
    return Promise.resolve(name);
  }
  if (process.platform !== "darwin") {
    return Promise.resolve(undefined);
  }
  let known = bundleIds.get(name.toLowerCase());
  if (!known) {
    known = (async () => {
      try {
        const { stdout } = await execFileAsync(
          "/usr/bin/mdfind",
          [
            `kMDItemContentType == "com.apple.application-bundle" && kMDItemFSName == "${name.replaceAll('"', "")}.app"c`,
          ],
          { timeout: 3000 },
        );
        const bundle = stdout.split("\n").find((line) => line.endsWith(".app"));
        if (!bundle) {
          return undefined;
        }
        const id = await execFileAsync(
          "/usr/libexec/PlistBuddy",
          ["-c", "Print :CFBundleIdentifier", `${bundle}/Contents/Info.plist`],
          { timeout: 3000 },
        );
        return id.stdout.trim() || undefined;
      } catch {
        return undefined;
      }
    })();
    bundleIds.set(name.toLowerCase(), known);
  }
  return known;
}
