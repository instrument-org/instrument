import { z } from "zod";

import { packageName } from "./manifest";
import { readBodyCapped } from "./request";

/**
 * What can be learned about a way in before the user is asked to use it, so
 * `instrument app new` refuses a set-up that cannot work instead of handing the user a
 * card that fails on the first press. Each check answers "unknown" when the
 * network or the server does not say, and only a clear "no" refuses: a
 * check that cannot reach a server is no evidence against it.
 */

const CHECK_TIMEOUT_MS = 8000;

/**
 * Whether a hosted MCP server's sign-in lets a client introduce itself, which
 * is the only kind the sign-in card can be: `registers` when its
 * authorization server publishes a registration endpoint or reads a client
 * metadata document, `needs-client` when it publishes metadata with neither
 * (only clients the vendor issued ahead of time sign in), `open` when the server answers without any sign-in.
 */
export async function mcpSignInSupport(
  url: string,
): Promise<"needs-client" | "open" | "registers" | "unknown"> {
  let response: Response;
  try {
    response = await fetch(url, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: "2.0",
        method: "initialize",
        params: {
          capabilities: {},
          clientInfo: { name: "instrument-preflight", version: "0" },
          protocolVersion: "2025-06-18",
        },
      }),
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
      },
      method: "POST",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
  } catch {
    return "unknown";
  }
  await response.body?.cancel().catch(() => undefined);
  if (response.ok) {
    return "open";
  }
  if (response.status !== 401) {
    return "unknown";
  }
  const server = new URL(url);
  const resourceUrl =
    /resource_metadata="([^"]+)"/.exec(
      response.headers.get("www-authenticate") ?? "",
    )?.[1] ??
    `${server.origin}/.well-known/oauth-protected-resource${trimmedPath(server)}`;
  const resource = await getJson(resourceUrl);
  const issuer =
    firstString(resource?.["authorization_servers"]) ?? server.origin;
  const metadata = await authorizationServerMetadata(issuer);
  if (metadata === undefined) {
    return "unknown";
  }
  return typeof metadata["registration_endpoint"] === "string" ||
    metadata["client_id_metadata_document_supported"] === true
    ? "registers"
    : "needs-client";
}

/**
 * Whether a page a person could sign in on answers at an address. An API on
 * its own answers with JSON, or with an error page at its root.
 */
export async function answersWithPage(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      headers: { accept: "text/html" },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return (
      // A bot check or a gateway refuses this request and lets a browser in.
      (response.ok || response.status === 401 || response.status === 403) &&
      response.headers.get("content-type")?.includes("text/html") === true
    );
  } catch {
    return false;
  }
}

/**
 * Whether a package a local server would be installed from exists: npm's
 * registry for node, PyPI for python. A name the registry has never heard of
 * is one the agent made up.
 */
export async function packageExists(
  spec: string,
  runtime: "node" | "python",
): Promise<"exists" | "missing" | "unknown"> {
  try {
    const response = await fetch(registryUrl(spec, runtime), {
      headers: { accept: "application/json" },
      method: "GET",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.ok
      ? "exists"
      : response.status === 404
        ? "missing"
        : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * When a package's first release went up, in epoch milliseconds, as its
 * registry has it; undefined when the registry does not say.
 */
export async function packageFirstPublished(
  spec: string,
  runtime: "node" | "python",
): Promise<number | undefined> {
  const { data } = FirstPublishedSchema[runtime].safeParse(
    await getJson(registryUrl(spec, runtime)),
  );
  return data?.getTime();
}

const FirstPublishedSchema = {
  node: z
    .object({ time: z.object({ created: z.coerce.date() }) })
    .transform(({ time }) => time.created),
  // PyPI gives each file's own time and none for the project.
  python: z
    .object({
      releases: z.record(
        z.string(),
        z.array(z.object({ upload_time_iso_8601: z.coerce.date() })),
      ),
    })
    .transform(({ releases }) =>
      Object.values(releases)
        .flat()
        .map((file) => file.upload_time_iso_8601)
        .reduce<Date | undefined>(
          (first, at) => (first === undefined || at < first ? at : first),
          undefined,
        ),
    ),
};

function registryUrl(spec: string, runtime: "node" | "python"): string {
  const name = packageName(spec, runtime);
  return runtime === "node"
    ? `https://registry.npmjs.org/${name.replace("/", "%2F")}`
    : `https://pypi.org/pypi/${encodeURIComponent(name)}/json`;
}

async function authorizationServerMetadata(
  issuer: string,
): Promise<Record<string, unknown> | undefined> {
  let base: URL;
  try {
    base = new URL(issuer);
  } catch {
    return undefined;
  }
  const path = trimmedPath(base);
  for (const candidate of [
    `${base.origin}/.well-known/oauth-authorization-server${path}`,
    `${base.origin}/.well-known/openid-configuration${path}`,
    `${base.origin}${path}/.well-known/openid-configuration`,
  ]) {
    const metadata = await getJson(candidate);
    if (typeof metadata?.["authorization_endpoint"] === "string") {
      return metadata;
    }
  }
  return undefined;
}

/**
 * The most of an answer that is read. A registry sends every release a package
 * ever had, and whoever publishes it decides how much that is.
 */
const MAX_JSON_BYTES = 10 * 1024 * 1024;

async function getJson(
  url: string,
): Promise<Record<string, unknown> | undefined> {
  try {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    const { bodyText, truncated } = await readBodyCapped(
      response,
      MAX_JSON_BYTES,
    );
    if (truncated) {
      return undefined;
    }
    const body: unknown = JSON.parse(bodyText);
    return isRecord(body) ? body : undefined;
  } catch {
    return undefined;
  }
}

function firstString(value: unknown): string | undefined {
  return Array.isArray(value) && typeof value[0] === "string"
    ? value[0]
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function trimmedPath(url: URL): string {
  return url.pathname.replace(/\/+$/, "");
}
