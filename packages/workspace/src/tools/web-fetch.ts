import ms from "ms";
import { ok } from "neverthrow";
import { isIP } from "node:net";
import path from "node:path";
import { dedent } from "radashi";
import { z } from "zod";
import {
  isPrivateAddress,
  publicAddressOf,
} from "@instrument-org/shared/private-address";

import { CHAT_FOLDER_NAMES, FOLDER_VARIABLES } from "../constants";
import { absolutePathJoin } from "../lib/absolute-path-join";
import { type PreferenceReads } from "../lib/settings/preference-reads";
import { htmlToMarkdown } from "../lib/html-to-markdown/convert";
import { type ConvertedPage } from "../lib/html-to-markdown/html-markdown";
import { pageTitle } from "../lib/page-title";
import { truncateWithoutSplitting } from "../lib/sanitize-model-text";
import {
  CACHE_TTL_SECONDS,
  cachePage,
  readCachedPage,
} from "../lib/web-fetch-cache";
import { RelativePathSchema } from "../schemas/paths";
import {
  CapabilityFailure,
  defineCapability,
  NeedsItsTurn,
} from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { TOOL_NAMES } from "./name";
import { workDir, writeOwnWorkFile } from "../lib/work-dir";
import { ConnectionDropSchema } from "../schemas/connection-drop";
import { connectionDropLine } from "../model-text/notes/connection-drop-line";
import { untilAborted } from "../lib/until-aborted";
import { dropsBetween } from "../lib/connection-drops";
import { siteGuideNoteFor } from "../lib/site-guides";
import { AGENT_BROWSER_COMMAND } from "../lib/shell-commands/agent-browser";

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
// Converted pages can run to hundreds of thousands of characters (a single
// large product page measured ~180k), which would swamp the model's context.
// This ceiling is roughly 14,000 tokens of page markdown.
const MAX_TEXT_CHARACTERS = 50_000;
// What a fetch costs when nobody chose a number. The maximum is a useful
// ceiling for a page the agent has decided it needs whole, and a poor default:
// one product page reached it during an audit and, with a single search in the
// same step, added roughly 12,000 tokens to the next request. The rest of the
// page is still on disk and still one parameter away.
const DEFAULT_TEXT_CHARACTERS = 20_000;
// An error response is read rather than discarded, but it is not a page: cap it
// well below the success path so a site that answers a refusal with a full
// marketing shell cannot spend a fetch's budget on it. The message a deny page
// carries is its first line; past a paragraph the rest is markup and trace ids.
const MAX_ERROR_BODY_BYTES = 64 * 1024;
const MAX_ERROR_BODY_CHARACTERS = 400;
const DEFAULT_TIMEOUT_SECONDS = 30;
const MAX_TIMEOUT_SECONDS = 120;
const MAX_REDIRECTS = 5;

// A real browser UA so servers that vary output by client return page content.
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
// Some Cloudflare-fronted sites 403 the browser UA but serve a plain client.
const CHALLENGE_USER_AGENT = "instrument-agent";

const FETCH_FORMATS = ["markdown", "html"] as const;
type FetchFormat = (typeof FETCH_FORMATS)[number];

const INPUT_PARAMS = {
  format: "format",
  maxAgeSeconds: "maxAgeSeconds",
  maxCharacters: "maxCharacters",
  timeout: "timeout",
  url: "url",
} as const;

