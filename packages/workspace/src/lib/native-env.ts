import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getCACertificates } from "node:tls";

import { type NativeReach, reachesSshKeys } from "./native-sandbox";
import { programEnv } from "./program-search-path";
import { runtimeLayout } from "./runtime-dir";
import { lastKnownInstalledProxyFor } from "./system-proxy";
import { getWorkspaceConfig } from "./workspace-config";

/**
 * What a native command inherits from the app's own environment: the
 * variables a program needs to find itself and its platform, and nothing
 * else. The app's environment can carry API keys and tokens (a developer's
 * shell, a provider key set for the app), and a script the agent runs has no
 * business reading them.
 *
 * Kept by reason, from what native commands have needed since they first
 * ran: PATH and the platform's own folders, so a shim (pnpm's call sed and
 * uname) and a CLI that looks up Chrome or the user's profiles find them;
 * locale and time zone, so output reads as the person's; certificates and
 * proxies, so a download works on a network that needs them. Everything a
 * command needs beyond these is set for it by its shim.
 */
const INHERITED = new Set(
  [
    // Where things are.
    "PATH",
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "TMPDIR",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
    "XDG_STATE_HOME",
    "XDG_RUNTIME_DIR",
    // How text and time read.
    "LANG",
    "LANGUAGE",
    "TZ",
    "TERM",
    "__CF_USER_TEXT_ENCODING",
    // Networks that need a certificate or a proxy.
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "REQUESTS_CA_BUNDLE",
    "CURL_CA_BUNDLE",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "NO_PROXY",
    "ALL_PROXY",
    // Windows' own folders and how it runs programs.
    "SYSTEMROOT",
    "SYSTEMDRIVE",
    "WINDIR",
    "COMSPEC",
    "PATHEXT",
    "USERPROFILE",
    "USERNAME",
    "USERDOMAIN",
    "HOMEDRIVE",
    "HOMEPATH",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "PROGRAMW6432",
    "COMMONPROGRAMFILES",
    "COMMONPROGRAMFILES(X86)",
    "TEMP",
    "TMP",
    "OS",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
  ].map((name) => name.toUpperCase()),
);

/**
 * The app's environment as a native command may see it, by default with
 * the PATH programs run with (`programSearchPath`). Names compare
 * without case, as Windows does, and every locale variable (`LC_*`) is kept.
 * The ssh-agent's socket is kept for a command whose rules allow `~/.ssh`,
 * so `ssh` signs in with the keys the agent holds once the person allowed
 * that folder. The rules decide it whether or not a sandbox holds the
 * command to them: one nothing holds could read the keys themselves.
 */
export function inheritedEnv(
  env: NodeJS.ProcessEnv = programEnv(),
  /** The command as `wrapNativeCommand` left it. */
  spawned?: { reach?: NativeReach; unheld?: NativeReach },
): Record<string, string> {
  const reach = spawned?.reach ?? spawned?.unheld;
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    const upper = name.toUpperCase();
    if (
      value !== undefined &&
      (INHERITED.has(upper) || upper.startsWith("LC_"))
    ) {
      kept[name] = value;
    }
  }
  if (env.SSH_AUTH_SOCK && reach && reachesSshKeys(reach)) {
    kept.SSH_AUTH_SOCK = env.SSH_AUTH_SOCK;
  }
  return kept;
}

/**
 * The site whose route names the proxy a native command is given: a public
 * HTTPS host (Python's package index), sent wherever the system sends the
 * outside web. One variable can't carry a PAC file's answer per site, so
 * every site the command reaches goes the way this one does.
 */
const PROXY_LOOKUP_URL = "https://pypi.org/";

/** Variables that already tell a program which proxy to use, in any case. */
const PROXY_VARIABLES = new Set(["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"]);

const LOOPBACK = "localhost,127.0.0.1,::1";

