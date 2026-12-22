import { rpcClient } from "@/client/rpc/client";
import { formatElapsed } from "@/client/lib/format-time";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type RunAsk,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { MinusIcon } from "@phosphor-icons/react/Minus";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { WorkingMark } from "./icons/working-mark";
import { MarkdownDetail, OpenDetailButton } from "./markdown-detail";
import {
  BashCommandPreview,
  BashCommandSection,
} from "./message-part/bash-command-section";
import { isFailedBashExitCode } from "./message-part/bash-exit-status";
import { ToolCard, ToolCardSection } from "./message-part/tool-card";
import { IconMark, MidDot, RowLine } from "./transcript/activity-row";
import { useKeptOpen } from "./transcript/kept-open";
import { useTicking } from "./transcript/time";
import { useReleaseAutoScroll } from "./transcript-scroll-context";
import { Button } from "./ui/button";
import { WarningMark } from "./warning-mark";

const onAnswerError = {
  onError: (error: Error) => {
    toast.error("Couldn’t send your answer", { cause: error });
  },
};

/** The button that runs a card's command: the agent's word or two, or Run. */
function actionOf(ask: { action?: string }): string {
  return ask.action ?? "Run";
}

/**
 * A step the agent prepared for the person to set off (`instrument card
 * run`), drawn as a step that has not run yet: a dashed mark, what tapping
 * does, the agent's line on why, then Not now and the button named for the
 * action. A small caret beside the title opens the command in place, there
 * for whoever wants it rather than asking to be read. What the command acts
 * on, when the agent gave it to check, is open under the reason with the
 * buttons at the card's foot. Either answer comes
 * from any device; the computer that asked runs it, in the chat's own shell,
 * and the card goes while it does.
 */
