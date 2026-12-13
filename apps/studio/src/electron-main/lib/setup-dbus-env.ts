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

/** Calls a method of the session bus itself, `args` in `dbus-send`'s form. */
const callBus = (method: string, ...args: string[]): string =>
  execSync(
    [
      "dbus-send --session --print-reply --dest=org.freedesktop.DBus /org/freedesktop/DBus",
      `org.freedesktop.DBus.${method}`,
      ...args,
    ].join(" "),
    { encoding: "utf8", stdio: "pipe", timeout: 2000 },
  );

/** The session bus's names, or null when the bus can't be asked. */
const readBusNames = (call: typeof callBus): BusNames | null => {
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

const describeName = (names: BusNames, name: string): string => {
  if (names.owned.has(name)) {
    return "running";
  }
  return names.activatable.has(name) ? "startable" : "absent";
};

/**
 * The `--password-store` for this session, or null to leave the choice to
 * Chromium (by desktop environment: libsecret, KWallet, or none).
 *
 * Earlier builds passed `gnome-libsecret` wherever the bus answered, so a key
 * they saved is in the Secret Service, and the choice has to come out the same
 * on every launch or what one launch saved reads as gone on the next. So the
 * Secret Service wins wherever it runs or can be started. KWallet serves it
 * too unless turned off, but registers it only once its daemon runs, and that
 * daemon starts on demand: one that is not running yet is started here, and
 * KWallet is used only when it then has no Secret Service. Where the bus
 * answers and has neither, it stays `gnome-libsecret`, which finds a Secret
 * Service that starts after this check. Where the bus can't be asked, Chromium
 * chooses, as it did for earlier builds.
 */
export const choosePasswordStore = (call = callBus): null | string => {
  const names = readBusNames(call);
  if (!names) {
    logger.info(
      "Password store left to Chromium: the session bus did not answer",
    );
    return null;
  }
  const found = [SECRET_SERVICE, ...KWALLET_STORES.map(([name]) => name)]
    .map((name) => `${name} ${describeName(names, name)}`)
    .join(", ");
  const choose = (store: string, why: string): string => {
    logger.info(`Password store: ${store}, ${why} (${found})`);
    return store;
  };

  if (
    names.owned.has(SECRET_SERVICE) ||
    names.activatable.has(SECRET_SERVICE)
  ) {
    return choose("gnome-libsecret", "the Secret Service is there");
  }
  const kwallet = KWALLET_STORES.find(
    ([name]) => names.owned.has(name) || names.activatable.has(name),
  );
  if (!kwallet) {
    return choose("gnome-libsecret", "no keyring is on the bus");
  }
  const [daemon, store] = kwallet;
  if (!names.owned.has(daemon)) {
    try {
      call("StartServiceByName", `string:${daemon}`, "uint32:0");
    } catch (error) {
      logger.warn(`Could not start ${daemon}`, error);
      return choose("gnome-libsecret", `${daemon} did not start`);
    }
    if (readBusNames(call)?.owned.has(SECRET_SERVICE)) {
      return choose("gnome-libsecret", `${daemon} serves the Secret Service`);
    }
  }
  return choose(store, `${daemon} has no Secret Service`);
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
    return choosePasswordStore();
  }

  try {
    setupXDGRuntimeDir();
    setupDBusAddress();

    const passwordStore = choosePasswordStore();

    logEnvironmentStatus();

    return passwordStore;
  } catch (error) {
    logger.error("Failed to setup D-Bus environment", error);
    return null;
  }
};
