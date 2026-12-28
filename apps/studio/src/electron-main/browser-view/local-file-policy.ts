import {
  app,
  type CallbackResponse,
  type OnBeforeRequestListenerDetails,
  type Session,
  type WebContents,
} from "electron";
import fs, { existsSync, realpathSync } from "node:fs";
import path from "node:path";

import { downloadToRead } from "../lib/cloud-download";
import { isRefusedByName, isRefusedFile } from "../lib/refused-files";
import { type GuestRole, guests } from "./guest-registry";

/**
 * What a page loaded from a file on this computer may read from the disk: its
 * own folder, and nothing above or beside it.
 *
 * A guest shows the person's HTML files at their `file://` address, which is
 * what their own browser would do with the file. In this browser a `file://`
 * page can also fetch other `file://` addresses, and the guest has the
 * network, so left alone a page the agent wrote could read any file on the
 * computer and send it anywhere. The sandboxed frame such a file used to open
 * in had no file access at all; this keeps the guest at least that safe while
 * letting the page keep the pictures and styles it sits beside.
 *
 * So the rule is a static server's: a page at `/a/b/page.html` reaches
 * `/a/b/**` and nothing else. A page in the person's Downloads folder, or
 * anywhere below it, reaches only itself ({@link isInDownloads}): that
 * folder is a pile of unrelated files a browser dropped there, so no page in
 * it needs its neighbors, and a page from the internet kept there, which a
 * `page` link from outside opens straight away (`hosted-page.ts`), reads
 * none of them. A navigation to another file is the person's
 * own act (a link they clicked, a file they opened) and is left alone here;
 * the agent opens and reads only the files its own tools reach, which the CDP
 * bridge enforces. That holds only in a guest: a window a page opened never
 * shows a file (see `isAllowedGuestRequest`). A workspace's records are
 * refused under a `.instrument` segment anywhere but in the folders there
 * that hold the person's own files, the way every other road to a file
 * refuses them, and so is this computer's folder but the workspaces kept in it
 * (`refused-files.ts`), by name and by where the name really leads, a page's
 * own navigation included.
 *
 * The page is the document its frame loaded, never the address the frame
 * shows now, which the page's own script can rewrite (see `GuestRecord`'s
 * `frames`). Electron keeps one `onBeforeRequest` listener per session, so
 * this one hears every request and hands what is not a file to
 * `otherRequests`. The session's contents must be watched by the guest
 * registry from before the first one exists.
 */
export function confineLocalPagesToTheirFolder(
  browserSession: Session,
  otherRequests: (
    details: OnBeforeRequestListenerDetails,
  ) => CallbackResponse | Promise<CallbackResponse>,
) {
  // The requests waiting for an answer, to stop each whose page goes first.
  const asked = new Map<number, AbortController>();
  browserSession.webRequest.onErrorOccurred(
    { urls: ["file:///*"] },
    ({ id }) => {
      asked.get(id)?.abort();
    },
  );
  browserSession.webRequest.onBeforeRequest(
    { urls: ["<all_urls>"] },
    (details, callback) => {
      if (!details.url.startsWith("file:")) {
        const response = otherRequests(details);
        if (response instanceof Promise) {
          void response.then(callback);
        } else {
          callback(response);
        }
        return;
      }
      const controller = new AbortController();
      asked.set(details.id, controller);
      void localFileResponse(details, controller.signal).then((response) => {
        asked.delete(details.id);
        callback(response);
      });
    },
  );
}

/**
 * The answer to one `file:` request from a contents the guest registry
 * knows: refused for a popup's page or anything outside the requesting
 * page's folder, by name and by where the name really leads, and otherwise
 * given once the file is here to read, which `signal` stops waiting for.
 */
export async function localFileResponse(
  details: Pick<
    OnBeforeRequestListenerDetails,
    "frame" | "resourceType" | "url" | "webContentsId"
  >,
  signal?: AbortSignal,
): Promise<CallbackResponse> {
  const role =
    details.webContentsId === undefined
      ? undefined
      : guests.get(details.webContentsId)?.role;
  if (!isAllowedGuestRequest({ ...details, role })) {
    return { cancel: true };
  }
  const requested = hostPathOf(details.url);
  const isAllowed = async () =>
    details.resourceType === "mainFrame"
      ? requested === undefined || !(await isRefusedFile(requested))
      : leadsBesidePage(
          details.url,
          guests.documentOf(details.webContentsId, details.frame),
        );
  if (!(await isAllowed())) {
    return { cancel: true };
  }
  // A file kept by name only has its turn to download first, so a page of
  // pictures still in iCloud asks for a few at a time and each shows as it
  // arrives; one that can't be downloaded is left to fail in the page. Asked
  // again after the wait, which leaves time to put a link in the name's place.
  const hasWaited =
    requested !== undefined &&
    (await downloadToRead(requested, signal).catch(() => true));
  return !hasWaited || (await isAllowed()) ? {} : { cancel: true };
}

