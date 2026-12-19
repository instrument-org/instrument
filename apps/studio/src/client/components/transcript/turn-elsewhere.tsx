import { featuresAtom } from "@/client/atoms/features";
import { type ChatNote } from "@/client/components/billing/chat-note";
import { ReplyNote, ReplyNoteButton } from "@/client/components/reply-note";
import { type WorkspaceDevice } from "@/client/components/settings/computers-section";
import { formatElapsed } from "@/client/lib/format-time";
import { osConventions } from "@/client/lib/utils";
import { type Draft } from "@/shared/drafts";
import { isInside } from "@/shared/window/host-path";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { type ChatId } from "@instrument-org/workspace/client";
import { LaptopIcon } from "@phosphor-icons/react/Laptop";
import { MoonIcon } from "@phosphor-icons/react/Moon";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

import { WorkingMark } from "../icons/working-mark";
import { MidDot, RowLine } from "./activity-row";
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
 * The newest turn this computer asked another one to run in a chat, while it
 * has something to say; read only with the Other Computers flag, which is
 * the only way this computer asks one.
 */
export function useTurnElsewhere(
  chatId: ChatId | undefined,
): TurnElsewhere | undefined {
  const isOn = useAtomValue(featuresAtom).other_computers === true;
  const { data } = useQuery(
    rpcClient.workspace.chats.live.turnElsewhere.experimental_liveOptions({
      input: isOn && chatId !== undefined ? { id: chatId } : skipToken,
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
 * on another computer: its name, and how long since it was asked.
 */
export function TurnElsewhereLine({
  asleep,
  name,
  turn,
}: {
  /** The computer has been asleep a while, which the mark shows. */
  asleep: boolean;
  name: string;
  turn: TurnElsewhere;
}) {
  const now = useTicking(true);
  const clock = (
    <>
      <MidDot />
      {formatElapsed(now - turn.at)}
    </>
  );
  const quietMark = (Icon: typeof LaptopIcon) => (
    <Icon className="size-4 text-muted-foreground" />
  );
  switch (turn.status) {
    case "waiting": {
      return (
        <RowLine
          label={`Waiting for ${name}`}
          mark={quietMark(asleep ? MoonIcon : LaptopIcon)}
          right={asleep ? undefined : clock}
        />
      );
    }
    case "running": {
      return (
        <RowLine
          isLive
          label={`Running on ${name}`}
          mark={<WorkingMark />}
          right={clock}
        />
      );
    }
    case "stopping": {
      return (
        <RowLine label={`Stopping on ${name}…`} mark={quietMark(LaptopIcon)} />
      );
    }
    default: {
      return null;
    }
  }
}

/**
 * What came of a turn another computer refused, as the note over the box
 * says it, by the reason that computer gave.
 */
function refusedTitle(name: string, turn: TurnElsewhere): string {
  switch (turn.reason) {
    case "expired": {
      return `${name} got the message too late`;
    }
    case "future": {
      return `${name}’s clock is off`;
    }
    case "missing-file": {
      return `The attached files didn’t reach ${name}`;
    }
    case "no-model": {
      return turn.model
        ? `${name} doesn’t have ${turn.model.name}`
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

/**
 * The note over the reply box about a turn asked of another computer that
 * needs the person: the computer asleep a while, the turn refused there,
 * or no answer. Run here runs it on this computer, gone once pressed;
 * Choose model picks another of that computer's models where it lists any;
 * Try again asks once more.
 */
export function turnElsewhereNote({
  asleep,
  canChooseModel,
  isRunningHere,
  name,
  onChooseModel,
  onRunHere,
  onTryAgain,
  turn,
}: {
  asleep: boolean;
  /** The computer lists models this build reads, one of which can be chosen. */
  canChooseModel: boolean;
  /** Run here was pressed and its turn has not begun yet. */
  isRunningHere: boolean;
  name: string;
  onChooseModel: () => void;
  onRunHere: () => void;
  onTryAgain: () => void;
  turn: TurnElsewhere;
}): ChatNote | undefined {
  const runHere = isRunningHere ? undefined : (
    <ReplyNoteButton onClick={onRunHere}>Run here</ReplyNoteButton>
  );
  if (turn.status === "waiting" && asleep) {
    return {
      holdsSend: false,
      rank: "quiet",
      render: () => (
        <ReplyNote
          action={runHere}
          icon={MoonIcon}
          line="If it wakes up after you run this here, you might get two replies."
          tone="neutral"
        >
          {name} is asleep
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
              {canChooseModel && (
                <ReplyNoteButton onClick={onChooseModel}>
                  Choose model
                </ReplyNoteButton>
              )}
              {runHere}
            </>
          }
          icon={WarningIcon}
          tone="warn"
        >
          {refusedTitle(name, turn)}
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
              <ReplyNoteButton onClick={onTryAgain}>Try again</ReplyNoteButton>
            </>
          }
          icon={LaptopIcon}
          tone="neutral"
        >
          {turn.status === "refused"
            ? refusedTitle(name, turn)
            : `${name} didn’t answer`}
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
        action={<ReplyNoteButton onClick={onRunHere}>Run here</ReplyNoteButton>}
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

/** This computer as a line names it mid-sentence: “this Mac”. */
function thisComputerInLine(): string {
  return osConventions().computer.replace(/^This /, "this ");
}
