import { logger } from "@/electron-main/lib/electron-logger";
import { workspaceKeysDir } from "@/electron-main/lib/get-workspace-folder";
import {
  KEY_FILE_EXTENSION,
  KEY_STORE_NAMES,
  keyFileDeserializer,
  keyFileName,
  keyFileWriter,
  readSealed,
} from "@/electron-main/lib/key-file";
import { buildDefaultPlatformApiBaseUrl } from "@/electron-main/platform-api/base-url";
import { publisher } from "@/electron-main/rpc/publisher";
import {
  legacyPlatformApiOriginOf,
  platformApiOriginFromLegacy,
  platformApiOriginOf,
} from "@/shared/platform-api-server";
import { defineStore } from "@/electron-main/stores/store";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const SessionStateSchema = z.object({
  /**
   * The one sign-in an earlier build kept, made against the server that build
   * talked to. Moved under that server's origin in `apiBearerTokens` as the
   * file is read.
   */
  apiBearerToken: z.string().nullish(),
  /**
   * The bearer token of the sign-in to each platform API server, by the
   * server's origin, so pointing the app at another server keeps every
   * server's sign-in.
   */
  apiBearerTokens: z.record(z.string(), z.string()).optional(),
  /**
   * The last sign-in kept or forgotten, and when, in ms, saved with it so
   * the default model moves for one made as the app quits
   * (`startMovingDefaultModel`).
   */
  signInChange: z
    .object({ at: z.number(), to: z.enum(["signed-in", "signed-out"]) })
    .optional()
    .catch(undefined),
});

type SessionState = z.output<typeof SessionStateSchema>;

/**
 * `state` with an earlier build's one bearer token moved under the origin of
 * the server this build was made against, which is the one it signed in to,
 * and each token kept under a server's origin on the earlier domain copied
 * to its origin now, which is the same server. A token already kept for an
 * origin wins. The earlier domain's copy stays, for a build from before the
 * move that runs on this workspace again.
 */
function withTokensByOrigin(
  state: SessionState,
  defaultOrigin: string,
): SessionState {
  const { apiBearerToken, ...rest } = state;
  const tokens = {
    ...(apiBearerToken ? { [defaultOrigin]: apiBearerToken } : {}),
    ...rest.apiBearerTokens,
  };
  for (const [origin, token] of Object.entries(tokens)) {
    const current = platformApiOriginFromLegacy(origin);
    if (current !== undefined && tokens[current] === undefined) {
      tokens[current] = token;
    }
  }
  return Object.keys(tokens).length === 0
    ? rest
    : { ...rest, apiBearerTokens: tokens };
}

/** Whether `state` has a token on the earlier domain not yet copied over. */
function hasUncopiedLegacyToken(state: SessionState): boolean {
  const tokens = state.apiBearerTokens ?? {};
  return Object.keys(tokens).some((origin) => {
    const current = platformApiOriginFromLegacy(origin);
    return current !== undefined && tokens[current] === undefined;
  });
}

function buildDefaultOrigin(): string {
  return platformApiOriginOf(buildDefaultPlatformApiBaseUrl());
}

// Set while reading a file that carries keys the schema does not know, an
// earlier build's one token, or a token on the earlier domain to copy, so the
// store is rewritten once in today's shape.
let REWRITE_ON_OPEN = false;

/**
 * The known keys of a stored session. Anything else is dropped: a key no
 * build reads (an old provider token, say) would otherwise be re-encrypted
 * and kept on every write.
 */
function parseSessionState(raw: unknown): SessionState {
  const parsed = SessionStateSchema.parse(raw);
  if (
    typeof raw === "object" &&
    raw !== null &&
    Object.keys(raw).some((key) => !(key in SessionStateSchema.shape))
  ) {
    REWRITE_ON_OPEN = true;
  }
  if (parsed.apiBearerToken != null || hasUncopiedLegacyToken(parsed)) {
    REWRITE_ON_OPEN = true;
  }
  return withTokensByOrigin(parsed, buildDefaultOrigin());
}

/**
 * The bearer tokens, by server origin, that the session store in another
 * workspace's keys folder holds, read without opening it as a store. Empty
 * when it has no such folder (`keysDirOf`), the folder holds none, or the
 * file cannot be read.
 */
export async function readBearerTokensIn(
  keysDir: string | undefined,
): Promise<Record<string, string>> {
  if (keysDir === undefined) {
    return {};
  }
  let value: string;
  try {
    value = await fs.promises.readFile(
      path.join(keysDir, keyFileName(KEY_STORE_NAMES.session)),
      "utf8",
    );
  } catch {
    return {};
  }
  const parsed = SessionStateSchema.safeParse(await decodeSessionFile(value));
  if (!parsed.success) {
    return {};
  }
  return (
    withTokensByOrigin(parsed.data, buildDefaultOrigin()).apiBearerTokens ?? {}
  );
}

/** A session file's JSON: plaintext in dev, safeStorage ciphertext otherwise. */
async function decodeSessionFile(value: string): Promise<unknown> {
  try {
    return JSON.parse(await readSealed(value));
  } catch (error) {
    logger.error(error);
    return undefined;
  }
}

export const getSessionStore = defineStore<SessionState>(
  () => ({
    cwd: workspaceKeysDir(),
    deserialize: keyFileDeserializer({
      fallback: () => ({}),
      log: logger,
      lost: "the Instrument sign-ins",
      name: "the session store",
      parse: parseSessionState,
    }),
    fileExtension: KEY_FILE_EXTENSION,
    name: KEY_STORE_NAMES.session,
    ...keyFileWriter({
      dir: workspaceKeysDir,
      log: logger,
      name: KEY_STORE_NAMES.session,
    }),
  }),
  (store) => {
    // Reading the store parses it; writing back what was read leaves the file
    // holding only the known keys, with every token under its origin.
    const current = store.store;
    if (REWRITE_ON_OPEN) {
      store.store = current;
      REWRITE_ON_OPEN = false;
    }

    store.onDidChange("apiBearerTokens", () => {
      publisher.publish("session.apiBearerToken.updated", null);
    });
  },
);

/** The bearer token of the sign-in to the server at `origin`, if there is one. */
export function getSessionToken(origin: string): string | undefined {
  return getSessionStore().get("apiBearerTokens")?.[origin];
}

/**
 * The last sign-in kept or forgotten, in this launch or an earlier one. A
 * token that isn't in the file, or can't be read from it, is no sign-out.
 */
export function lastSignInChange() {
  return getSessionStore().get("signInChange");
}

/** Keep `token` as the sign-in to the server at `origin`. */
export function setSessionToken(origin: string, token: string) {
  const store = getSessionStore();
  store.set({
    apiBearerTokens: { ...store.get("apiBearerTokens"), [origin]: token },
    signInChange: { at: Date.now(), to: "signed-in" },
  });
}

/**
 * Forget the sign-in to the server at `origin`, and its copy under the
 * server's origin on the earlier domain, which the next read would otherwise
 * copy back. Every other server's is kept.
 */
export function forgetSessionToken(origin: string) {
  const store = getSessionStore();
  const legacy = legacyPlatformApiOriginOf(origin);
  const others = Object.fromEntries(
    Object.entries(store.get("apiBearerTokens") ?? {}).filter(
      ([kept]) => kept !== origin && kept !== legacy,
    ),
  );
  store.set({
    apiBearerTokens: others,
    signInChange: { at: Date.now(), to: "signed-out" },
  });
}
