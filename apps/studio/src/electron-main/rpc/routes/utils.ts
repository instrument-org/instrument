import { WINDOW_CARD_GAP } from "@/shared/constants";
import { ChatIdSchema, liveRead } from "@instrument-org/workspace/electron";
import { recordFileOpen } from "@/electron-main/browser-view/history-store";
import { storeFileOpenNativeImage } from "@/electron-main/lib/app-protocol";
import { computerFileBase as computerFileBaseUrl } from "@/electron-main/lib/computer-files";
import {
  defaultBrowserName,
  defaultMailAppName,
} from "@/electron-main/lib/default-browser";
import { readLogTail, saveLogCopy } from "@/electron-main/lib/diagnostic-log";
import { prepareFileDrag } from "@/electron-main/lib/file-drag";
import {
  getBrowserOpenTarget,
  getFileManagerApp,
  getFileOpenCandidates,
  getFileOpenTarget,
} from "@/electron-main/lib/file-open-target";
import { resolveDarwinTarget } from "@/electron-main/lib/file-open-target/resolve-darwin";
import { openExternal } from "@/electron-main/lib/open-external";
import { isOtherAppLink } from "@/shared/app-links";
import { openPathOnComputer } from "@/electron-main/lib/open-path";
import { isTooLargeToReadWhole } from "@/electron-main/lib/whole-read-limit";
import { openedAppEnv } from "@/electron-main/lib/opened-app-env";
import { printFile as printFileOnDisk } from "@/electron-main/lib/print-file";
import {
  quitsWithLastWindow,
  requestQuitApproval,
} from "@/electron-main/lib/quit";
import {
  clearExceptionEvents,
  listSessionExceptionEvents,
  restoreClearedExceptionEvents,
} from "@/electron-main/lib/exception-store";
import { base } from "@/electron-main/rpc/base";
import {
  forgetAlwaysOpenAppLinks,
  openAppLink,
} from "@/electron-main/rpc/routes/app-links";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  isAppWindow,
  isOnlyAppWindow,
} from "@/electron-main/windows/app-window";
import { getAppZoom } from "@/electron-main/stores/workspace/window-state";
import { hostClient } from "@/electron-main/lib/workspace-host-client";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import { macStartWindowDrag } from "@/electron-main/lib/mac-native";
import { syncCaptionOverlay } from "@/electron-main/windows/caption-buttons";
import {
  setTrafficLightForZoom,
  setTrafficLightsShown,
} from "@/electron-main/windows/traffic-lights";
import { osConventionsFor } from "@/shared/os-conventions";
import { THIRD_PARTY_LICENSES_DIR_NAME } from "@/shared/third-party-licenses";
import { ExceptionEventSchema } from "@instrument-org/shared/exceptions";
import { getMimeType } from "@instrument-org/workspace/electron";
import { eventIterator } from "@orpc/server";
import {
  app,
  clipboard,
  ClipboardItem,
  dialog,
  nativeImage,
  ShareMenu,
  shell,
} from "electron";
import { isBinaryFile } from "isbinaryfile";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const execFileAsync = promisify(execFile);

const openExternalLink = base
  .errors({
    INVALID_URL: {
      message: "Invalid URL",
    },
  })
  .output(z.undefined())
  // Accept any non-empty string and let openExternal be the single validation
  // authority: it parses the URL and enforces the protocol allowlist, throwing
  // the defined INVALID_URL error. A stricter z.url() here would reject valid
  // targets (e.g. bare-domain links from agent markdown) at the RPC boundary
  // with a generic "Input validation failed" that bypasses INVALID_URL.
  .input(z.object({ url: z.string().min(1) }))
  .handler(async ({ errors, input }) => {
    const success = await openExternal(input.url);
    if (!success) {
      throw errors.INVALID_URL();
    }
  });

const SendTargetSchema = z.object({
  iconUrl: z.string().nullable(),
  name: z.string(),
});

