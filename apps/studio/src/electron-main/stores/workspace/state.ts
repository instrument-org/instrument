import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import {
  addPick,
  type PickLog,
  pickLogSchema,
} from "@/shared/remembered-picks";
import { type SetupRecord, SetupRecordSchema } from "@/shared/setup";
import { type ModelRoutes } from "@instrument-org/ai-gateway/electron";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

/** A chat's notification still up when the app quit (`kept-notifications.ts`). */
const KeptNotificationSchema = z.object({
  /** The card it told of, which it stands for until that is answered. */
  askId: z.string().optional(),
  body: z.string().optional(),
  chat: z.string(),
  id: z.string(),
  /** Whether it said the chat needs the person, rather than that it finished. */
  needsYou: z.boolean(),
  /** About a scheduled run. */
  run: z.boolean(),
  subtitle: z.string().optional(),
  title: z.string(),
});

export type KeptNotification = z.output<typeof KeptNotificationSchema>;

/**
 * What the app remembers about this workspace on this computer, which holds
 * only with this computer's keys. Kept in the workspace's machine folder;
 * machine-wide state is in `machine/state.ts`.
 */
export const WorkspaceStateSchema = z.object({
  // The hosts the banner offering to connect an app has shown on, which it
  // never shows on again (`connect-banner.ts`). Kept with this computer's
  // browser history rather than in the workspace.
  connectBannerHosts: z.array(z.string()).catch([]),
  // The directory's services whose row under Ready to set up on the Apps
  // page the person closed, which is never offered there again. What was
  // found is this computer's (its apps, its browser), so the list stays here.
  readyToSetUpClosed: z.array(z.string()).catch([]),
  // The profiles imported from each browser on this computer, by browser id
  // and then profile folder (`Default`), for the start page's Import row,
  // which goes once every profile with bookmarks is in.
  browserImports: z.record(z.string(), z.array(z.string())).catch({}),
  // The connection this computer settled on for each model a chat names
  // through another computer's connection (`routeModel`), so it always goes
  // through the same one here. This computer's alone, which is why it is
  // kept here rather than in the chat.
  modelRoutes: z.record(z.string(), z.string()).catch({}),
  // What the person picked for what they typed in the command menu and a new
  // tab's box (`remembered-picks.ts`), which a search puts first when the
  // same letters are typed again. The habits of this computer's keyboard,
  // so they stay here.
  searchPicks: pickLogSchema.catch([]),
  // What the person picked for what they typed in the address field, which
  // the field lists under its first row when the same letters come again.
  // Apart from `searchPicks`, so a pick in one leaves the other's alone.
  fieldPicks: pickLogSchema.catch([]),
  // How much each app was used, by slug, and the local calendar day it was
  // worked out on (`lib/app-use.ts`). It comes partly from this computer's
  // browser history, so it stays here.
  appUse: z
    .object({ day: z.string(), scores: z.record(z.string(), z.number()) })
    .optional()
    .catch(undefined),
  /**
   * The steps of setup answered for this workspace, and when it finished
   * (`lib/setup-state.ts`). Here rather than in the workspace, so it is there
   * from the start of a first launch, before setup gives the workspace its
   * folder.
   */
  setup: SetupRecordSchema.catch({ answered: {} }),
  /**
   * Whether the workspace had a scheduled chat, paused ones included, when
   * its chats were last read (`tray/keeps-running.ts`), so a launch knows
   * before it reads them whether the app runs in the background.
   */
  hasScheduledChats: z.boolean().catch(false),
  // The chats' notifications to put back at the next launch, on macOS.
  // Notification Center is this computer's, so they stay here.
  keptNotifications: z.array(KeptNotificationSchema).catch([]),
});

type WorkspaceState = z.output<typeof WorkspaceStateSchema>;

let STORE: null | Store<WorkspaceState> = null;

const getWorkspaceState = (): Store<WorkspaceState> => {
  if (STORE === null) {
    const defaults = WorkspaceStateSchema.parse({});
    STORE = new Store<WorkspaceState>({
      cwd: workspaceMachineDir(),
      defaults,
      deserialize: (value) => {
        const parsed = WorkspaceStateSchema.safeParse(storeJson(value));

        if (parsed.success) {
          return parsed.data;
        }

        logger.error("Failed to parse workspace state", parsed.error);

        return defaults;
      },
      name: "state",
    });
  }

  return STORE;
};

/**
 * This computer's model routes for the workspace, kept here for the host,
 * which owns them: it reads them once a run and tells each one it
 * remembers (`storedModelRoutes`). Main writes the file, its one writer,
 * and reads them for the list a window shows until the host answers.
 */
