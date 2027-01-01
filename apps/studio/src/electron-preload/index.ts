import { RECORD_ACTION_CHANNEL } from "@/shared/actions";
import {
  BOOT_MARK_CHANNEL,
  CAPTURE_EXCEPTION_CHANNEL,
  CODE_EDITOR_FOCUS_CHANNEL,
  LAUNCH_PAGE_PATH,
  MENU_LINK_CHANNEL,
  MENU_LISTEN_CHANNEL,
  RESOLVE_THEME_CHANNEL,
  SETUP_STATE_CHANNEL,
  START_FILE_DRAG_CHANNEL,
} from "@/shared/constants";
import {
  BOOKMARKS_CHANNEL,
  type BookmarkOpBatch,
  type BookmarksSnapshot,
} from "@/shared/bookmarks";
import {
  GUEST_STATE_CHANNEL,
  type GuestStateMessage,
} from "@/shared/guest-state";
import {
  CARD_INSETS_KEY,
  isKeptFile,
  KEPT_STATE_CHANNEL,
  keptCardInsetsOf,
  type KeptSnapshot,
} from "@/shared/kept-state";
import {
  LAUNCH_SHAPE_HTML,
  launchShapeCss,
  WINDOW_UP_SELECTOR,
} from "@/shared/launch-shape";
import {
  DRAFTS_CHANNEL,
  type DraftOpBatch,
  type DraftsSnapshot,
  type WindowStageRequest,
  type DraftTrashRequest,
} from "@/shared/drafts";
import { LEAVING_CHANNEL } from "@/shared/leaving";
import { UNSAVED_FILES_CHANNEL } from "@/shared/unsaved-files";
import {
  WINDOW_CLOSE_CHANNEL,
  type WindowCloseAnswer,
} from "@/shared/window-close";
import { AGENT_TAB_CHANNEL } from "@/shared/window/agent-tab-ask";
import { APP_ZOOM_KEY, clampZoom } from "@/shared/zoom";
import { type SetupState } from "@/shared/setup";
import { WORKSPACE_PORT_ARGUMENT } from "@/shared/workspace-port";
import { electronAPI } from "@electron-toolkit/preload";
import { contextBridge, ipcRenderer, webFrame, webUtils } from "electron";
import { injectBrowserAction } from "electron-chrome-extensions/browser-action";
import os from "node:os";

import { agentTabFeed, keptChangeFeed, tabsChangedFeed } from "./kept-changes";
import { forwardWorkspacePorts } from "./workspace-port";

/**
 * The window's shape the launch draws while main loads (`launch-page.ts`),
 * which needs nothing from main: the reads below wait on answers boot has not
 * set up yet, so there each starts from what a failed read would.
 */
const isLaunchPage = location.pathname === LAUNCH_PAGE_PATH;

/**
 * Put the theme class on <html> before the document is parsed.
 *
 * The app's stylesheet is render-blocking and paints `body { background:
 * var(--background) }` the moment it loads, which resolves light until that
 * class lands. Nothing in the renderer can beat it: every script, deferred or
 * not, waits for pending stylesheets, and the bundle still has to compile after
 * that. So a dark-mode launch flashes white. The preload runs earlier than any
 * of it and can ask the main process, which owns the preference.
 */
