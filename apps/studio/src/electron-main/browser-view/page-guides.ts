import { type PageDialogs } from "./page-dialogs";
import { type BrowserEntry } from "./entry";
import { log } from "./log";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "@/electron-main/lib/get-workspace-folder";
import { writeJsonAtomic } from "@/electron-main/lib/workspaces";
import { getWorkspaceFeatures } from "@/electron-main/stores/workspace/preferences";
import {
  GUIDE_BOOT_CHANNEL,
  GUIDE_CALL_CHANNEL,
  GUIDE_STEPS_CHANNEL,
  type GuideBoot,
  type GuideCall,
  type GuideProgress,
  type GuideSteps,
  guideDeclaredIn,
} from "@/shared/guides";
import {
  chatWorkingIn,
  type DeviceId,
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/electron";
import { workspaceLayout } from "@instrument-org/workspace/layout";
import { ipcMain, type WebContents } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The device this computer writes the workspace as, once the workspace starts. */
let guidesDevice: DeviceId | undefined;

/** Names the device the guides' progress is written as. */
export function writeGuidesAs(device: DeviceId) {
  guidesDevice = device;
}

/** A press of the person's in the page within this long is theirs, so a call it makes may ask. */
const PERSON_PRESSED_MS = 2000;

/** The file in this computer's machine folder naming the guides the person allowed, by path. */
const GRANTS_FILE = "guide-grants.json";

/**
 * What a guide's window does for it: start a step's chat beside the guide,
 * or bring up the one it has (`chat`) and send the words there; open an
 * address beside the guide. Answers the step's chat.
 */
export interface GuideWindow {
  open(entry: BrowserEntry, guest: WebContents, url: string): void;
  start(
    entry: BrowserEntry,
    guest: WebContents,
    ask: { chat?: string; words: string },
  ): Promise<string>;
  /** Where each of these chats stands, by chat. */
  statusOf(chats: readonly string[]): GuideSteps;
  /** Hears every change to where chats stand. */
  watch(listener: () => void): void;
}

/**
 * Serves the guides, once for the app. A guide is a local page whose file
 * declares itself one (`guideDeclaredIn`), read from disk here so a page
 * cannot claim to be one its file does not say. Each call of a guide's
 * needs the person's leave, given once per file by its path and kept on
 * this computer; the first call made from a press of theirs asks. A guide
 * in a tab an agent is at work in has leave for as long as its page is
 * open, without asking, so the agent can try it.
 */
export function serveGuides({
  dialogs,
  entryOf,
  personUsedAt,
  window,
}: {
  dialogs: PageDialogs;
  entryOf: (guestId: number) => BrowserEntry | undefined;
  personUsedAt: (guestId: number) => number | undefined;
  window: GuideWindow;
}) {
  /** Guests an agent was at work in when their guide first called, which have leave without asking. */
  const triedByAgent = new Set<number>();
  /** Guides open now, by guest, for telling each of its steps. */
  const open = new Map<number, { guest: WebContents; id: string }>();
  let progress: Promise<SyncedStore> | undefined;
  const progressStore = () => {
    const writer = guidesDevice;
    if (!writer) {
      return Promise.reject(new Error("The workspace is not open yet"));
    }
    progress ??= openSyncedStore({
      device: writer,
      devicesDir: workspaceLayout(getWorkspaceFolder()).devicesDir,
      domain: "guides",
      onError: (error) => {
        log.warn(
          `guides: could not read another device's changes ${String(error)}`,
        );
      },
    }).then((store) => {
      store.subscribe(() => {
        tellAll();
      });
      return store;
    });
    progress.catch(() => {
      progress = undefined;
    });
    return progress;
  };
  const progressOf = async (id: string): Promise<GuideProgress> => {
    const value = (await progressStore()).get(id) as GuideProgress | undefined;
    return { steps: { ...value?.steps } };
  };
  const stepsOf = async (id: string): Promise<GuideSteps> => {
    const { steps } = await progressOf(id);
    const statuses = window.statusOf(
      Object.values(steps).flatMap((step) => (step.chat ? [step.chat] : [])),
    );
    return Object.fromEntries(
      Object.entries(steps).map(([step, kept]) => [
        step,
        kept.checked
          ? { ...(kept.chat ? { chat: kept.chat } : {}), status: "done" }
          : kept.chat
            ? {
                chat: kept.chat,
                status: statuses[kept.chat]?.status ?? "working",
              }
            : { status: "not-started" },
      ]),
    );
  };
  const tell = async (guestId: number) => {
    const guide = open.get(guestId);
    if (!guide || guide.guest.isDestroyed()) {
      open.delete(guestId);
      return;
    }
    guide.guest.send(GUIDE_STEPS_CHANNEL, await stepsOf(guide.id));
  };
  const tellAll = () => {
    for (const guestId of open.keys()) {
      void tell(guestId).catch(() => {});
    }
  };
  const setStep = async (
    id: string,
    step: string,
    change: { chat?: string; checked?: boolean },
  ) => {
    const store = await progressStore();
    const kept = await progressOf(id);
    kept.steps[step] = { ...kept.steps[step], ...change };
    await store.apply([{ key: id, t: "set", value: kept }]);
  };

  window.watch(() => {
    tellAll();
  });

  ipcMain.on(GUIDE_BOOT_CHANNEL, (event) => {
    const guest = event.sender;
    event.returnValue =
      event.senderFrame === guest.mainFrame && entryOf(guest.id)
        ? guideOf(guest)
        : null;
  });

  ipcMain.handle(GUIDE_CALL_CHANNEL, async (event, call: GuideCall) => {
    const guest = event.sender;
    const entry = entryOf(guest.id);
    const guide = guideOf(guest);
    if (!entry || !guide || event.senderFrame !== guest.mainFrame) {
      throw new Error("This page is not a guide");
    }
    const file = filePathOf(guest);
    const leave = await allowed({
      call,
      entry,
      file,
      guest,
      title: titleOf(file),
    });
    if (!leave) {
      return call.op === "steps" ? {} : null;
    }
    if (!open.has(guest.id)) {
      open.set(guest.id, { guest, id: guide.id });
      guest.once("destroyed", () => {
        open.delete(guest.id);
        triedByAgent.delete(guest.id);
      });
    }
    switch (call.op) {
      case "steps": {
        return stepsOf(guide.id);
      }
      case "check": {
        await setStep(guide.id, call.step, { checked: call.done });
        return null;
      }
      case "open": {
        const url = URL.parse(call.url);
        if (!url || !["file:", "http:", "https:"].includes(url.protocol)) {
          throw new Error("A guide opens web pages and files");
        }
        window.open(entry, guest, url.href);
        return null;
      }
      case "start": {
        const kept = await progressOf(guide.id);
        const chat = call.continues
          ? kept.steps[call.continues]?.chat
          : undefined;
        const started = await window.start(entry, guest, {
          ...(chat ? { chat } : {}),
          words: call.words,
        });
        await setStep(guide.id, call.step, { chat: started, checked: false });
        log.info(
          `guide step started guide=${guide.id} step=${call.step} byAgent=${String(leave === "agent")}`,
        );
        return { chat: started };
      }
    }
  });

  /**
   * Whether the guide may make this call: `agent` when an agent is at work
   * in its tab, true when the person allowed it, false when it may not. Reading its steps never asks; any other call
   * asks when the person just pressed something in the page.
   */
  async function allowed({
    call,
    entry,
    file,
    guest,
    title,
  }: {
    call: GuideCall;
    entry: BrowserEntry;
    file: string;
    guest: WebContents;
    title: string;
  }): Promise<"agent" | boolean> {
    if (triedByAgent.has(guest.id)) {
      return "agent";
    }
    const pressed = personUsedAt(guest.id);
    const byPerson =
      pressed !== undefined && Date.now() - pressed < PERSON_PRESSED_MS;
    if (!byPerson && chatWorkingIn(entry.targetId)) {
      triedByAgent.add(guest.id);
      return "agent";
    }
    if (readGrants().has(file)) {
      return true;
    }
    if (call.op === "steps" || !byPerson) {
      return false;
    }
    const allow = await new Promise<boolean>((resolve) => {
      dialogs.add(
        { kind: "guide", message: title, site: "", targetId: entry.targetId },
        guest.id,
        (answer) => {
          resolve(answer.accept);
        },
      );
    });
    log.info(
      `guide ${allow ? "allowed" : "not allowed"} targetId=${entry.targetId}`,
    );
    if (allow) {
      writeGrant(file);
    }
    return allow;
  }
}

/** The guide a guest's page declares in its file, when guides are on and it is a local file. */
function guideOf(guest: WebContents): GuideBoot | null {
  if (!getWorkspaceFeatures().guides) {
    return null;
  }
  const file = filePathOf(guest);
  if (!file) {
    return null;
  }
  try {
    return guideDeclaredIn(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function filePathOf(guest: WebContents): string {
  const url = URL.parse(guest.getURL());
  if (url?.protocol !== "file:") {
    return "";
  }
  url.search = "";
  url.hash = "";
  return path.resolve(fileURLToPath(url));
}

/** A guide's name in the prompt: its page's title, or its file's name. */
function titleOf(file: string): string {
  try {
    const title = /<title>([^<]*)<\/title>/i
      .exec(fs.readFileSync(file, "utf8"))?.[1]
      ?.trim();
    if (title) {
      return title;
    }
  } catch {
    // Named by its file below.
  }
  return path.basename(file);
}

function grantsFile(): string {
  return path.join(workspaceMachineDir(), GRANTS_FILE);
}

function readGrants(): Set<string> {
  try {
    const read: unknown = JSON.parse(fs.readFileSync(grantsFile(), "utf8"));
    if (
      typeof read === "object" &&
      read !== null &&
      "paths" in read &&
      Array.isArray(read.paths)
    ) {
      return new Set(read.paths.filter((each) => typeof each === "string"));
    }
  } catch {
    // None allowed yet.
  }
  return new Set();
}

function writeGrant(file: string) {
  const paths = readGrants().add(file);
  writeJsonAtomic(grantsFile(), { paths: [...paths] });
}
