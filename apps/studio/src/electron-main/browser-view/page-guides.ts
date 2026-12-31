import { type BrowserEntry } from "./entry";
import { giveGuideFiles, guideFilesIn } from "./guide-files";
import {
  chatsOf,
  type GuidePlace,
  keepCheck,
  keptForDraft,
  keepRequest,
  keepsARequest,
  placeFor,
  progressFrom,
  requestIn,
  requestText,
  settle,
  stepsOf,
  takeWaiting,
} from "./guide-progress";
import { log } from "./log";
import { quotesOf } from "@/shared/message-quotes";
import {
  type Draft,
  type DraftsSnapshot,
  type DraftStageRequest,
  type DraftUnstageRequest,
} from "@/shared/drafts";
import {
  GUIDE_BOOT_CHANNEL,
  GUIDE_CALL_CHANNEL,
  GUIDE_LINK_CHANNEL,
  GUIDE_STEPS_CHANNEL,
  type GuideBoot,
  type GuideCall,
  guideCallOf,
  guideDeclaredIn,
  type GuideProgress,
  type GuideRequest,
  type GuideStagedFile,
  type GuideSteps,
} from "@/shared/guides";
import { type DeviceId } from "@instrument-org/workspace/device";
import { type SessionMessageDataPart } from "@instrument-org/workspace/schemas";
import {
  isSyncedFileName,
  openSyncedStore,
  type SyncedStore,
} from "@instrument-org/workspace/synced-stores";
import { mainStoreFolders } from "@/electron-main/lib/main-place";
import { withoutUnseen } from "@instrument-org/shared";
import { whenStartSettled } from "@/electron-main/lib/workspace-run";
import { ipcMain, type WebContents } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The device this computer writes the workspace as, once the workspace starts. */
let guidesDevice: DeviceId | undefined;

/** Names the device the guides' progress is written as. */
export function writeGuidesAs(device: DeviceId) {
  guidesDevice = device;
}

/** How long a guide has to open once its first step is asked for. */
const FIRST_STEP_WITHIN_MS = 60_000;

/** The guide files whose first step is started as they next open, and when that was asked. */
const firstStepAsked = new Map<string, number>();

/**
 * Starts the first step of the guide in `file` as it next opens, as a press
 * of the step's own button does: its words are written into a new chat's box
 * and nothing is sent. For a guide the person has just chosen to start, with
 * a link or on setup's last page, so their press there stands for the one in
 * the page. A page that is no guide, or a guide with progress, only opens.
 */
export function startFirstStepOf(file: string) {
  firstStepAsked.set(file, Date.now());
}

/** The step a draft being sent was written by, once the guides are served (`serveGuides`). */
let stepOfDraft:
  | ((sent: {
      draftId: string;
      prompt: string;
    }) => Promise<SessionMessageDataPart.GuideStepDataPart | undefined>)
  | undefined;

/**
 * The guide step a draft's request was written by, for the note on the
 * message it is sent as: the guide's title and address and its steps, read
 * from its file on disk, and the names of the files it gave the draft.
 * Nothing for a draft no guide keeps a request in, for words that no longer
 * open with the request's quote, and for a guide file that is not on this
 * computer or no longer declares that guide.
 */
export function guideStepOf(sent: {
  draftId: string;
  prompt: string;
}): Promise<SessionMessageDataPart.GuideStepDataPart | undefined> {
  return stepOfDraft?.(sent) ?? Promise.resolve(undefined);
}

/** A press of the person's in the page within this long is theirs, so a call it makes is theirs too. */
const PERSON_PRESSED_MS = 2000;

/** Whether a press at `at` is recent enough for a call it makes to be the presser's. */
const isRecent = (at: number | undefined) =>
  at !== undefined && Date.now() - at < PERSON_PRESSED_MS;

/** How long a request the window wrote into a box has to reach the drafts before its step hears it was not written. */
const REQUEST_WRITTEN_MS = 5000;