function applyInitialTheme() {
  if (isLaunchPage) {
    return;
  }
  let theme: unknown;
  try {
    // oxlint-disable-next-line no-restricted-properties -- the theme class has to land before the stylesheet paints
    theme = ipcRenderer.sendSync(RESOLVE_THEME_CHANNEL);
  } catch {
    // Leave the class to ThemeProvider rather than guessing wrong.
    return;
  }

  if (theme !== "dark" && theme !== "light") {
    return;
  }

  // <html> usually doesn't exist yet at document-start (querySelector rather
  // than documentElement, which is typed as though it always does), so fall
  // back to waiting for the parser to create it.
  const apply = () => {
    const root = document.querySelector("html");
    root?.classList.add(theme);
    return Boolean(root);
  };

  if (apply()) {
    return;
  }

  const observer = new MutationObserver(() => {
    if (apply()) {
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true });
}

applyInitialTheme();

/**
 * Everything the windows keep, read synchronously so the first render has
 * the tabs it was left with rather than defaults it swaps out. A
 * failed read starts from the defaults, and the window's writes still land.
 */
function loadKeptState(): KeptSnapshot {
  if (isLaunchPage) {
    return {};
  }
  let value: unknown;
  try {
    // oxlint-disable-next-line no-restricted-properties -- the first render draws the tabs the window was left with
    value = ipcRenderer.sendSync(KEPT_STATE_CHANNEL.load);
  } catch {
    return {};
  }
  if (value === null || typeof value !== "object") {
    return {};
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([file, keys]: [string, unknown]) =>
      isKeptFile(file) && keys !== null && typeof keys === "object"
        ? [[file, Object.fromEntries(Object.entries(keys))]]
        : [],
    ),
  );
}

/**
 * Where setup is as the window loads, read synchronously so a first launch
 * draws setup in its first render instead of the inbox it covers a moment
 * later. Null where the read fails, and the live state takes over.
 */
function loadSetupState(): null | SetupState {
  if (isLaunchPage) {
    return null;
  }
  try {
    // oxlint-disable-next-line no-restricted-properties -- a first launch draws setup in its first render
    const value: unknown = ipcRenderer.sendSync(SETUP_STATE_CHANNEL);
    if (value !== null && typeof value === "object" && "step" in value) {
      // Main's own readSetupState, made for this window as it loads.
      return value as SetupState;
    }
  } catch {
    // Null, as below.
  }
  return null;
}

/**
 * The drafts as main has them, read synchronously for the same reason: a
 * chat's box reads the reply waiting in it as it first draws. A failed read
 * starts with none, and the window hears of them with the next change.
 */
function loadDrafts(): DraftsSnapshot {
  if (isLaunchPage) {
    return { acks: {}, drafts: [] };
  }
  try {
    // oxlint-disable-next-line no-restricted-properties -- a chat's box draws the reply waiting in it in its first render
    const value: unknown = ipcRenderer.sendSync(DRAFTS_CHANNEL.load);
    if (
      value !== null &&
      typeof value === "object" &&
      "drafts" in value &&
      Array.isArray(value.drafts) &&
      "acks" in value &&
      value.acks !== null &&
      typeof value.acks === "object"
    ) {
      // Main's own snapshot, made by the store this preload's window writes to.
      return value as DraftsSnapshot;
    }
  } catch {
    // Starts with none, as below.
  }
  return { acks: {}, drafts: [] };
}

/** The drafts as the preload first read them. */
const initialDrafts = loadDrafts();

/**
 * The drafts as main last sent them, heard from the moment the preload runs:
 * a snapshot main sends before the page's own code listens, such as the one
 * after its first read of the folder, waits here for it.
 */
let latestDrafts = initialDrafts;
ipcRenderer.on(
  DRAFTS_CHANNEL.changed,
  (_event: unknown, snapshot: DraftsSnapshot) => {
    latestDrafts = snapshot;
  },
);

/**
 * The bookmarks as main has them, read synchronously so the browser's
 * starting view draws them in its first render. A failed read starts with
 * none, and the window hears of them with the next change.
 */
function loadBookmarks(): BookmarksSnapshot {
  if (isLaunchPage) {
    return { acks: {}, bookmarks: [], folders: [] };
  }
  try {
    // oxlint-disable-next-line no-restricted-properties -- the browser's starting view draws them in its first render
    const value: unknown = ipcRenderer.sendSync(BOOKMARKS_CHANNEL.load);
    if (
      value !== null &&
      typeof value === "object" &&
      "bookmarks" in value &&
      Array.isArray(value.bookmarks) &&
      "folders" in value &&
      Array.isArray(value.folders) &&
      "acks" in value &&
      value.acks !== null &&
      typeof value.acks === "object"
    ) {
      // Main's own snapshot, made by the store this preload's window writes to.
      return value as BookmarksSnapshot;
    }
  } catch {
    // Starts with none, as below.
  }
  // Not read, as far as this window knows, so nothing is made from none.
  return { acks: {}, bookmarks: [], folders: [], loading: true };
}