/**
 * The app a message card's Send menu hands a `mailto:` link to, with its name
 * and icon, so the menu says where a draft will land. On macOS it is found the
 * way the default browser is for Open With, so the two read alike; null where
 * the platform cannot say (Linux). The browser row asks for the browser the
 * way every Open With does.
 */
const sendTargets = base
  .output(z.object({ mail: SendTargetSchema.nullable() }))
  .handler(async () => ({ mail: await mailTarget() }));

async function mailTarget() {
  const target = await appForUrl("mailto:someone@example.com");
  return target && { iconUrl: target.iconUrl, name: target.name };
}

/**
 * The app the system hands `url` to, with its name and icon, or null when
 * none on this computer opens it. On macOS it is found the way the default
 * browser is for Open With, so the two read alike; elsewhere Electron asks
 * the system, and Linux, which gives a name and no icon, answers null.
 */
async function appForUrl(
  url: string,
): Promise<null | { iconUrl: null | string; name: string }> {
  if (process.platform === "darwin") {
    const resolved = await resolveDarwinTarget(url);
    return resolved
      ? { iconUrl: resolved.iconUrl, name: resolved.appName }
      : null;
  }
  try {
    const info = await app.getApplicationInfoForProtocol(url);
    return {
      iconUrl: await storeFileOpenNativeImage(info.icon),
      name: info.name,
    };
  } catch {
    return null;
  }
}

/**
 * The app a reply's link to another app opens (`slack://open`), for its chip
 * to wear that app's name and icon; null when no app here opens it.
 */
const appForLink = base
  .input(z.object({ url: z.string().refine(isOtherAppLink) }))
  .output(SendTargetSchema.nullable())
  .handler(({ input }) => appForUrl(input.url));

/**
 * Hands text to the OS's share menu, drawn where the pointer is, so it goes to
 * Messages, Mail, or any app the user has that takes text. macOS only: the
 * menu is AppKit's, and elsewhere the answer is false and the caller copies.
 */
const shareText = base
  .input(z.object({ text: z.string().min(1) }))
  .output(z.object({ shown: z.boolean() }))
  .handler(({ context, input }) => {
    if (process.platform !== "darwin") {
      return { shown: false };
    }
    // Over the window that asked, which a click in a window behind need not have focused.
    const window = getCallingWindow(context.webContentsId);
    new ShareMenu({ texts: [input.text] }).popup(window ? { window } : {});
    return { shown: true };
  });

/**
 * Hands files or folders on this computer to the OS's share menu, drawn where
 * the pointer is, as Files' Share… and a file's ⋮ offer it. macOS only, as
 * `shareText` is.
 */
const shareFiles = base
  .input(z.object({ paths: z.array(z.string().min(1)).min(1) }))
  .output(z.object({ shown: z.boolean() }))
  .handler(({ context, input }) => {
    if (process.platform !== "darwin") {
      return { shown: false };
    }
    const window = getCallingWindow(context.webContentsId);
    new ShareMenu({ filePaths: input.paths }).popup(window ? { window } : {});
    return { shown: true };
  });

/**
 * What the default browser is called, for the row of a link's menu that
 * opens a website there ("Open Link in Safari"), read as the menu opens, or
 * null where that browser is this app and the row would open the link back
 * here; and the mail app, for a mail link's ("Open in Mail"), null where the
 * system names none.
 */
const defaultBrowser = base
  .output(
    z.object({ mailApp: z.string().nullable(), name: z.string().nullable() }),
  )
  .handler(() => ({
    mailApp: defaultMailAppName(),
    name: defaultBrowserName(),
  }));

/** A path on this computer, which is how the renderer names every file it shows. */
const HostPathSchema = z
  .string()
  .refine((val) => path.isAbsolute(val), "Path must be absolute");

