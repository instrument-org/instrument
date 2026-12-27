import { ORPCError, type } from "@orpc/server";

import { base } from "../../../rpc/base";
import { appSteps, stepUndoneAfterFailedCall } from "../../apps/app-steps";
import { searchAppCatalogByMeaning } from "../../apps/catalog";
import {
  type ConnectionPatch,
  nameAppAccount,
  recordConnection,
  recordSiteSeen,
} from "../../apps/connection";
import { noteSignInReplaced, watchSignIn } from "../../apps/sign-in-watch";
import { getWorkspaceConfig } from "../../workspace-config";
import {
  AccountLookRefused,
  accountLooks,
  forgetSharedLook,
  setAccountLook,
} from "../../apps/account-look";
import {
  allowKeyHosts,
  keyOrigins,
  otherKeyHosts,
  requireAppKeys,
  sentAppKeys,
  shownAppKeys,
} from "../../apps/credential-origin";
import { credentialOrigin } from "../../apps/origin-bound";
import { type GivenKey } from "../../apps/keys";
import { KeyFileError } from "../../model-access/key-store";
import { keyBase } from "./key-base";
import { computersConnectedOn, signInsOn } from "../../apps/elsewhere";
import {
  askMacosForBundledApp,
  connectionsAsMacosSays,
} from "../../apps/mac-app";
import { isMcpManifest } from "../../apps/manifest";
import { listMcpTools, type McpConnectionError } from "../../apps/mcp/client";
import { toWireError } from "../../bash-worker/protocol";
import { removeLocalServer } from "../../apps/mcp/local-server";
import { beginMcpOAuth } from "../../apps/mcp/oauth-flow";
import { withAppMcpClient } from "../../apps/mcp/run";
import {
  addWay,
  setUpAgainIfUnreachable,
  setUpFromDirectory,
  setUpSite,
  switchWayIn,
} from "../../apps/set-up";
import {
  AccountNameRefused,
  addAppToWorkspace,
  addServicesToSetUp,
  type AppInfo,
  AppRenameRefused,
  dropServiceToSetUp,
  loadApp,
  removeApp,
  renameApp,
} from "../../apps/store";
import { runAppTest } from "../../apps/test-app";
import { appListChanges } from "../../host-events";

/**
 * Whether a tool may be pressed from the inspector: the server says it only
 * reads, and it is not one that brings something up on the screen, which a
 * read-only hint still allows.
 */
function isInspectorRead(tool: {
  annotations?: { destructiveHint?: boolean; readOnlyHint?: boolean };
  name: string;
}): boolean {
  return (
    tool.annotations?.readOnlyHint === true &&
    tool.annotations.destructiveHint !== true &&
    !/(?:^|_)(?:open|show|focus|select)(?:_|$)/i.test(tool.name)
  );
}

/**
 * Why an app's connection failed, with what the connection threw as it
 * crosses (`toWireError`), for main to carry as an error's cause.
 */
function crossingConnectionError({
  cause,
  message,
  reason,
}: McpConnectionError) {
  return {
    ...(cause === undefined ? {} : { cause: toWireError(cause) }),
    message,
    reason,
  };
}

/**
 * Runs `run` on a client of an MCP app for the inspector, with the keys it
 * holds: what it answered, or why it could not, for main to tell the window.
 * An app whose key is gone, or whose server refuses the key or sign-in it
 * still has, is recorded as needing one, so its page asks again instead of
 * reading as connected with nothing working behind it; no chat hears of it
 * until someone writes. `slug` in an answer is the app's own, as its store
 * reads it.
 */