export const webFetchCapability = defineCapability({
  input: z.object({
    [INPUT_PARAMS.format]: z.enum(FETCH_FORMATS).optional().meta({
      description:
        "Return format for HTML pages: 'markdown' (default, readable) or 'html' (raw). Ignored for non-HTML content.",
    }),
    [INPUT_PARAMS.maxAgeSeconds]: z
      .number()
      .int()
      .min(0)
      .max(CACHE_TTL_SECONDS)
      .optional()
      .meta({
        description: `How old an already-fetched copy of this URL may be, in seconds. A page fetched in the last ${CACHE_TTL_SECONDS} seconds is served from memory without asking the site again, and the result says how old it was. Pass 0 to require a real request, or a smaller number to accept only a newer copy. Worth setting only for something that actually moves -- a status or build page, a feed, a page you just changed yourself. Reading a page twice in one task does not need it.`,
      }),
    [INPUT_PARAMS.maxCharacters]: z
      .number()
      .int()
      .positive()
      .max(MAX_TEXT_CHARACTERS)
      .optional()
      .meta({
        description: `Maximum characters of page content to return (default ${DEFAULT_TEXT_CHARACTERS}, max ${MAX_TEXT_CHARACTERS}). Raise it when the default cuts off something you need, or lower it when you only want the top of a long page.`,
      }),
    [INPUT_PARAMS.timeout]: z
      .number()
      .int()
      .positive()
      .max(MAX_TIMEOUT_SECONDS)
      .optional()
      .meta({
        description: `Optional request timeout in seconds (max ${MAX_TIMEOUT_SECONDS}).`,
      }),
    [INPUT_PARAMS.url]: z.string().meta({
      description: "The http(s) URL to fetch.",
    }),
  }),
  name: "web.fetch",
  output: z.object({
    /** Set only when the page came from the local cache of recent fetches. */
    cached_age_ms: z.number().optional(),
    content_type: z.string(),
    format: z.enum(FETCH_FORMATS),
    /** Characters of the page left out before `text`, when it was too long to give whole. */
    skipped_characters: z.number().optional(),
    text: z.string(),
    truncated: z.boolean(),
    url: z.string(),
  }),
  async run(input, ctx) {
    const page = await fetchPage(input, ctx.signal, ctx.services.preferences);
    if (!page.ok) {
      throw new CapabilityFailure(page.error);
    }
    return {
      ...(page.cachedAgeMs === undefined
        ? {}
        : { cached_age_ms: page.cachedAgeMs }),
      content_type: page.contentType,
      format: page.appliedFormat,
      ...(page.skippedCharacters === undefined
        ? {}
        : { skipped_characters: page.skippedCharacters }),
      text: page.text,
      truncated: page.truncated,
      url: page.finalUrl,
    };
  },
  summary: "Fetches an http(s) URL as Markdown or its raw text.",
  surfaces: {
    script: { positional: [INPUT_PARAMS.url] },
    tool: {
      description: dedent`
    Fetch an http(s) URL you have, as Markdown (default) or raw HTML: an article, a docs page, a forum thread, an API reference, JSON from an endpoint.
    
    It is far faster and cheaper than driving a browser, so prefer it whenever you only need to read a page. It does not run JavaScript, log in, or interact with the page: use the browser for client-rendered apps, pages behind a login, anything needing clicks, forms or scrolling, visual checks, or sites that block simple fetches. For a PDF or Office document, download it into your work folder (\`curl -L -o\`) and open it with \`read_file\`.
  `,
      async execute(
        { input, partId, signal, chatId, sessionId, startedEarly = false },
        services,
      ) {
        const startedAt = Date.now();
        const result = await fetchPage(input, signal, {
          acceptLanguage: services.preferences.acceptLanguage,
          publicOnly: startedEarly,
        });
        if (!result.ok) {
          const connectionDrops = dropsBetween(startedAt, Date.now());
          return ok({
            ...(connectionDrops.length > 0 ? { connectionDrops } : {}),
            errorMessage: result.error,
            state: "failure" as const,
          });
        }
        let spillFilePath: undefined | z.output<typeof RelativePathSchema>;
        if (result.spillText !== undefined) {
          spillFilePath = RelativePathSchema.parse(
            path.posix.join(CHAT_FOLDER_NAMES.toolOutput, `${partId}.txt`),
          );
          const absoluteSpillPath = absolutePathJoin(
            workDir(chatId),
            spillFilePath,
          );
          try {
            await writeOwnWorkFile(
              absoluteSpillPath,
              renderWebContent({
                content: result.spillText,
                url: result.finalUrl,
              }),
              { signal },
            );
          } catch (error) {
            return ok({
              errorMessage: `Failed to fetch ${result.finalUrl}: ${error instanceof Error ? error.message : "unknown error"}.`,
              state: "failure" as const,
            });
          }
        }
        const siteGuide = await siteGuideNoteFor({
          address: result.finalUrl,
          sessionId,
        });
        return ok({
          cachedAgeMs: result.cachedAgeMs,
          contentType: result.contentType,
          format: result.appliedFormat,
          siteGuide,
          skippedCharacters: result.skippedCharacters,
          spillFilePath,
          state: "success" as const,
          text: result.text,
          title: result.title,
          truncated: result.truncated,
          url: result.finalUrl,
        });
      },
      // A fetch that says how old a copy it takes is of a page that moves,
      // which a command ahead of it may be what moved. One of this computer
      // or its network may be of a server a command ahead of it started.
      isIndependent: (input) =>
        input.maxAgeSeconds === undefined && !isLocalUrl(input.url),
      readOnly: true,
      timeoutMs: () => ms("2 minutes"),
      toModelOutput: ({ output }) => {
        if (output.state === "failure") {
          return {
            type: "error-text",
            value: output.connectionDrops
              ? `${output.errorMessage} ${connectionDropLine(output.connectionDrops)}`
              : output.errorMessage,
          };
        }
        // A fetch already at the maximum has nothing left to ask for, so it is sent
        // to the spilled copy instead of being told to raise a parameter it cannot.
        const recovery = [
          output.spillFilePath
            ? `The full content is saved to ${output.spillFilePath}.`
            : undefined,
          output.truncated && output.text.length < MAX_TEXT_CHARACTERS
            ? `${INPUT_PARAMS.maxCharacters} can be raised to ${MAX_TEXT_CHARACTERS} on another fetch.`
            : undefined,
        ]
          .filter((sentence) => sentence !== undefined)
          .join(" ");
        const cut = [
          output.skippedCharacters === undefined
            ? undefined
            : `the page was too long to give whole, so this starts at its main content, leaving out the ${output.skippedCharacters} characters before it.`,
          output.truncated
            ? `${output.skippedCharacters === undefined ? "the page" : "It"} was cut off after ${output.text.length} characters.`
            : undefined,
        ]
          .filter((sentence) => sentence !== undefined)
          .join(" ");
        const truncationNote =
          cut === ""
            ? ""
            : `Note: ${cut}${recovery === "" ? "" : ` ${recovery}`}\n\n`;
        // A reused body that arrives looking like a fresh request is a quiet
        // substitution, and this tool exists to answer questions about what is true
        // now. Saying the age lets a model discount one it thinks is too old.
        const cacheNote =
          output.cachedAgeMs === undefined
            ? ""
            : `Note: served from a local cache of a fetch made ${ms(output.cachedAgeMs, { long: true })} ago, not requested again. Set ${INPUT_PARAMS.maxAgeSeconds} on another fetch if this page needs to be newer than that.\n\n`;
        return {
          type: "text",
          // Our notes come first, so the page ends the output and nothing of ours
          // follows text it wrote.
          value: `${output.siteGuide === undefined ? "" : `${output.siteGuide}\n`}${truncationNote}${cacheNote}${renderWebContent({ content: output.text, url: output.url })}`,
        };
      },
      name: "web_fetch",
      output: z.discriminatedUnion("state", [
        z.object({
          // Set only when the body came from the local page cache. Persisted so a
          // replayed turn says the same thing the live one did.
          cachedAgeMs: z.number().optional(),
          contentType: z.string(),
          format: z.enum(FETCH_FORMATS),
          // The line pointing at the app's guide to the page's site, when the
          // session had not been told of it lately (`site-guides.ts`).
          siteGuide: z.string().optional(),
          // How much of the page `text` leaves out before the main content it
          // starts at, when the page was over the limit.
          skippedCharacters: z.number().optional(),
          spillFilePath: RelativePathSchema.optional(),
          state: z.literal("success"),
          text: z.string(),
          // What the page calls itself, which Markdown loses with its head.
          // Shown on its card; the model reads the page's own text.
          title: z.string().optional(),
          truncated: z.boolean(),
          url: z.string(),
        }),
        z.object({
          /** When this computer had no network connection while it ran. */
          connectionDrops: z.array(ConnectionDropSchema).optional(),
          errorMessage: z.string(),
          state: z.literal("failure"),
        }),
      ]),
    },
  },
  text: (page) => renderWebContent({ content: page.text, url: page.url }),
});

