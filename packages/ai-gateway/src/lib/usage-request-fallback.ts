type Fetch = typeof globalThis.fetch;

/** Statuses a server that checks its fields answers one it does not know with. */
const REFUSED_FIELD_STATUSES = new Set([400, 422]);

/** Connections whose server answered only once the field was left out. */
const refusing = new Set<string>();

/**
 * A fetch that sends a request again without `stream_options`, the field that
 * asks for a reply's token usage, when the server refuses it. Few servers do,
 * and one that does would otherwise answer nothing at all.
 *
 * The refusal's words are not read, since some servers quote the whole request
 * in every one. The field is blamed only when the request goes through without
 * it, and is then left out for that connection; a request refused both ways
 * answers with its first refusal.
 */
export function withUsageRequestFallback(
  connectionId: string,
  fetch: Fetch,
): Fetch {
  return async (input, init) => {
    const without = withoutStreamOptions(init);
    if (!without) {
      return fetch(input, init);
    }
    if (refusing.has(connectionId)) {
      return fetch(input, without);
    }
    const response = await fetch(input, init);
    if (!REFUSED_FIELD_STATUSES.has(response.status)) {
      return response;
    }
    const retried = await fetch(input, without);
    if (!retried.ok) {
      void retried.body?.cancel();
      return response;
    }
    void response.body?.cancel();
    refusing.add(connectionId);
    return retried;
  };
}

function withoutStreamOptions(
  init: RequestInit | undefined,
): RequestInit | undefined {
  if (
    typeof init?.body !== "string" ||
    !init.body.includes('"stream_options"')
  ) {
    return undefined;
  }
  const { stream_options: streamOptions, ...body } = JSON.parse(
    init.body,
  ) as Record<string, unknown>; // The SDK's own request, always an object.
  return streamOptions === undefined
    ? undefined
    : { ...init, body: JSON.stringify(body) };
}