async function withInspectorClient<T>({
  run,
  signal,
  slug: rawSlug,
}: {
  run: Parameters<typeof withAppMcpClient<T>>[0]["run"];
  signal: AbortSignal | undefined;
  slug: string;
}) {
  const loaded = await loadApp(rawSlug);
  if (loaded.isErr()) {
    return { kind: "not-found" as const, message: loaded.error.message };
  }
  const { manifest, manifestHash, slug } = loaded.value;
  if (!isMcpManifest(manifest)) {
    return {
      kind: "not-found" as const,
      message: `${slug} is not an MCP app.`,
    };
  }
  const isStill = watchSignIn(slug);
  const recordNeeded = (
    status: "needs-key" | "needs-sign-in",
    message: string,
  ) =>
    recordConnection(slug, (): ConnectionPatch | undefined =>
      isStill() ? { error: message.slice(0, 300), status } : undefined,
    );
  let keys: Awaited<ReturnType<typeof requireAppKeys>>;
  try {
    keys = await requireAppKeys(slug, manifest);
  } catch (error) {
    if (error instanceof KeyFileError) {
      throw error;
    }
    // A key that is gone from the store, or held for another address than
    // the manifest names now, leaves the app needing a key.
    const message = error instanceof Error ? error.message : String(error);
    await recordNeeded("needs-key", message);
    return { kind: "needs-key" as const, message };
  }
  const result = await withAppMcpClient({
    keys,
    manifest,
    manifestHash,
    run,
    signal,
    slug,
  });
  if (result.isErr()) {
    if (result.error.reason === "unauthorized") {
      await recordNeeded(
        manifest.auth.kind === "oauth" ? "needs-sign-in" : "needs-key",
        result.error.message,
      );
    }
    return {
      error: crossingConnectionError(result.error),
      kind: "failed" as const,
      slug,
    };
  }
  return { kind: "answered" as const, value: result.value };
}

/**
 * `signal`, aborting too once `timeoutMs` passes: a call over a port always
 * has a signal, so a deadline kept only for a call with none never applies.
 */
function untilSignalOrTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/** The apps main lists, adds, sets up, tests and removes, and the MCP tools it calls for them. */
export const apps = {
  /** Each app's account's look that has one, by slug. */
  accountLooks: base
    .input(type<{ apps: AppInfo[] }>())
    .handler(({ input }) => accountLooks(input.apps)),
  addAppToWorkspace: base
    .input(type<{ slug: Parameters<typeof addAppToWorkspace>[0] }>())
    .handler(({ input }) => addAppToWorkspace(input.slug)),
  addServicesToSetUp: base
    .input(type<{ services: string[] }>())
    .handler(({ input }) => addServicesToSetUp(input.services)),
  /** Adds a way the directory lists to an app (`addWay`). */
  addWay: base
    .input(type<{ id: string; slug: string }>())
    .handler(({ input, signal }) => addWay(input.slug, input.id, { signal })),
  /**
   * Lets an app's saved keys go to further addresses (`allowKeyHosts`),
   * answering false where it sends none to `origin`.
   */
  allowKeyHosts: keyBase
    .input(
      type<{
        hosts: string[];
        manifest: AppInfo["manifest"];
        origin: string;
        slug: string;
      }>(),
    )
    .handler(({ input: { manifest, slug, ...allowed } }) =>
      allowKeyHosts(slug, manifest, allowed),
    ),
  /**
   * Fires each time the workspace's apps change, until the call's signal
   * aborts. Subscribed as it is called, so a read made after the call
   * resolves misses no change.
   */
  appListChanges: base.handler(({ signal }) => appListChanges(signal)),
  /**
   * Where the steps of an app's way stand now (`appSteps`), looked at until
   * the call's signal aborts or `timeoutMs` passes.
   */
  appSteps: base
    .input(type<{ slug: string; taken?: number[]; timeoutMs: number }>())
    .handler(({ input, signal }) =>
      appSteps(
        input.slug,
        untilSignalOrTimeout(signal, input.timeoutMs),
        new Set(input.taken),
      ),
    ),
  askMacosForBundledApp: base
    .input(type<{ manifest: Parameters<typeof askMacosForBundledApp>[0] }>())
    .handler(({ input }) => askMacosForBundledApp(input.manifest)),
  /**
   * Starts a sign-in to an app with the workspace's OAuth store and relay
   * addresses, handing back the authorization page's address, or why it
   * could not start. `redirectUrl` is the address main's callback server
   * bound just before the call, which the host's copy of main's state may
   * not have yet.
   */
  beginMcpOAuth: keyBase
    .input(
      type<
        Pick<
          Parameters<typeof beginMcpOAuth>[0],
          "opensIn" | "redirectUrl" | "slug"
        >
      >(),
    )
    .handler(async ({ context, input }) => {
      const { oauth } = context.workspaceConfig.apps;
      if (oauth === undefined) {
        throw new Error("This workspace has no store for app sign-ins.");
      }
      const result = await beginMcpOAuth({
        ...input,
        relayRedirectUrl: oauth.relayRedirectUrl,
        relayTokenUrl: oauth.relayTokenUrl,
        store: oauth.store,
      });
      return result.isOk()
        ? { begun: result.value }
        : { error: crossingConnectionError(result.error) };
    }),
  /**
   * Runs one of an MCP app's tools for the inspector, refused unless the
   * server marks it as a read, checked against a fresh listing on the same
   * connection rather than trusted from the page.
   */
  callMcpTool: keyBase
    .input(
      type<{ args: Record<string, unknown>; slug: string; tool: string }>(),
    )
    .handler(({ input, signal }) =>
      withInspectorClient({
        run: async (client) => {
          const listed = await listMcpTools(client);
          const tool = listed.find((entry) => entry.name === input.tool);
          if (!tool || !isInspectorRead(tool)) {
            throw new Error(
              `${input.tool} is not a read the inspector may run.`,
            );
          }
          const started = Date.now();
          const result = await client.callTool({
            arguments: input.args,
            name: input.tool,
          });
          // Content blocks as the SDK hands them over: unknown past `type`.
          const blocks = (
            Array.isArray(result.content) ? result.content : []
          ) as {
            data?: string;
            mimeType?: string;
            text?: string;
            type: string;
          }[];
          return {
            images: blocks.flatMap((block) =>
              block.type === "image" && block.data && block.mimeType
                ? [`data:${block.mimeType};base64,${block.data}`]
                : [],
            ),
            isError: result.isError === true,
            ms: Date.now() - started,
            text: blocks
              .flatMap((block) =>
                block.type === "text" && block.text ? [block.text] : [],
              )
              .join("\n"),
          };
        },
        signal,
        slug: input.slug,
      }),
    ),
  computersConnectedOn: base
    .input(type<{ apps: Parameters<typeof computersConnectedOn>[0] }>())
    .handler(({ input }) => computersConnectedOn(input.apps)),
  /** Where each app stands on this computer, by slug, as macOS has it for one of the Mac's own (`connectionsAsMacosSays`). */
  connections: base
    .input(type<{ apps: Parameters<typeof connectionsAsMacosSays>[0] }>())
    .handler(async ({ input }) =>
      connectionsAsMacosSays(
        input.apps,
        await getWorkspaceConfig().apps.connections.list(),
      ),
    ),
  dropServiceToSetUp: base
    .input(type<{ service: string }>())
    .handler(({ input }) => dropServiceToSetUp(input.service)),
  /** Forgets the look an app about to be removed shares with no other (`forgetSharedLook`). */
  forgetSharedLook: base
    .input(type<{ slug: Parameters<typeof forgetSharedLook>[0] }>())
    .handler(({ input }) => forgetSharedLook(input.slug)),
  /**
   * The further addresses of each app's service its key goes to, by slug:
   * those one given now would go to as well (`given`), and those the saved
   * one goes to (`saved`), none where no key is saved.
   */
  keyHosts: base
    .input(type<{ apps: Pick<AppInfo, "manifest" | "slug">[] }>())
    .handler(
      async ({ input }) =>
        new Map(
          await Promise.all(
            input.apps.map(async ({ manifest, slug }) => {
              const own = credentialOrigin(manifest);
              const saved =
                manifest.type === "api" &&
                (await sentAppKeys(slug, manifest)).length > 0
                  ? (await keyOrigins(slug, manifest)).filter(
                      (origin) => origin !== own,
                    )
                  : [];
              const given = await otherKeyHosts(slug, manifest);
              return [slug, { given, saved }] as const;
            }),
          ),
        ),
    ),
  /** An MCP app's tools as the inspector reads them, each with whether it may be pressed there. */
  listMcpTools: keyBase
    .input(type<{ slug: string }>())
    .handler(({ input, signal }) =>
      withInspectorClient({
        run: async (client) =>
          (await listMcpTools(client)).map((tool) => ({
            ...tool,
            isRead: isInspectorRead(tool),
          })),
        signal,
        slug: input.slug,
      }),
    ),
  /** Names the account an app is signed in as; a name the app refuses is a bad request. */
  nameAppAccount: base
    .input(
      type<{
        account: string | undefined;
        slug: Parameters<typeof nameAppAccount>[0];
      }>(),
    )
    .handler(async ({ input }) => {
      await nameAppAccount(input.slug, input.account).catch(
        (error: unknown) => {
          throw error instanceof AccountNameRefused
            ? new ORPCError("BAD_REQUEST", { message: error.message })
            : error;
        },
      );
    }),
  recordSiteSeen: base
    .input(
      type<{
        seen: Parameters<typeof recordSiteSeen>[1];
        slug: string;
      }>(),
    )
    .handler(({ input }) => recordSiteSeen(input.slug, input.seen)),
  removeApp: base
    .input(type<{ slug: Parameters<typeof removeApp>[0] }>())
    .handler(({ input }) => removeApp(input.slug)),
  removeLocalServer: base
    .input(type<{ slug: string }>())
    .handler(({ input }) => removeLocalServer(input.slug)),
  /** Gives an app another name; a name the app refuses is a bad request. */
  renameApp: base
    .input(type<{ name: string; slug: Parameters<typeof renameApp>[0] }>())
    .handler(async ({ input }) => {
      await renameApp(input.slug, input.name).catch((error: unknown) => {
        throw error instanceof AppRenameRefused
          ? new ORPCError("BAD_REQUEST", { message: error.message })
          : error;
      });
    }),
  /** The app's red/green test, until the call's signal aborts or `timeoutMs` passes. */
  runAppTest: base
    .input(
      type<
        Pick<Parameters<typeof runAppTest>[0], "slug" | "trying"> & {
          timeoutMs: number;
        }
      >(),
    )
    .handler(({ input: { timeoutMs, ...test }, signal }) =>
      runAppTest({ ...test, signal: untilSignalOrTimeout(signal, timeoutMs) }),
    ),
  /** Keeps the keys a person gave an app, for `origin` and the further `hosts` they were shown. */
  saveKeys: keyBase
    .input(
      type<{
        hosts: string[];
        keys: GivenKey[];
        origin: string;
        slug: string;
      }>(),
    )
    .handler(async ({ context, input: { hosts, keys, origin, slug } }) => {
      const savedAt = Date.now();
      await context.workspaceConfig.apps.saveCredentials(slug, () =>
        keys.map((key) => ({
          ...key,
          ...(hosts.length > 0 && { hosts }),
          origin,
          savedAt,
        })),
      );
      noteSignInReplaced(slug);
    }),
  searchAppCatalogByMeaning: base
    .input(
      type<
        { query: string } & Omit<
          Parameters<typeof searchAppCatalogByMeaning>[1],
          "configs" | "signal"
        >
      >(),
    )
    .handler(({ context, input: { query, ...asked }, signal }) =>
      searchAppCatalogByMeaning(query, {
        ...asked,
        configs: context.workspaceConfig.getAIProviderConfigs(),
        signal,
      }),
    ),
  /** Changes how the account an app is signed in to looks; a look refused is a bad request. */
  setAccountLook: base
    .input(
      type<{
        change: Parameters<typeof setAccountLook>[1];
        slug: Parameters<typeof setAccountLook>[0];
      }>(),
    )
    .handler(async ({ input }) => {
      await setAccountLook(input.slug, input.change).catch((error: unknown) => {
        throw error instanceof AccountLookRefused
          ? new ORPCError("BAD_REQUEST", { message: error.message })
          : error;
      });
    }),
  setUpAgainIfUnreachable: base
    .input(type<{ slug: Parameters<typeof setUpAgainIfUnreachable>[0] }>())
    .handler(({ input, signal }) =>
      setUpAgainIfUnreachable(input.slug, signal),
    ),
  setUpFromDirectory: base
    .input(
      type<
        Pick<
          Parameters<typeof setUpFromDirectory>[0],
          "address" | "slug" | "way"
        >
      >(),
    )
    .handler(({ input, signal }) => setUpFromDirectory({ ...input, signal })),
  setUpSite: base
    .input(type<Parameters<typeof setUpSite>[0]>())
    .handler(({ input }) => setUpSite(input)),
  /** Each app's keys as a window may show them (`shownAppKeys`), by slug. */
  shownKeys: keyBase
    .input(type<{ apps: Pick<AppInfo, "manifest" | "slug">[] }>())
    .handler(
      async ({ input }) =>
        new Map(
          await Promise.all(
            input.apps.map(
              async ({ manifest, slug }) =>
                [slug, await shownAppKeys(slug, manifest)] as const,
            ),
          ),
        ),
    ),
  signInsOn: base
    .input(type<{ device: Parameters<typeof signInsOn>[0] }>())
    .handler(({ input }) => signInsOn(input.device)),
  stepUndoneAfterFailedCall: base
    .input(
      type<{
        reason?: Parameters<typeof stepUndoneAfterFailedCall>[2];
        slug: string;
      }>(),
    )
    .handler(({ input, signal }) =>
      stepUndoneAfterFailedCall(input.slug, signal, input.reason),
    ),
  switchWayIn: base
    .input(
      type<{
        slug: Parameters<typeof switchWayIn>[0];
        to: Parameters<typeof switchWayIn>[1];
      }>(),
    )
    .handler(({ input }) => switchWayIn(input.slug, input.to)),
};