/**
 * `env` with the system's proxy in the variables native programs read
 * (python, pip, uv, git, curl, npm, pnpm), when the system names one and
 * `env` names none: whatever the person or the agent set is used as it is.
 * Loopback goes direct, as it does for the app's own requests. The answer is
 * the last one this thread's `fetch` knows, since a launch can't wait; the
 * first command after the system's setting changes starts with the old one.
 */
export function withSystemProxy(
  env: Record<string, string | undefined>,
  proxyFor: (url: string) => string | undefined = lastKnownInstalledProxyFor,
): Record<string, string | undefined> {
  const names = Object.entries(env)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name.toUpperCase());
  if (names.some((name) => PROXY_VARIABLES.has(name))) {
    return env;
  }
  const proxy = nativeCommandProxy(proxyFor);
  if (proxy === undefined) {
    return env;
  }
  return {
    ...env,
    HTTPS_PROXY: proxy,
    HTTP_PROXY: proxy,
    https_proxy: proxy,
    http_proxy: proxy,
    ...(names.includes("NO_PROXY")
      ? {}
      : { NO_PROXY: LOOPBACK, no_proxy: LOOPBACK }),
  };
}

/** The proxy `withSystemProxy` gives a native command, when there is one. */
export function nativeCommandProxy(
  proxyFor: (url: string) => string | undefined = lastKnownInstalledProxyFor,
): string | undefined {
  return proxyFor(PROXY_LOOKUP_URL);
}

/** Starts the lookup `withSystemProxy` reads, so the first command has an answer. */
export function lookUpNativeCommandProxy() {
  lastKnownInstalledProxyFor(PROXY_LOOKUP_URL);
}

/** The certificate file this thread wrote, once it has. */
let certificatesWritten: string | undefined;

/**
 * On macOS and Windows, the certificates native programs trust, written as
 * one PEM file into the runtime folder's `preload/`: the public roots Node
 * ships with and those the computer trusts locally, such as an employer's
 * root for its proxy. OpenSSL programs (Python's `ssl`, so `urllib`)
 * otherwise miss public roots: on macOS they read only `/etc/ssl/cert.pem`,
 * an old list that also lacks every root added to the Mac, and on Windows
 * the local store, where Windows adds a public root only once something
 * asks it for one. Written once per thread, so a root trusted after launch
 * reaches programs after the next launch. On Linux, and when the file
 * can't be written, undefined: Python reads the distribution's bundle.
 */
function systemCertificatesFile(): string | undefined {
  if (process.platform !== "darwin" && process.platform !== "win32") {
    return undefined;
  }
  if (certificatesWritten !== undefined) {
    return certificatesWritten;
  }
  const file = path.join(
    runtimeLayout(getWorkspaceConfig().runtimeDir).preload,
    "certificates.pem",
  );
  try {
    const pem = [
      ...new Set([
        ...getCACertificates("bundled"),
        ...getCACertificates("system"),
      ]),
    ].join("\n");
    mkdirSync(path.dirname(file), { recursive: true });
    const temporary = `${file}.${randomUUID()}.tmp`;
    writeFileSync(temporary, pem, { flag: "wx" });
    renameSync(temporary, file);
  } catch {
    return undefined;
  }
  certificatesWritten = file;
  return file;
}

/**
 * `env` with `SSL_CERT_FILE` naming the certificates the computer trusts
 * (`systemCertificatesFile`), when there is such a file and `env` names
 * none: a bundle the person or the agent set is used as it is.
 */
export function withSystemCertificates(
  env: Record<string, string | undefined>,
  certificatesFile: () => string | undefined = systemCertificatesFile,
): Record<string, string | undefined> {
  if (
    Object.entries(env).some(
      ([name, value]) =>
        value !== undefined && name.toUpperCase() === "SSL_CERT_FILE",
    )
  ) {
    return env;
  }
  const file = certificatesFile();
  return file === undefined ? env : { ...env, SSL_CERT_FILE: file };
}