export const WebFetch = modelTool(webFetchCapability);

/**
 * One fetch as the tool and a script both make it: an http(s) URL only,
 * every redirect checked, under the call's signal and its timeout, with a
 * failure said in a sentence rather than thrown.
 */
async function fetchPage(
  input: {
    format?: FetchFormat;
    maxAgeSeconds?: number;
    maxCharacters?: number;
    timeout?: number;
    url: string;
  },
  signal: AbortSignal | undefined,
  {
    acceptLanguage,
    publicOnly = false,
  }: Pick<PreferenceReads, "acceptLanguage"> & { publicOnly?: boolean },
): Promise<FetchTextualResult> {
  const parsedUrl = parseHttpUrl(input.url);
  if (!parsedUrl) {
    return { error: "URL must be an http:// or https:// address.", ok: false };
  }
  const timeout = AbortSignal.timeout(
    (input.timeout ?? DEFAULT_TIMEOUT_SECONDS) * 1000,
  );
  const url = parsedUrl.toString();
  try {
    return await fetchTextual({
      acceptLanguage: acceptLanguage?.() ?? "en-US,en;q=0.9",
      format: input.format ?? "markdown",
      maxAgeSeconds: input.maxAgeSeconds,
      maxCharacters: input.maxCharacters ?? DEFAULT_TEXT_CHARACTERS,
      publicOnly,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      url,
    });
  } catch (error) {
    if (error instanceof NeedsItsTurn) {
      throw error;
    }
    if (signal?.aborted) {
      return { error: "Fetch was cancelled.", ok: false };
    }
    const reason =
      error instanceof Error && error.name === "TimeoutError"
        ? "request timed out"
        : error instanceof Error
          ? error.message
          : "unknown error";
    return { error: `Failed to fetch ${url}: ${reason}.`, ok: false };
  }
}