/**
 * `isAllowedLocalRequest` for a browser session, which also holds the windows
 * a guest's pages open (sign-in popups, see `window-open-policy.ts`). An
 * opener keeps a handle to its popup and every `file://` document shares one
 * origin, so a local page that opened a popup and then sent it to
 * `file:///etc/hosts` would read that file through the handle. So a popup
 * never shows a file.
 *
 * A request that names no contents at all (`role` undefined) is let through
 * to the folder rule: a guest's first navigation after a launch arrives that
 * way, with no contents, id, or frame to tell it from anything else. Popups
 * are held back where they are known instead, by {@link refuseLocalFilesIn}.
 */
export function isAllowedGuestRequest(
  details: Parameters<typeof isAllowedLocalRequest>[0] & {
    role: GuestRole | undefined;
  },
): boolean {
  if (details.resourceType === "mainFrame" && details.role === "popup") {
    return false;
  }
  return isAllowedLocalRequest(details);
}

/**
 * Whether a page may save a local file as a download. A download never passes
 * through the request filter, so without this a page could hand any file on
 * the computer to whoever reads the downloads folder, which for the agent's
 * tab is the agent. Same rule as the page's own reads, so `pageUrl` is the
 * document the page loaded, never the address it shows.
 */
export function isAllowedLocalDownload(
  url: string,
  pageUrl: string | undefined,
): boolean {
  const requested = hostPathOf(url);
  return (
    requested !== undefined &&
    !namesHost(url) &&
    !isRefusedByName(requested) &&
    sitsBesidePage(requested, hostPathOf(pageUrl))
  );
}

/**
 * The page's folder or below it by name, which is what this answers; where the
 * name really leads is {@link leadsBesidePage}, asked of every request this
 * lets through.
 */
export function isAllowedLocalRequest(
  details: Partial<Pick<OnBeforeRequestListenerDetails, "webContentsId">> &
    Pick<OnBeforeRequestListenerDetails, "frame" | "resourceType" | "url">,
): boolean {
  const requested = hostPathOf(details.url);
  if (requested === undefined || isRefusedByName(requested)) {
    return false;
  }
  if (details.resourceType === "mainFrame") {
    return true;
  }
  if (namesHost(details.url)) {
    return false;
  }
  const page = hostPathOf(
    guests.documentOf(details.webContentsId, details.frame),
  );
  if (page === undefined) {
    return false;
  }
  if (isInDownloads(page, downloadsFolder())) {
    return requested === page;
  }
  return requested.startsWith(`${path.dirname(page)}${path.sep}`);
}

/**
 * Keeps a window a guest's page opened from ever showing a file, whoever
 * sends it there: its own script or its opener's, which is how a local page
 * would read another file through the handle it keeps. Every popup in a
 * guest's session gets this, a popup's popup included. Opening one at a file
 * is refused before this, by the open policy's http(s) rule.
 */
export function refuseLocalFilesIn(popup: Pick<WebContents, "on">): void {
  popup.on("will-frame-navigate", (event) => {
    if (event.url.toLowerCase().startsWith("file:")) {
      event.preventDefault();
    }
  });
}

/** A page's folder, resolved, for the next request from the same folder. */
const realFolders = new Map<string, Promise<string | undefined>>();
const REAL_FOLDERS_KEPT = 256;

/**
 * Whether a request the page's folder holds by name is also there by where
 * the name really leads: a symlink beside the page could otherwise point
 * anywhere. Off the main thread, since every picture and script a page loads
 * asks it. A file that does not exist has nothing to give, so its name alone
 * decides.
 *
 * The answer is about the name at the moment it is asked; the browser then
 * opens the name itself, and nothing here can hand it a descriptor instead.
 * Whoever can write into the page's folder between the two (swap a file for
 * a symlink, or create one where nothing was) gets the file it leads to. For
 * the agent that is its own folder, and the gap is a race it would have to
 * win on every read; for the person's own folders it is nobody else.
 */
export async function leadsBesidePage(
  requestUrl: string,
  pageUrl: string | undefined,
): Promise<boolean> {
  const requested = hostPathOf(requestUrl);
  const page = hostPathOf(pageUrl);
  if (requested === undefined || page === undefined) {
    return false;
  }
  const realFolder = realFolderOf(path.dirname(page));
  let realRequested: string;
  try {
    realRequested = await fs.promises.realpath(requested);
  } catch {
    return true;
  }
  const resolvedFolder = await realFolder;
  if (resolvedFolder === undefined) {
    return false;
  }
  const downloads = downloadsFolder();
  if (
    downloads !== undefined &&
    isInDownloads(
      path.join(resolvedFolder, path.basename(page)),
      await realFolderOf(downloads),
    )
  ) {
    return realRequested === (await realpathOrNothing(page));
  }
  return (
    realRequested.startsWith(`${resolvedFolder}${path.sep}`) &&
    !isRefusedByName(realRequested)
  );
}

