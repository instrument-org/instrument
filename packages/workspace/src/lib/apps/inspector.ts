import { type WorkspaceAppsConfig } from "../../types";
import { type ConnectionPatch, recordConnection } from "./connection";
import { requireAppKeys } from "./credential-origin";
import { KeyFileError } from "../model-access/key-store";
import { isMcpManifest } from "./manifest";
import { listMcpTools } from "./mcp/client";
import { withAppMcpClient } from "./mcp/run";
import { watchSignIn } from "./sign-in-watch";
import { loadApp } from "./store";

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
 * Runs `run` on a client of an MCP app for the inspector, with the keys it
 * holds: what it answered, or why it could not, for the window to be told.
 * An app whose key is gone, or whose server refuses the key or sign-in it
 * still has, is recorded as needing one, so its page asks again instead of
 * reading as connected with nothing working behind it; no chat hears of it
 * until someone writes. `slug` in an answer is the app's own, as its store
 * reads it.
 */
async function withInspectorClient<T>({
  apps,
  run,
  signal,
  slug: rawSlug,
}: {
  apps: WorkspaceAppsConfig;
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
    recordConnection(apps, slug, (): ConnectionPatch | undefined =>
      isStill() ? { error: message.slice(0, 300), status } : undefined,
    );
  let keys: Awaited<ReturnType<typeof requireAppKeys>>;
  try {
    keys = await requireAppKeys(apps, slug, manifest);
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
    apps,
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
      error: result.error,
      kind: "failed" as const,
      slug,
    };
  }
  return { kind: "answered" as const, value: result.value };
}

/** An MCP app's tools as the inspector reads them, each with whether it may be pressed there. */
export function inspectorTools(
  apps: WorkspaceAppsConfig,
  slug: string,
  signal: AbortSignal | undefined,
) {
  return withInspectorClient({
    apps,
    run: async (client) =>
      (await listMcpTools(client)).map((tool) => ({
        ...tool,
        isRead: isInspectorRead(tool),
      })),
    signal,
    slug,
  });
}

/**
 * Runs one of an MCP app's tools for the inspector, refused unless the
 * server marks it as a read, checked against a fresh listing on the same
 * connection rather than trusted from the page.
 */
export function runInspectorRead({
  apps,
  args,
  signal,
  slug,
  tool: name,
}: {
  apps: WorkspaceAppsConfig;
  args: Record<string, unknown>;
  signal: AbortSignal | undefined;
  slug: string;
  tool: string;
}) {
  return withInspectorClient({
    apps,
    run: async (client) => {
      const listed = await listMcpTools(client);
      const tool = listed.find((entry) => entry.name === name);
      if (!tool || !isInspectorRead(tool)) {
        throw new Error(`${name} is not a read the inspector may run.`);
      }
      const started = Date.now();
      const result = await client.callTool({
        arguments: args,
        name,
      });
      // Content blocks as the SDK hands them over: unknown past `type`.
      const blocks = (Array.isArray(result.content) ? result.content : []) as {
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
    slug,
  });
}
