import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type RunAsk,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";

import { FileTypeIcon } from "./extend/file-system-icons";
import { BashCommandPreview } from "./message-part/bash-command-section";
import { CopyButton } from "./copy-button";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

const onAnswerError = {
  onError: (error: Error) => {
    toast.error("Couldn’t send your answer", { cause: error });
  },
};

/** A file's name, from its path on any OS. */
function fileName(file: string): string {
  return file.split(/[\\/]/).pop() ?? file;
}

/**
 * A command the agent prepared for the person to run (`instrument card
 * run`): its title and why, then the exact command, which is what runs, and
 * the work-folder files it uses, each opening to the text the card went up
 * with. Run and Don’t run come from any device; the computer that asked runs
 * it, in the chat's own shell, and only there can it be stopped.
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
  const stop = useMutation(
    rpcClient.workspace.runCards.stop.mutationOptions(onAnswerError),
  );
  const busy = answer.isPending;
  const waitingThere = ask.answered !== undefined && !ask.answered.taken;
  return (
    <div
      className="relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none"
      data-run-ask={ask.id}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <PlayIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{ask.title}</span>
        </p>
        {stackControls}
      </div>
      <p className="mt-0.5 pl-6 text-[13px] text-muted-foreground">
        {ask.reason}
      </p>
      <div className="group/command relative mt-2.5 rounded-xl bg-muted/50">
        <div
          className="max-h-40 overflow-auto scroll-fade-y py-2 pr-10 pl-3"
          data-run-command=""
        >
          <BashCommandPreview
            className="text-[13px] leading-5 [&_pre]:break-all [&_pre]:whitespace-pre-wrap"
            command={ask.command}
          />
        </div>
        <CopyButton
          className="absolute top-1 right-1 grid size-7 place-items-center rounded-md bg-card text-muted-foreground opacity-0 shadow-xs ring-1 ring-border group-hover/command:opacity-100 hover:text-foreground focus-visible:opacity-100"
          iconSize={16}
          label="Copy command"
          onCopy={async () => {
            await navigator.clipboard.writeText(ask.command);
          }}
          tooltip="Copy command"
        />
      </div>
      {(ask.files ?? []).map((file) => (
        <RunFileRow file={file} key={file.path} />
      ))}
      {ask.away && !ask.answered ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          {`${ask.here ? "This computer" : ask.computer} wasn’t available when you answered on ${ask.away.by}. Please answer again.`}
        </p>
      ) : null}
      {ask.running ? (
        <div className="mt-3 flex min-h-8 items-center gap-2">
          <p className="mr-auto flex items-center gap-2 text-[13px] text-muted-foreground">
            <Spinner className="size-3.5" delay={0} />
            {ask.here ? "Running…" : `Running on ${ask.computer}…`}
          </p>
          {ask.here ? (
            <Button
              disabled={stop.isPending}
              onClick={() => {
                stop.mutate({ askId: ask.id, id: chatId });
              }}
              size="sm"
              variant="ghost-muted"
            >
              Stop
            </Button>
          ) : null}
        </div>
      ) : waitingThere && ask.answered ? (
        <p className="mt-3 text-[13px] text-muted-foreground">
          {`You answered from ${ask.answered.by}. ${ask.computer} needs to be on for it to take effect.`}
        </p>
      ) : ask.answerable ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            aria-disabled={busy || undefined}
            onClick={
              busy
                ? undefined
                : () => {
                    answer.mutate({
                      askId: ask.id,
                      decision: "run",
                      id: chatId,
                    });
                  }
            }
            size="sm"
            variant="brand"
          >
            Run
          </Button>
          <Button
            aria-disabled={busy || undefined}
            onClick={
              busy
                ? undefined
                : () => {
                    answer.mutate({
                      askId: ask.id,
                      decision: "declined",
                      id: chatId,
                    });
                  }
            }
            size="sm"
            variant="ghost-muted"
          >
            Don’t run
          </Button>
          {ask.here ? null : (
            <span className="ml-auto text-[13px] text-muted-foreground">
              {`Runs on ${ask.computer}`}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** A file the command uses, opening to the text it had when the card went up. */
function RunFileRow({ file }: { file: NonNullable<RunAsk["files"]>[number] }) {
  const [open, setOpen] = useState(false);
  const name = fileName(file.path);
  return (
    <div className="mt-1.5">
      <button
        aria-expanded={file.text === undefined ? undefined : open}
        className="flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left text-[13px] text-muted-foreground enabled:hover:text-foreground"
        disabled={file.text === undefined}
        onClick={() => {
          setOpen((was) => !was);
        }}
        type="button"
      >
        <FileTypeIcon className="size-4 shrink-0" fileName={name} />
        <span className="min-w-0 truncate">{name}</span>
        {file.text === undefined ? null : (
          <CaretRightIcon
            className={cn(
              "size-3 shrink-0 transition-transform",
              open && "rotate-90",
            )}
          />
        )}
      </button>
      {open && file.text !== undefined ? (
        <pre className="mt-1 max-h-60 overflow-auto scroll-fade-y rounded-xl bg-muted/50 px-3 py-2 font-mono text-[12.5px] leading-5 break-all whitespace-pre-wrap text-foreground/80">
          {file.text}
        </pre>
      ) : null}
    </div>
  );
}

/** The line a run card folds to once it is answered, opening to the command and what it printed. */
export function RunAnswerNote({
  data,
}: {
  data: SessionMessageDataPart.RunAnswerDataPart;
}) {
  const [open, setOpen] = useState(false);
  const name = `“${data.title}”`;
  const line = {
    changed: `Didn’t run ${name}: a file it uses changed.`,
    declined: `You chose not to run ${name}.`,
    failed: `Couldn’t run ${name}${data.message ? `: ${data.message}` : ""}.`,
    interrupted: `${name} was interrupted. It may have partly run.`,
    ran: `Ran ${name}`,
    stopped: `You stopped ${name}. It may have partly run.`,
    "timed-out": `${name} ran for 10 minutes and was stopped.`,
  }[data.result];
  return (
    <div className="min-w-0">
      <button
        aria-expanded={open}
        className="flex min-h-7 w-full min-w-0 items-center gap-2 rounded-md text-left text-sm text-muted-foreground"
        data-run-note={data.ask}
        onClick={() => {
          setOpen((was) => !was);
        }}
        type="button"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          <PlayIcon className="size-3.5" />
        </span>
        <span className="min-w-0 truncate">{line}</span>
        <CaretRightIcon
          className={cn(
            "size-3 shrink-0 transition-transform",
            open && "rotate-90",
          )}
        />
      </button>
      {open ? (
        <div className="mt-1 mb-2 ml-7 rounded-xl bg-muted/50 px-3 py-2">
          <BashCommandPreview command={data.command} />
          {data.output ? (
            <pre className="mt-2 max-h-60 overflow-auto scroll-fade-y font-mono text-[12.5px] leading-5 break-all whitespace-pre-wrap text-foreground/80">
              {data.output}
            </pre>
          ) : null}
          {data.exitCode !== undefined && data.exitCode !== 0 ? (
            <p className="mt-2 text-[13px] text-muted-foreground">
              {`Exit code ${data.exitCode}`}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
