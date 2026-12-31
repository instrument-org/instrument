import {
  AI_GATEWAY_API_PATH,
  OUR_PROVIDER_CONFIG,
} from "@instrument-org/shared";
import { type Context, Hono } from "hono";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { proxy } from "hono/proxy";

import {
  CLIENT_SESSION_ID_HEADER,
  CLIENT_TURN_SESSION_ID_HEADER,
  PROVIDERS_PATH,
} from "../constants";
import { isWorkersAiProviderConfig } from "../lib/fetch-models/parse-workers-ai-base-url";
import { isOpenCodeProviderConfig } from "../lib/opencode";
import { askedModel } from "../lib/asked-model";
import { sendAtPlatformPace, sendAtProviderPace } from "../lib/connection-pace";
import { leaveWhenBodyEnds } from "../lib/leave-when-body-ends";
import {
  bodyOfText,
  type HeldBody,
  holdBody,
  streamedBody,
} from "../lib/held-body";
import {
  droppingStaleThinking,
  isStaleThinkingRefusal,
} from "../lib/providers/anthropic-stale-thinking";
import { apiURL } from "../lib/providers/api-url";
import { baseURLWithDefault } from "../lib/providers/base-url-with-default";
import { withoutEncryptedReasoning } from "../lib/providers/encrypted-reasoning";
import {
  guardResponsesStream,
  type StreamEndedEarly,
} from "../lib/providers/responses-stream-guard";
import {
  readPlatformRefusal,
  REFUSAL_STATUSES,
} from "../lib/read-platform-refusal";
import {
  collapseResponsesStream,
  rewriteChatGPTAccountResponsesBody,
  withoutRetryOnSpentLimit,
} from "../lib/providers/chatgpt-account-request";
import { setProviderAuthHeaders } from "../lib/providers/set-auth-headers";
import { setAttributionHeaders } from "../lib/set-attribution-headers";
import { setClientHeaders } from "../lib/set-client-headers";
import { type AIGatewayProviderConfig } from "../schemas/provider-config";
import { SlashPrefixedPathSchema } from "../schemas/slash-prefixed-path";
import { type AIGatewayEnv } from "../types";

export const providerApp = new Hono<AIGatewayEnv>();

const zstdCompress = promisify(zlib.zstdCompress);
const zstdDecompress = promisify(zlib.zstdDecompress);