/** The bookmarks as the preload first read them. */
const initialBookmarks = loadBookmarks();

/**
 * The bookmarks as main last sent them, heard from the moment the preload
 * runs: a window opens before main has read them, and the snapshot main
 * sends once it has can come before the page's own code listens.
 */
let latestBookmarks = initialBookmarks;
ipcRenderer.on(
  BOOKMARKS_CHANNEL.changed,
  (_event: unknown, snapshot: BookmarksSnapshot) => {
    latestBookmarks = snapshot;
  },
);

const keptInitial = loadKeptState();
const initialSetupState = loadSetupState();

/**
 * The window's shape (`launch-shape.ts`), drawn under the page from before
 * it is parsed until its window frame is up, as the launch's first window
 * drew it while main loaded: a window opens in its shape rather than a plain
 * background for as long as the page's code takes to load.
 */
function drawLaunchShape() {
  // A first launch's window draws setup alone, with no window frame to come.
  if (isLaunchPage || initialSetupState?.facts.hasWorkspace === false) {
    return;
  }
  // Read as it is kept, since the page's own (`webFrame`) is not yet set here.
  const kept = keptInitial.view?.[APP_ZOOM_KEY];
  const zoom = typeof kept === "number" ? clampZoom(kept) : 1;
  const style = document.createElement("style");
  style.textContent = launchShapeCss({
    insets: keptCardInsetsOf(keptInitial.window?.[CARD_INSETS_KEY]),
    isMac: process.platform === "darwin",
    zoom,
  });
  // Gone for good once the window frame is up, whose own band drags, so no
  // screen drawn later (the crash screen) has the shape behind it.
  const removeOnceUp = (shape: Element | null) => {
    const observer = new MutationObserver(() => {
      if (document.querySelector(WINDOW_UP_SELECTOR)) {
        observer.disconnect();
        style.remove();
        shape?.remove();
      }
    });
    observer.observe(document, { childList: true, subtree: true });
  };
  const draw = () => {
    const root = document.querySelector("html");
    if (!root) {
      return false;
    }
    root.append(style);
    root.insertAdjacentHTML("beforeend", LAUNCH_SHAPE_HTML);
    removeOnceUp(root.lastElementChild);
    return true;
  };
  if (draw()) {
    return;
  }
  const observer = new MutationObserver(() => {
    if (draw()) {
      observer.disconnect();
    }
  });
  observer.observe(document, { childList: true });
}

drawLaunchShape();
const keptChanges = keptChangeFeed(ipcRenderer);
const tabsChanged = tabsChangedFeed(ipcRenderer);
const agentTabAsks = agentTabFeed(ipcRenderer);

/**
 * What the window answers main with before a close the person asked for
 * (`shared/window-close.ts`): `close` at once while nothing here asks,
 * which is also a page that has not handed in its question yet, and on a
 * question that fails, so a close never waits on an error.
 */
let askBeforeClosing: (() => boolean | Promise<boolean>) | undefined;
ipcRenderer.on(WINDOW_CLOSE_CHANNEL.ask, (_event, token: unknown) => {
  const answer = (said: WindowCloseAnswer) => {
    ipcRenderer.send(WINDOW_CLOSE_CHANNEL.answer, token, said);
  };
  let asked: boolean | Promise<boolean>;
  try {
    asked = askBeforeClosing?.() ?? true;
  } catch {
    asked = true;
  }
  if (typeof asked === "boolean") {
    answer(asked ? "close" : "stay");
    return;
  }
  answer("asking");
  void asked
    .catch(() => true)
    .then((isClosing) => {
      answer(isClosing ? "close" : "stay");
    });
});

