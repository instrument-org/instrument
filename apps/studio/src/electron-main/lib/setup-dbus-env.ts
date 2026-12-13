import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { platform } from "node:os";

import { logger } from "./electron-logger";

type Env = typeof process.env & {
  DBUS_SESSION_BUS_ADDRESS?: string;
  XDG_RUNTIME_DIR?: string;
};

const env = process.env as Env;

const isLinux = (): boolean => platform() === "linux";

const hasValidDBusAddress = (): boolean => {
  return (
    !!env.DBUS_SESSION_BUS_ADDRESS &&
    env.DBUS_SESSION_BUS_ADDRESS !== "disabled:" &&
    !env.DBUS_SESSION_BUS_ADDRESS.startsWith("disabled")
  );
};

/** Names on the session bus: those with an owner now, and those it starts on demand. */
type BusNames = { activatable: Set<string>; owned: Set<string> };

const SECRET_SERVICE = "org.freedesktop.secrets";

/** Each KWallet daemon's bus name, newest first, and the store that reaches it. */
const KWALLET_STORES = [
  ["org.kde.kwalletd6", "kwallet6"],
  ["org.kde.kwalletd5", "kwallet5"],
  ["org.kde.kwalletd", "kwallet"],
] as const;

/** The names in a `dbus-send --print-reply` answer to ListNames or ListActivatableNames. */
const parseBusNames = (reply: string): Set<string> =>
  new Set(
    Array.from(
      reply.matchAll(/^\s*string "([^"]*)"$/gm),
      (match) => match[1] ?? "",
    ),
  );

const callBus = (method: string): string =>
  execSync(
    `dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus org.freedesktop.DBus.${method}`,
    { encoding: "utf8", stdio: "pipe", timeout: 2000 },
  );

/** The session bus's names, or null when the bus can't be asked. */
export const readBusNames = (call = callBus): BusNames | null => {
  let owned: Set<string>;
  try {
    owned = parseBusNames(call("ListNames"));
  } catch (error) {
    logger.warn("Could not list the session bus's names", error);
    return null;
  }
  let activatable = new Set<string>();
  try {
    activatable = parseBusNames(call("ListActivatableNames"));
  } catch (error) {
    logger.warn("Could not list the session bus's activatable names", error);
  }
  return { activatable, owned };
};

/**
 * The `--password-store` for this session, or null to leave the choice to
 * Chromium (by desktop environment: libsecret, KWallet, or none).
 *
 * The Secret Service comes first wherever it runs or can be started, KWallet's
 * own included: earlier builds passed `gnome-libsecret` wherever the bus
 * answered, so a key they saved is there. KWallet is used only where no Secret
 * Service is. Where the bus answers and has neither, it stays
 * `gnome-libsecret`, which finds a Secret Service that starts after this check.
 * Where the bus can't be asked, Chromium chooses, as it did for earlier builds.
 */
export const choosePasswordStore = (names: BusNames | null): null | string => {
  if (!names) {
    return null;
  }
  const reachable = (name: string) =>
    names.owned.has(name) || names.activatable.has(name);
  if (reachable(SECRET_SERVICE)) {
    return "gnome-libsecret";
  }
  const kwallet = KWALLET_STORES.find(([name]) => reachable(name));
  return kwallet ? kwallet[1] : "gnome-libsecret";
};

const describeName = (names: BusNames, name: string): string => {
  if (names.owned.has(name)) {
    return "running";
  }
  return names.activatable.has(name) ? "startable" : "absent";
};

const detectPasswordStore = (): null | string => {
  const names = readBusNames();
  const store = choosePasswordStore(names);
  if (!names) {
    logger.info(
      "Password store left to Chromium: the session bus did not answer",
    );
    return store;
  }
  const kwallets = KWALLET_STORES.map(
    ([name]) => `${name} ${describeName(names, name)}`,
  );
  logger.info(
    `Password store: ${store} (${SECRET_SERVICE} ${describeName(names, SECRET_SERVICE)}, ${kwallets.join(", ")})`,
  );
  return store;
};

// --- Environment Setup ---

const setupXDGRuntimeDir = (): void => {
  if (env.XDG_RUNTIME_DIR) {
    return;
  }

  const uid = process.getuid?.() ?? 1000;
  const runtimeDir = `/run/user/${uid}`;

  if (existsSync(runtimeDir)) {
    env.XDG_RUNTIME_DIR = runtimeDir;
    logger.info(`Set XDG_RUNTIME_DIR=${runtimeDir}`);
  } else {
    logger.warn(`Runtime directory ${runtimeDir} does not exist`);
  }
};

const readDBusAddressFromSessionFile = (): null | string => {
  if (!env.XDG_RUNTIME_DIR) {
    return null;
  }

  const dbusSessionFile = `${env.XDG_RUNTIME_DIR}/dbus-session`;
  if (!existsSync(dbusSessionFile)) {
    return null;
  }

  try {
    const content = readFileSync(dbusSessionFile, "utf8");
    const match = /DBUS_SESSION_BUS_ADDRESS=['"]?([^'"]+)['"]?/.exec(content);
    return match?.[1] ?? null;
  } catch (error) {
    logger.error("Failed to read dbus-session file", error);
    return null;
  }
};

const setupDBusAddress = (): void => {
  if (hasValidDBusAddress() || !env.XDG_RUNTIME_DIR) {
    return;
  }

  const dbusSocket = `${env.XDG_RUNTIME_DIR}/bus`;

  if (existsSync(dbusSocket)) {
    env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${dbusSocket}`;
    logger.info(`Set DBUS_SESSION_BUS_ADDRESS=${env.DBUS_SESSION_BUS_ADDRESS}`);
    return;
  }

  logger.warn(`D-Bus socket ${dbusSocket} does not exist`);

  const addressFromFile = readDBusAddressFromSessionFile();
  if (addressFromFile) {
    env.DBUS_SESSION_BUS_ADDRESS = addressFromFile;
    logger.info(
      `Set DBUS_SESSION_BUS_ADDRESS from session file: ${addressFromFile}`,
    );
  }
};

const logEnvironmentStatus = (): void => {
  logger.info(
    `D-Bus environment setup complete: XDG_RUNTIME_DIR=${env.XDG_RUNTIME_DIR ?? "undefined"}, DBUS_SESSION_BUS_ADDRESS=${env.DBUS_SESSION_BUS_ADDRESS ?? "undefined"}`,
  );
};

/**
 * Sets up the D-Bus environment variables if they are not already configured
 * and detects the available password store on Linux.
 * @returns The detected password store name or null if none is found or on non-Linux systems.
 */
export const setupDBusEnvironment = (): null | string => {
  if (!isLinux()) {
    return null;
  }

  if (env.XDG_RUNTIME_DIR && hasValidDBusAddress()) {
    logger.info("D-Bus environment already configured");
    return detectPasswordStore();
  }

  try {
    setupXDGRuntimeDir();
    setupDBusAddress();

    const passwordStore = detectPasswordStore();

    logEnvironmentStatus();

    return passwordStore;
  } catch (error) {
    logger.error("Failed to setup D-Bus environment", error);
    return null;
  }
};
