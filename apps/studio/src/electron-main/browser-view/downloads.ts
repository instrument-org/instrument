import type { Protocol } from "devtools-protocol";
import type { DownloadItem, Session, WebContents } from "electron";

import { app, net } from "electron";
import fs from "node:fs";
import { access, constants, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import type { BrowserEntry } from "./entry";

import { withinStall } from "@/electron-main/lib/folder-size";
import { publisher } from "@/electron-main/rpc/publisher";
import { type BrowserDownload } from "@/electron-main/stores/workspace/downloads";

import { type DownloadOrigin, trackDownload } from "./download-list";
import { resumeWhenDropped } from "./download-resume";
import { markFromInternet } from "../lib/download-mark";
import { type GuestRegistry, guests } from "./guest-registry";
import { isAllowedLocalDownload } from "./local-file-policy";
import { log } from "./log";
import { notePageShown, openingOfPage } from "./page-sessions";
import { agentDownloadsFolder, notePageDownload } from "./workspace-browser";

/**
 * The part of `Browser.setDownloadBehavior` an agent's downloads follow. A
 * folder that is not absolute would be read against this process's own
 * working folder, so it allows nothing. `fileName` is this app's own
 * addition, which the agent's `download` command sends: the name the file
 * is saved under in the folder, a bare name and nothing more.
 */
const DownloadBehaviorSchema = z.object({
  behavior: z.enum(["allow", "allowAndName", "default", "deny"]),
  downloadPath: z
    .string()
    .refine((folder) => path.isAbsolute(folder))
    .optional(),
  fileName: z
    .string()
    .refine(
      (name) =>
        name !== "." &&
        name !== ".." &&
        name !== "" &&
        !/[\\/]/.test(name) &&
        !name.includes("\0"),
    )
    .optional(),
});

export function applyDownloadBehavior(
  entry: BrowserEntry,
  params: unknown,
): Record<string, never> {
  const parsed = DownloadBehaviorSchema.safeParse(params);
  const allowed =
    parsed.success &&
    (parsed.data.behavior === "allow" ||
      parsed.data.behavior === "allowAndName");
  entry.authorizedDownloadAt = Date.now();
  entry.authorizedDownloadPath = allowed
    ? (parsed.data.downloadPath ?? null)
    : null;
  entry.authorizedDownloadName = allowed
    ? (parsed.data.fileName ?? null)
    : null;
  return {};
}

/**
 * How a person asked a page's menu for a download: Save Image As… (or Video,
 * or Audio) and Download Linked File As…, which ask where it goes, or
 * Download Linked File, which saves it where the person's downloads go.
 */
type AskedDownload = "save" | "saveAs";

/**
 * What a page's menu sends with a download it starts, as Chrome's does: the
 * request's headers (the Referer its page's policy allows, an image's Accept)
 * and the name the link's `download` attribute gives the file, empty without
 * one.
 */
export interface MenuDownloadRequest {
  headers: Record<string, string>;
  suggestedFilename: string;
}

const PLAIN_REQUEST: MenuDownloadRequest = {
  headers: {},
  suggestedFilename: "",
};

interface AskedFromMenu {
  asked: AskedDownload;
  request: MenuDownloadRequest;
}

// The addresses a person asked a page's menu to download, by the id of the
// guest the menu was raised in. Each is taken by the download it starts.
const askedDownloads = new Map<number, Map<string, AskedFromMenu>>();

function askDownload(
  guest: WebContents,
  url: string,
  asked: AskedDownload,
  request: MenuDownloadRequest,
) {
  const urls = askedDownloads.get(guest.id) ?? new Map<string, AskedFromMenu>();
  urls.set(url, { asked, request });
  askedDownloads.set(guest.id, urls);
  guest.downloadURL(url, { headers: request.headers });
}

/**
 * Downloads `url` from the guest the way a browser's Save Image As… does:
 * through the session's `will-download` like any other download, so it goes
 * on the download list, but asking the person where to put it.
 */
export function saveAsFromPage(
  guest: WebContents,
  url: string,
  request: MenuDownloadRequest = PLAIN_REQUEST,
) {
  askDownload(guest, url, "saveAs", request);
}

/** Downloads `url` from the guest as a browser's Download Linked File does: the person's own, wherever their downloads go. */
export function downloadFromPage(
  guest: WebContents,
  url: string,
  request: MenuDownloadRequest = PLAIN_REQUEST,
) {
  askDownload(guest, url, "save", request);
}

// The name a download from a page's menu is saved under, as Chromium's
// `GenerateFileName` picks it: the server's own name first, then the one
// the link's `download` attribute gives, then the one from the address.
// The link's name is the page's to choose, so only its last part counts,
// with the characters no file name takes made `_`.
function menuDownloadName(item: DownloadItem, suggestedFilename: string) {
  const suggested = path
    .basename(suggestedFilename.replaceAll("\\", "/"))
    // oxlint-disable-next-line no-control-regex -- control characters are among those no file name takes
    .replaceAll(/[\u0000-\u001f:*?"<>|]/g, "_")
    .trim();
  const serverNamesIt = /filename\*?=/i.test(item.getContentDisposition());
  return serverNamesIt || suggested === "" || /^\.+$/.test(suggested)
    ? item.getFilename()
    : suggested;
}

// How long after Save Video Frame As… the page's download of the frame
// still counts as the one asked for.
const FRAME_SAVE_MS = 10_000;

// Guests whose next download of a page's own bytes (a `blob:` or `data:`
// address) is a frame the person picked Save Video Frame As… for, until
// when. The page makes the frame's address itself, so it is not known ahead.
const askedFrameSaves = new Map<number, number>();

/**
 * Saves the frame of the video at the point, as Chrome's Save Video Frame
 * As… does: the page encodes it as a PNG and downloads it, and the download
 * asks the person where it goes.
 */
export function saveVideoFrameFromPage(
  guest: WebContents,
  x: number,
  y: number,
) {
  askedFrameSaves.set(guest.id, Date.now() + FRAME_SAVE_MS);
  guest.saveVideoFrameAs(x, y);
}

// How the person asked for the download from a page's menu, which it then
// stops being asked. A redirect leaves the address asked for first in the
// chain.
function takeAskedDownload(
  webContentsId: number,
  item: DownloadItem,
): AskedFromMenu | undefined {
  const frameUntil = askedFrameSaves.get(webContentsId);
  if (frameUntil !== undefined && /^(blob|data):/i.test(item.getURL())) {
    askedFrameSaves.delete(webContentsId);
    if (Date.now() < frameUntil) {
      return { asked: "saveAs", request: PLAIN_REQUEST };
    }
  }
  const urls = askedDownloads.get(webContentsId);
  if (!urls) {
    return undefined;
  }
  const url = [item.getURLChain()[0], item.getURL()].find(
    (candidate) => candidate !== undefined && urls.has(candidate),
  );
  if (url === undefined) {
    return undefined;
  }
  const asked = urls.get(url);
  urls.delete(url);
  if (urls.size === 0) {
    askedDownloads.delete(webContentsId);
  }
  return asked;
}

// Where a held save question put a download, by its address, for the
// download started again to that place. Each is taken by that download.
const answeredSaves = new Map<string, string>();

// A download a held run's save question is asked for: dropped, and started
// again from the same contents once the question has a place, which
// `takeAnsweredSave` gives it.
function startAgainWhereAnswered(
  item: DownloadItem,
  webContents: WebContents,
  held: Promise<string | undefined>,
  headers: Record<string, string>,
) {
  const url = item.getURLChain()[0] ?? item.getURL();
  item.cancel();
  void held.then((savePath) => {
    if (savePath && !webContents.isDestroyed()) {
      answeredSaves.set(url, savePath);
      webContents.downloadURL(url, { headers });
    }
  });
}

function takeAnsweredSave(item: DownloadItem) {
  const url = item.getURLChain()[0] ?? item.getURL();
  const savePath = answeredSaves.get(url);
  answeredSaves.delete(url);
  return savePath;
}

// The guest session's one will-download listener. Every guest shares the
// session, so the event names only the contents a download came from, and the
// guest registry says which tab's entry that is. With a path the agent
// authorized via setDownloadBehavior, the file lands there under the name the
// agent gave, and goes on the download list beside the person's own;
// without a name, under the GUID as filename (what agent-browser's own
// `download` command expects from "allowAndName"), with a fresh GUID when no
// downloadWillBegin captured one.
// Without one, the download is the person's own, from a click in the browser
// panel, and lands in their Downloads folder under its own name, or wherever
// they say when that folder takes no file. Only a download from a contents no
// tab's entry owns is canceled, unless the person asked for it from its menu.
// One the person picked Save Image As… or Download Linked File As… for asks
// them where it goes, and one they picked Download Linked File for is theirs,
// whatever the agent authorized. Every finished download
// carries the system's downloaded-from-the-internet mark, as a browser's does,
// so a link from outside reveals a page saved here rather than opening it; a
// mark that cannot be written leaves the download as it is. The agent hears
// its download finished only once the mark is written or has failed (and
// never from Chromium itself, see {@link holdsDownloadEvent}), since
// agent-browser moves the file off its GUID name the moment it hears, and a
// rename keeps the mark where a write after it finds no file.
//
// The agent's authorization covers a download only while no person has used
// the guest since it was given: a click of the agent's that starts no download
// leaves it in place, and the person's own click afterwards is theirs. A
// download with no authorization that starts soon after an agent's command
// in the guest, with no person's input since, is the agent's too, as a plain
// click on a download link is: it lands in the downloads folder of the chat
// driving the tab (`agentFolderOf`) under its own name, goes on the list as
// the agent's, and is named in that session's next result. Where it was all
// there was at the address an agent, or a page of its, sent a new page to
// (`openingOfPage`), the page's tab closes once the file has a place, but
// for a file the agent's own `download` waits on, which hears of its end
// through the page. A
// person's download from a guest that never committed a page leaves its tab
// with nothing to show, and `pageBecameDownload` says so once the file has a
// place, or the person declined to give it one, as Chromium's
// `DownloadUIController` closes such a tab.
export function routeGuestDownloads(
  session: Session,
  registry: Pick<GuestRegistry, "documentOf" | "entryOf" | "get" | "records">,
  {
    agentFolderOf = agentDownloadsFolder,
    agentTabBecameDownload = (targetId) => {
      publisher.publish("browser.agent-tab-became-download", { targetId });
    },
    askHeld = () => undefined,
    isOnline = () => net.isOnline(),
    markDownloaded = markFromInternet,
    noteAgentDownload = notePageDownload,
    pageBecameDownload = (targetId) => {
      publisher.publish("browser.page-became-download", { targetId });
    },
  }: {
    agentFolderOf?: typeof agentDownloadsFolder;
    agentTabBecameDownload?: (targetId: BrowserEntry["targetId"]) => void;
    /**
     * Where a download asked to be saved as goes, through a question a run
     * driven off screen holds for its script; undefined when this run is not
     * held, so the system's own panel asks.
     */
    askHeld?: (defaultPath: string) => Promise<string | undefined> | undefined;
    isOnline?: () => boolean;
    markDownloaded?: (file: string) => Promise<void>;
    noteAgentDownload?: typeof notePageDownload;
    pageBecameDownload?: (targetId: BrowserEntry["targetId"]) => void;
  } = {},
) {
  session.on("will-download", (_event, item, page: WebContents | null) => {
    // Electron types the page as always there, but it is null when no page
    // started the download: Chromium's PDF viewer downloads the document it
    // shows that way, and so does a page gone by the time it starts.
    const named: WebContents | null = page;
    logDownload(item);
    resumeWhenDropped(item, {
      clearTimer: clearTimeout,
      isOnline,
      setTimer: setTimeout,
    });
    // Settles once the download is done and, when it completed, its mark is
    // written or could not be.
    const marked = new Promise<void>((resolve) => {
      item.once("done", (_doneEvent, state) => {
        if (state !== "completed") {
          resolve();
          return;
        }
        markDownloaded(item.getSavePath())
          .catch((error: unknown) => {
            log.warn(
              "Left a finished download without its download mark",
              error,
            );
          })
          .finally(resolve);
      });
    });
    // A download the person asked for again from the list comes from the
    // session rather than a page, so it is theirs whatever page is open.
    const retry = takeAsk(retries, item);
    if (retry) {
      log.info(`download for=retry ${describeDownload(item)}`);
      saveForPerson(item, null, retry.filename, retry);
      return;
    }
    const answered = takeAnsweredSave(item);
    if (answered) {
      log.info(`download for=answered ${describeDownload(item)}`);
      item.setSavePath(answered);
      trackDownload(item, answered, { filename: path.basename(answered) });
      return;
    }
    // So is one an extension asked for, from its own page or the session.
    const extensionAsk = takeAsk(extensionAsks, item);
    if (extensionAsk) {
      log.info(
        `download for=extension ${extensionAsk.extensionId} ${describeDownload(item)}`,
      );
      extensionAsk.started(saveForExtension(item, extensionAsk));
      return;
    }
    // With no page named, the download is the one tab's showing its address,
    // as the PDF viewer's is; with none, or more than one, the file is the
    // person's, as Chrome saves it.
    const webContents = named ?? tabShowing(registry, item);
    if (!webContents) {
      log.info(`download for=no-page ${describeDownload(item)}`);
      saveForPerson(item, null);
      return;
    }
    const fromMenu = takeAskedDownload(webContents.id, item);
    const asked = fromMenu?.asked;
    const headers = fromMenu?.request.headers ?? {};
    const filename = fromMenu
      ? menuDownloadName(item, fromMenu.request.suggestedFilename)
      : item.getFilename();
    const entry = registry.entryOf(webContents.id);
    // A popup that stays a window of its own has no tab's entry, and what
    // its menu asked for is the person's as any page's is.
    if (!entry && asked !== undefined) {
      log.info(`download for=asked-${asked} ${describeDownload(item)}`);
      if (asked === "saveAs") {
        const held = askHeld(filename);
        if (held) {
          startAgainWhereAnswered(item, webContents, held, headers);
        } else {
          askWhereToSave(item, null, filename);
        }
      } else {
        saveForPerson(item, null, filename);
      }
      return;
    }
    if (!entry) {
      log.info(
        `download refused from=${registry.get(webContents.id)?.role ?? "unknown"} ${describeDownload(item)}`,
      );
      item.cancel();
      return;
    }
    if (
      /^file:/i.test(item.getURL()) &&
      !isAllowedLocalDownload(
        item.getURL(),
        registry.documentOf(webContents.id, webContents.mainFrame),
      )
    ) {
      log.info(`download refused local file targetId=${entry.targetId}`);
      item.cancel();
      if (entry.authorizedDownloadPath) {
        refuseForAgent(entry, item);
      }
      return;
    }
    const stillOwned = () => registry.entryOf(webContents.id) === entry;
    entry.downloadsRunning += 1;
    item.once("done", () => {
      entry.downloadsRunning -= 1;
    });
    const record = registry.get(webContents.id);
    const pressed = record?.pressedAt;
    const origin: DownloadOrigin = {
      targetId: entry.targetId,
      ...(pressed && Date.now() - pressed.at < PRESS_STARTS_DOWNLOAD_MS
        ? { x: pressed.x, y: pressed.y }
        : {}),
    };
    const usedSinceAuthorized =
      (record?.userInputAt ?? 0) > entry.authorizedDownloadAt;
    // Chromium's test is the guest's alone: whatever opened the tab, a
    // download is all its first navigation did.
    const leftNothing = record !== undefined && !record.committed;
    const onceItHasAPlace = () => {
      if (leftNothing) {
        whenPlaced(item, () => {
          pageBecameDownload(entry.targetId);
        });
      }
    };
    // What an agent asked for at an address, or a page of its opened, is the
    // agent's however long its server takes to answer. A page that has come
    // up since is what was there, and what it downloads as it loads is its
    // own.
    const opening = openingOfPage(entry.targetId);
    const keptTab = opening?.goBack?.();
    const agentStartedIt =
      opening !== undefined ||
      (Date.now() - entry.lastAgentCommandAt < PRESS_STARTS_DOWNLOAD_MS &&
        (record?.userInputAt ?? 0) <= entry.lastAgentCommandAt);
    const agentFolder = agentStartedIt
      ? agentFolderOf(entry.targetId)
      : undefined;
    // Its tab shows what it did before, whose next download is its own. The
    // page still up in it can start a download of its own while the address
    // is slow to answer, and the file there is then still to come.
    if (
      opening !== undefined &&
      keptTab !== undefined &&
      cameFrom(item, opening.address)
    ) {
      notePageShown(entry.targetId);
    }
    const owner =
      asked === "saveAs"
        ? "asked"
        : asked === "save"
          ? "person"
          : entry.authorizedDownloadPath && !usedSinceAuthorized
            ? "agent"
            : agentFolder === undefined
              ? "person"
              : "agent-page";
    log.info(
      `download for=${owner} targetId=${entry.targetId} committed=${String(!leftNothing)} ${describeDownload(item)}`,
    );
    const held = owner === "asked" ? askHeld(filename) : undefined;
    if (held) {
      startAgainWhereAnswered(item, webContents, held, headers);
    } else if (owner === "asked") {
      askWhereToSave(item, origin, filename);
      onceItHasAPlace();
    } else if (owner === "agent" && entry.authorizedDownloadPath) {
      saveForAgent(entry, item, {
        authorizedDownloadPath: entry.authorizedDownloadPath,
        marked,
        origin,
        stillOwned,
      });
    } else if (owner === "agent-page" && agentFolder !== undefined) {
      saveForAgentPage(entry, item, {
        folder: agentFolder,
        keptTab,
        noteAgentDownload,
        opening,
        origin,
      });
    } else {
      saveForPerson(item, origin, filename);
      onceItHasAPlace();
    }
    if (opening?.becameDownload) {
      opening.becameDownload(
        new Promise((resolve) => {
          item.once("done", () => {
            resolve();
          });
        }),
      );
    } else if (opening && keptTab === undefined && owner !== "agent") {
      whenPlaced(item, () => {
        agentTabBecameDownload(entry.targetId);
      });
    }
  });
}

function isBlank(address: string): boolean {
  return address === "" || address === "about:blank";
}

// Whether a download is what an address led to, through its redirects; a
// blank address, which its opener sends on, may lead anywhere.
function cameFrom(item: DownloadItem, address: string): boolean {
  const href = URL.parse(address)?.href ?? address;
  return (
    isBlank(address) || [...item.getURLChain(), item.getURL()].includes(href)
  );
}

// The guest of the one tab showing the address a download came from, when
// exactly one does.
function tabShowing(
  registry: Pick<GuestRegistry, "records">,
  item: DownloadItem,
): WebContents | undefined {
  const urls = new Set([item.getURLChain()[0], item.getURL()]);
  const showing = [...registry.records()].filter(
    (record) =>
      record.entry !== null &&
      !record.contents.isDestroyed() &&
      urls.has(record.contents.getURL()),
  );
  return showing.length === 1 ? showing[0]?.contents : undefined;
}

// A download the agent's own click or navigation started, with no folder
// authorized for it: saved in the chat's downloads folder under its own name,
// numbered as a browser numbers one when the name is taken, listed as the
// agent's, and told to the session driving the tab as it begins and ends.
// A folder that cannot be made sends it to the person's place instead.
function saveForAgentPage(
  entry: BrowserEntry,
  item: DownloadItem,
  {
    folder,
    keptTab,
    noteAgentDownload,
    opening,
    origin,
  }: {
    folder: string;
    /** The page's tab, where it went back to what it showed before. */
    keptTab: string | undefined;
    noteAgentDownload: typeof notePageDownload;
    /** Where the page was sent, where this file is all there was. */
    opening: ReturnType<typeof openingOfPage>;
    origin: DownloadOrigin;
  },
) {
  try {
    fs.mkdirSync(folder, { recursive: true });
  } catch (error) {
    log.warn("Could not make the agent's downloads folder", error);
    saveForPerson(item, origin);
    return;
  }
  const savePath = path.join(
    folder,
    browserAvailableFilename(folder, item.getFilename()),
  );
  saveAt(item, savePath);
  trackDownload(item, savePath, { agent: true, origin });
  const id = crypto.randomUUID();
  const download = {
    ...(opening === undefined
      ? {}
      : {
          opening: isBlank(opening.address)
            ? (item.getURLChain()[0] ?? item.getURL())
            : opening.address,
        }),
    path: savePath,
  };
  noteAgentDownload(entry.targetId, id, {
    ...download,
    ...(keptTab !== undefined
      ? { keptTab }
      : opening !== undefined && opening.becameDownload === undefined
        ? { closedTab: true }
        : {}),
    state: "running",
  });
  item.once("done", (_event, state) => {
    noteAgentDownload(entry.targetId, id, {
      ...download,
      state:
        state === "completed"
          ? "completed"
          : state === "cancelled"
            ? "canceled"
            : "failed",
    });
  });
}

// The files downloads still running are being written to. Electron writes a
// download under its final name from the start, so a name another download
// will finish at is taken though nothing is on disk yet, as Chromium's
// `DownloadPathReservationTracker` counts it.
const writing = new Set<string>();

function isTaken(file: string) {
  return writing.has(file) || fs.existsSync(file);
}

// Saves the download at `savePath`, which stays taken until it ends.
function saveAt(item: DownloadItem, savePath: string) {
  item.setSavePath(savePath);
  writing.add(savePath);
  item.once("done", () => {
    writing.delete(savePath);
  });
}

// A browser's convention for a name already taken in a folder: `report (1).csv`,
// `report (2).csv`, and so on, done synchronously since the save path has to
// be set before the will-download handler returns.
function browserAvailableFilename(dir: string, filename: string): string {
  const taken = (candidate: string) => isTaken(path.join(dir, candidate));
  if (!taken(filename)) {
    return filename;
  }
  const ext = path.extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;
  let suffix = 1;
  while (taken(`${stem} (${suffix})${ext}`)) {
    suffix += 1;
  }
  return `${stem} (${suffix})${ext}`;
}

// Runs `then` once the download has a place on disk, or ended without one:
// at once for a save path set before the handler returns, otherwise once the
// system's question is answered. Chromium reports progress while the question
// is up, since the transfer starts before it has a place, so a progress
// report without a save path is not yet an answer.
function whenPlaced(item: DownloadItem, then: () => void) {
  if (item.getSavePath()) {
    then();
    return;
  }
  const placed = () => {
    if (item.getSavePath()) {
      item.off("updated", placed);
      item.off("done", ended);
      then();
    }
  };
  const ended = () => {
    item.off("updated", placed);
    then();
  };
  item.on("updated", placed);
  item.once("done", ended);
}

// A download's host and nothing more of its address, which can carry tokens
// and says what the person was looking at.
function describeDownload(item: DownloadItem) {
  const hostOf = (url: string | undefined) =>
    URL.parse(url ?? "")?.host || "unknown";
  const first = hostOf(item.getURLChain()[0]);
  const last = hostOf(item.getURL());
  return `host=${first}${last === first ? "" : ` via=${last}`}`;
}

// Every download's end goes in the log, whoever it was for.
function logDownload(item: DownloadItem) {
  item.once("done", (_event, state) => {
    log.info(
      `download ${state} received=${String(item.getReceivedBytes())} total=${String(item.getTotalBytes())} ${describeDownload(item)}`,
    );
  });
}

/**
 * How soon after a press in a page a download it starts still counts as the
 * press's: a link's download begins once its response arrives, which a slow
 * server can hold for a while.
 */
const PRESS_STARTS_DOWNLOAD_MS = 10_000;

/** Where a download the person asked for again from the list is saved. */
interface RetryPlace {
  /**
   * The folder it was being saved in, null when that takes no file now, and
   * undefined for the person's Downloads folder.
   */
  dir: null | string | undefined;
  /** The name it was being saved under. */
  filename: string;
  /** Its id on the list, whose row the new download takes the place of. */
  replaces: string;
}

// The downloads a person asked for again from the list, by address. Each is
// taken by the download it starts.
const retries = new Map<string, RetryPlace[]>();

/** What an extension asked of a download (`chrome.downloads.download`). */
export interface ExtensionDownloadAsk {
  conflictAction: "overwrite" | "prompt" | "uniquify";
  extensionId: string;
  /** A path below the Downloads folder, already checked to stay there. */
  filename?: string;
  saveAs: boolean;
  /** Called with the download's id on the list once it starts. */
  started: (id: string) => void;
}

// The downloads extensions asked for, by address. Each is taken by the
// download it starts.
const extensionAsks = new Map<string, ExtensionDownloadAsk[]>();

// The oldest of the asks for a download's address, which it takes.
function takeAsk<Ask>(
  asked: Map<string, Ask[]>,
  item: DownloadItem,
): Ask | undefined {
  for (const url of [item.getURLChain()[0], item.getURL()]) {
    const asks = url === undefined ? undefined : asked.get(url);
    const ask = asks?.shift();
    if (url !== undefined && asks?.length === 0) {
      asked.delete(url);
    }
    if (ask) {
      return ask;
    }
  }
  return undefined;
}

/**
 * Downloads an address an extension asked for, from `starter` (the
 * extension's own page, for a `blob:` address only it can read, or the
 * session), the way a person's download goes: onto the list, into their
 * Downloads folder. Returns what takes the ask back, for one that never
 * started.
 */
export function downloadForExtension(
  starter: Pick<Session | WebContents, "downloadURL">,
  url: string,
  headers: Record<string, string>,
  ask: ExtensionDownloadAsk,
): () => void {
  extensionAsks.set(url, [...(extensionAsks.get(url) ?? []), ask]);
  starter.downloadURL(
    url,
    Object.keys(headers).length > 0 ? { headers } : undefined,
  );
  return () => {
    const asks = extensionAsks.get(url)?.filter((other) => other !== ask);
    if (asks?.length) {
      extensionAsks.set(url, asks);
    } else {
      extensionAsks.delete(url);
    }
  };
}

// Where an extension's download goes: the person's Downloads folder, at the
// path below it the extension named, or wherever the person says when the
// extension asked for them to be asked, the name is taken and it said to
// ask, or no folder takes the file. Returns its id on the list.
function saveForExtension(item: DownloadItem, ask: ExtensionDownloadAsk) {
  const dir = personDownloadsDir();
  const wanted = path.join(dir ?? "", ask.filename ?? item.getFilename());
  const wantedTaken = isTaken(wanted);
  const folder = path.dirname(wanted);
  const hasFolder =
    dir !== null &&
    (() => {
      try {
        fs.mkdirSync(folder, { recursive: true });
        return true;
      } catch {
        return false;
      }
    })();
  if (
    !hasFolder ||
    ask.saveAs ||
    (wantedTaken && ask.conflictAction === "prompt")
  ) {
    item.setSaveDialogOptions({ defaultPath: wanted });
    return trackDownload(item, null, { asked: true });
  }
  const savePath =
    wantedTaken && ask.conflictAction === "uniquify"
      ? path.join(folder, availableFilename(folder, path.basename(wanted)))
      : wanted;
  saveAt(item, savePath);
  return trackDownload(item, savePath, { filename: path.basename(wanted) });
}

/**
 * Downloads one on the list again, as a browser's Retry does: under its name
 * into the folder it was being saved in, which the person may have chosen, or
 * wherever they say when that folder takes no file now. One an agent saved in
 * its own folder, or that never had a place, goes to the person's Downloads
 * folder. Only a web address, since a page's own file is only ever downloaded
 * from that page. Says whether it started.
 *
 * Chromium's Retry sends the request as the original one's initiator rather
 * than the downloads page's, which a site that checks where a request came
 * from needs. Electron offers no initiator, so the retry starts from the
 * tab the download came from (`from`) while its guest is still open, and
 * from the session alone otherwise.
 */
export async function retryDownloadFrom(
  session: Session,
  {
    agent,
    filename,
    id,
    path: savePath,
    url,
  }: Pick<BrowserDownload, "agent" | "filename" | "id" | "path" | "url">,
  from?: string,
  registry: Pick<GuestRegistry, "records"> = guests,
): Promise<boolean> {
  if (!/^https?:/i.test(url)) {
    return false;
  }
  const savedIn =
    agent || savePath === null ? undefined : path.dirname(savePath);
  const dir =
    savedIn === undefined || savedIn === downloadsPath()
      ? undefined
      : (await takesFiles(savedIn))
        ? savedIn
        : null;
  retries.set(url, [
    ...(retries.get(url) ?? []),
    { dir, filename, replaces: id },
  ]);
  const page =
    from === undefined
      ? undefined
      : [...registry.records()].find(
          (record) =>
            record.entry?.targetId === from && !record.contents.isDestroyed(),
        );
  if (page) {
    page.contents.downloadURL(url);
  } else {
    session.downloadURL(url);
  }
  return true;
}

// Capture the GUID from Page.downloadWillBegin so will-download can
// save with the GUID filename that agent-browser expects to find.
export function captureDownloadWillBeginGuid(
  entry: BrowserEntry,
  params: unknown,
) {
  const p = params as Protocol.Browser.DownloadWillBeginEvent;
  if (p.guid && p.url) {
    entry.pendingDownloadGuids.set(p.url, p.guid);
  }
}

/**
 * Whether an event of the guest's debugger is Chromium's own word that one of
 * the agent's downloads finished, which goes no further: Chromium says so
 * before the download's `done`, and agent-browser moves the file the moment
 * it hears, so only the `Page.downloadProgress` {@link routeGuestDownloads}
 * sends once the file is marked may tell it.
 */
export function holdsDownloadEvent(
  entry: BrowserEntry,
  method: string,
  params: unknown,
): boolean {
  if (method !== "Page.downloadProgress") {
    return false;
  }
  // Chromium's own event, so its shape is the protocol's.
  const { guid, state } = params as Protocol.Page.DownloadProgressEvent;
  return state !== "inProgress" && entry.agentDownloads.has(guid);
}

// `findAvailableName`'s convention, done synchronously: the save path has to
// be set before the will-download handler returns.
function availableFilename(dir: string, filename: string): string {
  const taken = (candidate: string) => isTaken(path.join(dir, candidate));
  if (!taken(filename)) {
    return filename;
  }
  const ext = path.extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;
  let suffix = 2;
  while (taken(`${stem}-${suffix}${ext}`)) {
    suffix += 1;
  }
  return `${stem}-${suffix}${ext}`;
}

/** How long a retry's folder is waited for before it counts as taking no file. */
const FOLDER_ANSWER_MS = 500;

// Whether a folder is there and may be written in, asked off the main thread
// since it can be on a disk that stopped answering. One that is gone is not
// made again: it may be on a disk that is not connected.
async function takesFiles(dir: string): Promise<boolean> {
  const look = async () => {
    try {
      await access(dir, constants.W_OK);
      return (await stat(dir)).isDirectory();
    } catch {
      return false;
    }
  };
  return (await withinStall(look(), FOLDER_ANSWER_MS)) === true;
}

// Where the person's Downloads folder is, null on a platform that has none.
function downloadsPath(): null | string {
  try {
    return app.getPath("downloads");
  } catch {
    return null;
  }
}

// The person's own Downloads folder, proved writable before it is chosen.
// Writing there is the first thing that can fail: macOS asks once before an
// app may touch Downloads and remembers a refusal, and a platform can have no
// Downloads folder at all. Proving it by writing and removing a file is also
// what raises the system's question at the moment it makes sense, on the
// click. Null when it takes no file, and then the person is asked where to
// put it.
function personDownloadsDir(): null | string {
  try {
    const dir = app.getPath("downloads");
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.instrument-write-probe-${process.pid}`);
    fs.writeFileSync(probe, "");
    fs.unlinkSync(probe);
    return dir;
  } catch {
    return null;
  }
}

// A download the agent asked for and the page may not make: told as begun and
// canceled at once, so the agent's `download` errors now rather than
// waiting out its timeout for an event that never comes.
function refuseForAgent(entry: BrowserEntry, item: DownloadItem) {
  const guid =
    entry.pendingDownloadGuids.get(item.getURL()) ?? crypto.randomUUID();
  entry.pendingDownloadGuids.delete(item.getURL());
  entry.authorizedDownloadPath = null;
  entry.authorizedDownloadName = null;
  const willBegin: Protocol.Browser.DownloadWillBeginEvent = {
    frameId: entry.targetId,
    guid,
    suggestedFilename: item.getFilename(),
    url: item.getURL(),
  };
  const progress: Protocol.Browser.DownloadProgressEvent = {
    guid,
    receivedBytes: 0,
    state: "canceled",
    totalBytes: 0,
  };
  for (const listener of entry.eventListeners) {
    listener("Page.downloadWillBegin", willBegin);
    listener("Page.downloadProgress", progress);
  }
}

// `stillOwned` says whether the guest the download came from is still this
// entry's when it finishes; a guest gone by then has nobody left to tell.
// `marked` settles once the finished file carries its download mark, or the
// mark failed. A download the agent named goes on the download list, where
// the person sees it beside their own and opens it where it was saved.
function saveForAgent(
  entry: BrowserEntry,
  item: DownloadItem,
  {
    authorizedDownloadPath,
    marked,
    origin,
    stillOwned,
  }: {
    authorizedDownloadPath: string;
    marked: Promise<void>;
    origin: DownloadOrigin;
    stillOwned: () => boolean;
  },
) {
  const { targetId } = entry;

  const guid =
    entry.pendingDownloadGuids.get(item.getURL()) ?? crypto.randomUUID();
  entry.pendingDownloadGuids.delete(item.getURL());
  const name = entry.authorizedDownloadName;
  const savePath =
    name === null
      ? `${authorizedDownloadPath}/${guid}`
      : path.join(authorizedDownloadPath, name);
  item.setSavePath(savePath);
  if (name !== null) {
    trackDownload(item, savePath, { agent: true, origin });
  }
  entry.agentDownloads.add(guid);

  // Synthesize Page.downloadWillBegin so the agent's `download` can capture
  // the GUID and start waiting for completion.
  const willBegin: Protocol.Browser.DownloadWillBeginEvent = {
    frameId: targetId,
    guid,
    suggestedFilename: item.getFilename(),
    url: item.getURL(),
  };
  for (const listener of entry.eventListeners) {
    listener("Page.downloadWillBegin", willBegin);
  }

  item.once("done", (_doneEvent, state) => {
    if (!stillOwned()) {
      entry.agentDownloads.delete(guid);
      return;
    }
    // The authorization was for this one transfer: the agent's `download`
    // sends a fresh setDownloadBehavior ahead of every click, so left in
    // place it would claim the person's next click on this guest too, saving
    // it in the agent's folder where they would not look.
    entry.authorizedDownloadPath = null;
    entry.authorizedDownloadName = null;
    // Synthesize Page.downloadProgress so the agent's `download` resolves or
    // errors.
    const progress: Protocol.Browser.DownloadProgressEvent = {
      guid,
      receivedBytes: item.getReceivedBytes(),
      state: state === "completed" ? "completed" : "canceled",
      totalBytes: item.getTotalBytes(),
    };
    void marked.then(() => {
      entry.agentDownloads.delete(guid);
      if (!stillOwned()) {
        return;
      }
      for (const listener of entry.eventListeners) {
        listener("Page.downloadProgress", progress);
      }
    });
  });
}

// No save path and no cancel is what puts the system's question up.
function askWhereToSave(
  item: DownloadItem,
  origin: DownloadOrigin | null,
  filename = item.getFilename(),
  replaces?: string,
) {
  item.setSaveDialogOptions({ defaultPath: filename });
  trackDownload(item, null, { asked: true, origin, replaces });
}

// Where a download from any other browser goes, without a chooser: the
// person's Downloads folder, and onto the browser's download list, which the
// window shows. A name already taken gets the `-2`, `-3` suffix the rest of
// the app gives a copy, rather than overwriting, which is what an explicit
// save path otherwise does.
//
// When Downloads takes no file, the system asks where to put it, which is
// what leaving the save path unset means. The file is the person's, so the
// place is theirs to pick; what the app used to do instead was keep a
// `downloads` folder of its own at the top of the Instrument folder, where
// they had no reason to look. A download tried again passes the folder it was
// being saved in as `dir`, and the one on the list it `replaces`.
function saveForPerson(
  item: DownloadItem,
  origin: DownloadOrigin | null,
  filename = item.getFilename(),
  {
    dir = personDownloadsDir(),
    replaces,
  }: { dir?: null | string; replaces?: string } = {},
) {
  if (!dir) {
    askWhereToSave(item, origin, filename, replaces);
    return;
  }
  const savePath = path.join(dir, availableFilename(dir, filename));
  saveAt(item, savePath);
  trackDownload(item, savePath, { filename, origin, replaces });
}