const api: Window["api"] = {
  agentTabs: {
    answer: (id, answer) => {
      ipcRenderer.send(AGENT_TAB_CHANNEL.answer, id, answer);
    },
    onTold: agentTabAsks,
  },
  bookmarks: {
    apply: async (batch: BookmarkOpBatch) => {
      await ipcRenderer.invoke(BOOKMARKS_CHANNEL.apply, batch);
    },
    initial: initialBookmarks,
    onChange: (listener) => {
      const forward = (_event: unknown, snapshot: BookmarksSnapshot) => {
        listener(snapshot);
      };
      ipcRenderer.on(BOOKMARKS_CHANNEL.changed, forward);
      // What main sent before anything here listened.
      if (latestBookmarks !== initialBookmarks) {
        listener(latestBookmarks);
      }
      return () => {
        ipcRenderer.off(BOOKMARKS_CHANNEL.changed, forward);
      };
    },
  },
  bootMark: (mark) => {
    ipcRenderer.send(BOOT_MARK_CHANNEL, mark);
  },
  captureException: async (payload) => {
    const answer: unknown = await ipcRenderer.invoke(
      CAPTURE_EXCEPTION_CHANNEL,
      payload,
    );
    return isCaptured(answer) ? answer : null;
  },
  // Sent, not invoked: the main process only keeps the latest word, and
  // reads it as each key press arrives.
  codeEditorFocus: (focused) => {
    ipcRenderer.send(CODE_EDITOR_FOCUS_CHANNEL, focused);
  },
  // Sent, not invoked: the main process builds the menu as the right click
  // arrives, and this goes out ahead of it on the same frame.
  menuLinkRows: (rows) => {
    ipcRenderer.send(MENU_LINK_CHANNEL, rows);
  },
  menuListen: () => {
    ipcRenderer.send(MENU_LISTEN_CHANNEL);
  },
  drafts: {
    apply: async (batch: DraftOpBatch) => {
      await ipcRenderer.invoke(DRAFTS_CHANNEL.apply, batch);
    },
    initial: initialDrafts,
    onChange: (listener) => {
      const forward = (_event: unknown, snapshot: DraftsSnapshot) => {
        listener(snapshot);
      };
      ipcRenderer.on(DRAFTS_CHANNEL.changed, forward);
      // What main sent before anything here listened.
      if (latestDrafts !== initialDrafts) {
        listener(latestDrafts);
      }
      return () => {
        ipcRenderer.off(DRAFTS_CHANNEL.changed, forward);
      };
    },
    stage: async (request: WindowStageRequest) => {
      const answer: unknown = await ipcRenderer.invoke(
        DRAFTS_CHANNEL.stage,
        request,
      );
      // Main's answer to the stage it was asked for.
      return answer as { path: string; size: number } | null;
    },
    trash: async (request: DraftTrashRequest) => {
      await ipcRenderer.invoke(DRAFTS_CHANNEL.trash, request);
    },
  },
  getFilePath: (file: File) => webUtils.getPathForFile(file),
  homeDir: os.homedir(),
  initialSetupState,
  keptState: {
    otherWindows: (key) => {
      // oxlint-disable-next-line no-restricted-properties -- its callers decide synchronously, and it is asked rarely
      const values: unknown = ipcRenderer.sendSync(
        KEPT_STATE_CHANNEL.otherWindows,
        key,
      );
      return Array.isArray(values) ? (values as unknown[]) : [];
    },
    askTabs: (ask) => {
      ipcRenderer.send(KEPT_STATE_CHANNEL.tabs, ask);
    },
    initial: keptInitial,
    onChange: keptChanges,
    onTabsChanged: tabsChanged,
    set: (file, key, value) => {
      ipcRenderer.send(KEPT_STATE_CHANNEL.set, file, key, value);
    },
  },
  pageZoom: () => webFrame.getZoomFactor(),
  // Sent, not invoked: nothing waits on the action log, and the main process
  // checks what it is told before recording it.
  recordAction: (action) => {
    ipcRenderer.send(RECORD_ACTION_CHANNEL, action);
  },
  // The token main asked with goes back once `finish` settles, failed or not,
  // so a quit waits on what the window had put off and never on its errors.
  onLeaving: (finish) => {
    ipcRenderer.on(LEAVING_CHANNEL.ask, (_event, token: unknown) => {
      void finish()
        .catch(() => {})
        .then(() => {
          ipcRenderer.send(LEAVING_CHANNEL.done, token);
        });
    });
    ipcRenderer.send(LEAVING_CHANNEL.ready);
  },
  onUnsavedFilesAsked: (read) => {
    ipcRenderer.on(
      UNSAVED_FILES_CHANNEL.ask,
      (_event, token: unknown, saves: boolean) => {
        void read({ saves }).then((files) => {
          ipcRenderer.send(UNSAVED_FILES_CHANNEL.answer, token, files);
        });
      },
    );
  },
  onGuestState: (listener) => {
    const forward = (_event: unknown, told: GuestStateMessage) => {
      listener(told);
    };
    ipcRenderer.on(GUEST_STATE_CHANNEL, forward);
    return () => {
      ipcRenderer.off(GUEST_STATE_CHANNEL, forward);
    };
  },
  onCloseAsked: (ask) => {
    askBeforeClosing = ask;
    return () => {
      if (askBeforeClosing === ask) {
        askBeforeClosing = undefined;
      }
    };
  },
  // One-way bridge for forwarding renderer errors to the main-process dev log.
  // The main side only listens in development, so this is a no-op in production.
  rendererLog: (entry) => {
    ipcRenderer.send("renderer-log", entry);
  },
  // Sent, not invoked: the main process has to hand the drag to the OS while
  // the pointer is still down, and awaiting a reply here would put the round
  // trip inside the gesture. The drag image was rendered ahead of it (see
  // electron-main/lib/file-drag), so this carries only the paths.
  startFileDrag: (files) => {
    ipcRenderer.send(START_FILE_DRAG_CHANNEL, { files });
  },
};