providerApp.all("/:providerConfigId/*", async (context) => {
  const { providerConfigId } = context.req.param();
  await context.var.refreshExpiredCredentials?.(providerConfigId);
  const configs = context.var.getAIProviderConfigs();
  if (configs.length === 0) {
    return context.json({ error: "No AI providers have been configured" }, 500);
  }
  const config = configs.find((c) => c.id === providerConfigId);

  if (!config) {
    return context.json(
      { error: `No provider config found for ${providerConfigId}` },
      500,
    );
  }

  const url = new URL(context.req.raw.url);
  const path = url.pathname.replace(
    [AI_GATEWAY_API_PATH, PROVIDERS_PATH, `/${providerConfigId}`].join(""),
    "",
  );

  const pathResult = SlashPrefixedPathSchema.safeParse(path);
  if (!pathResult.success) {
    return context.json({ error: "Invalid path" }, 400);
  }

  const targetUrl = new URL(apiURL({ config, path: pathResult.data }));
  targetUrl.search = url.search;

  const headers = new Headers(context.req.raw.headers);
  // Held aside and re-set below for our own provider, the same gate the client
  // metadata goes through.
  const sessionId = headers.get(CLIENT_SESSION_ID_HEADER);
  headers.delete(CLIENT_SESSION_ID_HEADER);
  const turnSessionId = headers.get(CLIENT_TURN_SESSION_ID_HEADER);
  headers.delete(CLIENT_TURN_SESSION_ID_HEADER);
  setAttributionHeaders(headers, config.type);
  setProviderAuthHeaders(headers, config);
  if (config.type === OUR_PROVIDER_CONFIG.type) {
    setClientHeaders(headers, context.var.clientInfo, sessionId);
  }
  // Workers AI keeps a prefix cache per model instance and routes one
  // affinity id to one instance, so a session's steps reuse its prefix.
  if (sessionId && isWorkersAiProviderConfig(config)) {
    headers.set("x-session-affinity", sessionId);
  }
  // OpenCode keeps a session on one upstream provider by this header, which
  // is what keeps that provider's prompt cache warm across its steps.
  if (sessionId && isOpenCodeProviderConfig(config)) {
    headers.set("x-opencode-session", sessionId);
  }

  // How the request waits its turn at the connection's pace. A task's turn
  // names its chat's session beside its own, so the two are the same only for
  // the chat's own reply. A decision is asked while someone waits on it.
  const waiting = {
    ahead: turnSessionId !== null && turnSessionId === sessionId,
    key: sessionId ?? "",
    signal: context.req.raw.signal,
    urgent: pathResult.data.endsWith("/decision"),
  };
  const isSpent = context.var.isSpent ?? (() => false);

  const reportEndedEarly = (report: StreamEndedEarly) => {
    const data = { path: pathResult.data, provider: config.type, ...report };
    console.warn(
      "[ai-gateway] Responses stream ended without a terminal event",
      JSON.stringify(data),
    );
    context.var.captureException(
      new Error("Responses stream ended without a terminal event"),
      { data, providerId: config.type },
    );
  };

  if (
    config.type === "chatgpt-account" &&
    context.req.raw.method === "POST" &&
    pathResult.data === "/responses"
  ) {
    const { body, compressed, streamed } = await chatGPTAccountBody(
      context.req.raw,
      sessionId,
    );
    if (compressed) {
      headers.set("content-encoding", "zstd");
    }
    // The plan keeps a session's steps on one cache only by this header; it
    // ignores `prompt_cache_key`.
    if (sessionId) {
      headers.set("session-id", sessionId);
    }
    const sends = await responsesSends(targetUrl, {
      body,
      compressed,
      config,
      context,
      headers,
      sessionId: turnSessionId ?? sessionId,
    });
    // Held as one, whatever the model: a plan's limits are the account's.
    const answered = await sendAtProviderPace({
      ...waiting,
      configId: config.id,
      isSpent,
      send: async () =>
        withoutRetryOnSpentLimit(
          await guardResponsesStream({
            ...sends,
            onEndedEarly: reportEndedEarly,
            signal: context.req.raw.signal,
          }),
        ),
    });
    return streamed ? answered : collapseResponsesStream(answered);
  }

  const isOurs = config.type === OUR_PROVIDER_CONFIG.type;
  const { body, model } = isOurs
    ? { body: context.req.raw.body, model: undefined }
    : await askedModel({
        body: context.req.raw.body,
        headers,
        path: pathResult.data,
      });
  const send = await requestSends(targetUrl, {
    body,
    config,
    context,
    headers,
    path: pathResult.data,
    reportEndedEarly,
    sessionId: turnSessionId ?? sessionId,
  });
  if (!isOurs) {
    return sendAtProviderPace({
      ...waiting,
      configId: config.id,
      isSpent,
      // A provider limits each model by itself, an xAI account's included. A
      // request that names no model is held only with its own kind.
      limitedPart: model ?? pathResult.data.split("/")[1],
      send,
    });
  }

  const joinHostedLine = context.var.joinHostedLine;
  let sent: Awaited<ReturnType<typeof sendAtPlatformPace>>;
  try {
    sent = await sendAtPlatformPace({
      ...waiting,
      joinLine:
        joinHostedLine && turnSessionId
          ? () => joinHostedLine(turnSessionId)
          : undefined,
      send,
    });
  } catch (error) {
    if (context.req.raw.signal.aborted) {
      // The client gave up, so nobody reads this.
      return new Response(null, { status: 499 });
    }
    throw error;
  }
  const { leave, response } = sent;
  if (REFUSAL_STATUSES.has(response.status)) {
    const report = context.var.reportPlatformRefusal;
    void readPlatformRefusal(response.clone(), pathResult.data).then(
      (refusal) => {
        if (refusal) {
          report?.(refusal);
        }
      },
      () => undefined,
    );
  }
  return leaveWhenBodyEnds(response, leave, context.req.raw.signal);
});

/**
 * What sends the request upstream, the whole of it each time it is called.
 * A provider that may refuse a request it is then sent again gets a body held
 * for that; for any other the body streams through, and `send` runs once.
 */