/** Where a step's request goes: the chat it continues, the draft a request already waits in there, whether that one is this same request, and the drafts of other boxes a request of the guide waits in, to take it out of. */
interface GuideAsk {
  chat?: string;
  draft?: string;
  isAgain: boolean;
  waitingElsewhere: string[];
  /** The request as it is written into the box. */
  words: string;
}

/**
 * What a guide's window does for it: writes a step's request into the box
 * of a chat beside the guide, a new chat's unless the ask names one, brings
 * that chat's tab up and puts the keyboard in its box, takes the guide's
 * request out of any other box it waits in, and answers the draft the
 * request is in; opens an address beside the guide; takes the guide's
 * requests out of the boxes they wait in.
 */
export interface GuideWindow {
  open(entry: BrowserEntry, guest: WebContents, url: string): void;
  start(
    entry: BrowserEntry,
    guest: WebContents,
    ask: GuideAsk,
  ): Promise<string>;
  /** Empties the boxes of these drafts, each of which a request of the guide waits in. */
  takeOut(guest: WebContents, drafts: readonly string[]): void;
  /** Where each of these chats stands, by chat. */
  statusOf(chats: readonly string[]): GuideSteps;
  /** Hears every change to where chats stand. */
  watch(listener: () => void): void;
}

/** The drafts as the guides use them: read at each change, given a guide's files, and those taken back. */
export interface GuideDrafts {
  stage(request: DraftStageRequest): Promise<{ path: string }>;
  unstage(request: DraftUnstageRequest): Promise<boolean>;
  watch(listener: (snapshot: DraftsSnapshot) => void): void;
}

/** What reads a guide's title and steps from its file, loaded at the first use and never at startup: its HTML parser is large. */
const guideReader = () => import("./guide-steps");

const digestOf = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

/**
 * Serves the guides, once for the app. A guide is a local page whose file
 * declares itself one (`guideDeclaredIn`), read from disk here so a page
 * cannot claim to be one its file does not say. A step's button writes its
 * request into a chat's box and sends nothing, so a guide needs no leave
 * from the person: what it asks for is theirs to read, change and send.
 * Writing a request or marking a step takes a press of theirs in the page
 * just before.
 */
