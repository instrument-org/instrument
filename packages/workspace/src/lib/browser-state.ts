import { ok, safeTry } from "neverthrow";

import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { ChatReads } from "./chat-reads";
import { ChatWrites } from "./chat-writes";

/**
 * A browser sitting here is not news, in either direction: it has no state to
 * tell the model about, nothing to resume, and nothing worth putting on screen.
 * `agent-browser` creates a page for any command that needs one, including
 * commands that only read state, so a target can exist for a whole session
 * without a page ever being asked for.
 */
export const BLANK_PAGE_URL = "about:blank";

/** How many hosts a session remembers; a long crawl keeps its newest. */
const VISITED_HOSTS_MAX = 40;

/** The hosts with one more visit at the end, that host said once. */
function withVisit(hosts: string[], url: string): string[] {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return hosts;
  }
  if (host === "") {
    return hosts;
  }
  const rest = hosts.filter((known) => known !== host);
  return [...rest, host].slice(-VISITED_HOSTS_MAX);
}

/**
 * Add the hosts of pages a session's work is on to what it has visited, its
 * `sites` record: a chat's task works in tabs of the chat, opened behind
 * whatever the user has up, so the hosts are what is the session's to
 * record. A host is kept rather than a page: the pages are too many to keep
 * and too many to draw, and a host is the mark a person recognizes.
 */
export function recordVisitedHosts({
  sessionId,
  chatId,
  urls,
}: {
  sessionId: StoreId.Session;
  chatId: ChatId;
  urls: string[];
}) {
  return safeTry(async function* () {
    const current = yield* ChatReads.sites({ chatId, sessionId });
    const known = new Set(current);
    // Every command runs through here with every tab it holds, so only a host
    // the session has not been on is worth a write; one it has been on stays
    // where its first visit put it. A blank page or a file has no host.
    const fresh = urls.filter((url) => {
      const host = hostnameOf(url);
      return host !== "" && !known.has(host);
    });
    if (fresh.length === 0) {
      return ok(undefined);
    }
    let visited = current;
    for (const url of fresh) {
      visited = withVisit(visited, url);
    }
    yield* ChatWrites.sites(chatId, sessionId, visited);
    return ok(undefined);
  });
}

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
}