const openFileWith = base
  .errors({
    ERROR_OPENING_FILE: {
      message: "Error opening file",
    },
    FILE_NOT_FOUND: {
      message: "File not found",
    },
    UNSUPPORTED_PLATFORM: {
      message: "Choosing an app is only supported on macOS",
    },
  })
  .input(
    z.object({
      appPath: z.string().refine((val) => path.isAbsolute(val)),
      filePath: HostPathSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    if (os.platform() !== "darwin") {
      throw errors.UNSUPPORTED_PLATFORM();
    }

    try {
      await fs.access(input.filePath);
    } catch {
      throw errors.FILE_NOT_FOUND();
    }

    let appName: string | undefined;
    try {
      const candidates = await getFileOpenCandidates(input.filePath);
      const picked = candidates.find(
        ({ appPath }) => appPath === input.appPath,
      );
      if (!picked) {
        throw errors.ERROR_OPENING_FILE();
      }
      appName = picked.appName;
      // execFile (not a shell) so the app path and file path can't be
      // interpreted as shell syntax.
      await execFileAsync("open", ["-a", input.appPath, input.filePath], {
        env: openedAppEnv(),
      });
    } catch (error) {
      throw errors.ERROR_OPENING_FILE({
        message: error instanceof Error ? error.message : undefined,
      });
    }
    recordFileOpen(input.filePath, "external", appName);
  });

// Default-app name and icon for "Open in {app}" affordances. Fields are null
// when the platform can't resolve them; callers fall back to generic ones.
const fileOpenTarget = base
  .input(z.object({ filePath: HostPathSchema }))
  .output(
    z.object({
      appName: z.string().nullable(),
      iconUrl: z.string().nullable(),
      opensUnnamed: z.boolean(),
    }),
  )
  .handler(({ input }) => getFileOpenTarget(input.filePath));

// The default browser's name and icon, for "Open in {browser}" on a web page.
// Null fields where the platform cannot name one; callers offer a generic way
// out to the browser instead.
const browserOpenTarget = base
  .output(
    z.object({
      appName: z.string().nullable(),
      iconUrl: z.string().nullable(),
    }),
  )
  .handler(() => getBrowserOpenTarget());

// The system file manager, for its row in an Open With list: its path, so the
// list can leave it out where it is already a candidate, and its icon. Null
// fields where the platform cannot say; callers draw a folder glyph.
const fileManagerApp = base
  .output(
    z.object({
      appPath: z.string().nullable(),
      iconUrl: z.string().nullable(),
    }),
  )
  .handler(() => getFileManagerApp());

// Every app that can open the file, for an Open With picker. The system's own
// choice carries `isDefault`; its position in the list is not meaningful.
// Empty on non-macOS platforms, which lack a portable enumeration.
const fileOpenCandidates = base
  .input(z.object({ filePath: HostPathSchema }))
  .output(
    z.object({
      apps: z.array(
        z.object({
          appName: z.string(),
          appPath: z.string(),
          iconUrl: z.string().nullable(),
          isDefault: z.boolean(),
        }),
      ),
    }),
  )
  .handler(async ({ input }) => ({
    apps: await getFileOpenCandidates(input.filePath),
  }));

/** Open a file or folder of the computer in the app the Mac would use. */
const openPath = base
  .errors({
    ERROR_OPENING_FILE: {
      message: "Error opening file",
    },
    FILE_NOT_FOUND: {
      message: "File not found",
    },
  })
  .input(z.object({ filepath: z.string() }))
  .handler(async ({ errors, input }) => {
    const stats = await fs.stat(input.filepath).catch(() => null);
    if (!stats) {
      throw errors.FILE_NOT_FOUND();
    }
    // Where the system would hand the file back to Instrument, launch the app
    // its "Open in {app}" label names instead. Only macOS can name one, and
    // it is asked afresh, since the kept answer may predate a change of the
    // file type's default app.
    const { appName, launchAppPath } =
      stats.isFile() && os.platform() === "darwin"
        ? await getFileOpenTarget(input.filepath, { fresh: true })
        : { appName: null, launchAppPath: null };
    const errorMessage = await openPathOnComputer(input.filepath, {
      appPath: launchAppPath,
    });
    if (errorMessage) {
      throw errors.ERROR_OPENING_FILE({ message: errorMessage });
    }
    // A folder opened in the file manager is browsing, not a recent file.
    if (stats.isFile()) {
      recordFileOpen(input.filepath, "external", appName ?? undefined);
    }
  });

const showFileInFolder = base
  .errors({
    FILE_NOT_FOUND: {
      message: "File not found",
    },
  })
  .input(
    z.object({
      filepath: z.string(),
    }),
  )
  .handler(async ({ errors, input }) => {
    try {
      await fs.access(input.filepath);
      shell.showItemInFolder(input.filepath);
    } catch {
      throw errors.FILE_NOT_FOUND();
    }
  });

/** A PDF or picture through the system's print dialog: "canceled" when the person closes it. */
const printFile = base
  .input(z.object({ filepath: z.string() }))
  .handler(({ input }) => printFileOnDisk(input.filepath));

const openFolder = base
  .input(
    z.object({
      folderPath: z
        .string()
        .refine((val) => path.isAbsolute(val), "Path must be absolute"),
    }),
  )
  .handler(async ({ input }) => {
    const errorMessage = await openPathOnComputer(input.folderPath);
    if (errorMessage) {
      shell.showItemInFolder(input.folderPath);
    }
  });

/**
 * Opens the folder of third-party license texts that packaging writes beside
 * the app's other resources, in the computer's file manager. A development
 * build has none.
 */
const openThirdPartyLicenses = base
  .errors({
    NOT_FOUND: {
      message: "This build doesn't include the licenses",
    },
  })
  .handler(async ({ errors }) => {
    const dir = path.join(process.resourcesPath, THIRD_PARTY_LICENSES_DIR_NAME);
    try {
      await fs.access(dir);
    } catch {
      throw errors.NOT_FOUND();
    }
    const errorMessage = await openPathOnComputer(dir);
    if (errorMessage) {
      shell.showItemInFolder(dir);
    }
  });

/**
 * The origin the renderer reads files on this computer through, token and all.
 * Only the top frame can open the RPC port, so only the app's own code learns
 * it; constant for the life of the process.
 */
const computerFileBase = base
  .output(z.string())
  .handler(() => computerFileBaseUrl());

/**
 * The end of the log, so someone can read what they are about to send.
 *
 * Null rather than an error when there is no log yet, which is ordinary on a
 * build whose first line has not landed.
 */
const readDiagnosticLog = base
  .input(z.void())
  .output(
    z
      .object({
        text: z.string(),
        totalBytes: z.number(),
        truncated: z.boolean(),
      })
      .nullable(),
  )
  .handler(() => readLogTail() ?? null);

/**
 * Write a copy of the log wherever the user chooses.
 *
 * The alternative was opening the app's own data directory, which holds the
 * databases and settings the app runs on. That is not a folder to send anyone
 * hunting through, so nothing here exposes it.
 */
const saveDiagnosticLog = base
  .input(z.void())
  .output(
    z.discriminatedUnion("status", [
      z.object({ status: z.enum(["canceled", "failed", "no-log"]) }),
      z.object({ path: z.string(), status: z.literal("saved") }),
    ]),
  )
  .handler(({ context }) =>
    saveLogCopy(getCallingWindow(context.webContentsId) ?? undefined),
  );

const clearExceptions = base.input(z.void()).handler(() => {
  clearExceptionEvents();
});

const restoreClearedExceptions = base.input(z.void()).handler(() => {
  restoreClearedExceptionEvents();
});

/**
 * The problems captured since this process started, whole, for the
 * developer indicator's list: read when it opens and at each `version` the
 * live count names.
 */
const exceptionEvents = base
  .input(z.object({ version: z.number() }))
  .output(z.array(ExceptionEventSchema))
  .handler(() => [...listSessionExceptionEvents()]);

// The renderer owns the app zoom (CSS `zoom`); it reports the current level so
// the main process can keep the system's window buttons centered in the band of
// chrome above the UI, whose visual height scales with that zoom. One setting
// shared by every window, and each window reports it for itself as it hears
// of the change.
const syncZoom = base
  .input(z.object({ zoom: z.number() }))
  .handler(({ context, input }) => {
    const window = getCallingWindow(context.webContentsId);
    setTrafficLightForZoom(
      window,
      input.zoom,
      window && isAppWindow(window) ? WINDOW_CARD_GAP : 0,
    );
    if (window && isAppWindow(window)) {
      syncCaptionOverlay(window, input.zoom);
    }
  });

// The macOS traffic lights of the window that asked, shown while its sidebar
// is out and hidden while it is put away.
const showTrafficLights = base
  .input(z.object({ isShown: z.boolean() }))
  .handler(({ context, input }) => {
    setTrafficLightsShown(
      getCallingWindow(context.webContentsId),
      input.isShown,
      getAppZoom(),
      WINDOW_CARD_GAP,
    );
  });

// Moves the window that asked with the pointer, for a control that takes a
// click and is dragged as well (the sidebar's Search). macOS only; false
// where the window did not move.
const startWindowDrag = base.input(z.void()).handler(({ context }) => {
  const window = getCallingWindow(context.webContentsId);
  if (process.platform !== "darwin" || !window) {
    return false;
  }
  return macStartWindowDrag(Number(window.getMediaSourceId().split(":")[1]));
});

const closeWindow = base.input(z.void()).handler(({ context }) => {
  getCallingWindow(context.webContentsId)?.close();
});

/**
 * Asks about running work ahead of the window closing itself, where that
 * close is a quit, so the window can settle what it keeps for next launch
 * only once the close is certain. The approval latches, so the close that
 * follows does not ask again. Where the app stays running without a window,
 * closing one stops nothing and needs no approval.
 */
const approveWindowClose = base
  .input(z.void())
  .handler(async ({ context }) => ({
    approved:
      quitsWithLastWindow() && isOnlyAppWindow(context.webContentsId)
        ? await requestQuitApproval()
        : true,
  }));

const events = {
  // Fires whenever this window gains focus. The payload is a timestamp rather
  // than the focus state: subscribers refetch on it, and a value that differs
  // every time is what makes the second focus in a row observable. Only this
  // window's own, so a focus does not refetch once per window open.
  windowFocusChanged: base.handler(async function* ({ context, signal }) {
    for await (const { webContentsId } of publisher.subscribe(
      "window.focus-changed",
      { signal },
    )) {
      if (webContentsId === context.webContentsId) {
        yield {
          focused: Date.now(),
        };
      }
    }
  }),
};

/** Counts every read of the live count, so no two of its answers share one. */
let exceptionsVersion = 0;

const live = {
  // How many problems were captured since this process started, every
  // capture of a fingerprint counted, for the developer indicator, and a
  // version that moves with each change, at which its list reads the events
  // themselves (`exceptionEvents`). An event carries its stack and up to 100
  // breadcrumbs, tens of kilobytes, so the list is not sent on each capture.
  // The store also keeps earlier sessions', for reports.
  exceptions: base
    .output(eventIterator(z.object({ total: z.number(), version: z.number() })))
    .handler(async function* ({ signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("exceptions.updated", { signal })],
        read: () => ({
          total: listSessionExceptionEvents().reduce(
            (sum, event) => sum + event.count,
            0,
          ),
          version: (exceptionsVersion += 1),
        }),
      });
    }),
  // What the renderer needs to draw window chrome for itself: the Linux window
  // border hides when an edge sits against the screen. Re-yields on OS-driven transitions too (snap,
  // double-click, Win+Up) and after a resize, which is when a move between
  // displays can have changed the scale the border insets itself for.
  windowState: base
    .output(
      eventIterator(
        z.object({
          fullScreen: z.boolean(),
          maximized: z.boolean(),
        }),
      ),
    )
    .handler(async function* ({ context, signal }) {
      yield* liveRead({
        changes: [publisher.subscribe("window.state-changed", { signal })],
        read: () => readWindowState(context.webContentsId),
      });
    }),
};

