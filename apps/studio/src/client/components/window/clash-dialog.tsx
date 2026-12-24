import { folderLabel } from "@/client/lib/path-utils";
import {
  formatByteSize,
  formatListDate,
} from "@/client/components/extend/file-system-format";
import { FileRowPicture } from "@/client/components/file-row-picture";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import { cn } from "@/client/lib/utils";
import { type RPCOutput } from "@/client/rpc/client";
import { folderOf } from "@/shared/window/host-path";
import { useId, useRef, useState } from "react";

/** Something whose name is already taken in the folder it is going into. */
export type Clash = RPCOutput["files"]["clashes"]["clashes"][number];

/** What to do with one: keep both, replace what is there, or leave it. */
export type ClashAnswer = "keepBoth" | "replace" | "skip";

/** What the person is doing, as the question names it. */
export type ClashVerb = "copying" | "moving";

type Asking = {
  answers: Record<string, ClashAnswer>;
  at: number;
  clashes: readonly Clash[];
  folder: string;
  settle: (answers: null | Record<string, ClashAnswer>) => void;
  verb: ClashVerb;
};

/**
 * Asks about each thing whose name is taken in the folder it is going into,
 * one at a time and in order, the way the Finder does before it touches
 * anything. `ask` settles with an answer for every one, or with null once
 * the person stops, so nothing at all happens.
 */
export function useClashQuestions() {
  const [asking, setAsking] = useState<Asking | null>(null);
  const ask = (
    clashes: readonly Clash[],
    { folder, verb }: { folder: string; verb: ClashVerb },
  ) =>
    new Promise<null | Record<string, ClashAnswer>>((settle) => {
      setAsking({ answers: {}, at: 0, clashes, folder, settle, verb });
    });
  const dialog = asking ? (
    <ClashDialog
      clash={asking.clashes[asking.at]}
      folder={asking.folder}
      key={asking.at}
      onAnswer={(answer, { toAll }) => {
        const { answers, at } = answerClashes(asking, answer, { toAll });
        if (at >= asking.clashes.length) {
          asking.settle(answers);
          setAsking(null);
        } else {
          setAsking({ ...asking, answers, at });
        }
      }}
      onStop={() => {
        asking.settle(null);
        setAsking(null);
      }}
      remaining={asking.clashes.length - asking.at}
      verb={asking.verb}
    />
  ) : null;
  return { ask, dialog };
}

/**
 * The answers after one is given: to the clash on screen, and with "Apply to
 * all" to every one after it that can take it. Replace is never applied to
 * one that cannot be replaced, which is asked about in its turn.
 */
function answerClashes(
  asking: Pick<Asking, "answers" | "at" | "clashes">,
  answer: ClashAnswer,
  { toAll }: { toAll: boolean },
) {
  const answers = { ...asking.answers };
  let at = asking.at;
  const current = asking.clashes[at];
  if (current) {
    answers[current.path] = answer;
    at += 1;
  }
  if (toAll) {
    for (const clash of asking.clashes.slice(at)) {
      if (answer !== "replace" || clash.replaceable) {
        answers[clash.path] = answer;
      }
    }
  }
  // On to the next one still without an answer.
  while (at < asking.clashes.length) {
    const next = asking.clashes[at];
    if (next && answers[next.path] === undefined) {
      break;
    }
    at += 1;
  }
  return { answers, at };
}

