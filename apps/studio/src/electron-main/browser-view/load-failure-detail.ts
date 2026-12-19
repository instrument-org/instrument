import { net, type ResolvedHost, type Session } from "electron";

import { log } from "./log";

/** How long the fresh request after a failure may take, past Chromium's 30s TLS handshake limit. */
const PROBE_TIMEOUT_MS = 35_000;

/**
 * Whether a main-frame net error happened on the way to the server (DNS, the
 * connection, the TLS handshake, an empty reply), where the error code alone
 * says nothing about which address was tried or whether it lasts. Chromium's
 * -100 to -199 are its connection errors.
 */
export function isConnectionFailure(errorCode: number): boolean {
  return (
    errorCode === -7 || // ERR_TIMED_OUT
    errorCode === -21 || // ERR_NETWORK_CHANGED
    errorCode === -324 || // ERR_EMPTY_RESPONSE
    (errorCode <= -100 && errorCode > -200)
  );
}

/**
 * Logs what a connection failure's code leaves out, one line after the
 * failure's own: how long the load ran, whether the computer is online, the
 * proxy, the addresses the session's resolver has cached for the host and
 * gives now from DNS and from the system, and whether one fresh request to
 * the site's root without cookies gets an answer. Only the host goes in the
 * line, as with the failure's.
 */
export async function logConnectionFailureDetail({
  errorCode,
  session,
  startedAt,
  targetId,
  url,
}: {
  errorCode: number;
  session: Session;
  startedAt: number | undefined;
  targetId: string;
  url: string;
}): Promise<void> {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:" && parsed?.protocol !== "http:") {
    return;
  }
  const { hostname, origin } = parsed;
  const afterMs =
    startedAt === undefined ? "unknown" : String(Date.now() - startedAt);
  const online = String(net.isOnline());
  const [proxy, cached, dns, system, probe] = await Promise.all([
    session.resolveProxy(origin).catch(() => "unknown"),
    addresses(
      session.resolveHost(hostname, {
        cacheUsage: "staleAllowed",
        source: "localOnly",
      }),
    ),
    addresses(
      session.resolveHost(hostname, {
        cacheUsage: "disallowed",
        source: "dns",
      }),
    ),
    addresses(
      session.resolveHost(hostname, {
        cacheUsage: "disallowed",
        source: "system",
      }),
    ),
    freshRequest(session, origin),
  ]);
  log.info(
    `load failure detail targetId=${targetId} host=${parsed.host} errorCode=${errorCode} afterMs=${afterMs} online=${online} proxy=${proxy.replaceAll(" ", "_")} cached=${cached} dns=${dns} system=${system} retry=${probe}`,
  );
}

async function addresses(lookup: Promise<ResolvedHost>): Promise<string> {
  try {
    const { endpoints } = await lookup;
    return endpoints.map((endpoint) => endpoint.address).join(",") || "none";
  } catch (error) {
    return `none(${error instanceof Error ? error.message.replaceAll(" ", "_") : "error"})`;
  }
}

/**
 * One request to the site's root through the same session, without its
 * cookies, which Chromium keeps on a connection apart from the page's: a
 * fresh connection's answer says whether the failure lasts.
 */
async function freshRequest(session: Session, origin: string): Promise<string> {
  const started = Date.now();
  try {
    const response = await session.fetch(`${origin}/`, {
      credentials: "omit",
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return `${response.status}in${Date.now() - started}ms`;
  } catch (error) {
    const message = error instanceof Error ? error.message : "error";
    return `failed(${message.replaceAll(" ", "_")})in${Date.now() - started}ms`;
  }
}
