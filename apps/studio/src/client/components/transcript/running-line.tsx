import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import { formatElapsed } from "@/client/lib/format-time";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { useRef, useState } from "react";

import { WorkingMark } from "../icons/working-mark";
import { MidDot, RowLine } from "./activity-row";
import { ROW_GAP } from "./card-motion";
import { type RunningItem, runningWorkLabel } from "./running-work";
import { RunningWorkList } from "./running-work-list";
import { useTicking } from "./time";

/**
 * The room the line takes under the chat's last turn: its row (`RowLine`'s
 * `h-7`) and the row gap above it, where that turn's Thinking stood.
 */
export const RUNNING_LINE_ROOM = 28 + ROW_GAP;

/** How long the oldest of what still runs has been going. */
function longestRun(items: readonly RunningItem[], now: number): number {
  return now - Math.min(...items.map((item) => item.startedAt.getTime()));
}

/**
 * What of the chat still runs once its own turn has ended, as one line at the
 * chat's end: the working mark while a task works, how many tasks and
 * commands, and how long the oldest has run. Pressing it lists each one, with
 * its own Stop.
 *
 * With only commands running, the mark is a terminal window and nothing moves:
 * a job outliving its call is not the agent still at work.
 */
export function RunningLine({ items }: { items: readonly RunningItem[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const now = useTicking(true);
  const hasTask = items.some((item) => item.kind === "task");
  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverAnchor asChild>
        <div className="self-start" ref={anchor}>
          <RowLine
            isLive={hasTask}
            isOpen={isOpen}
            label={runningWorkLabel(items)}
            mark={
              hasTask ? (
                <WorkingMark />
              ) : (
                <TerminalWindowIcon className="size-4 text-muted-foreground" />
              )
            }
            onClick={() => {
              setIsOpen((open) => !open);
            }}
            right={
              <>
                <MidDot />
                {formatElapsed(longestRun(items, now))}
              </>
            }
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-110 overflow-y-auto rounded-2xl p-1 scroll-fade-none"
        maxHeight="420px"
        // The line itself toggles the list, so a press on it is no press outside.
        onInteractOutside={(event) => {
          if (
            event.target instanceof Node &&
            anchor.current?.contains(event.target)
          ) {
            event.preventDefault();
          }
        }}
      >
        <RunningWorkList
          items={items}
          now={now}
          onOpenTask={() => {
            setIsOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
