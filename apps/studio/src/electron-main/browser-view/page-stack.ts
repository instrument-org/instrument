import type {
  HeadersReceivedResponse,
  OnHeadersReceivedListenerDetails,
  WebContents,
} from "electron";

/**
 * The Document-Policy that lets main read the JavaScript stack a page is
 * stuck in (`collectJavaScriptCallStack`), which Chromium gives only for a
 * document that opted in. The app's own windows send it themselves
 * (`renderer-host.ts`).
 */
const CALL_STACKS_ON = "include-js-call-stacks-in-crash-reports";

/** The innermost frames the log line names. */
const STACK_FRAMES = 15;

/**
 * The response with a tab's document opted in to call stacks, added after
 * any Document-Policy the site sent, under the name it used: the header's
 * lines read as one dictionary, so the site's own entries still hold.
 */
export function withCallStacksOn(
  details: OnHeadersReceivedListenerDetails,
  response: HeadersReceivedResponse,
): HeadersReceivedResponse {
  if (details.resourceType !== "mainFrame" || response.cancel) {
    return response;
  }
  const headers = response.responseHeaders ?? details.responseHeaders ?? {};
  const name =
    Object.keys(headers).find(
      (key) => key.toLowerCase() === "document-policy",
    ) ?? "document-policy";
  const sent = headers[name] ?? [];
  return {
    ...response,
    responseHeaders: {
      ...headers,
      [name]: [...(typeof sent === "string" ? [sent] : sent), CALL_STACKS_ON],
    },
  };
}

/**
 * A script's address without its query or fragment, which can carry a
 * person's tokens, and without a `data:` URL's content.
 */
function scriptAddress(url: string): string {
  if (!URL.canParse(url)) {
    return url.replace(/[?#].*$/s, "");
  }
  const parsed = new URL(url);
  if (parsed.protocol === "data:") {
    return "data:";
  }
  parsed.search = "";
  parsed.hash = "";
  return parsed.href;
}

/**
 * A V8 stack's frames on one line, innermost first, as `function
 * (address:line:column)`, each address as {@link scriptAddress} leaves it.
 */
export function describeStack(stack: string): string {
  const frames = stack
    .split("\n")
    .map((line) => /^\s*at (?:(.*?) \((.*)\)|(.*))$/.exec(line))
    .filter((match) => match !== null)
    .map(([, name, place = "", bare = ""]) => {
      const where = name === undefined ? bare : place;
      const [, address = where, position = ""] =
        /^(.*?)((?::\d+){1,2})$/.exec(where) ?? [];
      const named = `${scriptAddress(address)}${position}`;
      return name === undefined ? named : `${name} (${named})`;
    });
  const shown = frames.slice(0, STACK_FRAMES);
  const more = frames.length - shown.length;
  return more > 0 ? `${shown.join(" < ")} < ${more} more` : shown.join(" < ");
}

/**
 * The JavaScript stack the page's main frame is stuck in, or why there is
 * none: Chromium interrupts the running script to read it, so a hang outside
 * JavaScript (layout, paint, the GPU) gives none, and a page that did not
 * take the policy above answers with a sentence and no frames.
 */
export async function readPageStack(
  guest: WebContents,
): Promise<{ stack: string } | { why: string }> {
  if (guest.isDestroyed() || guest.mainFrame.isDestroyed()) {
    return { why: "the page is gone" };
  }
  try {
    const stack: unknown = await guest.mainFrame.collectJavaScriptCallStack();
    return typeof stack === "string" && /^\s+at /m.test(stack)
      ? { stack }
      : { why: typeof stack === "string" ? stack : "no JavaScript running" };
  } catch (error) {
    return { why: String(error) };
  }
}