export function RunAskCard({
  ask,
  chatId,
  stackControls,
}: {
  ask: RunAsk;
  chatId: ChatId;
  stackControls: ReactNode;
}) {
  const [isCommandShown, setCommandShown] = useState(false);
  const answer = useMutation(
    rpcClient.workspace.runCards.answer.mutationOptions(onAnswerError),
  );
  const busy = answer.isPending;
  const waitingThere = ask.answered !== undefined && !ask.answered.taken;
  const send = (decision: "declined" | "run") => {
    answer.mutate({ askId: ask.id, decision, id: chatId });
  };
  const buttons = ask.answerable && !waitingThere && (
    <>
      <Button
        aria-disabled={busy || undefined}
        className="text-muted-foreground"
        onClick={
          busy
            ? undefined
            : () => {
                send("declined");
              }
        }
        size="sm"
        variant="ghost"
      >
        Not now
      </Button>
      <Button
        aria-disabled={busy || undefined}
        onClick={
          busy
            ? undefined
            : () => {
                send("run");
              }
        }
        size="sm"
        variant="brand"
      >
        {actionOf(ask)}
      </Button>
    </>
  );
  return (
    <div
      className="relative animate-in rounded-2xl border border-border bg-card py-3 pr-3 pl-3.5 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none"
      data-run-ask={ask.id}
    >
      {/* Narrow, the buttons go under the words rather than beside them. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5">
        <span
          aria-hidden
          className="size-4 rounded-full border-[1.5px] border-dashed border-muted-foreground/50"
        />
        <span className="flex min-w-0 items-center gap-1">
          <span className="min-w-0 truncate text-sm font-medium">
            {ask.title}
          </span>
          <button
            aria-expanded={isCommandShown}
            aria-label="Show command"
            className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground/60 outline-none hover:text-foreground focus-visible:outline-[2px] focus-visible:outline-ring/50 focus-visible:[outline-style:solid]"
            onClick={() => {
              setCommandShown(!isCommandShown);
            }}
            type="button"
          >
            <CaretDownIcon
              className={cn(
                "size-3 transition duration-150",
                isCommandShown && "rotate-180",
              )}
            />
          </button>
        </span>
        <span
          className={cn(
            "flex items-center justify-end gap-2 empty:hidden",
            ask.detail === undefined
              ? "col-start-3 row-span-2 row-start-1 @max-sm/asks:order-last @max-sm/asks:col-span-3 @max-sm/asks:col-start-1 @max-sm/asks:row-span-1 @max-sm/asks:row-start-auto @max-sm/asks:mt-2"
              : "order-last col-span-3 col-start-1 mt-2.5",
          )}
        >
          {stackControls}
          {buttons ? (
            <span className="flex items-center gap-1">{buttons}</span>
          ) : null}
        </span>
        <span
          className={cn(
            "col-start-2 text-[13px] text-muted-foreground @max-sm/asks:col-span-2",
            ask.detail !== undefined && "col-span-2",
          )}
        >
          {ask.reason}
        </span>
        {isCommandShown ? (
          <div className="col-span-2 col-start-2 mt-2 rounded-lg bg-muted/50 text-foreground/80 [&_*]:text-[12.5px]">
            <div className="max-h-40 overflow-auto scroll-fade-y px-3 py-2 [&_pre]:break-all [&_pre]:whitespace-pre-wrap">
              <BashCommandPreview command={ask.command} />
            </div>
          </div>
        ) : null}
        {ask.detail === undefined ? null : (
          <RunDetail
            className="col-span-2 col-start-2 mt-2.5 @max-sm/asks:col-span-3 @max-sm/asks:col-start-1"
            markdown={ask.detail}
            title={ask.title}
          />
        )}
        {ask.here ? null : (
          <span className="col-span-2 col-start-2 mt-1 text-xs text-muted-foreground">
            {`Runs on ${ask.computer}`}
          </span>
        )}
        {ask.away && !ask.answered ? (
          <p className="col-span-2 col-start-2 mt-1 text-[13px] text-muted-foreground">
            {`${ask.here ? "This computer" : ask.computer} wasn’t available when you answered on ${ask.away.by}. Please answer again.`}
          </p>
        ) : null}
        {waitingThere && ask.answered ? (
          <p className="col-span-2 col-start-2 mt-1 text-[13px] text-muted-foreground">
            {`You answered from ${ask.answered.by}. ${ask.computer} needs to be on for it to take effect.`}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * What a card's command acts on, as the agent's Markdown, on the ground a
 * `choose` card's detail has: up to a share of the chat's height, so the
 * card's buttons stay in view, and scrolling past it.
 */
function RunDetail({
  className,
  markdown,
  title,
}: {
  className?: string;
  markdown: string;
  title: string;
}) {
  return (
    <div
      className={cn(
        "relative min-w-0 overflow-hidden rounded-xl bg-background ring-1 ring-border/70",
        className,
      )}
      data-detail=""
    >
      <div className="max-h-[min(18rem,calc(var(--conversation-height,40rem)*0.35))] overflow-y-auto scroll-fade-y p-4 pr-11">
        <MarkdownDetail markdown={markdown} />
      </div>
      <OpenDetailButton markdown={markdown} title={title} />
    </div>
  );
}

/** The run card of the chat's whose command runs now, on any computer. */
export function useRunningCard(
  chatId: ChatId,
): (RunAsk & { running: { since: Date } }) | undefined {
  const asks = useQuery(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }),
  ).data;
  return asks?.find(
    (ask): ask is RunAsk & { running: { since: Date } } =>
      ask.kind === "run" && ask.running !== undefined,
  );
}

/**
 * A run card's command at work, as the line at the chat's end: the working
 * mark, the card's title and how long it has run, on another computer with
 * its name.
 */
export function RunningCardLine({
  ask,
}: {
  ask: RunAsk & { running: { since: Date } };
}) {
  const now = useTicking(true);
  return (
    <div className="self-start" data-running-card={ask.id}>
      <RowLine
        isLive
        label={ask.here ? ask.title : `${ask.title} on ${ask.computer}`}
        mark={<WorkingMark />}
        right={
          <>
            <MidDot />
            {formatElapsed(Math.max(0, now - ask.running.since.getTime()))}
          </>
        }
      />
    </div>
  );
}

/** What an answered run card's row says came of it, and the mark it wears. */
function resultOf(data: SessionMessageDataPart.RunAnswerDataPart): {
  mark: ReactNode;
  words: string;
} {
  switch (data.result) {
    case "ran": {
      return isFailedBashExitCode(data.exitCode)
        ? { mark: <WarningMark />, words: "Failed" }
        : {
            mark: (
              <IconMark>
                <CheckIcon className="size-3 text-foreground/70" />
              </IconMark>
            ),
            words: `You pressed ${actionOf(data)}`,
          };
    }
    case "declined": {
      return {
        mark: (
          <IconMark>
            <MinusIcon className="size-3 text-foreground/70" />
          </IconMark>
        ),
        words: "Not now",
      };
    }
    case "stopped": {
      return {
        mark: (
          <IconMark>
            <StopIcon className="size-3 text-foreground/70" />
          </IconMark>
        ),
        words: "Stopped",
      };
    }
    case "timed-out": {
      return { mark: <WarningMark />, words: "Timed out" };
    }
    case "failed": {
      return { mark: <WarningMark />, words: "Couldn’t run" };
    }
    case "interrupted": {
      return { mark: <WarningMark />, words: "Interrupted" };
    }
  }
}

/**
 * A run card once answered, as a step among the turn's steps: its title and
 * what came of it, opening as a call's row does onto the detail the card
 * showed, the command, what it printed and how it exited.
 */
export function RunAnswerNote({
  data,
}: {
  data: SessionMessageDataPart.RunAnswerDataPart;
}) {
  const [chosenOpen, setOpen] = useKeptOpen(`run:${data.ask}`);
  const isOpen = chosenOpen ?? false;
  const releaseAutoScroll = useReleaseAutoScroll();
  const { mark, words } = resultOf(data);
  const output = data.output?.trim() ?? "";
  const isFailed =
    data.result === "ran" ? isFailedBashExitCode(data.exitCode) : true;
  const notes = [
    data.message,
    data.result === "interrupted"
      ? "Instrument quit while this was running. It may have partly run."
      : undefined,
    isFailedBashExitCode(data.exitCode)
      ? `Exit code ${String(data.exitCode)}`
      : undefined,
  ].filter((note) => note !== undefined);
  return (
    <div className="my-1" data-prose-block data-run-note={data.ask}>
      <RowLine
        isOpen={isOpen}
        label={data.title}
        mark={mark}
        onClick={() => {
          releaseAutoScroll();
          setOpen(!isOpen);
        }}
        right={words}
      >
        {isOpen && (
          <div className="my-1">
            {data.detail === undefined ? null : (
              <RunDetail markdown={data.detail} title={data.title} />
            )}
            <ToolCard>
              <BashCommandSection
                borderBottom={output.length > 0 || notes.length > 0}
                collapsedHeight={128}
                command={data.command}
              />
              {output.length > 0 && (
                <ToolCardSection
                  borderBottom={notes.length > 0}
                  collapsedHeight={176}
                  copyText={output}
                  wrappable
                >
                  <pre
                    className={cn(
                      "font-mono text-sm",
                      isFailed
                        ? "text-destructive"
                        : "text-success-700 dark:text-success-300",
                    )}
                  >
                    {output}
                  </pre>
                </ToolCardSection>
              )}
              {notes.length > 0 && (
                <div className="flex flex-col gap-1 px-4 py-2.5 text-xs text-muted-foreground">
                  {notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                </div>
              )}
            </ToolCard>
          </div>
        )}
      </RowLine>
    </div>
  );
}
