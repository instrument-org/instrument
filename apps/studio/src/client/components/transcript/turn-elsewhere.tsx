import { type ChatNote } from "@/client/components/billing/chat-note";
import { ReplyNote, ReplyNoteButton } from "@/client/components/reply-note";
import { type WorkspaceDevice } from "@/client/components/settings/computers-section";
import { formatElapsed } from "@/client/lib/format-time";
import { thisComputerInLine } from "@/client/components/computer-picker";
import { osConventions } from "@/client/lib/utils";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Button } from "@/client/components/ui/button";
import { type Draft } from "@/shared/drafts";
import { isInside } from "@/shared/window/host-path";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  type ChatId,
  opensTurn,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { ArrowsLeftRightIcon } from "@phosphor-icons/react/ArrowsLeftRight";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { LaptopIcon } from "@phosphor-icons/react/Laptop";
import { MoonIcon } from "@phosphor-icons/react/Moon";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { skipToken, useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";

import { ArrivingWords } from "../arriving-words";
import { ChatLineIcon } from "../chat-line";
import { WorkingMark } from "../icons/working-mark";
import { ShimmerSweep } from "../shimmer-sweep";
import { RowLine } from "./activity-row";
import { useTicking } from "./time";

/** Where the chat's turn asked of another computer stands, as the workspace reads it. */
export type TurnElsewhere = NonNullable<
  RPCOutput["workspace"]["chats"]["live"]["turnElsewhere"] extends AsyncIterable<
    infer State
  >
    ? State
    : never
>;

/** How long another computer is asleep before Run here is offered. */
const ASLEEP_OFFER_MS = 2 * 60 * 1000;

/**
 * The chat's turn on another computer, while it has something to say:
 * whether or not this computer offers to run chats on others, since one
 * begun there is the chat's all the same.
 */
export function useTurnElsewhere(
  chatId: ChatId | undefined,
): TurnElsewhere | undefined {
  const { data } = useQuery(
    rpcClient.workspace.chats.live.turnElsewhere.experimental_liveOptions({
      input: chatId === undefined ? skipToken : { id: chatId },
    }),
  );
  return data ?? undefined;
}

/**
 * Whether the computer a turn waits on has been asleep or closed for
 * `ASLEEP_OFFER_MS`, as its `status.json` says.
 */
export function isAsleepAWhile(
  computer: WorkspaceDevice | undefined,
  now: number,
): boolean {
  const state = computer?.state;
  return (
    state !== undefined &&
    state.state !== "awake" &&
    now - state.since >= ASLEEP_OFFER_MS
  );
}

/**
 * The chat's end line while its turn waits on, runs on, or is being stopped
 * on another computer, or moves to one: its name, which opens the menu that
 * moves the message, and how long since it was asked. Moving, it says which
 * computer to, and offers not to wait for the one before to stop.
 */
export function TurnElsewhereLine({
  asleep,
  menu,
  name,
  onStartNow,
  turn,
}: {
  /** The computer has been asleep a while, which the mark shows. */
  asleep: boolean;
  /** The menu of computers the name opens; the name alone without it. */
  menu?: ReactNode;
  /** The computer as a line names it. */
  name: string;
  /** Starts a moved message without waiting; absent once pressed. */
  onStartNow?: (() => void) | undefined;
  turn: TurnElsewhere;
}) {
  const now = useTicking(true);
  const clock = (
    <span className="flex shrink-0 translate-y-px items-center text-xs text-faint-foreground tabular-nums">
      {formatElapsed(now - turn.at)}
    </span>
  );
  const quietMark = (Icon: typeof LaptopIcon) => <Icon className="size-4" />;
  const named = menu ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          className="-mx-1 flex min-w-0 items-center gap-1 rounded-md px-1 hover:bg-accent data-[state=open]:bg-accent"
          type="button"
        >
          <span className="truncate">{name}</span>
          <CaretDownIcon className="size-2.5 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      {menu}
    </DropdownMenu>
  ) : (
    <span className="truncate">{name}</span>
  );
  switch (turn.status) {
    case "waiting": {
      return (
        <ElsewhereRow mark={quietMark(asleep ? MoonIcon : LaptopIcon)}>
          <span className="flex min-w-0 items-center gap-1">
            <span className="shrink-0">Waiting for</span>
            {named}
          </span>
          {!asleep && clock}
        </ElsewhereRow>
      );
    }
    case "running": {
      return (
        <ElsewhereRow mark={<WorkingMark />}>
          <span className="flex min-w-0 items-center gap-1">
            <span className="brand-shiny-text shrink-0">
              <ArrivingWords text="Running on" />
              <ShimmerSweep text="Running on" />
            </span>
            {named}
          </span>
          {clock}
        </ElsewhereRow>
      );
    }
    case "stopping": {
      return (
        <RowLine label={`Stopping on ${name}…`} mark={quietMark(LaptopIcon)} />
      );
    }
    case "switching": {
      return (
        <ElsewhereRow mark={quietMark(ArrowsLeftRightIcon)}>
          <span className="truncate">Switching to {name}…</span>
          {clock}
          {onStartNow && (
            <Button
              className="ml-1"
              onClick={onStartNow}
              size="xs"
              variant="outline"
            >
              Run on {name} now
            </Button>
          )}
        </ElsewhereRow>
      );
    }
    default: {
      return null;
    }
  }
}