async function requestSends(
  url: URL,
  {
    body,
    config,
    context,
    headers,
    path,
    reportEndedEarly,
    sessionId,
  }: {
    body: null | ReadableStream<Uint8Array>;
    config: AIGatewayProviderConfig.Type;
    context: Context<AIGatewayEnv>;
    headers: Headers;
    path: string;
    reportEndedEarly: (report: StreamEndedEarly) => void;
    sessionId: null | string;
  },
): Promise<() => Promise<Response>> {
  const { method, signal } = context.req.raw;
  // A Responses request is JSON.
  if (method === "POST" && path.endsWith("/responses")) {
    const sends = await responsesSends(url, {
      body: await holdBody(body),
      compressed: false,
      config,
      context,
      headers,
      sessionId,
    });
    return () =>
      guardResponsesStream({
        ...sends,
        onEndedEarly: reportEndedEarly,
        signal,
      });
  }
  if (
    config.type === "anthropic" &&
    method === "POST" &&
    path.endsWith("/messages")
  ) {
    const held = await holdBody(body);
    return () =>
      sendDroppingStaleThinking(url, {
        body: held,
        headers,
        sessionId,
        signal,
      });
  }
  if (config.type === "openai-compatible" && body) {
    const asTyped = new URL(`${baseURLWithDefault(config)}${path}`);
    asTyped.search = url.search;
    if (asTyped.href !== url.href) {
      const held = await holdBody(body);
      return () =>
        sendFallingBackToAddressAsTyped(url, {
          asTyped,
          body: held,
          headers,
          method,
          signal,
        });
    }
  }
  if (config.type === OUR_PROVIDER_CONFIG.type && body) {
    return sendHeldBody(url, {
      body: await holdBody(body),
      headers,
      method,
      signal,
    });
  }
  return () =>
    proxy(url.toString(), {
      body,
      // `fetch` takes a stream body only with this.
      ...(body && { duplex: "half" }),
      headers,
      method,
      signal,
    });
}

/**
 * Sends a request under the server's /v1, where its models are listed, and
 * once more to the address as typed when /v1 has no such route: Perplexity
 * lists its models at /v1/models and answers chats only at /chat/completions.
 * A 404 can also be about the model, so when both addresses answer with one,
 * the first is passed on.
 */
async function sendFallingBackToAddressAsTyped(
  url: URL,
  {
    asTyped,
    ...request
  }: { asTyped: URL } & Parameters<typeof sendHeldBody>[1],
): Promise<Response> {
  const response = await sendHeldBody(url, request)();
  if (response.status !== 404) {
    return response;
  }
  const second = await sendHeldBody(asTyped, request)();
  if (second.status === 404) {
    await second.body?.cancel();
    return response;
  }
  await response.body?.cancel();
  return second;
}

/**
 * The request a ChatGPT account is sent, encoded once and compressed with
 * zstd: the plan's route refuses an uncompressed body past about 1 MiB with a
 * 503, as Codex and OpenCode found, and decodes zstd. Plain JSON goes when
 * compressing fails. Read and rewritten in a function of its own so the
 * parsed request is let go before it is sent, rather than kept by the route
 * until the reply ends.
 */
async function chatGPTAccountBody(
  request: Request,
  sessionId: null | string,
): Promise<{ body: HeldBody; compressed: boolean; streamed: boolean }> {
  // A Responses request is a JSON object; the rewrite reads only its fields.
  const parsed = (await request.json()) as Record<string, unknown>;
  const { body, streamed } = rewriteChatGPTAccountResponsesBody(parsed, {
    sessionId,
  });
  const text = JSON.stringify(body);
  try {
    return { body: await compressedBody(text), compressed: true, streamed };
  } catch {
    return { body: bodyOfText(text), compressed: false, streamed };
  }
}

async function compressedBody(text: string): Promise<HeldBody> {
  const bytes = await zstdCompress(text);
  return { chunks: [bytes], length: bytes.byteLength };
}

/**
 * The encrypted reasoning each session has had refused since this process
 * started, by digest.
 */
const unreadableReasoning = new Map<string, ReadonlySet<string>>();

/**
 * The send of a Responses request, and what takes the encrypted reasoning out
 * of it for a provider that refused it (`namesUnreadableReasoning`). Without
 * that, a chat whose account or key was replaced would be refused on every
 * turn from then on.
 *
 * The refused items stay in the chat, so a session's later requests leave
 * them out from the start. Only those: the provider can read what the model
 * reasons after a refusal, and a turn loses its plan without it. All of a
 * refused request's reasoning counts as refused, since the refusal names one
 * item at most. A session never refused has its body sent on unread.
 */
async function responsesSends(
  url: URL,
  {
    body,
    compressed,
    config,
    context,
    headers,
    sessionId,
  }: {
    body: HeldBody;
    compressed: boolean;
    config: AIGatewayProviderConfig.Type;
    context: Context<AIGatewayEnv>;
    headers: Headers;
    sessionId: null | string;
  },
): Promise<{
  dropEncryptedReasoning: () => Promise<boolean>;
  send: () => Promise<Response>;
}> {
  let held = body;
  const drop = async (unreadable?: ReadonlySet<string>) => {
    const bytes = Buffer.concat(held.chunks);
    const without = withoutEncryptedReasoning(
      (compressed ? await zstdDecompress(bytes) : bytes).toString("utf8"),
      unreadable,
    );
    if (!without) {
      return [];
    }
    held = compressed
      ? await compressedBody(without.text)
      : bodyOfText(without.text);
    return without.dropped;
  };
  const refused = sessionId && unreadableReasoning.get(sessionId);
  if (refused) {
    await drop(refused);
  }
  return {
    dropEncryptedReasoning: async () => {
      const dropped = await drop();
      if (dropped.length === 0) {
        return false;
      }
      if (sessionId) {
        unreadableReasoning.set(
          sessionId,
          new Set([...(unreadableReasoning.get(sessionId) ?? []), ...dropped]),
        );
      }
      console.warn(
        "[ai-gateway] The provider refused reasoning it could not read; sending again without it",
      );
      return true;
    },
    send: sendingAgainOnRefusedKey(
      () =>
        sendHeldBody(url, {
          body: held,
          headers,
          signal: context.req.raw.signal,
        })(),
      { config, context, headers },
    ),
  };
}

