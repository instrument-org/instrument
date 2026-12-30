import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import { readRetryAfterMs } from "@instrument-org/shared/retry-after";
import {
  createServicePace,
  type PaceRefusal,
  type PaceRequest,
  type Place,
  type ServicePace,
} from "@instrument-org/shared/service-pace";

import {
  isAccountRateLimit,
  platformRefusalCode,
} from "./read-platform-refusal";

/**
 * Our platform's refusals that end by waiting, by `error.code`, and how long
 * to wait where one names no time. `rate-limit-exceeded` is one only when it
 * says the account's own limit refused the request (`isAccountRateLimit`): a
 * model throttled by the company behind it can stay so for hours, and says
 * nothing of any other request. That one and the rest (a spent usage window,
 * which is a 429 too, no plan, a meter out of reach) are for the caller to
 * hear.
 */
const WAITED_OUT = new Map<
  string,
  { unnamedMs: number; why: PaceRefusal["why"] }
>([
  ["concurrency-limit", { unnamedMs: 5000, why: "too-many-at-once" }],
  ["rate-limit-exceeded", { unnamedMs: 10_000, why: "too-many-lately" }],
]);

/**
 * The longest the wait after a refusal for too many at once grows to. It
 * doubles while each try is refused, since a try sends the whole request.
 */
const LONGEST_ROOM_WAIT_MS = 20_000;

/** The shortest wait before asking our platform again, whatever it names. */
const SHORTEST_WAIT_MS = 1000;

/** The longest a provider's refusal holds the other requests under its limit, and they wait. */
const LONGEST_PROVIDER_HOLD_MS = 60_000;

/** This process's pace under each limit: a connection's, or one part of it (`limitedPart`). */
const paces = new Map<string, ServicePace>();

function paceOf(configId: string, limitedPart = ""): ServicePace {
  const limit = JSON.stringify([configId, limitedPart]);
  let pace = paces.get(limit);
  if (!pace) {
    pace = createServicePace({
      learnsRoom: configId === OUR_PROVIDER_CONFIG.id,
    });
    paces.set(limit, pace);
  }
  return pace;
}

/** Forgets every connection's pace, for tests. */
export function resetConnectionPaces(): void {
  paces.clear();
}

type WaitingRequest = Pick<PaceRequest, "ahead" | "key" | "signal" | "urgent">;

/**
 * Sends a request to our own platform, at the pace every such request of this
 * process shares: it waits while the platform admits no more, and is sent
 * again when refused for too many of the account's at once or in a minute, so
 * its caller hears neither. Any other answer is the caller's, and `leave` is called once its
 * body has ended, since the platform counts a request until then.
 *
 * `send` runs once per try and must send the whole request each time. Rejects
 * with the signal's reason when it aborts a wait. `joinLine` is told each
 * time the request starts waiting its turn, and what it returns, that it is
 * about to be sent.
 */
export async function sendAtPlatformPace({
  joinLine,
  send,
  ...request
}: WaitingRequest & {
  joinLine?: () => () => void;
  send: () => Promise<Response>;
}): Promise<{ leave: () => void; response: Response }> {
  const pace = paceOf(OUR_PROVIDER_CONFIG.id);
  let turn: number | undefined;
  for (;;) {
    const leaveLine = joinLine?.();
    let place: Place;
    try {
      place = await pace.enter({ ...request, turn });
    } finally {
      leaveLine?.();
    }
    let response: Response;
    let refusal: PaceRefusal | undefined;
    try {
      response = await send();
      if (response.status === 429) {
        const body = await response.text();
        refusal = platformBusy(response.headers, body);
        response = withBody(response, body);
      }
    } catch (error) {
      place.leave();
      throw error;
    }
    if (!refusal) {
      if (response.ok) {
        place.taken();
      }
      return { leave: place.leave, response };
    }
    place.refused(refusal);
    turn = place.turn;
  }
}

function platformBusy(headers: Headers, body: string): PaceRefusal | undefined {
  const waited = WAITED_OUT.get(platformRefusalCode(body) ?? "");
  if (
    !waited ||
    (waited.why === "too-many-lately" && !isAccountRateLimit(body))
  ) {
    return undefined;
  }
  const waitMs = Math.max(
    readRetryAfterMs(headers) ?? waited.unnamedMs,
    SHORTEST_WAIT_MS,
  );
  return {
    waitMs: (inARow) =>
      waited.why === "too-many-at-once"
        ? Math.max(
            waitMs,
            Math.min(waitMs * 2 ** (inARow - 1), LONGEST_ROOM_WAIT_MS),
          )
        : waitMs,
    why: waited.why,
  };
}

/**
 * Sends a request to a provider the person brought. Any number run at once.
 * A refusal that names a wait of a minute or less holds the connection's
 * other requests under the same limit for that long, a minute at most for
 * each. `limitedPart` says which those are, such as the model where the
 * provider limits each by itself; with none, the limit is the whole
 * connection's. The refusal itself goes to the caller, whose own retry honors
 * the same header. One that names no wait or a longer one, or that says the
 * plan or balance is spent (`isSpent`), holds nothing.
 */
export async function sendAtProviderPace({
  configId,
  isSpent,
  limitedPart,
  send,
  signal,
  ...request
}: WaitingRequest & {
  configId: string;
  isSpent: (response: { body: string; status: number }) => boolean;
  limitedPart?: string;
  send: () => Promise<Response>;
}): Promise<Response> {
  const place = await providerPlace(paceOf(configId, limitedPart), {
    ...request,
    signal,
  });
  try {
    const response = await send();
    if (response.status !== 429) {
      place.taken();
      return response;
    }
    const body = await response.text();
    const waitMs = readRetryAfterMs(response.headers);
    if (
      waitMs !== undefined &&
      waitMs <= LONGEST_PROVIDER_HOLD_MS &&
      response.headers.get("x-should-retry") !== "false" &&
      !isSpent({ body, status: response.status })
    ) {
      place.refused({ waitMs: () => waitMs, why: "too-many-lately" });
    }
    return withBody(response, body);
  } finally {
    place.leave();
  }
}

/**
 * A place once the hold is over, or after a minute of holds in a
 * row, when the request goes to hear the provider's answer for itself.
 */
async function providerPlace(
  pace: ServicePace,
  { signal, ...request }: WaitingRequest,
): Promise<Place> {
  const waitedOut = new AbortController();
  const timer = setTimeout(() => {
    waitedOut.abort();
  }, LONGEST_PROVIDER_HOLD_MS);
  try {
    return await pace.enter({
      ...request,
      signal: signal
        ? AbortSignal.any([signal, waitedOut.signal])
        : waitedOut.signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    return pace.enterNow();
  } finally {
    clearTimeout(timer);
  }
}

/** The response with its body, which has been read. */
function withBody(response: Response, body: string): Response {
  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}