/** One line at the chat's end, whose words can hold controls of their own. */
function ElsewhereRow({
  children,
  mark,
}: {
  children: ReactNode;
  mark: ReactNode;
}) {
  return (
    <div className="flex h-7 min-w-0 items-center gap-2 text-sm text-muted-foreground select-none">
      <ChatLineIcon>{mark}</ChatLineIcon>
      {children}
    </div>
  );
}

/**
 * What came of a turn a computer refused, as the note over the box says it,
 * by the reason that computer gave.
 */
function refusedTitle(
  name: string,
  turn: TurnElsewhere,
  { fromName, modelName }: { fromName: string; modelName: string | undefined },
): string {
  switch (turn.reason) {
    case "expired": {
      return `${name} got the message too late`;
    }
    case "finished": {
      return `${fromName} finished before it could stop`;
    }
    case "future": {
      return `${name}’s clock is off`;
    }
    case "missing-file": {
      return `The attached files didn’t reach ${name}`;
    }
    case "no-model": {
      return modelName
        ? `${name} doesn’t have ${modelName}`
        : `${name} has no default model`;
    }
    case "unknown-kind": {
      return `${name} needs to update Instrument`;
    }
    default: {
      return `${name} couldn’t run this message`;
    }
  }
}

/** A computer's name as a line that opens with it has it: “This Mac”. */
function atLineStart(name: string): string {
  return name === thisComputerInLine() ? osConventions().computer : name;
}

/**
 * The note over the reply box about a turn asked of another computer that
 * needs the person: the computer asleep a while, the turn refused there,
 * or no answer. Run here runs it on this computer, gone once pressed;
 * Choose model picks another of that computer's models where it lists any;
 * Try again asks once more. A message moved from a computer that finished
 * it first offers to run on the new one too. One moved here that this
 * computer refused (`here`) has a single way on: a model to choose while the
 * chat's is missing here, and to run once it is not.
 */
export function turnElsewhereNote({
  asleep,
  canChooseModel,
  here,
  isRunningHere,
  modelName,
  name,
  onChooseModel,
  onRunHere,
  onTryAgain,
  fromName,
  offer,
  onDismiss,
  turn,
}: {
  asleep: boolean;
  /** The computer lists models this build reads, one of which can be chosen. */
  canChooseModel: boolean;
  /** Set for a turn this computer refused: whether the chat's model is on it now. */
  here?: { hasModel: boolean } | undefined;
  /** What the model it was asked for on is called. */
  modelName?: string | undefined;
  /** The computer the message was moved from, for one moved. */
  fromName: string;
  /** Another computer awake to run it, beside this one. */
  offer?: { name: string; onRun: () => void } | undefined;
  /** Puts away the note of a message whose first computer finished it. */
  onDismiss: () => void;
  /** Run here was pressed and its turn has not begun yet. */
  isRunningHere: boolean;
  name: string;
  onChooseModel: () => void;
  onRunHere: () => void;
  onTryAgain: () => void;
  turn: TurnElsewhere;
}): ChatNote | undefined {
  const refused = refusedTitle(atLineStart(name), turn, {
    fromName: atLineStart(fromName),
    modelName,
  });
  if (turn.status === "refused" && here && turn.reason !== "finished") {
    const lacksModel = turn.reason === "no-model" && !here.hasModel;
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton
              kind="filled"
              onClick={lacksModel ? onChooseModel : onRunHere}
            >
              {lacksModel ? "Choose model" : "Run here"}
            </ReplyNoteButton>
          }
          icon={lacksModel ? WarningIcon : LaptopIcon}
          tone={lacksModel ? "warn" : "neutral"}
        >
          {turn.reason === "no-model" && !lacksModel
            ? `${atLineStart(name)} couldn’t run this message`
            : refused}
        </ReplyNote>
      ),
    };
  }
  // The one way on where the other computer has no model and none can be
  // chosen for it from here.
  const isRunHereLead =
    turn.status === "refused" && turn.reason === "no-model" && !canChooseModel;
  const runHere = isRunningHere ? undefined : (
    <ReplyNoteButton
      kind={isRunHereLead ? "filled" : "outlined"}
      onClick={onRunHere}
    >
      Run here
    </ReplyNoteButton>
  );
  if (turn.status === "waiting" && asleep) {
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <>
              {runHere}
              {offer && !isRunningHere && (
                <ReplyNoteButton onClick={offer.onRun}>
                  Run on {offer.name}
                </ReplyNoteButton>
              )}
            </>
          }
          icon={MoonIcon}
          line={
            offer
              ? "If it wakes up after you switch, you might get two replies."
              : "If it wakes up after you run this here, you might get two replies."
          }
          tone="neutral"
        >
          {name} is asleep
        </ReplyNote>
      ),
    };
  }
  if (turn.status === "refused" && turn.reason === "finished") {
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <ReplyNoteButton onClick={onTryAgain}>
              Run on {name} too
            </ReplyNoteButton>
          }
          icon={LaptopIcon}
          onDismiss={onDismiss}
          tone="neutral"
        >
          {refused}
        </ReplyNote>
      ),
    };
  }
  if (turn.status === "refused" && turn.reason === "no-model") {
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <>
              {runHere}
              {canChooseModel && (
                <ReplyNoteButton kind="filled" onClick={onChooseModel}>
                  Choose model
                </ReplyNoteButton>
              )}
            </>
          }
          icon={WarningIcon}
          tone="warn"
        >
          {refused}
        </ReplyNote>
      ),
    };
  }
  if (turn.status === "refused" || turn.status === "unanswered") {
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={
            <>
              {runHere}
              <ReplyNoteButton kind="filled" onClick={onTryAgain}>
                Try again
              </ReplyNoteButton>
            </>
          }
          icon={LaptopIcon}
          tone="neutral"
        >
          {turn.status === "refused"
            ? refused
            : `${atLineStart(name)} didn’t answer`}
        </ReplyNote>
      ),
    };
  }
  return undefined;
}