// The asking window's own state: the project is one every window publishes on,
// and each subscriber wants the answer for itself.
function readWindowState(webContentsId: number) {
  const window = getCallingWindow(webContentsId);
  return {
    fullScreen: window?.isFullScreen() ?? false,
    maximized: window?.isMaximized() ?? false,
  };
}

/**
 * Saves a text file wherever the person picks in the system's save dialog,
 * offered under `fileName` in Downloads: how a chat exported as Markdown
 * reaches the person's disk.
 */
const saveTextFile = base
  .input(z.object({ fileName: z.string().min(1), text: z.string() }))
  .output(
    z.discriminatedUnion("status", [
      z.object({ status: z.literal("canceled") }),
      z.object({ path: z.string(), status: z.literal("saved") }),
    ]),
  )
  .handler(async ({ context, input }) => {
    const parent = getCallingWindow(context.webContentsId);
    const options = {
      defaultPath: path.join(app.getPath("downloads"), input.fileName),
      filters: [{ extensions: ["md"], name: "Markdown" }],
    };
    // Parented, so macOS shows a sheet on the window rather than blocking
    // the whole app.
    const result = await (parent
      ? dialog.showSaveDialog(parent, options)
      : dialog.showSaveDialog(options));
    if (result.canceled || !result.filePath) {
      return { status: "canceled" as const };
    }
    await fs.writeFile(result.filePath, input.text, "utf8");
    return { path: result.filePath, status: "saved" as const };
  });