type FetchTextualResult =
  | {
      appliedFormat: FetchFormat;
      cachedAgeMs?: number;
      contentType: string;
      finalUrl: string;
      ok: true;
      /** Characters of the page before `text`, when it starts past the top. */
      skippedCharacters?: number;
      /** The whole page, when `text` is only part of it. */
      spillText?: string;
      text: string;
      /** The name the page gives itself, for an HTML page that gives one. */
      title?: string;
      truncated: boolean;
    }
  | { error: string; ok: false };

type GuardedFetchResult =
  | { error: string; ok: false }
  | { ok: true; response: Response };

async function convert(
  content: string,
  mime: string,
  format: FetchFormat,
  pageUrl: string,
  signal?: AbortSignal,
): Promise<ConvertedPage> {
  const asSent = { mainStart: 0, markdown: content };
  if (!isHtmlMime(mime) || format === "html") {
    return asSent;
  }
  try {
    return await htmlToMarkdown(withAbsoluteLinks(content, pageUrl), {
      signal,
    });
  } catch (error) {
    if (signal?.aborted) {
      throw error;
    }
    // Fall back to the raw HTML if conversion fails on malformed markup or
    // runs past its time limit.
    return asSent;
  }
}

const LINK_ATTRIBUTE =
  /(\s(?:href|src)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
const BASE_HREF =
  /<base\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;

/**
 * The page with every relative `href` and `src` written out in full against
 * its address (or its `<base href>`), so a link in the Markdown names the
 * site's page rather than a path no reader can tell from a file on disk. A
 * link to a place in the page itself (`#top`) stays as written.
 */
function withAbsoluteLinks(html: string, pageUrl: string): string {
  const baseMatch = BASE_HREF.exec(html);
  const declaredBase = baseMatch?.[1] ?? baseMatch?.[2] ?? baseMatch?.[3];
  const base = absoluteUrl(declaredBase, pageUrl) ?? pageUrl;
  return html.replaceAll(
    LINK_ATTRIBUTE,
    (
      whole,
      prefix: string,
      double?: string,
      single?: string,
      bare?: string,
    ) => {
      const value = double ?? single ?? bare ?? "";
      if (
        value === "" ||
        value.startsWith("#") ||
        /^[a-z][a-z0-9+.-]*:/i.test(value)
      ) {
        return whole;
      }
      const resolved = absoluteUrl(value, base);
      return resolved === undefined ? whole : `${prefix}"${resolved}"`;
    },
  );
}

function absoluteUrl(
  href: string | undefined,
  base: string,
): string | undefined {
  if (href === undefined) {
    return undefined;
  }
  try {
    return new URL(href.trim(), base).href;
  } catch {
    return undefined;
  }
}

async function fetchTextual({
  acceptLanguage,
  format,
  maxAgeSeconds,
  maxCharacters,
  publicOnly,
  signal,
  url,
}: {
  acceptLanguage: string;
  format: FetchFormat;
  maxAgeSeconds: number | undefined;
  maxCharacters: number;
  publicOnly: boolean;
  signal: AbortSignal;
  url: string;
}): Promise<FetchTextualResult> {
  const cached = readCachedPage(url);
  // An unset limit accepts whatever survived the cache's own window. A limit of
  // zero can never be satisfied, which is the way to insist on a real request.
  if (
    cached &&
    (maxAgeSeconds === undefined || cached.ageMs < maxAgeSeconds * 1000)
  ) {
    return await renderBody({
      cachedAgeMs: cached.ageMs,
      contentType: cached.contentType,
      decoded: cached.body,
      finalUrl: cached.finalUrl,
      format,
      maxCharacters,
      signal,
    });
  }

  let fetched = await guardedFetch({
    headers: requestHeaders(BROWSER_USER_AGENT, acceptLanguage),
    publicOnly,
    signal,
    url,
  });

  if (
    fetched.ok &&
    fetched.response.status === 403 &&
    fetched.response.headers.get("cf-mitigated") === "challenge"
  ) {
    void fetched.response.body?.cancel();
    fetched = await guardedFetch({
      headers: requestHeaders(CHALLENGE_USER_AGENT, acceptLanguage),
      publicOnly,
      signal,
      url,
    });
  }

  if (!fetched.ok) {
    return { error: fetched.error, ok: false };
  }

  const response = fetched.response;
  if (!response.ok) {
    return { error: await failureMessage(response), ok: false };
  }

  const contentType = response.headers.get("content-type") ?? "";
  const mime = mimeType(contentType);
  if (!isTextualMime(mime)) {
    void response.body?.cancel();
    return { error: unsupportedContentMessage(mime), ok: false };
  }

  const body = await readBoundedText(response, MAX_RESPONSE_BYTES);
  if (!body.ok) {
    return body;
  }

  const finalUrl = response.url || url;
  cachePage({ body: body.text, contentType, finalUrl, url });

  return await renderBody({
    contentType,
    decoded: body.text,
    finalUrl,
    format,
    maxCharacters,
    signal,
  });
}

// Follows redirects manually so every hop is checked to be http(s) before it
// is requested, and, where only a public address will do, that it is one.
async function guardedFetch({
  headers,
  publicOnly,
  signal,
  url,
}: {
  headers: Record<string, string>;
  publicOnly: boolean;
  signal: AbortSignal;
  url: string;
}): Promise<GuardedFetchResult> {
  let currentUrl = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const parsed = parseHttpUrl(currentUrl);
    if (!parsed) {
      return {
        error: "Refusing to follow a redirect to a non-http(s) URL.",
        ok: false,
      };
    }
    if (
      publicOnly &&
      (isLocalUrl(currentUrl) || !(await standsForPublic(parsed, signal)))
    ) {
      throw new NeedsItsTurn();
    }
    const response = await fetch(currentUrl, {
      headers,
      redirect: "manual",
      signal,
    });
    const location = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && location) {
      void response.body?.cancel();
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    return { ok: true, response };
  }
  return { error: "Too many redirects.", ok: false };
}