/**
 * Sends a held body upstream as often as the stream guard asks. Only the
 * returned send holds the body, so it is let go once the guard is done with
 * it, whatever of the route the reply's stream keeps. A redirect is refused
 * rather than followed: `fetch` follows one only by keeping its own reference
 * to every chunk until the reply ends, and a streamed body cannot be sent to
 * a redirect's target anyway.
 */
function sendHeldBody(
  url: URL,
  {
    body,
    headers,
    method = "POST",
    signal,
  }: {
    body: HeldBody;
    headers: Headers;
    method?: string;
    signal: AbortSignal;
  },
): () => Promise<Response> {
  headers.set("content-length", String(body.length));
  return () =>
    proxy(url.toString(), {
      ...streamedBody(body),
      headers,
      method,
      redirect: "error",
      signal,
    });
}

/**
 * A send that, once the provider refuses the config's key with a 401, has the
 * host replace it (`replaceRefusedCredential`) and sends once more with the
 * replacement. An account's token can be refused before it expires: xAI
 * stops honoring the old one the moment it rotates, and a sign-in on another
 * computer can end a ChatGPT session. Without this the turn fails on a token
 * the app could have replaced. Codex recovers the same way
 * (`unauthorized_recovery`).
 */
function sendingAgainOnRefusedKey(
  send: () => Promise<Response>,
  {
    config,
    context,
    headers,
  }: {
    config: AIGatewayProviderConfig.Type;
    context: Context<AIGatewayEnv>;
    headers: Headers;
  },
): () => Promise<Response> {
  let replaced = false;
  return async () => {
    const response = await send();
    const replace = context.var.replaceRefusedCredential;
    if (response.status !== 401 || replaced || !replace) {
      return response;
    }
    replaced = true;
    if (!(await replace(config.id, config.apiKey))) {
      return response;
    }
    const next = context.var
      .getAIProviderConfigs()
      .find((candidate) => candidate.id === config.id);
    if (!next || next.apiKey === config.apiKey) {
      return response;
    }
    await response.body?.cancel();
    setProviderAuthHeaders(headers, next);
    return send();
  };
}

/** Sessions Anthropic has refused over thinking it could not verify, since this process started. */
const staleThinkingSessions = new Set<string>();

/**
 * Sends an Anthropic request, and once more with Anthropic told to drop the
 * thinking it cannot verify when it refuses the request over that thinking
 * (`isStaleThinkingRefusal`). Without the second send, a chat whose history
 * changed under its thinking would be refused on every turn from then on.
 *
 * A session refused once has the drop asked for on its later requests, since
 * the same blocks fail on each of them and every refusal costs a trip. It is
 * not asked for before a refusal: some models accept thinking they cannot
 * verify, and dropping it makes them think it through again.
 */
async function sendDroppingStaleThinking(
  url: URL,
  {
    body,
    headers,
    sessionId,
    signal,
  }: {
    body: HeldBody;
    headers: Headers;
    sessionId: null | string;
    signal: AbortSignal;
  },
): Promise<Response> {
  if (sessionId && staleThinkingSessions.has(sessionId)) {
    const dropping = droppingStaleThinking(body, headers);
    if (dropping) {
      return sendHeldBody(url, { ...dropping, signal })();
    }
  }
  const response = await sendHeldBody(url, {
    body,
    headers: new Headers(headers),
    signal,
  })();
  if (!(await isStaleThinkingRefusal(response))) {
    return response;
  }
  const retried = droppingStaleThinking(body, headers);
  if (!retried) {
    return response;
  }
  if (sessionId) {
    staleThinkingSessions.add(sessionId);
  }
  console.warn(
    "[ai-gateway] Anthropic refused thinking it could not verify; sending again with it dropped",
  );
  await response.body?.cancel();
  return sendHeldBody(url, { ...retried, signal })();
}