/**
 * A chat's work folder on this computer, where its scratch goes, for the
 * person to hand to another program. Made when it is not there yet, so the
 * path copied opens; the app removes it again once the chat comes to rest
 * with nothing in it.
 */
const chatWorkFolderPath = base
  .input(z.object({ id: ChatIdSchema }))
  .handler(async ({ input }) => {
    const dir = await hostClient().internal.chats.workDir({ chatId: input.id });
    await fs.mkdir(dir, { recursive: true });
    return dir;
  });

const copyFileToClipboard = base
  .errors({
    FILE_NOT_FOUND: { message: "File not found" },
    UNSUPPORTED_TYPE: { message: "Unsupported file type" },
  })
  .input(
    z.object({
      filePath: HostPathSchema,
      isImage: z.boolean(),
    }),
  )
  .handler(async ({ errors, input }) => {
    if (await isTooLargeToReadWhole(input.filePath)) {
      // Copy then puts the file itself on the clipboard.
      throw errors.UNSUPPORTED_TYPE();
    }
    let buffer: Buffer;
    try {
      buffer = await fs.readFile(input.filePath);
    } catch {
      throw errors.FILE_NOT_FOUND();
    }

    const isBinary = await isBinaryFile(buffer);

    if (input.isImage && isBinary) {
      const png = nativeImage.createFromBuffer(buffer).toPNG();
      await clipboard.write([
        new ClipboardItem({
          "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }),
        }),
      ]);
    } else if (isBinary) {
      throw errors.UNSUPPORTED_TYPE();
    } else {
      await clipboard.writeText(buffer.toString("utf8"));
    }
  });

