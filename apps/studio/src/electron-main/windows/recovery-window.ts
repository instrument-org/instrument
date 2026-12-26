import { APP_NAME, MANUAL_DOWNLOAD_URL } from "@instrument-org/shared";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  nativeTheme,
  shell,
} from "electron";
import { writeFile } from "node:fs/promises";
import path from "node:path";

import { type AppUpdaterHandle } from "../lib/create-app-updater";
import { startAgainOnceExited } from "../lib/start-again";
import { type PastLaunch, type RecoveryReason } from "../lib/startup-history";
import {
  isEmailOrNothing,
  RECOVERY_PARTITION,
  sendStartupLog,
  startupLogText,
} from "../lib/startup-log-report";
import { type AppUpdaterStatus } from "../lib/update-status";
import { CAPTION_HEIGHT } from "../../shared/constants";
import { keepsOffScreen, putOnScreen } from "./on-screen";
import {
  contentsOf,
  type LogCard,
  page,
  readAction,
  type RecoveryAction,
  type RecoveryView,
} from "./recovery-page";

/**
 * The window that comes up in place of the app when it has not been opening:
 * it offers an update, another try, and to send the startup log. It opens no
 * workspace, store or keychain item, and loads the updater only once someone
 * presses Check for updates, since anything the app loads may be what keeps
 * it from opening.
 *
 * It runs in a process of its own (`start-recovery.ts`). Closing it quits.
 */

const WIDTH = 500;
/** The room over the page for the window's own buttons, which the system draws there. */
const TITLE_BAR_HEIGHT = process.platform === "darwin" ? 36 : CAPTION_HEIGHT;

/** The exit code `scripts/dev-supervisor.ts` starts a development run again on. */
const DEV_RELAUNCH_EXIT_CODE = 75;

const LINES = {
  "stopped-again":
    "It stopped again while starting. Downloading a fresh copy may help.",
  "stopped-once": undefined,
  "stopped-twice": undefined,
} satisfies Record<RecoveryReason, string | undefined>;

const DOWNLOAD = { action: "download", label: `Download ${APP_NAME}` } as const;
const TRY_AGAIN = { action: "try-again", label: "Try again" } as const;

/** The app's icon for the page, at twice the 48px it is drawn at; empty when it can't be read. */
async function readIcon(): Promise<string> {
  try {
    const { default: file } =
      await import("../../client/assets/app-icon-stylized.png?asset");
    // oxlint-disable-next-line studio/no-sync-content-read -- the app's own icon, in its bundle on local disk
    const image = nativeImage.createFromPath(file);
    return image.isEmpty()
      ? ""
      : image.resize({ height: 96, width: 96 }).toDataURL();
  } catch {
    return "";
  }
}

/**
 * Opens the window and answers once it is up; throws when it can't be shown,
 * which the caller has another way on from. `handedOver` is asked for what
 * the app was opened with since, a link or a file, for Try again to open.
 */
