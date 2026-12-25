import {
  CLIENT_SESSION_ID_HEADER,
  type PlatformRefusal,
  platformRefusalCode,
} from "@instrument-org/ai-gateway/electron";
import { PlanRefusalBodySchema } from "@instrument-org/shared";
import { z } from "zod";

import {
  type PlatformSearchRefusal,
  type PlatformSearchRequest,
  unavailableWebSearchClient,
  WEB_SEARCH_CANCELED,
  type WebSearchClient,
  WebSearchResponseSchema,
} from "../schemas/web-search";
import { type HostedLeases } from "../types";

const ErrorResponseSchema = z.object({
  error: z.string(),
});

/**
 * Web search through the platform's own `/search`, made here: `request`
 * answers what the search is sent with each time one is made, or nothing
 * while no one is signed in to Instrument, so the account's token is held
 * only for the one request. Each search waits for a slot in the chat's own
 * queue of the hosted limiter, so a script's burst of searches is paced
 * instead of refused, and a refusal for the account's plan goes to
 * `noteRefusal`, so the plan's status is read again and the next search is
 * routed by it. With no `request`, search is unavailable.
 */
export function platformWebSearch({
  limiter,
  noteRefusal,
  request,
}: {
  limiter?: HostedLeases;
  noteRefusal?: (refusal: PlatformRefusal) => void;
  request?: () => Promise<undefined | PlatformSearchRequest>;
}): WebSearchClient {
  if (!request) {
    return unavailableWebSearchClient;
  }
  return async ({ ahead, input, sessionId, signal }) => {
    const sent = await request();
    if (!sent) {
      return {
        errorMessage: "Sign in to Instrument to search the web.",
        errorType: "not-authenticated",
        ok: false,
      };
    }
    let lease: string | undefined;
    try {
      lease = (await limiter?.acquire({ ahead, key: sessionId }, { signal }))
        ?.lease;
    } catch (error) {
      // The wait rejects with the signal's reason once it aborts; a failure
      // of the call to main, such as its link closing, is not a cancel.
      if (signal.aborted) {
        return WEB_SEARCH_CANCELED;
      }
      throw error;
    }
    let refusal: string | undefined;
    try {
      const result = await sendSearch({
        input,
        noteRefusal,
        sent,
        sessionId,
        signal,
      });
      refusal = result.ok
        ? undefined
        : platformRefusalCode(result.responseBody);
      return result;
    } finally {
      if (lease !== undefined) {
        limiter?.release({ lease, refusal });
      }
    }
  };
}

async function sendSearch({
  input,
  noteRefusal,
  sent,
  sessionId,
  signal,
}: Parameters<WebSearchClient>[0] & {
  noteRefusal: ((refusal: PlatformRefusal) => void) | undefined;
  sent: PlatformSearchRequest;
}): ReturnType<WebSearchClient> {
  let response: Response;
  try {
    response = await fetch(sent.url, {
      // A server that predates `userLocation` drops it.
      body: JSON.stringify({ ...input, userLocation: sent.userLocation }),
      headers: {
        ...sent.headers,
        "content-type": "application/json",
        [CLIENT_SESSION_ID_HEADER]: sessionId,
      },
      method: "POST",
      signal,
    });
  } catch (error) {
    return signal.aborted
      ? WEB_SEARCH_CANCELED
      : {
          errorMessage: `Web search request failed: ${error instanceof Error ? error.message : "unknown error"}.`,
          errorType: "request-failed",
          ok: false,
        };
  }

  const responseBody = await response.text();
  if (!response.ok) {
    let errorMessage = `Web search failed with status ${response.status}.`;
    let refusal: PlatformSearchRefusal | undefined;
    try {
      const errorJson: unknown = JSON.parse(responseBody);
      const parsedError = ErrorResponseSchema.safeParse(errorJson);
      if (parsedError.success) {
        errorMessage = parsedError.data.error;
      }
      const parsedRefusal = PlanRefusalBodySchema.safeParse(errorJson);
      if (parsedRefusal.success) {
        refusal = parsedRefusal.data.error;
      }
    } catch {
      // Preserve the status-based message when the server did not return JSON.
    }
    if (refusal) {
      noteRefusal?.({
        at: Date.now(),
        code: refusal.code,
        details: {},
        path: "search",
        status: response.status,
      });
    }
    return {
      errorMessage,
      ...(refusal && { refusal }),
      errorType:
        response.status === 401
          ? "not-authenticated"
          : response.status === 402
            ? "payment-required"
            : "request-failed",
      ok: false,
      responseBody,
    };
  }

  let responseJson: unknown;
  try {
    responseJson = JSON.parse(responseBody);
  } catch {
    return {
      errorMessage: "Web search returned an unexpected response.",
      errorType: "request-failed",
      ok: false,
      responseBody,
    };
  }
  const parsedResponse = WebSearchResponseSchema.safeParse(responseJson);
  if (!parsedResponse.success) {
    return {
      errorMessage: "Web search returned an unexpected response.",
      errorType: "request-failed",
      ok: false,
      responseBody,
    };
  }

  return { data: parsedResponse.data, ok: true };
}
