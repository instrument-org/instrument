import { type PageDialogs } from "./page-dialogs";
import { type BrowserEntry } from "./entry";
import { type GuideFile, guideFilesIn } from "./guide-files";
import { log } from "./log";
import {
  getWorkspaceFolder,
  workspaceMachineDir,
} from "@/electron-main/lib/get-workspace-folder";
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
 * its first message carrying the guide's `files`, or bring up the one it has
 * (`chat`) and send the words there; open an address beside the guide.
 * Answers the step's chat.
 */
export interface GuideWindow {
  open(entry: BrowserEntry, guest: WebContents, url: string): void;
  start(
    entry: BrowserEntry,
    guest: WebContents,
    ask: { chat?: string; files?: GuideFile[]; words: string },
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
  windows,
}: {
  dialogs: PageDialogs;
  entryOf: (guestId: number) => BrowserEntry | undefined;
  personUsedAt: (guestId: number) => number | undefined;
  windows: GuideWindow;
}) {
  /** The guide file each guest showed when an agent was at work in it, which has leave without asking while it stays up. */
  const triedByAgent = new Map<number, string>();
  /** Guests whose guide's links open beside it. */
  const keptInTab = new Set<number>();
  /** The ask waiting on the person, by guide file, which a second call while it waits shares. */
  const asking = new Map<string, Promise<boolean>>();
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
    const statuses = windows.statusOf(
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
    // The whole guide's value is written, so two steps changing at once
    // each build on the other's.
    await store.exclusive(async () => {
      await store.caughtUp();
      const kept = await progressOf(id);
      kept.steps[step] = { ...kept.steps[step], ...change };
      await store.apply([{ key: id, t: "set", value: kept }]);
    });
  };

  windows.watch(() => {
    tellAll();
  });

  ipcMain.on(GUIDE_BOOT_CHANNEL, (event) => {
    const guest = event.sender;
    const guide =
      event.senderFrame === guest.mainFrame && entryOf(guest.id)
        ? guideOf(guest)
        : null;
    if (guide) {
      keepInItsTab(guest);
    }
    event.returnValue = guide;
  });

  /**
   * Keeps a guide in its tab: a web page or file its page goes to opens
   * beside it instead, so following a link never loses the guide.
   */
  function keepInItsTab(guest: WebContents) {
    if (keptInTab.has(guest.id)) {
      return;
    }
    keptInTab.add(guest.id);
    guest.once("destroyed", () => keptInTab.delete(guest.id));
    guest.on("will-navigate", (event) => {
      const entry = entryOf(guest.id);
      const url = URL.parse(event.url);
      if (
        !event.isMainFrame ||
        !entry ||
        !url ||
        !["file:", "http:", "https:"].includes(url.protocol) ||
        !guideOf(guest)
      ) {
        return;
      }
      event.preventDefault();
      windows.open(entry, guest, url.href);
    });
  }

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
      title: await titleOf(file),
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
        windows.open(entry, guest, url.href);
        return null;
      }
      case "start": {
        const kept = await progressOf(guide.id);
        const chat = call.continues
          ? kept.steps[call.continues]?.chat
          : undefined;
        // A new chat is sent the files the guide carries, read from its
        // file on disk as its declaration is.
        const files = chat
          ? []
          : guideFilesIn(await fs.promises.readFile(file, "utf8"));
        const started = await windows.start(entry, guest, {
          ...(chat ? { chat } : {}),
          ...(files.length > 0 ? { files } : {}),
          words: call.words,
        });
        await setStep(guide.id, call.step, { chat: started, checked: false });
        // The chat is this step's now, so the step it continues is done
        // rather than showing where the chat stands.
        if (call.continues && call.continues !== call.step && chat) {
          await setStep(guide.id, call.continues, { checked: true });
        }
        log.info(
          `guide step started guide=${guide.id} step=${call.step} byAgent=${String(leave === "agent")}`,
        );
        return { chat: started };
      }
    }
  });

  /**
   * Whether the guide may make this call: `agent` when an agent is at work
   * in its tab, true when the person allowed it, false when it may not.
   * Reading its steps needs only the person's leave and never asks; any
   * other call needs a press of theirs in the page just before, and asks
   * for their leave when the guide has none.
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
    if (triedByAgent.get(guest.id) === file) {
      return "agent";
    }
    const pressed = personUsedAt(guest.id);
    const byPerson =
      pressed !== undefined && Date.now() - pressed < PERSON_PRESSED_MS;
    if (!byPerson && chatWorkingIn(entry.targetId)) {
      triedByAgent.set(guest.id, file);
      return "agent";
    }
    if (call.op === "steps") {
      return (await readGrants()).has(file);
    }
    if (!byPerson) {
      return false;
    }
    if ((await readGrants()).has(file)) {
      return true;
    }
    const waiting = asking.get(file);
    if (waiting) {
      return waiting;
    }
    const ask = new Promise<boolean>((resolve) => {
      dialogs.add(
        { kind: "guide", message: title, site: "", targetId: entry.targetId },
        guest.id,
        (answer) => {
          resolve(answer.accept);
        },
      );
    }).then(async (allow) => {
      log.info(
        `guide ${allow ? "allowed" : "not allowed"} targetId=${entry.targetId}`,
      );
      if (allow) {
        await writeGrant(file);
      }
      return allow;
    });
    asking.set(file, ask);
    const done = () => asking.delete(file);
    void ask.then(done, done);
    return ask;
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
    // oxlint-disable-next-line studio/no-sync-content-read -- the guest has just loaded this file, so its bytes are on disk, and the preload's boot asks synchronously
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
async function titleOf(file: string): Promise<string> {
  try {
    const title = /<title>([^<]*)<\/title>/i
      .exec(await fs.promises.readFile(file, "utf8"))?.[1]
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

async function readGrants(): Promise<Set<string>> {
  try {
    const read: unknown = JSON.parse(
      await fs.promises.readFile(grantsFile(), "utf8"),
    );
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

/** The grant being written, which the next one waits for so each adds to the other. */
let writingGrant: Promise<void> = Promise.resolve();

/** Adds a grant after any being written. */
function writeGrant(file: string): Promise<void> {
  const write = writingGrant.then(() => replaceGrants(file));
  writingGrant = write.catch(() => {});
  return write;
}

/** Writes through a sibling and renames, so a crash mid-write leaves the old file. */
async function replaceGrants(file: string) {
  const paths = (await readGrants()).add(file);
  const target = grantsFile();
  const temporary = `${target}.tmp-${process.pid.toString()}`;
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  await fs.promises.writeFile(
    temporary,
    `${JSON.stringify({ paths: [...paths] }, null, 2)}\n`,
  );
  await fs.promises.rename(temporary, target);
}
