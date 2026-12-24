import { nativeCommandProxy } from "../native-env";
import {
  installedRoute,
  proxiedOrigin,
  type ProxyRoute,
} from "../system-proxy";
import { hostPathOf } from "../workspace-fs-layout";

/** curl's short options that take a value, joined or the next argument. */
const SHORT_VALUES = "AbcCdDeEFHKmoPQrtTuUwxXyYz";

/** What each short option that names a file means, as its long spelling. */
const SHORT_NAMES: Record<string, string> = {
  D: "--dump-header",
  E: "--cert",
  F: "--form",
  H: "--header",
  K: "--config",
  T: "--upload-file",
  b: "--cookie",
  c: "--cookie-jar",
  d: "--data",
  o: "--output",
  s: "--silent",
  w: "--write-out",
  x: "--proxy",
};

/** Long options whose value is a file curl writes. */
const WRITES = new Set([
  "--alt-svc",
  "--cookie-jar",
  "--dump-header",
  "--etag-save",
  "--hsts",
  "--libcurl",
  "--output",
  "--output-dir",
  "--stderr",
  "--trace",
  "--trace-ascii",
]);

/** Long options whose value is a file curl reads. */
const READS = new Set([
  "--cacert",
  "--capath",
  "--cert",
  "--config",
  "--etag-compare",
  "--key",
  "--netrc-file",
  "--upload-file",
]);

/** Long options whose value is a file when it starts with `@`. */
const READS_AT = new Set([
  "--data",
  "--data-ascii",
  "--data-binary",
  "--header",
  "--json",
  "--proxy-header",
  "--write-out",
]);

/** Options that say which way the call goes, so the system's proxy is not asked. */
const PROXIES = new Set([
  "--preproxy",
  "--proxy",
  "--socks4",
  "--socks4a",
  "--socks5",
  "--socks5-hostname",
]);

/** The other long options that take a value, so it is not read as an operand. */
const OTHER_VALUES = new Set([
  "--abstract-unix-socket",
  "--aws-sigv4",
  "--cert-type",
  "--ciphers",
  "--connect-timeout",
  "--connect-to",
  "--continue-at",
  "--cookie",
  "--create-file-mode",
  "--crlfile",
  "--curves",
  "--data-raw",
  "--data-urlencode",
  "--dns-servers",
  "--doh-url",
  "--expect100-timeout",
  "--form",
  "--form-string",
  "--happy-eyeballs-timeout-ms",
  "--interface",
  "--keepalive-time",
  "--key-type",
  "--limit-rate",
  "--local-port",
  "--max-filesize",
  "--max-redirs",
  "--max-time",
  "--noproxy",
  "--oauth2-bearer",
  "--parallel-max",
  "--pass",
  "--pinnedpubkey",
  "--proto",
  "--proto-default",
  "--proto-redir",
  "--proxy-user",
  "--quote",
  "--range",
  "--rate",
  "--referer",
  "--request",
  "--request-target",
  "--resolve",
  "--retry",
  "--retry-delay",
  "--retry-max-time",
  "--speed-limit",
  "--speed-time",
  "--time-cond",
  "--tls-max",
  "--unix-socket",
  "--url",
  "--url-query",
  "--user",
  "--user-agent",
  "--variable",
]);

const takesValue = (name: string) =>
  WRITES.has(name) ||
  READS.has(name) ||
  READS_AT.has(name) ||
  PROXIES.has(name) ||
  OTHER_VALUES.has(name);

interface CurlCommand {
  options: { name: string; value?: string }[];
  urls: string[];
}

/** curl's options, short ones by the long names above, and the URLs it is given. */
function curlCommand(args: string[]): CurlCommand {
  const options: CurlCommand["options"] = [];
  const urls: string[] = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index] ?? "";
    if (!/^-./.test(arg)) {
      urls.push(arg);
    } else if (arg.startsWith("--")) {
      const value = takesValue(arg) ? args[(index += 1)] : undefined;
      options.push({ name: arg, value });
      if (arg === "--url" && value !== undefined) {
        urls.push(value);
      }
    } else {
      for (let at = 1; at < arg.length; at++) {
        const letter = arg.charAt(at);
        const name = SHORT_NAMES[letter] ?? `-${letter}`;
        if (!SHORT_VALUES.includes(letter)) {
          options.push({ name });
          continue;
        }
        // The rest of the cluster is its value, or else the next argument.
        const joined = arg.slice(at + 1);
        options.push({
          name,
          value: joined === "" ? args[(index += 1)] : joined,
        });
        break;
      }
    }
  }
  return { options, urls };
}

/** A name that is a file on disk rather than a stream or a device. */
const isFile = (value: string) =>
  value !== "" && value !== "-" && !value.startsWith("/dev/");

/** The files a curl command line writes, the working folder for `-O`. */
export function curlWrites(args: string[]): string[] {
  const { options } = curlCommand(args);
  const toFolder = options.some(({ name }) => name === "--output-dir");
  return options.flatMap(({ name, value }) => {
    if (name === "-O" || /^--remote-name(?:-all)?$/.test(name)) {
      return toFolder ? [] : ["."];
    }
    return WRITES.has(name) && value !== undefined && isFile(value)
      ? [value]
      : [];
  });
}

