import { type WorkspaceAppsConfig } from "../../../types";
import { createHash } from "node:crypto";

import { TOOL_NAMES } from "../../../tools/name";
import { type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { type Client } from "@modelcontextprotocol/sdk/client/index.js";
import { err, type Result } from "neverthrow";

import { type PacedCall } from "../app-pace";
import { type PlacedKey } from "../keys";
import { type LocalMcpAppManifest, type McpAppManifest } from "../manifest";
import {
  type McpConnectionConfig,
  type McpConnectionError,
  withLocalMcpClient,
  withMcpClient,
} from "./client";
import { localLaunchConfig, mcpConnectionConfig } from "./connection-config";
import { prepareLocalServer } from "./local-server";
import { mcpAuthProviderForCommand } from "./tool-auth";

/**
 * Reach an app's MCP server, wherever it runs, and run one operation against
 * it. A hosted server is a request; a local one is a process this starts and
 * ends, which the user has to have allowed first.
 *
 * That approval is pinned to the manifest that was approved, the same way a
 * connection is: a package or arguments edited afterwards are not what the
 * user agreed to run, so they are asked again rather than silently obeyed.
 */
export async function withAppMcpClient<T>({
  apps,
  keys,
  manifest,
  manifestHash,
  paced,
  run,
  signal,
  slug,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections" | "oauth">;
  keys: PlacedKey[];
  manifest: LocalMcpAppManifest | McpAppManifest;
  manifestHash: string;
  /**
   * The agent's call this is for: its requests to a hosted server go at the
   * app's pace, on a connection kept for its session's next call.
   */
  paced?: PacedCall;
  run: (client: Client) => Promise<T>;
  signal?: AbortSignal;
  slug: string;
}): Promise<Result<T, McpConnectionError>> {
  if (manifest.type === "mcp") {
    const authProvider = mcpAuthProviderForCommand(apps, slug, manifest);
    const config = mcpConnectionConfig(manifest, keys);
    return withMcpClient({
      authProvider,
      config,
      keepAs:
        paced &&
        (await connectionName({ authProvider, config, manifestHash, paced })),
      paced,
      run,
      signal,
    });
  }

  const connection = await apps.connections.get(slug);
  if (connection?.approvedManifestHash !== manifestHash) {
    return err({
      message:
        manifest.runtime === "bundled"
          ? `Connecting ${slug} needs the user's go-ahead. Ask with ${TOOL_NAMES.connectApp}; they connect it on the card.`
          : manifest.runtime === "app"
            ? `Running the server inside ${slug}'s app needs the user's go-ahead. Ask with ${TOOL_NAMES.connectApp}; they see what would run and allow it.`
            : manifest.runtime === "bundle"
              ? `Installing and running ${slug}'s own server needs the user's go-ahead. Ask with ${TOOL_NAMES.connectApp}; they see where it comes from and allow it.`
              : `Running ${manifest.package} on this machine needs the user's go-ahead. Ask with ${TOOL_NAMES.connectApp}; they see what would run and allow it.`,
      reason: "unapproved",
    });
  }

  const prepared = await prepareLocalServer({ manifest, signal, slug });
  if (prepared.isErr()) {
    return err({ message: prepared.error, reason: "connect" });
  }
  return withLocalMcpClient({
    launch: localLaunchConfig(prepared.value, keys),
    run,
  });
}

/**
 * What a kept connection goes by: a server ties what it remembers to one, so
 * it is never shared between two agent sessions, or between two accounts or
 * keys of one app. Undefined, for a connection that is not kept, where the
 * sign-in cannot be read.
 */
async function connectionName({
  authProvider,
  config,
  manifestHash,
  paced,
}: {
  authProvider: OAuthClientProvider | undefined;
  config: McpConnectionConfig;
  manifestHash: string;
  paced: PacedCall;
}): Promise<string | undefined> {
  let token: string | undefined;
  try {
    token = (await authProvider?.tokens())?.access_token;
  } catch {
    return undefined;
  }
  const signedInAs = createHash("sha256")
    .update(JSON.stringify([config, token]))
    .digest("hex");
  return [paced.slug, manifestHash, paced.sessionId, signedInAs].join("\n");
}
