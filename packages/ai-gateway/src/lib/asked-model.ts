/** The headers an AI Gateway request names its model in, its body having none. */
const MODEL_HEADERS = ["ai-language-model-id", "ai-model-id"];

/** A model in the path, as Google's `/models/<id>:streamGenerateContent`. */
const PATH_MODEL = /\/models\/([^/:]+):/;

/** A JSON body's `model` where it is the first field, as our callers write it. */
const FIRST_FIELD_MODEL = /^\s*\{\s*"model"\s*:\s*"((?:[^"\\]|\\.)*)"/;

/** Longer than any body gets before the end of its first field. */
const HEAD_BYTES = 1024;

/**
 * The model a request to a provider asks for, and the body to send in place
 * of the one given, whose first chunk was read to find it. Nothing more of the
 * body is read or held here. Undefined where the request doesn't say up front:
 * a list of models, a form, a body that names its model last.
 */
export async function askedModel({
  body,
  headers,
  path,
}: {
  body: null | ReadableStream<Uint8Array>;
  headers: Headers;
  path: string;
}): Promise<{
  body: null | ReadableStream<Uint8Array>;
  model: string | undefined;
}> {
  const named =
    MODEL_HEADERS.map((name) => headers.get(name)).find(Boolean) ??
    PATH_MODEL.exec(path)?.[1];
  if (named || !body) {
    return { body, model: named };
  }
  const reader = body.getReader();
  const first = await reader.read();
  const head = new TextDecoder().decode(first.value?.subarray(0, HEAD_BYTES));
  return {
    body: new ReadableStream<Uint8Array>({
      cancel: (reason) => reader.cancel(reason),
      pull: async (controller) => {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      },
      start: (controller) => {
        if (first.value) {
          controller.enqueue(first.value);
        }
      },
    }),
    model: FIRST_FIELD_MODEL.exec(head)?.[1],
  };
}
