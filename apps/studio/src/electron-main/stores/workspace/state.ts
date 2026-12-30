import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import {
  addPick,
  type PickLog,
  pickLogSchema,
} from "@/shared/remembered-picks";
import { type SetupRecord, SetupRecordSchema } from "@/shared/setup";
import { type ModelRoutes } from "@instrument-org/ai-gateway/electron";
import { type RunUnderWay } from "@instrument-org/workspace/chats";
import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import { defineStore } from "@/electron-main/stores/store";
import { z } from "zod";

/** A chat's notification still up when the app quit (`kept-notifications.ts`). */
const KeptNotificationSchema = z.object({
  /** The card it told of, which it stands for until that is answered. */
  askId: z.string().optional(),
  body: z.string().optional(),
  chat: z.string(),
  id: z.string(),
  /** Whether it said the chat needs the person or a scheduled run has news, rather than that a chat finished. */
  needsYou: z.boolean(),
  /** About a scheduled run. */
  run: z.boolean(),
  subtitle: z.string().optional(),
  title: z.string(),
});

/** A scheduled run under way, by its chat and the run time it is for, as the workspace names it (`RunUnderWay`). */
const RunUnderWaySchema = z.object({
  chatId: ChatIdSchema,
  due: z.number().optional(),
}) satisfies z.ZodType<RunUnderWay>;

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
   * Whether this computer had a scheduled chat to run, paused ones included,
   * when its chats were last read (`tray/keeps-running.ts`), so a launch knows
   * before it reads them whether the app runs in the background.
   */
  hasScheduledChats: z.boolean().catch(false),
  // When the app was opened, in epoch ms, on the launch whose message about
  // scheduled runs missed while it was closed the person last closed
  // (`lib/missed-runs-offer.ts`): the runs missed by then are never offered
  // again. What this computer's app was open for is this computer's alone.
  missedRunsClosedAt: z.number().catch(0),
  // The scheduled runs under way, for the next launch to tell the person of
  // the ones the app closed on, by a quit or a crash
  // (`schedules/start-schedules.ts`). They run on this computer alone.
  scheduledRunsUnderWay: z.array(RunUnderWaySchema).catch([]),
  // The chats' notifications to put back at the next launch, on macOS.
  // Notification Center is this computer's, so they stay here.
  keptNotifications: z.array(KeptNotificationSchema).catch([]),
  // When setup opened a synced Instrument folder here, while what other
  // computers wrote in it may still be arriving (`lib/cloud-wait.ts`), else
  // null. What has arrived is this computer's to know, so it stays here.
  cloudWaitSince: z.number().nullable().catch(null),
});

type WorkspaceState = z.output<typeof WorkspaceStateSchema>;

const getWorkspaceState = defineStore(() => ({
  cwd: workspaceMachineDir(),
  name: "state",
  schema: WorkspaceStateSchema,
}));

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

/** Whether this computer had a scheduled chat to run when its chats were last read. */
export function readHasScheduledChats(): boolean {
  return getWorkspaceState().get("hasScheduledChats");
}

/** Remembers whether this computer has a scheduled chat to run, as its chats are read. */
export function writeHasScheduledChats(has: boolean): void {
  getWorkspaceState().set("hasScheduledChats", has);
}

/** The launch, in epoch ms, whose message about missed scheduled runs the person last closed; 0 for none. */
export function readMissedRunsClosedAt(): number {
  return getWorkspaceState().get("missedRunsClosedAt");
}

export function writeMissedRunsClosedAt(launchedAt: number): void {
  getWorkspaceState().set("missedRunsClosedAt", launchedAt);
}

/** The scheduled runs under way as last kept: at a launch, those the app closed on. */
export function readScheduledRunsUnderWay(): RunUnderWay[] {
  return getWorkspaceState().get("scheduledRunsUnderWay");
}

export function writeScheduledRunsUnderWay(runs: RunUnderWay[]): void {
  getWorkspaceState().set("scheduledRunsUnderWay", runs);
}

/** The chats' notifications the last quit kept, oldest first. */
export function readKeptNotifications(): KeptNotification[] {
  return getWorkspaceState().get("keptNotifications");
}

export function writeKeptNotifications(kept: KeptNotification[]): void {
  getWorkspaceState().set("keptNotifications", kept);
}

/** When the wait for a synced folder's files began, or null. */
export function readCloudWaitSince(): null | number {
  return getWorkspaceState().get("cloudWaitSince");
}

export function writeCloudWaitSince(since: null | number): void {
  getWorkspaceState().set("cloudWaitSince", since);
}

/** Calls `listener` each time whether this computer has a scheduled chat to run changes. */
export function onHasScheduledChatsChange(listener: () => void): void {
  getWorkspaceState().onDidChange("hasScheduledChats", listener);
}
