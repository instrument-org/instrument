import {
  type InboxBatch,
  type InboxMessage,
} from "../../lib/workspace-host/internal/inbox";

let posted = 0;

/**
 * `messages` as the next batch main posts the host's inbox in this
 * process, numbered after the last one this made, as main numbers a run's
 * batches from 1, so the inbox applies it once those before it have.
 */
export function nextInboxBatch(messages: InboxMessage[]): InboxBatch {
  posted += 1;
  return { messages, seq: posted };
}