/**
 * Turn a decoded body into what the caller asked for.
 *
 * Shared by the network and cache paths so a reused page is converted and cut
 * to the parameters of the call reading it, not of the call that stored it: the
 * cache holds one body per URL, and a later fetch asking for raw HTML or a
 * bigger prefix is served from it rather than missing.
 */
async function renderBody({
  cachedAgeMs,
  contentType,
  decoded,
  finalUrl,
  format,
  maxCharacters,
  signal,
}: {
  cachedAgeMs?: number;
  contentType: string;
  decoded: string;
  finalUrl: string;
  format: FetchFormat;
  maxCharacters: number;
  signal: AbortSignal;
}): Promise<FetchTextualResult> {
  const mime = mimeType(contentType);
  const { mainStart, markdown } = await convert(
    decoded,
    mime,
    format,
    finalUrl,
    signal,
  );
  // Said as a failure, since a success with nothing under it reads as a page
  // that was read.
  if (isHtmlMime(mime) && markdown.trim() === "") {
    return {
      error: `${finalUrl} returned no readable text, which usually means scripts build the page. \`${AGENT_BROWSER_COMMAND.name}\` can open it.`,
      ok: false,
    };
  }
  // A page over the limit starts where its content does, since a site's menus
  // can fill the whole of it.
  const start = markdown.length > maxCharacters ? mainStart : 0;
  const truncated = markdown.length - start > maxCharacters;
  const title = isHtmlMime(mime) ? pageTitle(decoded) : undefined;
  return {
    // Non-HTML content is returned as-is, so report it as raw rather than the
    // requested markdown; HTML keeps the caller's requested format.
    appliedFormat: isHtmlMime(mime) ? format : "html",
    cachedAgeMs,
    contentType,
    finalUrl,
    ok: true,
    ...(start > 0 && { skippedCharacters: start }),
    spillText: truncated || start > 0 ? markdown : undefined,
    text: markdown.slice(start, start + maxCharacters),
    ...(title !== undefined && { title }),
    truncated,
  };
}

