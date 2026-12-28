import {
  type ChatId,
  type ReplyError,
  type StoreId,
} from "@instrument-org/workspace/client";

import { formatDuration } from "../lib/format-time";
import { rpcClient } from "../rpc/client";
import { Button } from "./ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { formatVideoTime } from "./video-skim";
import { WarningMark } from "./warning-mark";
import { copying } from "./window/chat-copy-menu";

/**
 * How many errors a reply got past, in its footer, opening a list of what they
 * were: when each happened after the message, what failed, and how long it
 * took. Copying hands another agent each one whole.
 */
export function ReplyErrors({
  chatId,
  errors,
  sessionId,
}: {
  /** The chat the errors are read from to be copied; absent where there is none. */
  chatId: ChatId | undefined;
  errors: readonly ReplyError[];
  sessionId: StoreId.Session | undefined;
}) {
  const count = errors.length === 1 ? "1 error" : `${errors.length} errors`;
  return (
    <Popover>
      <PopoverTrigger
        // Its padding hangs past the row's edge, so the mark lines up with
        // the words above.
        className="-ml-1 flex shrink-0 items-center gap-1 rounded-sm px-1 py-0.5 text-xs whitespace-nowrap text-warning-700 tabular-nums hover:bg-warning-500/10 aria-expanded:bg-warning-500/10 dark:text-warning-300"
        data-reply-errors
      >
        <WarningMark className="size-3.5" />
        {count}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex w-95 flex-col p-0"
        maxHeight="24rem"
        side="top"
      >
        <h3 className="px-3.5 pt-3 pb-1 text-sm font-semibold">{count}</h3>
        <ul className="min-h-0 flex-1 overflow-y-auto scroll-fade-y px-3.5">
          {errors.map((error) => (
            <li
              className="grid grid-cols-[2.25rem_1fr_auto] gap-x-2.5 py-1.5 text-xs"
              key={error.partId ?? error.messageId}
            >
              <span className="text-muted-foreground tabular-nums">
                {formatVideoTime(error.afterMs / 1000)}
              </span>
              <div className="min-w-0">
                <div className="font-medium">{error.title}</div>
                {error.asked && (
                  <div
                    className="truncate text-muted-foreground"
                    title={error.asked}
                  >
                    {error.asked}
                  </div>
                )}
                {error.said && (
                  <div className="line-clamp-3 wrap-anywhere text-muted-foreground">
                    {error.said}
                  </div>
                )}
              </div>
              <span className="text-muted-foreground tabular-nums">
                {error.lastedMs !== undefined && formatDuration(error.lastedMs)}
              </span>
            </li>
          ))}
        </ul>
        {chatId !== undefined && sessionId !== undefined && (
          <div className="px-3.5 pt-1.5 pb-3">
            <Button
              onClick={() => {
                void copying(
                  async () => {
                    const text =
                      await rpcClient.workspace.chats.errorsForAgent.call({
                        errors: errors.map(({ messageId, partId, title }) => ({
                          messageId,
                          partId,
                          title,
                        })),
                        id: chatId,
                        sessionId,
                      });
                    await navigator.clipboard.writeText(text);
                  },
                  {
                    done: "Copied for an agent",
                    failed: "Couldn’t copy it for an agent",
                  },
                );
              }}
              size="xs"
              variant="outline"
            >
              Copy for an agent
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