// Warms what a native drag of this file will need. Separate from starting the
// drag, which cannot wait on anything: see electron-main/lib/file-drag.
const prepareDrag = base
  .input(z.object({ filePath: HostPathSchema }))
  .handler(async ({ input }) => {
    await prepareFileDrag({ filePath: input.filePath });
  });

const showFolderPicker = base
  .input(
    z.object({
      /** What the confirm button says; the system's own word when absent. */
      buttonLabel: z.string().min(1).optional(),
      /**
       * A line the panel shows above the file list. The sheet covers the
       * window that asked, so a picker opened for a reason carries the reason
       * with it rather than leaving it behind under the sheet.
       */
      message: z.string().min(1).optional(),
      /**
       * Where the panel opens. Picking a folder in the system's own panel is
       * the person's intent, which the Mac honors without its own prompt, so a
       * panel opened at a folder it refused to read is the way to read it.
       */
      startingAt: HostPathSchema.optional(),
    }),
  )
  .output(z.object({ path: z.string() }).nullable())
  .handler(async ({ context, input }) => {
    // Pass the parent window so macOS presents a window-modal sheet, which keeps
    // the open-panel service warm across opens. Without a parent it falls back to
    // app-modal and cold-starts the panel every time (~2-3s). The window that
    // asked, so a picker opened from a second window opens on that window and
    // never on one that is not on screen: a dialog owned by a hidden window is a
    // question nobody can answer, and reads as the app having stopped.
    const parentWindow = getCallingWindow(context.webContentsId);
    const title =
      input.message ?? osConventionsFor(process.platform).folderPickerTitle;
    const options = {
      ...(input.buttonLabel ? { buttonLabel: input.buttonLabel } : {}),
      ...(input.startingAt ? { defaultPath: input.startingAt } : {}),
      ...(input.message ? { message: input.message } : {}),
      ...(title ? { title } : {}),
      properties: ["openDirectory", "createDirectory"] as const,
    } satisfies Electron.OpenDialogOptions;
    const result = await (parentWindow
      ? dialog.showOpenDialog(parentWindow, options)
      : dialog.showOpenDialog(options));
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    const selectedPath = result.filePaths[0];
    return selectedPath ? { path: selectedPath } : null;
  });

