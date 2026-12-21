import { MESSAGE_FOOTER_ICON_SIZE, SHARED } from "@/client/lib/styles";
import { rpcClient } from "@/client/rpc/client";
import { formatElapsed } from "@/client/lib/format-time";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type RunAsk,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { InfoIcon } from "@phosphor-icons/react/Info";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";

import { WorkingMark } from "./icons/working-mark";
import { BashCommandPreview } from "./message-part/bash-command-section";
import { MidDot, RowLine } from "./transcript/activity-row";
import { useTicking } from "./transcript/time";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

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
 * run`), drawn as the page card is: a mark, what tapping does, the agent's
 * line on why, then Not now and the button named for the action. It shows
 * no command: the person says go to an action. Either answer comes from any
 * device; the computer that asked runs it, in the chat's own shell, and the
 * card goes while it does.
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
  const answer = useMutation(
    rpcClient.workspace.runCards.answer.mutationOptions(onAnswerError),
  );
  const busy = answer.isPending;
  const waitingThere = ask.answered !== undefined && !ask.answered.taken;
  const send = (decision: "declined" | "run") => {
    answer.mutate({ askId: ask.id, decision, id: chatId });
  };
  return (
    <div
      className="relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none"
      data-run-ask={ask.id}
    >
      {/* Narrow, the reason runs under the icon rather than beside it, as
          the page card's does. */}
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-0.5">
        <span className="row-span-2 grid size-9 place-items-center rounded-lg border border-border bg-background @max-sm/asks:row-span-1">
          <PlayIcon className="size-4.5 text-foreground/70" />
        </span>
        <span className="text-sm font-medium @max-sm/asks:self-center">
          {ask.title}
        </span>
        <span className="row-span-2 @max-sm/asks:row-span-1">
          {stackControls}
        </span>
        <span className="text-[13px] text-muted-foreground @max-sm/asks:col-span-3 @max-sm/asks:mt-1.5">
          {ask.reason}
        </span>
      </div>
      {ask.away && !ask.answered ? (
        <p className="mt-2 pl-12 text-[13px] text-muted-foreground @max-sm/asks:pl-0">
          {`${ask.here ? "This computer" : ask.computer} wasn’t available when you answered on ${ask.away.by}. Please answer again.`}
        </p>
      ) : null}
      {waitingThere && ask.answered ? (
        <p className="mt-3 pl-12 text-[13px] text-muted-foreground @max-sm/asks:pl-0">
          {`You answered from ${ask.answered.by}. ${ask.computer} needs to be on for it to take effect.`}
        </p>
      ) : ask.answerable ? (
        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 pl-12 @max-sm/asks:pl-0">
          {ask.here ? null : (
            <span className="mr-auto text-xs text-muted-foreground">
              {`Runs on ${ask.computer}`}
            </span>
          )}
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
        </div>
      ) : null}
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

/** What a folded run card says came of it. */
function resultOf(data: SessionMessageDataPart.RunAnswerDataPart): string {
  switch (data.result) {
    case "ran":
      return data.exitCode === undefined || data.exitCode === 0
        ? "Done"
        : "Didn’t finish";
    case "declined":
      return "Not now";
    case "stopped":
      return "Stopped";
    case "failed":
    case "interrupted":
    case "timed-out":
      return "Didn’t finish";
  }
}

/**
 * A run card once answered, folded where it was asked as an answered
 * question is: its title in small muted words over what came of it. The
 * command that ran and what it printed are behind Show Details in its ⋯
 * menu, in a dialog, so the row itself never shows the command.
 */
export function RunAnswerNote({
  data,
}: {
  data: SessionMessageDataPart.RunAnswerDataPart;
}) {
  const [isMenuOpen, setMenuOpen] = useState(false);
  const [isDetailsOpen, setDetailsOpen] = useState(false);
  // Asked for in the menu, opened once the menu has let go of the keyboard,
  // so the dialog keeps the focus it takes.
  const wantsDetails = useRef(false);
  const result = resultOf(data);
  return (
    <div
      className="my-2 flex max-w-xl min-w-0 items-center gap-3 rounded-2xl border border-border bg-card py-3 pr-2 pl-4"
      data-run-note={data.ask}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-[13px] text-muted-foreground">
          {data.title}
        </span>
        <span
          className={cn(
            "text-sm",
            data.result === "declined" && "text-muted-foreground",
          )}
        >
          {result}
        </span>
      </span>
      <DropdownMenu onOpenChange={setMenuOpen} open={isMenuOpen}>
        <DropdownMenuTrigger asChild>
          <button
            aria-label="More"
            className={SHARED.messageFooterButton}
            type="button"
          >
            <DotsThreeIcon size={MESSAGE_FOOTER_ICON_SIZE} weight="bold" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (wantsDetails.current) {
              wantsDetails.current = false;
              event.preventDefault();
              setDetailsOpen(true);
            }
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              wantsDetails.current = true;
            }}
          >
            <InfoIcon />
            Show Details
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog onOpenChange={setDetailsOpen} open={isDetailsOpen}>
        <DialogContent maxWidth="40rem">
          <DialogHeader>
            <DialogTitle>{data.title}</DialogTitle>
            <DialogDescription>{result}</DialogDescription>
          </DialogHeader>
          <DialogBody>
            <div className="rounded-xl bg-muted/50 px-3 py-2">
              <BashCommandPreview command={data.command} />
              {data.output ? (
                <pre className="mt-2 max-h-80 overflow-auto scroll-fade-y font-mono text-[12.5px] leading-5 break-all whitespace-pre-wrap text-foreground/80">
                  {data.output}
                </pre>
              ) : null}
            </div>
            {data.message ? (
              <p className="mt-2 text-[13px] text-muted-foreground">
                {data.message}
              </p>
            ) : null}
            {data.exitCode !== undefined && data.exitCode !== 0 ? (
              <p className="mt-2 text-[13px] text-muted-foreground">
                {`Exit code ${data.exitCode}`}
              </p>
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
