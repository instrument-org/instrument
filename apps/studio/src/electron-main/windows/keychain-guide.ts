import { APP_NAME } from "@instrument-org/shared";
import { app, dialog, type MessageBoxOptions } from "electron";

/**
 * The Mac keychain guide: an alert that comes up before the launch's first
 * read of safeStorage, when the keychain's Safe Storage item is there and
 * this app can't read it without macOS asking (`lib/keychain-check.ts`),
 * as after an install from the website that no 2.x build handed the item
 * to. It says to click Always Allow, and Continue reads safeStorage, which
 * puts up the Mac's prompt. A Deny leaves safeStorage unavailable for the
 * rest of the launch, so a second alert says so, and Ask again starts the
 * app over to ask again. Allow, which Return picks once the password is
 * typed, lets in this launch only, so the check runs again after a read and
 * a third alert offers Ask again when the keychain would still ask.
 *
 * Native alerts, since any window of the app's own reads the keychain for
 * the browser's encrypted cookies as it opens, which would put up the Mac's
 * prompt before the guide could say what it is.
 */

// The guide comes up on a Mac only, so its lines name the Mac.
const BEFORE_LINE =
  // oxlint-disable-next-line studio/no-os-words -- shown on a Mac only
  "Your Mac will ask for your password next. Type it, then click Always Allow.";
const DENIED_LINE =
  "You’ll stay signed out until you allow it. Click Ask again, then Always Allow.";
const ALLOWED_ONCE_LINE =
  "To stop it asking, click Ask again, type your password, then click Always Allow.";

/** Shows an alert and resolves with the index of the button pressed. */
export type Ask = (options: MessageBoxOptions) => Promise<number>;

const ask: Ask = async (options) => {
  app.focus({ steal: true });
  // macOS doesn't let an app the person didn't open come to the front, as
  // after Ask again relaunches it, so its Dock icon bounces until clicked.
  app.dock?.bounce("critical");
  return (await dialog.showMessageBox(options)).response;
};

/** The alert before the Mac's prompt. */
const BEFORE_ALERT = {
  buttons: ["Continue"],
  defaultId: 0,
  detail: BEFORE_LINE,
  message: `Let ${APP_NAME} use your saved sign-ins`,
  noLink: true,
} satisfies MessageBoxOptions;

/** The alert after a Deny. */
export const DENIED_ALERT = {
  buttons: ["Ask again", "Start without them"],
  cancelId: 1,
  defaultId: 0,
  detail: DENIED_LINE,
  message: `${APP_NAME} can’t use your saved sign-ins`,
  noLink: true,
} satisfies MessageBoxOptions;

/** The alert after an Allow, which lets in this launch only. */
const ALLOWED_ONCE_ALERT = {
  buttons: ["Ask again", "Not now"],
  cancelId: 1,
  defaultId: 0,
  detail: ALLOWED_ONCE_LINE,
  // oxlint-disable-next-line studio/no-os-words -- shown on a Mac only
  message: "Your Mac will ask again next time",
  noLink: true,
} satisfies MessageBoxOptions;

/**
 * Shows the guide and returns once the launch can go on: safeStorage was
 * read, or the person chose to start without it. Ask again relaunches, so
 * it doesn't return.
 */
export async function guideKeychainPrompt({
  readKeychain,
  relaunch = () => {
    app.relaunch();
    app.exit(0);
  },
  show = ask,
  stillAsks,
}: {
  /** Reads safeStorage, which puts up the Mac's prompt; whether it can be used. */
  readKeychain: () => Promise<boolean>;
  /** Whether a later launch's read would ask again, as after an Allow. */
  stillAsks: () => Promise<boolean>;
  relaunch?: () => void;
  show?: Ask;
}): Promise<void> {
  try {
    await show(BEFORE_ALERT);
  } catch {
    // An alert that can't be shown leaves the launch to read safeStorage as
    // it would without one.
    return;
  }
  let alert: typeof DENIED_ALERT | typeof ALLOWED_ONCE_ALERT;
  if (!(await readKeychain())) {
    alert = DENIED_ALERT;
  } else if (await stillAsks()) {
    alert = ALLOWED_ONCE_ALERT;
  } else {
    return;
  }
  const choice = await show(alert).catch(() => alert.cancelId);
  if (choice === 0) {
    relaunch();
  }
}