/**
 * The system's open panel for files, any number at once, on the window that
 * asked: what the person chose, each as a file a message can carry, and
 * nothing when they cancel.
 */
const showFilesPicker = base
  .input(
    z.object({
      /** A line the panel shows above the file list, as the folder picker's does. */
      message: z.string().min(1).optional(),
      /** Where the panel opens. */
      startingAt: HostPathSchema.optional(),
    }),
  )
  .output(
    z.array(
      z.object({
        filename: z.string(),
        mimeType: z.string(),
        path: z.string(),
        size: z.number(),
      }),
    ),
  )
  .handler(async ({ context, input }) => {
    const parentWindow = getCallingWindow(context.webContentsId);
    const options = {
      ...(input.startingAt ? { defaultPath: input.startingAt } : {}),
      ...(input.message ? { message: input.message } : {}),
      properties: ["openFile", "multiSelections"] as const,
    } satisfies Electron.OpenDialogOptions;
    const result = await (parentWindow
      ? dialog.showOpenDialog(parentWindow, options)
      : dialog.showOpenDialog(options));
    if (result.canceled) {
      return [];
    }
    return Promise.all(
      result.filePaths.map(async (filePath) => ({
        filename: path.basename(filePath),
        mimeType: getMimeType(filePath),
        path: filePath,
        size: (await fs.stat(filePath)).size,
      })),
    );
  });

/**
 * A file by its path, as a message carries it where it lies, as the open
 * panel's are (`showFilesPicker`): what a file's tab let go on a message
 * box attaches. Nothing for a folder or a path with nothing there.
 */
const fileToAttach = base
  .input(z.object({ path: HostPathSchema }))
  .output(
    z
      .object({
        filename: z.string(),
        mimeType: z.string(),
        path: z.string(),
        size: z.number(),
      })
      .nullable(),
  )
  .handler(async ({ input }) => {
    const stats = await fs.stat(input.path).catch(() => undefined);
    return stats?.isFile()
      ? {
          filename: path.basename(input.path),
          mimeType: getMimeType(input.path),
          path: input.path,
          size: stats.size,
        }
      : null;
  });

export const utils = {
  approveWindowClose,
  browserOpenTarget,
  clearExceptions,
  defaultBrowser,
  restoreClearedExceptions,
  closeWindow,
  computerFileBase,
  copyFileToClipboard,
  events,
  exceptionEvents,
  fileManagerApp,
  fileOpenCandidates,
  fileOpenTarget,
  fileToAttach,
  live,
  appForLink,
  forgetAlwaysOpenAppLinks,
  openAppLink,
  openExternalLink,
  openFileWith,
  openFolder,
  openPath,
  openThirdPartyLicenses,
  prepareDrag,
  readDiagnosticLog,
  saveDiagnosticLog,
  saveTextFile,
  sendTargets,
  shareFiles,
  shareText,
  printFile,
  showFileInFolder,
  showFilesPicker,
  showFolderPicker,
  showTrafficLights,
  startWindowDrag,
  syncZoom,
  chatWorkFolderPath,
};