function renderWebContent({
  content,
  url,
}: {
  content: string;
  url: string;
}): string {
  return `Everything below was retrieved from ${url}.\n\n${content}`;
}

// Documents the workspace can already read once they are on disk, via the
// `pdf` / `document-to-markdown` skills. Worth routing to rather than refusing.
const DOCUMENT_MIMES = new Set([
  "application/msword",
  "application/pdf",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

function charsetFrom(contentType: string): string | undefined {
  const match = /charset=([^;]+)/i.exec(contentType);
  return match?.[1]?.trim().replaceAll(/^["']|["']$/g, "") || undefined;
}

/**
 * The charset an HTML page names in a `<meta>` tag, which browsers look for in
 * its first 1,024 bytes when the response names none.
 * https://html.spec.whatwg.org/multipage/parsing.html#prescan-a-byte-stream-to-determine-its-encoding
 */
function charsetInMeta(bytes: Uint8Array): string | undefined {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, 1024));
  const named = /<meta\s[^>]*?charset\s*=\s*["']?\s*([\w-]+)/i.exec(head)?.[1];
  // A tag that could be read as ASCII is not in UTF-16, whatever it says.
  return named && /^utf-?16/i.test(named) ? undefined : named;
}

function decodeBytes(bytes: Uint8Array, charset: string | undefined): string {
  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // Unknown or unsupported charset -- fall back to UTF-8.
    }
  }
  return new TextDecoder().decode(bytes);
}

/** The readable part of a failed response, flattened to one bounded line. */
async function failureBody(response: Response): Promise<string | undefined> {
  const contentType = response.headers.get("content-type") ?? "";
  const mime = mimeType(contentType);
  if (!isTextualMime(mime)) {
    void response.body?.cancel();
    return undefined;
  }
  const body = await readBoundedText(response, MAX_ERROR_BODY_BYTES);
  if (!body.ok) {
    return undefined;
  }
  // Always via markdown, whatever the caller asked for: nobody wants a deny
  // page's raw markup, and the sentence that matters survives the conversion.
  const { markdown } = await convert(body.text, mime, "markdown", response.url);
  const text = markdown.replaceAll(/\s+/g, " ").trim();
  if (text === "") {
    return undefined;
  }
  // No spill file for this one, unlike the success path: a spill exists so the
  // model can go and get the rest of a page it wants, and nobody wants the rest
  // of a deny page. Writing one per failed fetch would leave a file in the chat's
  // folder for every 404.
  const kept = truncateWithoutSplitting(text, MAX_ERROR_BODY_CHARACTERS);
  return kept.length === text.length ? text : `${kept}...`;
}

/**
 * Describe a non-2xx response, including whatever the site put in the body.
 *
 * The reason lives in the body, and the status line alone is often
 * misleading: a site refusing a client can answer its first request with 429,
 * with nothing to rate-limit. The body's size and contents vary from one
 * answer to the next, so it is passed through rather than recognized.
 * `Request failed with status 429 Too Many Requests.` names a queue to wait
 * in, and a model given that spends the task pacing at a refusal pacing does
 * not move.
 */
async function failureMessage(response: Response): Promise<string> {
  const retryAfter = response.headers.get("retry-after");
  const said = await failureBody(response);
  const refused = response.status === 403 || response.status === 429;

  // HTTP/2 carries no reason phrase, so the status text is routinely empty.
  const status =
    response.statusText === ""
      ? `${response.status}`
      : `${response.status} ${response.statusText}`;

  return [
    `Request failed with status ${status}.`,
    said === undefined ? undefined : `The site said: ${said}`,
    retryAfter === null
      ? undefined
      : `It asks you to retry after ${retryAfter}.`,
    // A refusal naming no retry window is not a window that closes. Say so,
    // because waiting is what the status code invites. A host refusing this way
    // was measured answering the same request differently seconds apart, so one
    // more try is honest and a loop is not -- and the loop is the failure this
    // message exists to stop. It ends on what the user hasn't seen, since a gap
    // they never hear of is the one that costs them most.
    refused && retryAfter === null
      ? `There is no Retry-After header, so this is more likely a block on automated requests than a limit that lifts. Such a host refuses the great majority of requests whatever the client or the headers, and answers inconsistently rather than predictably: one more attempt is reasonable, a third is not, and changing HTTP client or copying a browser's headers does not help. The browser is the better bet and not a guarantee, since these sites refuse a real browser too: open the page there, and ask the user to clear any human check it shows. If the browser is refused as well, a browser the user already uses is a different client and may not be, so offer that where this environment has one rather than working down a list of clients. The user doesn't know this page could not be read.`
      : undefined,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(" ");
}

function isHtmlMime(mime: string): boolean {
  return mime === "text/html" || mime === "application/xhtml+xml";
}

function isTextualMime(mime: string): boolean {
  return (
    mime === "" ||
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime.endsWith("+json") ||
    mime === "application/xml" ||
    mime.endsWith("+xml") ||
    mime === "application/javascript" ||
    mime === "application/x-javascript"
  );
}

function mimeType(contentType: string): string {
  return contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

/**
 * Whether an address is on this computer or the network it sits on by its
 * host alone. A public name can stand for one too, which only looking it up
 * tells (`standsForPublic`).
 */
function isLocalUrl(raw: string): boolean {
  const url = parseHttpUrl(raw);
  if (!url) {
    return false;
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return isIP(host) === 0
    ? !host.includes(".") || LOCAL_NAME.test(host)
    : isPrivateAddress(host);
}

/** Names that stand for this computer or one on its network, never a site. */
const LOCAL_NAME = /\.(?:home\.arpa|internal|lan|local|localhost|test)$/;

/**
 * Whether every address a host stands for is a public one. A name that does
 * not resolve is no public address: a command ahead may be what makes it
 * resolve, a tunnel or a VPN coming up.
 */
async function standsForPublic(
  url: URL,
  signal: AbortSignal,
): Promise<boolean> {
  const address = await untilAborted(publicAddressOf(url.hostname), signal);
  return address !== undefined;
}

function parseHttpUrl(raw: string): undefined | URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  return url.protocol === "http:" || url.protocol === "https:"
    ? url
    : undefined;
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<{ error: string; ok: false } | { ok: true; text: string }> {
  if (!response.body) {
    return { error: "Response had no body.", ok: false };
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return {
        error: `Response too large (exceeds ${maxBytes} bytes).`,
        ok: false,
      };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const contentType = response.headers.get("content-type") ?? "";
  const charset =
    charsetFrom(contentType) ??
    (isHtmlMime(mimeType(contentType)) ? charsetInMeta(bytes) : undefined);
  return { ok: true, text: decodeBytes(bytes, charset) };
}

function requestHeaders(
  userAgent: string,
  acceptLanguage: string,
): Record<string, string> {
  return {
    Accept:
      "text/markdown;q=1.0, text/html;q=0.9, text/plain;q=0.8, application/json;q=0.8, */*;q=0.1",
    "Accept-Language": acceptLanguage,
    "User-Agent": userAgent,
  };
}

function unsupportedContentMessage(mime: string): string {
  const label = mime || "unknown";
  if (DOCUMENT_MIMES.has(mime)) {
    return `${TOOL_NAMES.webFetch} cannot read "${label}" documents directly. Download the file into your work folder, \`$${FOLDER_VARIABLES.work}\` (for example \`curl -L -o\`), then open it with \`${TOOL_NAMES.readFile}\`.`;
  }
  return `Unsupported content type "${label}". ${TOOL_NAMES.webFetch} reads text, HTML, and JSON pages. If the page needs JavaScript, a login, or interaction, use the browser instead.`;
}
