import { isAgentSendable } from "./message-card-sends";
import {
  MESSAGE_FENCE,
  type MessageDraft,
  parseMessage,
} from "./parse-message";

/** One message of a set, by its place among its reply's message fences. */
export interface MessageInSet {
  fence: number;
  /** Whether its fence is still being written. */
  isArriving: boolean;
  message: MessageDraft;
}

/** Messages one card shows together: a thread, or one message to each of several people. */
export interface MessageSet {
  messages: MessageInSet[];
  /** Whether each goes to someone of its own, as emails do, as opposed to all to one place in turn. */
  isOneEach: boolean;
  title?: string;
  together: string[];
}

// A message fence still being written, at the end of the text.
const ARRIVING_FENCE = /^[ \t]*`{3,}[ \t]*message[ \t]*\n(?<body>[\s\S]*)$/m;

/**
 * The sets in a reply: a message whose header has `together:`, and the
 * messages written straight after it with nothing but space between. A
 * prompt, which has a card of its own, ends a set. A `together:` repeated on
 * a message that joins one adds nothing: the first's says it for them all.
 */
export function messageSetsIn(text: string): MessageSet[] {
  const sets: MessageSet[] = [];
  let open: MessageSet | undefined;
  let end = 0;
  let fence = 0;
  const add = (body: string, start: number, isArriving: boolean) => {
    const message = parseMessage(body);
    const joins = open !== undefined && text.slice(end, start).trim() === "";
    if (!isAgentSendable(message)) {
      open = undefined;
    } else if (joins) {
      open?.messages.push({ fence, isArriving, message });
    } else if (message.together) {
      open = {
        isOneEach: false,
        messages: [{ fence, isArriving, message }],
        ...(message.title ? { title: message.title } : {}),
        together: message.together,
      };
      sets.push(open);
    } else {
      open = undefined;
    }
    fence += 1;
  };
  for (const match of text.matchAll(MESSAGE_FENCE)) {
    add(match.groups?.body ?? "", match.index, false);
    end = match.index + match[0].length;
  }
  const arriving = ARRIVING_FENCE.exec(text.slice(end));
  if (arriving) {
    add(arriving.groups?.body ?? "", end + arriving.index, true);
  }
  for (const set of sets) {
    const [first, ...rest] = set.messages;
    const firstTo = first?.message.to ?? "";
    // A reply in a thread may name its place after the channel: `#help (reply)`.
    set.isOneEach =
      first?.message.kind === "email" ||
      rest.some(
        ({ message: { to } }) =>
          to !== undefined && !(firstTo && to.startsWith(firstTo)),
      );
  }
  return sets;
}
