import { Button } from "@/client/components/ui/button";
import { type FeedbackTag } from "@/shared/problem-reports";
import { APP_NAME } from "@instrument-org/shared";
import {
  type ChatId,
  type PersonFiles,
  savedFilesOf,
  type Turn,
} from "@instrument-org/workspace/client";
import { StopCircleIcon } from "@phosphor-icons/react/StopCircle";
import { createContext, use } from "react";

import { FilePathsGrid } from "../agent-files-block";
import { ChatLine } from "../chat-line";
import { MarkdownChatContext } from "../markdown-chat-context";

/** What stands under a stopped turn: the line that says so and the files it saved. */
export interface Stopped {
  /** Opens Send feedback about the chat with the topic picked; absent when the person has Ask for feedback off. */
  onSendFeedback?: (tag: FeedbackTag) => void;
  /** Which files are the person's, which the ones it saved are picked by. */
  personFiles?: PersonFiles | undefined;
}

/** Given by a chat around its own transcript while the person's Stop holds. */
export const StoppedContext = createContext<Stopped | undefined>(undefined);

const ANSWERS: readonly { label: string; tag: FeedbackTag }[] = [
  { label: "Too slow", tag: "slow" },
  { label: "Wrong direction", tag: "bad" },
  { label: "Something else", tag: "other" },
];

/**
 * Says under a chat's last turn that the person stopped it, and asks what went
 * wrong. An answer opens Send feedback with its topic picked. It goes once the
 * chat starts again, since a chat reads only its newest stop and nothing ties
 * that to a turn.
 */
export function StoppedLine() {
  const stopped = use(StoppedContext);
  if (!stopped) {
    return null;
  }
  const { onSendFeedback } = stopped;
  return (
    <ChatLine className="select-none" icon={<StopCircleIcon />}>
      {onSendFeedback ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2.5">
          <span>You stopped {APP_NAME}. What went wrong?</span>
          <span className="-my-1 flex flex-wrap items-center gap-1">
            {ANSWERS.map(({ label, tag }) => (
              <Button
                key={tag}
                onClick={() => {
                  onSendFeedback(tag);
                }}
                size="compact"
                variant="secondary"
              >
                {label}
              </Button>
            ))}
          </span>
        </div>
      ) : (
        <>You stopped {APP_NAME}.</>
      )}
    </ChatLine>
  );
}

/**
 * The files the chat's last turn had saved for the person when they stopped it
 * (`savedFilesOf`). None while no stop holds.
 */
export function useStoppedFiles(turn: Pick<Turn, "rows">): string[] {
  const stopped = use(StoppedContext);
  return stopped ? savedFilesOf(turn, stopped.personFiles) : [];
}

/**
 * Those files as the cards a finished reply hands its files over in, since the
 * reply that would have named them never came.
 */
export function StoppedFiles({
  chatId,
  paths,
  turnId,
}: {
  chatId: ChatId;
  paths: string[];
  turnId: Turn["id"];
}) {
  return (
    <MarkdownChatContext value={{ assetVersion: turnId, chatId }}>
      <FilePathsGrid chatColumn className="my-0" paths={paths} />
    </MarkdownChatContext>
  );
}