/**
 * The name of the first thing a draft takes that is only on this computer,
 * outside the Instrument folder, which another computer can't be sent: a
 * file or folder given to it, or a file a place was marked in.
 */
export function onlyHereName(
  draft: Pick<Draft, "asks" | "attached"> | undefined,
  workspaceFolder: string,
): string | undefined {
  const outside = [
    ...(draft?.attached ?? []).map((item) => item.path),
    ...(draft?.asks ?? []).map((ask) => ask.path),
  ].find((at) => !isInside(at, workspaceFolder));
  return outside === undefined ? undefined : lastName(outside);
}

/**
 * What the chat's newest message takes from outside the Instrument folder,
 * which keeps it on the computer it was sent on: such a file or folder is
 * named by its absolute path, where one in the folder is named by its place
 * there and a copy by its place in the chat.
 */
export function keptHereBy(
  messages: readonly TranscriptMessage[],
  workspaceFolder: string,
): "file" | "folder" | undefined {
  const isOutside = (at: string) =>
    /^([/\\]|[a-z]:[/\\])/i.test(at) && !isInside(at, workspaceFolder);
  const parts = messages.findLast(opensTurn)?.parts ?? [];
  for (const part of parts) {
    if (part.type === "data-attachments") {
      if (part.data.files.some((file) => isOutside(file.filePath))) {
        return "file";
      }
      if (part.data.folders?.some((folder) => isOutside(folder.path))) {
        return "folder";
      }
    }
    if (
      part.type === "data-asks" &&
      part.data.asks.some((ask) => isOutside(ask.file.path))
    ) {
      return "file";
    }
  }
  return undefined;
}

/** The last name of a path, whichever way it is written. */
function lastName(at: string): string {
  return (
    at
      .replace(/[/\\]+$/, "")
      .split(/[/\\]/)
      .at(-1) ?? at
  );
}

/**
 * The note over the reply box when a file or folder the message takes is
 * only on this computer, which holds the send for another computer until it
 * runs here.
 */
export function onlyHereNote({
  fileName,
  name,
  onRunHere,
}: {
  fileName: string;
  name: string;
  onRunHere: () => void;
}): ChatNote {
  return {
    holdsSend: true,
    rank: "stop",
    render: ({ nudge }) => (
      <ReplyNote
        action={
          <ReplyNoteButton kind="filled" onClick={onRunHere}>
            Run here
          </ReplyNoteButton>
        }
        icon={WarningIcon}
        line={`Move it into your Instrument folder to send this to ${name}.`}
        nudge={nudge}
        tone="warn"
      >
        “{fileName}” is only on {thisComputerInLine()}
      </ReplyNote>
    ),
  };
}
