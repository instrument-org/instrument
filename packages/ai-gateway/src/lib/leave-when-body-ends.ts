/**
 * The response, with `leave` called once its body has been read to the
 * end, has failed or been canceled, or `signal` (the client's request)
 * aborts: a streamed completion holds its place for as long as it streams.
 */
export function leaveWhenBodyEnds(
  response: Response,
  leave: () => void,
  signal?: AbortSignal,
): Response {
  if (!response.body) {
    leave();
    return response;
  }
  const reader = response.body.getReader();
  const done = () => {
    signal?.removeEventListener("abort", done);
    leave();
  };
  if (signal?.aborted) {
    done();
  } else {
    signal?.addEventListener("abort", done, { once: true });
  }
  const body = new ReadableStream<Uint8Array>({
    cancel: async (reason) => {
      done();
      await reader.cancel(reason);
    },
    pull: async (controller) => {
      try {
        const read = await reader.read();
        if (read.done) {
          done();
          controller.close();
          return;
        }
        controller.enqueue(read.value);
      } catch (error) {
        done();
        controller.error(error);
      }
    },
  });
  return new Response(body, {
    headers: response.headers,
    status: response.status,
    statusText: response.statusText,
  });
}