function ClashDialog({
  clash,
  folder,
  onAnswer,
  onStop,
  remaining,
  verb,
}: {
  clash: Clash | undefined;
  folder: string;
  onAnswer: (answer: ClashAnswer, options: { toAll: boolean }) => void;
  onStop: () => void;
  /** How many are still to answer, this one included. */
  remaining: number;
  verb: ClashVerb;
}) {
  const [toAll, setToAll] = useState(false);
  const keepBothRef = useRef<HTMLButtonElement>(null);
  const toAllId = useId();
  if (!clash) {
    return null;
  }
  const several = remaining > 1;
  const isSource = clash.with.by === "source";
  const incoming = clash.kind === "folder" ? "folder" : "one";
  const title = isSource
    ? `You’re ${verb} two items named “${clash.name}”`
    : `“${clash.name}” already exists in “${folder}”`;
  const body = isSource
    ? "Do you want to keep both?"
    : !clash.replaceable
      ? `This item can’t be replaced because it’s part of what you’re ${verb}. You can keep both or skip it.`
      : clash.with.kind === "folder" && clash.kind !== "folder"
        ? `Do you want to replace the folder with the ${incoming} you’re ${verb}?`
        : `Do you want to replace it with the ${incoming} you’re ${verb}?`;
  const newer = clash.replaceable ? newerOf(clash) : undefined;
  return (
    <AlertDialog
      onOpenChange={(open) => {
        if (!open) {
          onStop();
        }
      }}
      open
    >
      <AlertDialogContent
        // Keep Both under Return, since it loses nothing; Escape stops.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          keepBothRef.current?.focus();
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogBody>
          <ul className="divide-y overflow-hidden rounded-xl border">
            <ClashRow
              isNewer={newer === "there"}
              item={clash.with}
              label={`In “${isSource ? folderLabel(folderOf(clash.with.path)) : folder}”`}
            />
            <ClashRow
              isNewer={newer === "incoming"}
              item={clash}
              label={
                isSource
                  ? `In “${folderLabel(folderOf(clash.path))}”`
                  : `The one you’re ${verb}`
              }
            />
          </ul>
        </AlertDialogBody>
        {several ? (
          <label
            className="flex items-center text-sm text-muted-foreground"
            htmlFor={toAllId}
          >
            {/* Under the rows' pictures, with its words under theirs. */}
            <span className="flex w-16 shrink-0 justify-center">
              <Checkbox
                checked={toAll}
                id={toAllId}
                onCheckedChange={(checked) => {
                  setToAll(checked === true);
                }}
              />
            </span>
            Apply to all ({remaining})
          </label>
        ) : null}
        <AlertDialogFooter>
          <Button onClick={onStop} variant="outline">
            Stop
          </Button>
          {several || !clash.replaceable ? (
            <Button
              onClick={() => {
                onAnswer("skip", { toAll });
              }}
              variant="outline"
            >
              Skip
            </Button>
          ) : null}
          {clash.replaceable ? (
            <Button
              onClick={() => {
                onAnswer("replace", { toAll });
              }}
              variant="outline"
            >
              Replace
            </Button>
          ) : null}
          <Button
            onClick={() => {
              onAnswer("keepBoth", { toAll });
            }}
            ref={keepBothRef}
          >
            Keep Both
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Which of the two was changed last; neither where a date is unknown or they are the same. */
function newerOf(clash: Clash): "incoming" | "there" | undefined {
  const incoming = clash.modifiedAt;
  const there = clash.with.modifiedAt;
  if (incoming === undefined || there === undefined || incoming === there) {
    return undefined;
  }
  return incoming > there ? "incoming" : "there";
}

/**
 * One of the two that share a name: its picture, which one it is over its
 * size, and when it was last changed, dark on the newer one. What the disk
 * did not say is left out. The date goes under the words where the dialog is
 * too narrow for both.
 */
function ClashRow({
  isNewer,
  item,
  label,
}: {
  isNewer: boolean;
  item: Pick<Clash["with"], "kind" | "modifiedAt" | "path" | "size">;
  label: string;
}) {
  const size = formatByteSize(item.size);
  const modified =
    item.modifiedAt === undefined ? undefined : new Date(item.modifiedAt);
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      <FileRowPicture
        hostPath={item.path}
        isFolder={item.kind === "folder"}
        version={item.modifiedAt}
      />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
        <div className="min-w-0 flex-1 basis-40">
          <MiddleTruncate className="text-sm" text={label} />
          {size !== null && (
            <p className="text-xs text-muted-foreground">{size}</p>
          )}
        </div>
        {/* A time past what a date can hold has no words, and would throw. */}
        {modified && !Number.isNaN(modified.getTime()) && (
          <p
            className={cn(
              "shrink-0 text-sm tabular-nums",
              isNewer ? "font-medium" : "text-muted-foreground",
            )}
          >
            {formatListDate(modified.toISOString())}
          </p>
        )}
      </div>
    </li>
  );
}
