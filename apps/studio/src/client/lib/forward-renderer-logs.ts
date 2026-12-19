/**
 * Forwards renderer log calls to main, which writes them to its log: the dev
 * log (`apps/studio/.logs/`) tagged with source "renderer" in development,
 * and the main log under the `renderer` scope in a packaged build. Renderer
 * processes can't write either file, so explicit `logger.warn` and
 * `logger.error` calls are otherwise invisible on disk, only in the DevTools
 * console. Uncaught errors and unhandled rejections reach it as captured
 * exceptions (`capture-exception.ts`), which the main process logs.
 */

type RendererLogLevel = "error" | "warn";

export function forwardRendererLog(level: RendererLogLevel, args: unknown[]) {
  window.api.rendererLog?.({ args: args.map(serializeForIpc), level });
}

// IPC uses structured clone, which throws on functions/DOM nodes/bigints and
// mangles Errors. Reduce each arg to a plain, clone-safe value up front.
function serializeForIpc(arg: unknown): unknown {
  if (arg instanceof Error) {
    return { message: arg.message, name: arg.name, stack: arg.stack };
  }
  if (
    arg === null ||
    arg === undefined ||
    typeof arg === "boolean" ||
    typeof arg === "number" ||
    typeof arg === "string"
  ) {
    return arg;
  }
  try {
    return structuredClone(arg);
  } catch {
    return `[unserializable ${typeof arg}]`;
  }
}
