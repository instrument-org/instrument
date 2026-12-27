import { type Session } from "electron";

/**
 * Hands a protocol handler each request with a signal that aborts once
 * whoever asked has gone: its page closed, or it gave the load up.
 * `protocol.handle` says neither, but the session does, by the request's
 * method and address alone. So the requests for one address share a signal,
 * which aborts once every one of them has gone.
 */
export function requestSignals(
  ses: Pick<Session, "webRequest">,
  urls: string[],
) {
  const asked = new Map<
    string,
    { controller: AbortController; count: number }
  >();
  const keyOf = ({ method, url }: { method: string; url: string }) =>
    `${method} ${new URL(url).href}`;
  const removeOne = (key: string) => {
    const entry = asked.get(key);
    if (!entry) {
      return undefined;
    }
    entry.count -= 1;
    if (entry.count > 0) {
      return undefined;
    }
    asked.delete(key);
    return entry.controller;
  };
  ses.webRequest.onErrorOccurred({ urls }, (details) => {
    removeOne(keyOf(details))?.abort();
  });
  return async (
    request: Request,
    handle: (request: Request) => Promise<Response> | Response,
  ): Promise<Response> => {
    const key = keyOf(request);
    const entry = asked.get(key) ?? {
      count: 0,
      controller: new AbortController(),
    };
    entry.count += 1;
    asked.set(key, entry);
    try {
      return await handle(
        new Request(request, { signal: entry.controller.signal }),
      );
    } finally {
      if (asked.get(key) === entry) {
        removeOne(key);
      }
    }
  };
}
