import { getHistoryStore } from "@/electron-main/browser-view/history-store";
import {
  fetchPageTitle,
  isPublicPage,
} from "@/electron-main/browser-view/page-title-fetch";
import { logger } from "@/electron-main/lib/electron-logger";
import { hostedPageOf } from "@/electron-main/lib/hosted-page";
import {
  electronDefaultUserAgent,
  normalizeUserAgent,
} from "@/electron-main/lib/user-agent";
import { splitLinks } from "@/shared/link-text";
import { type ChatId, type StoreId } from "@instrument-org/workspace/electron";
import { unique } from "radashi";

/** How many of one message's links are asked for their titles. */
const MAX_LINKS_PER_MESSAGE = 5;

/** How many hosted pages one turn's replies are given titles for. */
const MAX_PAGES_PER_TURN = 20;

const asking = new Set<string>();

/**
 * Looks up the title of each page a person's sent message links to by its
 * bare address, so the message draws the link as the page's name.
 *
 * Any public page, since the person chose these, and the agent usually opens
 * them next anyway. One request a page, from this computer, with no cookies;
 * a page a tab has opened already has its title.
 */
export function lookUpSentLinkTitles(text: string) {
  lookUpTitles(
    bareLinksIn(text)
      .filter(isPublicPage)
      .map((url) => ({ from: url, url })),
    MAX_LINKS_PER_MESSAGE,
  );
}

/**
 * Looks up the title of each hosted Instrument page a turn's replies link to
 * by its bare address.
 *
 * Only those pages. Any other link in a reply is never asked about: loading an
 * address the agent copied from an email can use up a one-time link or tell
 * its sender it was read, and a page the agent read can steer it into writing
 * an address that carries what it read. A hosted page's request goes to
 * Instrument's own host and is rebuilt from the page's id and link token
 * (`hostedPageOf`), so nothing else written in the address is sent.
 */
export function lookUpReplyLinkTitles(texts: readonly string[]) {
  lookUpTitles(
    unique(texts.flatMap(bareLinksIn)).flatMap((url) => {
      const from = hostedPageOf(url);
      return from === undefined ? [] : [{ from, url }];
    }),
    MAX_PAGES_PER_TURN,
  );
}

/** What a turn wrote, as `startReplyLinkTitles` reads it. */
interface TurnMessage {
  parts: readonly { text?: unknown; type: string }[];
  role: string;
}

/**
 * Titles the hosted pages in each turn's replies as the turn ends, until the
 * answer is called.
 */
export function startReplyLinkTitles({
  lookUp = lookUpReplyLinkTitles,
  messagesIn,
  turnEnds,
}: {
  lookUp?: (texts: readonly string[]) => void;
  messagesIn: (ended: {
    id: ChatId;
    sessionId: StoreId.Session;
  }) => Promise<readonly TurnMessage[]>;
  turnEnds: (
    signal: AbortSignal,
  ) => AsyncIterable<{ id: ChatId; sessionId: StoreId.Session }>;
}): () => void {
  const log = logger.scope("link-titles");
  const stop = new AbortController();
  void (async () => {
    for await (const ended of turnEnds(stop.signal)) {
      try {
        lookUp(replyTexts(await messagesIn(ended)));
      } catch (error) {
        log.warn(`Could not read the replies of ${ended.id}`, error);
      }
    }
  })().catch((error: unknown) => {
    if (!stop.signal.aborted) {
      log.error("Stopped hearing turns end", error);
    }
  });
  return () => {
    stop.abort();
  };
}

/** The words of the replies since the last message that started a turn. */
function replyTexts(messages: readonly TurnMessage[]): string[] {
  const start = messages.findLastIndex((message) => message.role === "user");
  return messages
    .slice(start + 1)
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" && typeof part.text === "string"
          ? [part.text]
          : [],
      ),
    );
}

function bareLinksIn(text: string): string[] {
  return unique(
    splitLinks(text).flatMap((segment) =>
      segment.type === "link" && segment.label === segment.href
        ? [segment.href]
        : [],
    ),
  );
}

/** Asks for the title of each link at `from`, and keeps it as the title of `url`. */
function lookUpTitles(links: { from: string; url: string }[], max: number) {
  const store = getHistoryStore();
  const userAgent = normalizeUserAgent(electronDefaultUserAgent());
  const untitled = links
    .filter(({ url }) => !asking.has(url) && !store.titleOf(url))
    .slice(0, max);
  for (const { from, url } of untitled) {
    asking.add(url);
    void fetchPageTitle(from, userAgent)
      .then((title) => {
        if (title) {
          store.setFetchedTitle(url, title, Date.now());
        }
      })
      .catch((error: unknown) => {
        logger.info("[link-titles] no title for a link", {
          error: String(error),
          host: URL.parse(url)?.hostname,
        });
      })
      .finally(() => {
        asking.delete(url);
      });
  }
}