export const workspaceModelRoutes: Omit<ModelRoutes, "unavailable"> = {
  read: () => getWorkspaceState().get("modelRoutes"),
  remember(key, providerConfigId) {
    const routes = getWorkspaceState().get("modelRoutes");
    if (routes[key] === providerConfigId) {
      return;
    }
    getWorkspaceState().set("modelRoutes", {
      ...routes,
      [key]: providerConfigId,
    });
  },
};

/** Setup's record for this workspace. */
export function readSetupRecord(): SetupRecord {
  return getWorkspaceState().get("setup");
}

export function writeSetupRecord(record: SetupRecord): void {
  getWorkspaceState().set("setup", record);
}

/** The hosts the banner offering to connect an app has shown on. */
export function readConnectBannerHosts(): string[] {
  return getWorkspaceState().get("connectBannerHosts");
}

/** Notes that the banner offering to connect an app showed on a host. */
export function noteConnectBannerHost(host: string): void {
  const hosts = readConnectBannerHosts();
  if (!hosts.includes(host)) {
    getWorkspaceState().set("connectBannerHosts", [...hosts, host]);
  }
}

/** Forgets that the banner offering to connect an app showed on these hosts, so it can show there again. */
export function forgetConnectBannerHosts(forgotten: readonly string[]): void {
  const hosts = readConnectBannerHosts();
  if (hosts.some((host) => forgotten.includes(host))) {
    getWorkspaceState().set(
      "connectBannerHosts",
      hosts.filter((host) => !forgotten.includes(host)),
    );
  }
}

/** How much each app was used, as last worked out, and on which day. */
export function readAppUse(): WorkspaceState["appUse"] {
  return getWorkspaceState().get("appUse");
}

export function keepAppUse(use: NonNullable<WorkspaceState["appUse"]>): void {
  getWorkspaceState().set("appUse", use);
}

/** The services whose row under Ready to set up the person closed. */
export function readReadyToSetUpClosed(): string[] {
  return getWorkspaceState().get("readyToSetUpClosed");
}

/** Notes that the person closed a service's row under Ready to set up. */
export function noteReadyToSetUpClosed(service: string): void {
  const closed = readReadyToSetUpClosed();
  if (!closed.includes(service)) {
    getWorkspaceState().set("readyToSetUpClosed", [...closed, service]);
  }
}

/** The profiles imported from each browser, by browser id. */
export function readBrowserImports(): Record<string, string[]> {
  return getWorkspaceState().get("browserImports");
}

/** Notes that a browser's profile was imported. */
export function noteBrowserImport(browser: string, profileDir: string): void {
  const imports = readBrowserImports();
  const was = imports[browser] ?? [];
  if (!was.includes(profileDir)) {
    getWorkspaceState().set("browserImports", {
      ...imports,
      [browser]: [...was, profileDir],
    });
  }
}

/** What the person picked for what they typed in a search, oldest first. */
export function readSearchPicks(): PickLog {
  return getWorkspaceState().get("searchPicks");
}

/** Remembers what the person picked for what they typed, as of now. */
export function noteSearchPick(pick: { picked: string; typed: string }): void {
  getWorkspaceState().set(
    "searchPicks",
    addPick(readSearchPicks(), { ...pick, at: Date.now() }),
  );
}

/** What the person picked for what they typed in the address field, oldest first. */
export function readFieldPicks(): PickLog {
  return getWorkspaceState().get("fieldPicks");
}

/** Remembers what the person picked in the address field for what they typed, as of now. */
export function noteFieldPick(pick: { picked: string; typed: string }): void {
  getWorkspaceState().set(
    "fieldPicks",
    addPick(readFieldPicks(), { ...pick, at: Date.now() }),
  );
}

/** Whether the workspace had a scheduled chat when its chats were last read. */
export function readHasScheduledChats(): boolean {
  return getWorkspaceState().get("hasScheduledChats");
}

/** Remembers whether the workspace has a scheduled chat, as its chats are read. */
export function writeHasScheduledChats(has: boolean): void {
  getWorkspaceState().set("hasScheduledChats", has);
}

/** The chats' notifications the last quit kept, oldest first. */
export function readKeptNotifications(): KeptNotification[] {
  return getWorkspaceState().get("keptNotifications");
}

export function writeKeptNotifications(kept: KeptNotification[]): void {
  getWorkspaceState().set("keptNotifications", kept);
}

/** Calls `listener` each time whether the workspace has a scheduled chat changes. */
export function onHasScheduledChatsChange(listener: () => void): void {
  getWorkspaceState().onDidChange("hasScheduledChats", listener);
}