function isCaptured(
  value: unknown,
): value is { fingerprint: string; id: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "fingerprint" in value &&
    "id" in value &&
    typeof value.fingerprint === "string" &&
    typeof value.id === "string"
  );
}

const windowType = process.argv
  .find((arg) => arg.startsWith("--windowType="))
  ?.split("=")[1] as Window["api"]["windowType"];

if (windowType) {
  api.windowType = windowType;
}

const systemRegion = process.argv
  .find((arg) => arg.startsWith("--systemRegion="))
  ?.split("=")[1];

if (systemRegion) {
  api.systemRegion = systemRegion;
}

// Where this launch runs the workspace in its host process, the page calls
// it over a port of its own; the nonce tells the page this preload's
// handover of one from anything else posted to it.
if (process.argv.includes(WORKSPACE_PORT_ARGUMENT)) {
  const nonce = crypto.randomUUID();
  api.workspacePortNonce = nonce;
  forwardWorkspacePorts({ ipc: ipcRenderer, nonce, window });
}

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld("electron", electronAPI);
    contextBridge.exposeInMainWorld("api", api);
    // The `<browser-action-list>` element the browser bar draws the
    // extensions' buttons with, inert until main turns the extensions on.
    injectBrowserAction();
  } catch (error) {
    console.error("Failed to expose Electron APIs to renderer", error);
  }
} else {
  window.electron = electronAPI;
  window.api = api;
}

window.addEventListener("message", (event) => {
  // Only the renderer's own main world may hand over an RPC port. A child frame
  // calling `parent.postMessage` raises the same event on this window, and the
  // file viewer previews task HTML in an iframe that runs scripts -- without
  // this check that content could pass its own port and drive the entire oRPC
  // router (file I/O, shell, workspace) from inside the sandbox. `event.origin`
  // says where a frame was loaded from, never who wrote what it runs.
  if (event.source !== window) {
    return;
  }

  if (event.data === "start-orpc-client") {
    const [serverPort] = event.ports;

    if (!serverPort) {
      console.error("No server port found for ORPC client");
      return;
    }

    ipcRenderer.postMessage("start-orpc-server", null, [serverPort]);
  }
});