export async function openRecoveryWindow({
  handedOver = () => [],
  launches,
  reason,
}: {
  handedOver?: () => readonly string[];
  /** The launches that failed, whose steps are the log. */
  launches: readonly PastLaunch[];
  reason: RecoveryReason;
}): Promise<{ close: () => void; comeForward: () => void }> {
  const log = startupLogText(launches);
  const icon = await readIcon();
  const isMac = process.platform === "darwin";
  // The Mac pastes through the Edit menu, and Electron's own default menu
  // offers to reload the page. Elsewhere a window with no menu is enough.
  if (isMac) {
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        { role: "appMenu" },
        { role: "editMenu" },
        { role: "windowMenu" },
      ]),
    );
  }
  const isDark = nativeTheme.shouldUseDarkColors;
  const window = new BrowserWindow({
    // As the app's windows are made (`app-window-options.ts`), which can't be
    // asked here since they read the workspace's settings.
    accentColor: false,
    backgroundColor: isDark ? "#1c1917" : "#fafaf9",
    frame: isMac,
    fullscreenable: false,
    height: 300,
    maximizable: false,
    resizable: false,
    show: false,
    title: APP_NAME,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac
      ? {}
      : {
          titleBarOverlay: {
            color: "#00000000",
            height: TITLE_BAR_HEIGHT,
            symbolColor: isDark ? "#d6d3d1" : "#44403c",
          },
        }),
    useContentSize: true,
    webPreferences: {
      partition: RECOVERY_PARTITION,
      sandbox: true,
      spellcheck: false,
    },
    width: WIDTH,
  });
  if (!isMac) {
    window.removeMenu();
  }

  // Whether the app is on its way out to open again or to install an update.
  let isLeaving = false;
  window.on("closed", () => {
    if (!isLeaving) {
      app.exit(0);
    }
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, address) => {
    event.preventDefault();
    const asked = readAction(address);
    if (asked) {
      if (card.state !== "sent" && asked.email !== undefined) {
        card.email = asked.email;
      }
      void act(asked.action);
    }
  });

  let card: LogCard = {
    email: "",
    isLogShown: false,
    isSaved: false,
    log,
    state: "asking",
  };
  let isOffline = false;

  const startView = (): RecoveryView => ({
    buttons:
      reason === "stopped-again"
        ? [TRY_AGAIN, { ...DOWNLOAD, primary: true }]
        : [
            // Looking for an update needs the connection sending just missed.
            ...(isOffline
              ? []
              : [
                  {
                    action: "check-for-updates",
                    label: "Check for updates",
                  } as const,
                ]),
            { ...TRY_AGAIN, primary: true },
          ],
    card,
    line: LINES[reason],
    // copy: neil
    title: `${APP_NAME} encountered a problem when trying to open`,
  });

  /** Sizes the window to what the page has in it, which is never less than the window to the document. */
  const fit = (height: unknown) => {
    if (typeof height === "number" && !window.isDestroyed()) {
      window.setContentSize(WIDTH, Math.ceil(height));
    }
  };
  const HEIGHT =
    'document.querySelector("main").getBoundingClientRect().height';

  /** Shows a view in the page already up, the button that asked for it keeping the keyboard. */
  const show = async (view: RecoveryView) => {
    if (window.isDestroyed()) {
      return;
    }
    const height: unknown = await window.webContents.executeJavaScript(`(() => {
  const form = document.querySelector("form");
  const { className, id } = document.activeElement ?? {};
  form.innerHTML = ${JSON.stringify(contentsOf(view, icon))};
  const again = id ? document.getElementById(id) : className && form.getElementsByClassName(className)[0];
  if (again) again.focus({ preventScroll: true });
  return ${HEIGHT};
})()`);
    fit(height);
  };

  let updater: AppUpdaterHandle | undefined;
  let version: string | undefined;
  // Whether the window is showing how the update is coming along, rather
  // than having gone back to its first view with the download going on.
  let isUpdating = false;

  const showNoUpdate = async () => {
    await show({
      buttons: [
        { action: "back", label: "Back" },
        { ...DOWNLOAD, primary: true },
      ],
      line: `Download the newest version of ${APP_NAME} from the website.`,
      title: "Couldn’t update",
    });
  };

  const showUpdate = async (status: AppUpdaterStatus | null) => {
    if (status && "updateInfo" in status && status.updateInfo) {
      version = status.updateInfo.version;
    }
    // Automatic downloads may be off, and this is the person asking.
    if (status?.type === "found") {
      await updater?.downloadUpdate();
      return;
    }
    if (!isUpdating || !status) {
      return;
    }
    switch (status.type) {
      case "available":
      case "downloading": {
        await show({
          buttons: [{ action: "back", label: "Not now" }],
          line: "This may take a few minutes.",
          progress: status.type === "downloading" ? status.progress.percent : 0,
          title: `Downloading ${APP_NAME}${version ? ` ${version}` : ""}`,
        });
        return;
      }
      case "checking": {
        return;
      }
      case "downloaded": {
        await show({
          buttons: [
            { action: "back", label: "Not now" },
            {
              action: "install-update",
              label: "Update and open",
              primary: true,
            },
          ],
          line: `${APP_NAME}${version ? ` ${version}` : ""} is ready to install.`,
          title: "Update available",
        });
        return;
      }
      case "installing": {
        await show({
          buttons: [],
          line: `${APP_NAME} will open when it’s done.`,
          title: "Installing the update",
        });
        return;
      }
      case "not-available": {
        await show({
          buttons: [
            { action: "back", label: "Back" },
            { ...DOWNLOAD, primary: true },
          ],
          line: `${APP_NAME} ${app.getVersion()} is the newest version. Downloading a fresh copy may help.`,
          title: "No update available",
        });
        return;
      }
      case "canceled":
      case "error":
      case "inactive": {
        await showNoUpdate();
        return;
      }
    }
  };

  const checkForUpdates = async () => {
    isUpdating = true;
    await show({
      buttons: [{ action: "back", label: "Cancel" }],
      line: "This takes a moment.",
      title: "Checking for updates",
    });
    if (!updater) {
      const [{ createStudioAppUpdater }, { publisher }] = await Promise.all([
        import("../lib/update"),
        import("../rpc/publisher"),
      ]);
      updater = createStudioAppUpdater();
      publisher.subscribe("updates.status", ({ status }) => {
        void showUpdate(status).catch(() => undefined);
      });
    }
    await updater.checkForUpdates({ notify: true });
    // An update staged by an earlier check is not published again.
    await showUpdate(updater.getStatus());
  };

  /** Installs the staged update, which opens the app again. Answers whether it is on its way. */
  const installUpdate = async (asked: "automatic" | "person") => {
    isLeaving = true;
    const outcome = await updater
      ?.quitAndInstall(
        asked === "automatic"
          ? { confirm: () => Promise.resolve(true), type: "automatic" }
          : undefined,
      )
      .catch(() => undefined);
    isLeaving = outcome?.type === "installing";
    return isLeaving;
  };

  /** Leaves an update already downloaded for a later quit to install. */
  const keepUpdateForLater = async () => {
    if (updater) {
      const { deferInstallOnQuit } = await import("../lib/update");
      deferInstallOnQuit();
    }
  };

  const tryAgain = async () => {
    // A quit hands a staged update to its installer, which would replace the
    // app while it opens again beside it, so it is installed on the way, as
    // every other restart does (`relaunch.ts`).
    if (
      updater?.readiness().type === "ready" &&
      !updater.installAsksForPassword &&
      (await installUpdate("automatic"))
    ) {
      return;
    }
    if (!app.isPackaged) {
      isLeaving = true;
      app.exit(DEV_RELAUNCH_EXIT_CODE);
      return;
    }
    if (process.platform === "linux") {
      await keepUpdateForLater();
    }
    startAgainOnceExited(handedOver());
    isLeaving = true;
    app.exit(0);
  };

  const sendLog = async () => {
    if (card.state !== "asking") {
      return;
    }
    const { email } = card;
    if (!isEmailOrNothing(email)) {
      card.problem = {
        offersCopy: false,
        text: "Please check your email address.",
      };
      await show(startView());
      return;
    }
    const sending: LogCard = { ...card, problem: undefined, state: "sending" };
    card = sending;
    await show(startView());
    const outcome = await sendStartupLog({
      details: log,
      email,
      launch: launches.at(-1),
    }).catch(() => "refused" as const);
    isOffline = outcome === "offline";
    card =
      outcome === "sent"
        ? { email, state: "sent" }
        : {
            ...sending,
            problem: {
              offersCopy: true,
              text: {
                offline:
                  "Couldn’t send. Check your connection and try sending again.",
                refused: "Couldn’t send the log.",
                "too-many": "Couldn’t send. Try sending again in a minute.",
              }[outcome],
            },
            state: "asking",
          };
    if (!isUpdating) {
      await show(startView());
    }
  };

  const saveLog = async () => {
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      defaultPath: path.join(
        app.getPath("desktop"),
        `${APP_NAME} startup log.txt`,
      ),
    });
    if (canceled || !filePath || card.state === "sent") {
      return;
    }
    try {
      await writeFile(filePath, `${log}\n`);
      card.isSaved = true;
    } catch {
      card.problem = {
        offersCopy: true,
        text: "Couldn’t save the log there. Try another folder.",
      };
    }
    await show(startView());
  };

  const act = async (action: RecoveryAction) => {
    try {
      switch (action) {
        case "back": {
          isUpdating = false;
          await show(startView());
          return;
        }
        case "check-for-updates": {
          await checkForUpdates();
          return;
        }
        case "download": {
          await shell.openExternal(
            `${MANUAL_DOWNLOAD_URL}?utm_source=instrument-app&utm_content=recovery`,
          );
          return;
        }
        case "hide-log":
        case "show-log": {
          if (card.state !== "sent") {
            card.isLogShown = action === "show-log";
          }
          await show(startView());
          return;
        }
        case "install-update": {
          if (!(await installUpdate("person"))) {
            await showNoUpdate();
          }
          return;
        }
        case "save-log": {
          await saveLog();
          return;
        }
        case "send-log": {
          await sendLog();
          return;
        }
        case "try-again": {
          await tryAgain();
          return;
        }
      }
    } catch (error) {
      console.error(`The recovery window's ${action} failed`, error);
      if (isUpdating) {
        await showNoUpdate().catch(() => undefined);
      }
    }
  };

  try {
    await window.loadURL(
      `data:text/html;charset=utf-8,${encodeURIComponent(page(startView(), { icon, titleBarHeight: TITLE_BAR_HEIGHT }))}`,
    );
    fit(await window.webContents.executeJavaScript(HEIGHT));
  } catch (error) {
    // The caller has another way on and ends the process itself. Closing the
    // window here would have Electron quit first, as it does after the last one.
    isLeaving = true;
    throw error;
  }
  window.center();
  putOnScreen(window);
  return {
    close: () => {
      if (!isLeaving) {
        isLeaving = true;
        void keepUpdateForLater().finally(() => {
          app.exit(0);
        });
      }
    },
    comeForward: () => {
      if (!window.isDestroyed() && !keepsOffScreen()) {
        window.show();
        window.focus();
      }
    },
  };
}