/** The files a curl command line reads, a `file://` URL's among them. */
export function curlReads(args: string[]): string[] {
  const { options, urls } = curlCommand(args);
  const named = options.flatMap(({ name, value = "" }) => {
    if (READS.has(name)) {
      return [value];
    }
    if (READS_AT.has(name)) {
      return value.startsWith("@") ? [value.slice(1)] : [];
    }
    if (name === "--data-urlencode") {
      // `@file` or `name@file`; one with `=` first is a literal.
      return /^([^=@]*)@(.+)$/s.exec(value)?.slice(2) ?? [];
    }
    if (name === "--form") {
      return /^[^=]*=[@<]([^;]+)/s.exec(value)?.slice(1) ?? [];
    }
    // `-b name=value` is the cookie itself.
    return name === "--cookie" && !value.includes("=") ? [value] : [];
  });
  const files = urls.flatMap(
    (url) => /^file:\/\/(?:localhost)?(\/[^?#]*)/i.exec(url)?.slice(1) ?? [],
  );
  return [...named, ...files].filter((file) => isFile(file));
}

/** What comes before a file's path in the same argument: `-o`, `f=@`, `file://`. */
const BEFORE_FILE = /^(?:-[A-Za-z#]+|file:\/\/(?:localhost)?|[^]*[@<])$/i;

/**
 * The arguments with the files named inside one spelled as Windows does
 * (`-d @/c/x`, `-F f=@/tmp/a.png`, `-o/tmp/x`). A path that is an argument of
 * its own is `hostPathArgs`' to spell.
 */
function namingHostFiles(args: string[]): string[] {
  const files = [...curlReads(args), ...curlWrites(args)].filter((file) =>
    /^\/(?:[A-Za-z]|tmp)\//.test(file),
  );
  return args.map((arg) => {
    const file = files.find((name) =>
      BEFORE_FILE.test(arg.slice(0, Math.max(0, arg.indexOf(name)))),
    );
    if (file === undefined) {
      return arg;
    }
    const at = arg.indexOf(file);
    const host = hostPathOf(file).replaceAll("\\", "/");
    // A `file://` URL's path starts with a slash ahead of the drive.
    const slash = /^file:/i.test(arg) && !host.startsWith("/") ? "/" : "";
    return `${arg.slice(0, at)}${slash}${host}${arg.slice(at + file.length)}`;
  });
}

/**
 * curl's arguments as the program gets them. `-q` keeps the person's own
 * `~/.curlrc` out of the agent's calls. curl draws a progress meter on stderr
 * whenever its output is not a terminal, which `-sS` hides while errors
 * still show; a call that asks for silence itself means no errors either.
 * Windows' curl fails a certificate whose revocation list can't be reached,
 * as behind many company proxies, unless told to go on, and has no
 * `/dev/null`.
 */
export function curlProgramArgs(
  args: string[],
  platform: NodeJS.Platform = process.platform,
): string[] {
  const silent = curlCommand(args).options.some(
    ({ name }) => name === "--silent",
  );
  const quiet = ["-q", ...(silent ? [] : ["-sS"])];
  return platform === "win32"
    ? [
        ...quiet,
        "--ssl-revoke-best-effort",
        ...namingHostFiles(args).map((arg) =>
          /^(?:-[A-Za-z#]*[oDc])?\/dev\/null$/.test(arg)
            ? arg.replace("/dev/null", "NUL")
            : arg,
        ),
      ]
    : [...quiet, ...args];
}

/** Variables that name a proxy, in any case. */
const PROXY_VARIABLES = /^(?:https?|all)_proxy$/i;

/**
 * The proxy variables for a curl call: the way the system sends the first
 * URL's origin, as the app's own requests go, where other native programs
 * get the one answer for the outside web (`withSystemProxy`), which `*` in
 * `NO_PROXY` undoes for an origin the system sends direct. Nothing where the
 * call or its environment names a proxy itself, and for loopback, which no
 * proxy serves.
 */
export async function curlProxyEnv(
  args: string[],
  env: Record<string, string>,
  routeFor: (origin: string) => Promise<ProxyRoute> = installedRoute,
  otherwise: () => string | undefined = nativeCommandProxy,
): Promise<Record<string, string>> {
  const { options, urls } = curlCommand(args);
  if (
    options.some(({ name }) => PROXIES.has(name)) ||
    Object.keys(env).some((name) => PROXY_VARIABLES.test(name))
  ) {
    return {};
  }
  const url = urls[0] ?? "";
  // curl takes a URL with no scheme as `http://`.
  const origin = proxiedOrigin(
    /^[a-z][\w+.-]*:\/\//i.test(url) ? url : `http://${url}`,
  );
  if (origin === undefined) {
    return {};
  }
  const route = await routeFor(origin);
  if (route.kind === "proxy") {
    return {
      HTTPS_PROXY: route.uri,
      HTTP_PROXY: route.uri,
      https_proxy: route.uri,
      http_proxy: route.uri,
    };
  }
  return otherwise() === undefined ? {} : { NO_PROXY: "*", no_proxy: "*" };
}