/**
 * Whether a page may take its tab to `toUrl`, by every agent attached to it,
 * each of whose readable folders on this computer are one of `agentRoots`
 * (none while no agent is attached). A page the agent can read may go to another such file and
 * anywhere that is not a file, and never to a file outside them: a link or a
 * script in the agent's own page is otherwise a way to open, and then read,
 * any file on the computer. A file the agent cannot read is the person's own
 * page, which the agent cannot read either, so where its links lead is left
 * to the person.
 *
 * Only for navigations the page starts. The agent's own navigations are
 * checked by the CDP bridge before they reach the guest, and the person's
 * (the address bar, opening a file) are theirs.
 */
export function mayPageNavigateTo(
  agentRoots: Iterable<readonly string[]>,
  fromUrl: string | undefined,
  toUrl: string,
): boolean {
  const to = hostPathOf(toUrl);
  if (to === undefined) {
    return true;
  }
  const from = hostPathOf(fromUrl);
  return [...agentRoots].every(
    (roots) =>
      !namesHost(toUrl) &&
      (isUnderAnyRoot(to, roots) ||
        (from !== undefined && !isUnderAnyRoot(from, roots))),
  );
}

/**
 * Whether a `file:` address names another computer (`file://server/share/…`),
 * which Windows opens over the network, signing in to that server as the
 * person. The paths here are read without the host, so it would otherwise be
 * judged as the same path on this computer.
 */
function namesHost(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return hostname !== "" && hostname !== "localhost";
  } catch {
    return false;
  }
}

/** The path a `file://` address names, normalized; nothing for any other address. */
function hostPathOf(url: string | undefined): string | undefined {
  if (!url?.startsWith("file:")) {
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(url).pathname);
    // The leading slash the URL form puts in front of a drive letter.
    const hostPath = /^\/[A-Z]:\//i.test(pathname)
      ? pathname.slice(1)
      : pathname;
    return path.resolve(hostPath);
  } catch {
    return;
  }
}

/** Under one of `roots` by name and by where the name really leads. */
function isUnderAnyRoot(hostPath: string, roots: readonly string[]) {
  const real = realpathOrSelf(hostPath);
  return roots.some((root) => {
    const realRoot = realpathOrSelf(root);
    return (
      (hostPath === root || hostPath.startsWith(`${root}${path.sep}`)) &&
      (real === realRoot || real.startsWith(`${realRoot}${path.sep}`))
    );
  });
}

/**
 * The person's Downloads folder as the system names it; undefined where the
 * system names none, and then no page is in it.
 */
function downloadsFolder(): string | undefined {
  try {
    return path.resolve(app.getPath("downloads"));
  } catch {
    return undefined;
  }
}

/**
 * Whether a page is in the Downloads folder or anywhere below it. Asked by
 * name of the folder by name, and of the real folder by where the page's
 * really is, so a page reached through a symlink into Downloads, or one
 * whose folder is a symlink out of it, is held to the folder's rule either
 * way.
 */
function isInDownloads(page: string, downloads: string | undefined) {
  return downloads !== undefined && page.startsWith(`${downloads}${path.sep}`);
}

function realFolderOf(folder: string) {
  let resolved = realFolders.get(folder);
  if (resolved === undefined) {
    if (realFolders.size >= REAL_FOLDERS_KEPT) {
      realFolders.clear();
    }
    resolved = realpathOrNothing(folder);
    realFolders.set(folder, resolved);
  }
  return resolved;
}

async function realpathOrNothing(hostPath: string) {
  try {
    return await fs.promises.realpath(hostPath);
  } catch {
    return;
  }
}

function realpathOrSelf(
  hostPath: string,
  realpath: (hostPath: string) => string = realpathSync,
) {
  try {
    return realpath(hostPath);
  } catch {
    return hostPath;
  }
}

/**
 * Where a name really leads, on Windows with a short name in it (`INSTRU~1`
 * for `.instrument`) written out in full, which plain `realpathSync` keeps.
 */
function realpathInFull(hostPath: string) {
  return process.platform === "win32"
    ? realpathSync.native(hostPath)
    : realpathSync(hostPath);
}

/**
 * In the page's folder or below it, by name and by where the name really
 * leads: a symlink beside the page could otherwise point anywhere. A file that
 * does not exist has nothing to give, so its name alone decides. On Windows
 * one that exists and can't be resolved is refused, since its name could be a
 * short one.
 */
function sitsBesidePage(requested: string, page: string | undefined) {
  if (page === undefined) {
    return false;
  }
  const folder = path.dirname(page);
  const downloads = downloadsFolder();
  if (isInDownloads(page, downloads)) {
    return requested === page;
  }
  if (!requested.startsWith(`${folder}${path.sep}`)) {
    return false;
  }
  let realRequested: string;
  try {
    realRequested = realpathInFull(requested);
  } catch {
    return process.platform !== "win32" || !existsSync(requested);
  }
  let realFolder: string;
  try {
    realFolder = realpathInFull(folder);
  } catch {
    return false;
  }
  if (
    downloads !== undefined &&
    isInDownloads(
      path.join(realFolder, path.basename(page)),
      realpathOrSelf(downloads, realpathInFull),
    )
  ) {
    return realRequested === realpathOrSelf(page, realpathInFull);
  }
  return (
    realRequested.startsWith(`${realFolder}${path.sep}`) &&
    !isRefusedByName(realRequested)
  );
}
