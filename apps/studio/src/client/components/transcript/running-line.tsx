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
import {
  type RunningItem,
  runningWorkLabel,
  type VideoSpacePlaces,
} from "./running-work";
import { RunningWorkList } from "./running-work-list";
import { useTicking } from "./time";
import { useShowRow } from "./use-show-row";
import { boxSelector } from "./video-space";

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
 * chat's end: the working mark while a task works or a video is being made,
 * how many of each, and how long the oldest has run. A video alone is named
 * too, and pressing it goes up to the video's space. Pressing it otherwise
 * lists each one, with its own Stop where it has one.
 *
 * With only commands running, the mark is a terminal window and nothing moves:
 * a job outliving its call is not the agent still at work.
 */
export function RunningLine({
  items,
  videoSpaces,
}: {
  items: readonly RunningItem[];
  videoSpaces: VideoSpacePlaces;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const now = useTicking(true);
  const isWorking = items.some((item) => item.kind !== "command");
  const only = items.length === 1 ? items[0] : undefined;
  const showRow = useShowRow();
  /** The turn a video's space is in; one a task asked for has none here. */
  const spaceTurn = (item: RunningItem) =>
    item.kind === "video" ? videoSpaces.get(item.id)?.turn : undefined;
  const showSpace = (item: RunningItem) => {
    const turn = spaceTurn(item);
    if (turn !== undefined) {
      setIsOpen(false);
      void showRow(anchor.current, { selector: boxSelector(item.id), turn });
    }
  };
  const jumpsTo = only && spaceTurn(only) !== undefined ? only : undefined;
  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverAnchor asChild>
        <div className="self-start" ref={anchor}>
          <RowLine
            isJump={jumpsTo !== undefined}
            isLive={isWorking}
            isOpen={isOpen}
            label={runningWorkLabel(items)}
            mark={
              isWorking ? (
                <WorkingMark />
              ) : (
                <TerminalWindowIcon className="size-4 text-muted-foreground" />
              )
            }
            onClick={() => {
              if (jumpsTo) {
                showSpace(jumpsTo);
              } else {
                setIsOpen((open) => !open);
              }
            }}
            right={
              <>
                {only?.kind === "video" && (
                  <>
                    <MidDot />
                    <span className="mr-1 max-w-60 truncate">{only.title}</span>
                  </>
                )}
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
          hasSpace={(item) => spaceTurn(item) !== undefined}
          items={items}
          now={now}
          onShowSpace={showSpace}
          onOpenTask={() => {
            setIsOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
