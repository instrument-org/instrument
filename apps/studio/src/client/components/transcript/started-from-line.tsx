import { type SessionMessagePart } from "@instrument-org/workspace/client";

import { ChatTitleLink } from "./chat-title-link";

/**
 * The quiet line under a chat's opening message when Instrument wrote it in
 * another chat, naming that chat, whose title opens it.
 */
export function StartedFromLine({
  part,
}: {
  part: Extract<SessionMessagePart.DataPart, { type: "data-startedFromChat" }>;
}) {
  return (
    <p className="flex justify-end pr-1 text-xs text-muted-foreground select-none">
      <span className="min-w-0 truncate">
        Started from{" "}
        <ChatTitleLink chat={part.data.chat} title={part.data.title} />
      </span>
    </p>
  );
}