export function serveGuides({
  drafts,
  entryOf,
  personUsedAt,
  windows,
}: {
  drafts: GuideDrafts;
  entryOf: (guestId: number) => BrowserEntry | undefined;
  personUsedAt: (guestId: number) => number | undefined;
  windows: GuideWindow;
}) {
  /** Guests whose guide's links open beside it. */
  const keptInTab = new Set<number>();
  /** The link real input last followed in each guide, by guest, and when (`GUIDE_LINK_CHANNEL`). */
  const followed = new Map<number, { at: number; href: string }>();
  /** Guides open now, by guest, for telling each of its steps. */
  const open = new Map<number, { guest: WebContents; id: string }>();
  /** The drafts as last read, once they have been. */
  let written: Draft[] | undefined;
  /** The drafts this process has seen a guide's request in, by id (`settle`). */
  const seen = new Set<string>();
  /** Who waits to hear the drafts change. */
  const onDrafts = new Set<() => void>();
  /**
   * What each guide's last reset cleared, by guide, for its undo, with when
   * the store said the guide changed once it was cleared: a change since,
   * from this computer or another, makes it no longer the one to put back.
   * Kept in memory only, so an undo is this computer's, and lasts until the
   * app quits.
   */
  const cleared = new Map<
    string,
    { changedAt: number | undefined; progress: GuideProgress }
  >();
  let progress: Promise<SyncedStore> | undefined;
  const progressStore = () => {
    const device = guidesDevice;
    if (!device) {
      return Promise.reject(new Error("The workspace is not open yet"));
    }
    progress ??= openSyncedStore({
      ...mainStoreFolders("guides"),
      device,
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
  /** Whether a device's file of the guides' progress was on disk when first looked for. */
  let progressWasOnDisk: Promise<boolean> | undefined;
  /**
   * Whether a guide keeps a request the drafts may settle. Read from the
   * store once it is open; before then, from whether any device ever kept
   * a guide's progress, looked for once, so a workspace no guide was used
   * in opens no store at a change to its drafts.
   */
  const mayKeepRequests = async () => {
    const device = guidesDevice;
    if (!progress) {
      if (!device) {
        return false;
      }
      progressWasOnDisk ??= progressOnDisk(
        mainStoreFolders("guides").devicesDir,
      );
      if (!(await progressWasOnDisk)) {
        return false;
      }
    }
    const store = await progressStore();
    return [...store.entries().values()].some((value) =>
      keepsARequest(progressFrom(value)),
    );
  };
  const stepsOfGuide = async (id: string): Promise<GuideSteps> => {
    const kept = progressFrom((await progressStore()).get(id));
    return stepsOf(kept, written ?? [], windows.statusOf(chatsOf(kept)));
  };
  const tell = async (guestId: number) => {
    const guide = open.get(guestId);
    if (!guide || guide.guest.isDestroyed()) {
      open.delete(guestId);
      return;
    }
    guide.guest.send(GUIDE_STEPS_CHANNEL, await stepsOfGuide(guide.id));
  };
  /** Takes back the guide's files each request gave its draft, as a forgotten request's are. */
  const takeBackFiles = async (requests: readonly GuideRequest[]) => {
    for (const { draft, files = [] } of requests) {
      for (const file of files) {
        await drafts
          .unstage({ ...file, draftId: draft })
          .catch((error: unknown) => {
            log.warn(
              `guides: could not take a file back from a draft ${String(error)}`,
            );
          });
      }
    }
  };
  const tellAll = () => {
    for (const guestId of open.keys()) {
      void tell(guestId).catch(() => {});
    }
  };
  /**
   * Changes what a guide keeps. The whole guide's value is written, so two
   * changes at once each build on the other's.
   */
  const change = async (
    id: string,
    make: (kept: GuideProgress) => void,
  ): Promise<void> => {
    const store = await progressStore();
    await store.exclusive(async () => {
      await store.caughtUp();
      const kept = progressFrom(store.get(id));
      make(kept);
      await store.apply([{ key: id, t: "set", value: kept }]);
    });
  };
  /**
   * Brings every guide's progress up to the drafts as they are now, and
   * takes back the files a guide gave a draft its request is no longer in.
   */
  const settleAll = async (now: readonly Draft[]) => {
    if (!(await mayKeepRequests())) {
      return;
    }
    const store = await progressStore();
    const takenBack: GuideRequest[] = [];
    await store.exclusive(async () => {
      await store.caughtUp();
      for (const [id, value] of store.entries()) {
        const kept = progressFrom(value);
        const settled = settle(kept, now, seen);
        if (!settled) {
          continue;
        }
        await store.apply([{ key: id, t: "set", value: kept }]);
        takenBack.push(...settled.emptied);
        for (const { chat, choice, step } of settled.sent) {
          log.info(
            `guide step sent guide=${id} step=${step} choice=${choice ?? ""} chat=${chat}`,
          );
        }
      }
    });
    await takeBackFiles(takenBack);
  };
  /** The draft once it quotes `quote`, or undefined when it has not within the wait. */
  const writtenUnder = (id: string, quote: string) =>
    new Promise<Draft | undefined>((resolve) => {
      const look = () => {
        const draft = written?.find((each) => each.id === id);
        if (draft && quotesOf(draft.words).includes(quote)) {
          finish(draft);
        }
      };
      const finish = (draft: Draft | undefined) => {
        clearTimeout(timer);
        onDrafts.delete(look);
        resolve(draft);
      };
      const timer = setTimeout(finish, REQUEST_WRITTEN_MS, undefined);
      onDrafts.add(look);
      look();
    });

  stepOfDraft = async ({ draftId, prompt }) => {
    if (!(await mayKeepRequests())) {
      return undefined;
    }
    for (const [id, value] of (await progressStore()).entries()) {
      const found = keptForDraft(progressFrom(value), draftId);
      if (!found) {
        continue;
      }
      const { place, request } = found;
      if (
        request.file === undefined ||
        !quotesOf(prompt).includes(request.quote)
      ) {
        return undefined;
      }
      const html = await fs.promises
        .readFile(request.file, "utf8")
        .catch(() => undefined);
      if (html === undefined || guideDeclaredIn(html)?.id !== id) {
        return undefined;
      }
      const { guideStepsIn, guideTitleIn } = await guideReader();
      // The guide's files still in the draft: the person may have taken one off.
      const inDraft = written
        ?.find((each) => each.id === draftId)
        ?.inFolder?.map((each) => path.basename(each.path));
      const files = (request.files ?? [])
        .map((each) => each.name)
        .filter((name) => inDraft?.includes(name) ?? true);
      return {
        ...(files.length > 0 ? { files } : {}),
        guide: {
          title: guideTitleIn(html) ?? path.basename(request.file),
          url: pathToFileURL(request.file).href,
        },
        step: withoutUnseen(place.step),
        steps: guideStepsIn(html),
      };
    }
    return undefined;
  };

  windows.watch(() => {
    tellAll();
  });
  drafts.watch((snapshot) => {
    if (snapshot.loading) {
      return;
    }
    written = snapshot.drafts;
    for (const listener of onDrafts) {
      listener();
    }
    // A step's standing is read from the drafts, so its page hears of every
    // change to them, kept or not.
    void settleAll(snapshot.drafts)
      .catch((error: unknown) => {
        log.warn(`guides: could not keep what was sent ${String(error)}`);
      })
      .then(tellAll);
  });

  ipcMain.on(GUIDE_BOOT_CHANNEL, (event) => {
    const guest = event.sender;
    const guide =
      event.senderFrame === guest.mainFrame && entryOf(guest.id)
        ? guideOf(guest)
        : null;
    if (guide) {
      keepInItsTab(guest);
      // Told its steps from here, so a page that only listens for them
      // hears each change.
      if (!open.has(guest.id)) {
        guest.once("destroyed", () => {
          open.delete(guest.id);
        });
      }
      open.set(guest.id, { guest, id: guide.id });
      if (firstStepAsked.has(filePathOf(guest))) {
        guest.once("did-finish-load", () => {
          startFirstStep(guest, guide.id).catch((error: unknown) => {
            log.warn(`guides: could not start the first step ${String(error)}`);
          });
        });
      }
    } else if (event.senderFrame === guest.mainFrame) {
      open.delete(guest.id);
    }
    event.returnValue = guide;
  });

  ipcMain.on(GUIDE_LINK_CHANNEL, (event, href: unknown) => {
    const guest = event.sender;
    if (
      event.senderFrame === guest.mainFrame &&
      keptInTab.has(guest.id) &&
      typeof href === "string"
    ) {
      followed.set(guest.id, { at: Date.now(), href });
    }
    event.returnValue = null;
  });

  /**
   * Keeps a guide in its tab: a web page or file its page goes to opens
   * beside it instead, so following a link never loses the guide. Only the
   * address of a link real input just followed opens, once: an address the
   * page's script goes to (`will-navigate` fires for a change to `location`
   * too, with no word of a gesture) opens nothing, even right after a
   * press elsewhere in the page.
   */
  function keepInItsTab(guest: WebContents) {
    if (keptInTab.has(guest.id)) {
      return;
    }
    keptInTab.add(guest.id);
    guest.once("destroyed", () => {
      keptInTab.delete(guest.id);
      followed.delete(guest.id);
    });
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
      const link = followed.get(guest.id);
      if (
        !link ||
        !isRecent(link.at) ||
        URL.parse(link.href)?.href !== url.href
      ) {
        log.info(
          `guide navigation no link was followed to refused host=${url.host}`,
        );
        return;
      }
      followed.delete(guest.id);
      windows.open(entry, guest, url.href);
    });
  }

  /** Writes a step's request into the box of a chat beside the guide, with the files the guide carries for it, and keeps it for the step. */
  async function startStep(
    entry: BrowserEntry,
    guest: WebContents,
    guideId: string,
    call: Extract<GuideCall, { op: "start" }>,
  ) {
    const file = filePathOf(guest);
    const html = await fs.promises.readFile(file, "utf8");
    const place: GuidePlace = {
      ...(call.choice === undefined ? {} : { choice: call.choice }),
      step: call.step,
    };
    const { guideTitleIn } = await guideReader();
    const guideTitle = guideTitleIn(html) ?? path.basename(file);
    const stepTitle = withoutUnseen(call.title ?? "");
    const quote = stepTitle ? `${guideTitle} · ${stepTitle}` : guideTitle;
    const digest = digestOf(call.words);
    const before = progressFrom((await progressStore()).get(guideId));
    const where = placeFor(before, written ?? [], {
      ...(call.continues === undefined ? {} : { continues: call.continues }),
      digest,
      place,
      quote,
    });
    // Read before the request is written, so a guide whose files cannot be
    // unpacked writes nothing. A new chat is sent the files the guide
    // carries, read from its file on disk as its declaration is.
    const files =
      where.chat === undefined && !where.isAgain ? guideFilesIn(html) : [];
    const draftId = await windows.start(entry, guest, {
      ...where,
      words: requestText(quote, withoutUnseen(call.words)),
    });
    if (!where.isAgain) {
      const draft = await writtenUnder(draftId, quote);
      if (!draft) {
        throw new Error("The request was not written into the chat");
      }
      seen.add(draftId);
      // Given to the draft as a file the person adds is. The ones a
      // request of the guide gave it before are this request's from here;
      // a file of the person's under a guide file's name stays, and the
      // guide's is written beside it under a numbered name.
      const had = new Set(
        (draft.inFolder ?? []).map((each) => path.basename(each.path)),
      );
      const given: GuideStagedFile[] = (
        (where.draft === draftId ? requestIn(before, draftId)?.files : []) ?? []
      ).filter((each) => had.has(each.name));
      try {
        await giveGuideFiles(files, given, async ({ content, filename }) => {
          const staged = await drafts.stage({
            content: Buffer.from(content, "base64"),
            draftId,
            itemId: `guide-${digestOf(`${guideId}\n${filename}`)}`,
            name: filename,
          });
          return path.basename(staged.path);
        });
      } finally {
        // Kept with the files written so far when one could not be, so
        // they are taken back with the request.
        await change(guideId, (kept) => {
          keepRequest(kept, place, {
            digest,
            draft: draftId,
            file,
            ...(given.length > 0 ? { files: given } : {}),
            quote,
          });
        });
      }
    }
    log.info(
      `guide step asked guide=${guideId} step=${call.step} choice=${call.choice ?? ""} again=${String(where.isAgain)}`,
    );
  }

  /** Starts the first step of a guide that has just loaded, where that was asked and the guide has no progress. */
  async function startFirstStep(guest: WebContents, guideId: string) {
    const file = filePathOf(guest);
    const askedAt = firstStepAsked.get(file);
    if (askedAt === undefined) {
      return;
    }
    firstStepAsked.delete(file);
    if (Date.now() - askedAt > FIRST_STEP_WITHIN_MS) {
      return;
    }
    await whenStartSettled();
    const html = await fs.promises.readFile(file, "utf8");
    const { firstRequestIn } = await guideReader();
    const call = guideCallOf({ op: "start", ...firstRequestIn(html) });
    const entry = entryOf(guest.id);
    const kept = progressFrom((await progressStore()).get(guideId));
    if (call?.op === "start" && entry && Object.keys(kept.steps).length === 0) {
      await startStep(entry, guest, guideId, call);
    }
  }

  ipcMain.handle(GUIDE_CALL_CHANNEL, async (event, asked: unknown) => {
    const guest = event.sender;
    const entry = entryOf(guest.id);
    const guide = guideOf(guest);
    const call = guideCallOf(asked);
    if (!entry || !guide || !call || event.senderFrame !== guest.mainFrame) {
      throw new Error("This page is not a guide");
    }
    // Read before anything is waited for: a press is the person's only for
    // a moment, and a slow read must not outlast it.
    const byPerson = isRecent(personUsedAt(guest.id));
    // A guide's tab can load while the workspace starts, before its
    // progress can be read.
    await whenStartSettled();
    if (call.op === "steps") {
      return stepsOfGuide(guide.id);
    }
    if (call.op === "changedAt") {
      return (await progressStore()).changedAt(guide.id)?.getTime() ?? null;
    }
    if (!byPerson) {
      return null;
    }
    if (call.op === "reset") {
      const store = await progressStore();
      const taken = await store.exclusive(async () => {
        await store.caughtUp();
        if (store.get(guide.id) === undefined) {
          return [];
        }
        const kept = progressFrom(store.get(guide.id));
        const waiting = takeWaiting(kept, written ?? []);
        await store.apply([{ key: guide.id, t: "del" }]);
        cleared.set(guide.id, {
          changedAt: store.changedAt(guide.id)?.getTime(),
          progress: kept,
        });
        return waiting;
      });
      // Out of the boxes as a request written into another box is, with
      // the files the guide gave their drafts.
      if (taken.length > 0) {
        windows.takeOut(
          guest,
          taken.map(({ draft }) => draft),
        );
        await takeBackFiles(taken);
      }
      log.info(`guide reset guide=${guide.id} takenOut=${taken.length}`);
      return stepsOfGuide(guide.id);
    }
    if (call.op === "restore") {
      const undo = cleared.get(guide.id);
      if (!undo) {
        return null;
      }
      cleared.delete(guide.id);
      const store = await progressStore();
      const isRestored = await store.exclusive(async () => {
        await store.caughtUp();
        if (store.changedAt(guide.id)?.getTime() !== undo.changedAt) {
          return false;
        }
        await store.apply([{ key: guide.id, t: "set", value: undo.progress }]);
        return true;
      });
      log.info(
        `guide restored guide=${guide.id} restored=${String(isRestored)}`,
      );
      return isRestored ? stepsOfGuide(guide.id) : null;
    }
    if (call.op === "check") {
      await change(guide.id, (kept) => {
        keepCheck(kept, call.step, call.done);
      });
      return null;
    }
    await startStep(entry, guest, guide.id, call);
    return (await stepsOfGuide(guide.id))[call.step] ?? null;
  });
}

/** How large a page is read for a guide's declaration, as large as a page opened from its link may be. */
const MAX_GUIDE_BYTES = 16 * 1024 * 1024;

/** The guide a guest's page declares in its file, when it is a local file. */
function guideOf(guest: WebContents): GuideBoot | null {
  const file = filePathOf(guest);
  if (!file) {
    return null;
  }
  try {
    // oxlint-disable-next-line studio/no-sync-file-check -- the size of the file read on the next line, for the same reason
    if (fs.statSync(file).size > MAX_GUIDE_BYTES) {
      return null;
    }
    // oxlint-disable-next-line studio/no-sync-content-read -- the guest has just loaded this file, so its bytes are on disk, and the preload's boot asks synchronously
    return guideDeclaredIn(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Whether any device's folder has a file of the guides' progress. */
async function progressOnDisk(devicesDir: string): Promise<boolean> {
  const devices = await fs.promises
    .readdir(devicesDir, { withFileTypes: true })
    .catch(() => []);
  for (const device of devices) {
    if (!device.isDirectory()) {
      continue;
    }
    const names = await fs.promises
      .readdir(path.join(devicesDir, device.name))
      .catch(() => []);
    if (names.some((name) => isSyncedFileName(name, "guides"))) {
      return true;
    }
  }
  return false;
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
