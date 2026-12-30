import { type WorkspaceAppsConfig } from "../../types";
import { performSignedInRequest } from "./api-oauth";
import { isConnected, recordConnection } from "./connection";
import { type AppManifest } from "./manifest";
import { listMcpTools } from "./mcp/client";
import { withAppMcpClient } from "./mcp/run";
import { SignInAgainError } from "./mcp/sign-in-again-error";
import { mcpAuthProviderForCommand } from "./mcp/tool-auth";
import { SignInNeededError } from "./sign-in-needed-error";
import { watchSignIn } from "./sign-in-watch";
import { signsInDirectly } from "./site";
import { listApps, withWays } from "./store";

/** What the record says when a service refused the sign-in it held. */
const SIGN_IN_LOST = "The service no longer accepts the sign-in.";

/**
 * How long one app's check may take. A service that does not answer in
 * this time is left as it stands: silence is no evidence against a sign-in.
 */
const CHECK_TIMEOUT_MS = 20_000;

/**
 * Whether a failure of a call to an app that signs in directly means the
 * sign-in is gone: the refresh was refused or there is no token (`SignInNeededError`
 * for an API app, `SignInAgainError` for an MCP app), or the server answered
 * unauthorized after the SDK's own refresh. A network failure, a timeout or a
 * refused argument says nothing about the sign-in.
 */
export function signInLost(
  manifest: AppManifest,
  failure: { cause?: unknown; reason?: string },
): boolean {
  if (!signsInDirectly(manifest)) {
    return false;
  }
  return (
    failure.cause instanceof SignInAgainError ||
    failure.cause instanceof SignInNeededError ||
    failure.reason === "unauthorized"
  );
}

/**
 * Writes down that an app's sign-in is gone, so Apps, the rail and the next
 * chat read it without anyone running a test. Only a connected app moves: a
 * record already waiting on something keeps what it waits on, and the
 * `connectedAt` the record keeps is how a reader tells a sign-in that was
 * lost from one that was never made. Nor does one with another sign-in than
 * the one refused, which `isStill`, taken before the call, says
 * (`watchSignIn`). Answers whether it moved.
 */
export async function noteSignInLost(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  isStill: () => boolean,
): Promise<boolean> {
  const recorded = await recordConnection(apps, slug, (current) =>
    current?.status === "connected" && isStill()
      ? { error: SIGN_IN_LOST, status: "needs-sign-in" }
      : undefined,
  );
  return recorded !== undefined;
}

/**
 * Writes the sign-in down as gone when `failure` says it is, and nothing
 * otherwise, for a call's failure path to run before it tells the agent.
 */
export async function noteIfSignInLost(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  manifest: AppManifest,
  failure: { cause?: unknown; reason?: string },
  isStill: () => boolean,
): Promise<void> {
  if (signInLost(manifest, failure)) {
    await noteSignInLost(apps, slug, isStill);
  }
}

/**
 * Asks each connected app, and each further way of one, that signs in
 * directly whether its sign-in still holds, one at a time, and writes down
 * the ones that do not. An MCP app lists its tools and an API app runs its
 * test request, the same calls `app test` makes, but only a refused sign-in
 * changes the record: an app that is unreachable, slow or broken in some
 * other way is left for the test to judge, so a launch with no network marks
 * nothing. Web apps are the person's word and local servers would have to be
 * started, so neither is asked. Fails, with nobody marked, where what is
 * stored for the apps can't be read, which says nothing about a sign-in.
 */
export async function checkAppSignIns({
  apps,
  signal,
}: {
  apps: WorkspaceAppsConfig;
  signal?: AbortSignal;
}): Promise<{ slug: string; why: string }[]> {
  await apps.storedFor();
  const { apps: present } = await listApps();
  const connections = await apps.connections.list();
  const lost: { slug: string; why: string }[] = [];
  for (const app of await withWays(present)) {
    if (signal?.aborted) {
      break;
    }
    const { manifest, manifestHash, slug } = app;
    if (
      !signsInDirectly(manifest) ||
      !isConnected(connections[slug], manifestHash)
    ) {
      continue;
    }
    const isStill = watchSignIn(slug);
    const deadline = AbortSignal.timeout(CHECK_TIMEOUT_MS);
    const checkSignal = signal ? AbortSignal.any([signal, deadline]) : deadline;
    const why = await whySignInLost({
      apps,
      manifest,
      manifestHash,
      signal: checkSignal,
      slug,
    });
    if (why !== undefined && (await noteSignInLost(apps, slug, isStill))) {
      lost.push({ slug, why });
    }
  }
  return lost;
}

/**
 * Why one app's sign-in is gone, for the log, on a clear refusal alone;
 * undefined while it is still taken, or might be.
 */
async function whySignInLost({
  apps,
  manifest,
  manifestHash,
  signal,
  slug,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections" | "oauth">;
  manifest: AppManifest;
  manifestHash: string;
  signal: AbortSignal;
  slug: string;
}): Promise<string | undefined> {
  if (manifest.type === "mcp") {
    if (mcpAuthProviderForCommand(apps, slug, manifest) === undefined) {
      return undefined;
    }
    const result = await withAppMcpClient({
      apps,
      keys: [],
      manifest,
      manifestHash,
      run: (client) => listMcpTools(client),
      signal,
      slug,
    });
    if (result.isOk() || !signInLost(manifest, result.error)) {
      return undefined;
    }
    const { cause } = result.error;
    return cause instanceof SignInAgainError ? cause.why : "unauthorized";
  }
  if (manifest.type !== "api") {
    return undefined;
  }
  try {
    const { result } = await performSignedInRequest({
      apps,
      body: manifest.test.body,
      manifest,
      method: manifest.test.method ?? "GET",
      params: {},
      path: manifest.test.path,
      signal,
      slug,
    });
    // A 401 after the refresh is the service refusing the sign-in it was
    // just handed; any other answer, or no answer, leaves it standing.
    return result.isErr() || result.value.status !== 401
      ? undefined
      : "unauthorized";
  } catch (error) {
    return error instanceof SignInNeededError ? "no-sign-in" : undefined;
  }
}
