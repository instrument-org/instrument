/**
 * A request body the proxy keeps so it can send it again, held as the chunks
 * it arrived in. A model request carries the whole conversation, screenshots
 * included, so it runs to tens of megabytes: held this way it is one copy,
 * streamed out as it is on every send, where `fetch` given a buffer makes a
 * copy of its own.
 */
export interface HeldBody {
  chunks: readonly Uint8Array[];
  /** Bytes in all the chunks, sent as the request's `content-length`. */
  length: number;
}

export async function holdBody(
  body: null | ReadableStream<Uint8Array>,
): Promise<HeldBody> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  if (!body) {
    return { chunks, length };
  }
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      return { chunks, length };
    }
    chunks.push(value);
    length += value.byteLength;
  }
}

/** A body of `text`, encoded once. */
export function bodyOfText(text: string): HeldBody {
  const bytes = new TextEncoder().encode(text);
  return { chunks: [bytes], length: bytes.byteLength };
}

/**
 * The request fields that send a held body: a fresh stream of its chunks,
 * each passed on uncopied, and the `duplex` that `fetch` takes a stream body
 * only with, which the DOM's `RequestInit` type does not list.
 */
export function streamedBody({ chunks }: HeldBody): {
  body: ReadableStream<Uint8Array>;
  duplex: "half";
} {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull: (controller) => {
      const chunk = chunks[index];
      index += 1;
      if (chunk === undefined) {
        controller.close();
      } else {
        controller.enqueue(chunk);
      }
    },
  });
  return { body, duplex: "half" };
}

type Fetch = typeof globalThis.fetch;

/**
 * A fetch for requests to this computer's model proxy that lets go of a
 * JSON body once it is sent. Given a string, `fetch` keeps it for the life of
 * the request, and a copy of its encoded bytes as well, in the spare branch of
 * the tee it makes in case it has to follow a redirect: for a model request
 * with screenshots in it, two copies of tens of megabytes for as long as the
 * reply streams. The proxy never redirects, so the body goes as a stream of
 * its bytes, encoded once, with redirects refused, and `fetch` keeps nothing.
 * The bytes on the wire, `content-length` included, are the same.
 */
export function fetchReleasingBodies(fetchImpl?: Fetch): Fetch {
  return (input, init) => {
    const send = fetchImpl ?? globalThis.fetch;
    if (typeof init?.body !== "string" || input instanceof Request) {
      return send(input, init);
    }
    const body = bodyOfText(init.body);
    const headers = new Headers(init.headers);
    headers.set("content-length", String(body.length));
    return send(input, {
      ...init,
      ...streamedBody(body),
      headers,
      redirect: "error",
    });
  };
}
