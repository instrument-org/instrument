import { shownName } from "@instrument-org/shared";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { COMPOSER_CHIP_CLASSNAME } from "@/client/components/attached-item-preview";
import { FileOpenContext } from "@/client/components/file-open-context";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { openClickGestures } from "@/client/hooks/use-open-target";
import { cn } from "@/client/lib/utils";
import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { XIcon } from "@phosphor-icons/react/X";
import { type ReactNode, useContext, useState } from "react";

import { AskPopover } from "./ask-popover";
import {
  numbered,
  revealAsk,
  type StagedAsk,
  useStagedAskActions,
} from "./staged-asks";

/** The number an ask's marker wears in its file, as a small round badge. */
export function AskNumber({ className, n }: { className?: string; n: number }) {
  return (
    <span
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full bg-brand-600 text-[10px] leading-none font-semibold text-white tabular-nums dark:bg-brand-500",
        className,
      )}
    >
      {n}
    </span>
  );
}

/** Staged asks as a row of chips in a composer, each numbered as its marker in its file is. */
export function AskPills({ asks }: { asks: readonly StagedAsk[] }) {
  const showFile = new Set(asks.map((ask) => ask.path)).size > 1;
  return (
    <>
      {numbered(asks).map(({ ask, n }) => (
        <AskPill ask={ask} key={ask.id} n={n} showFile={showFile} />
      ))}
    </>
  );
}

/**
 * What was marked, on the record under the message it went with: the asks
 * as chips wrapping at the right where the person's own words sit, the way
 * attached files are, each with its whole self in its tooltip. Pressed, one
 * opens its file where the surface opens files.
 */
export function SentAsksNote({
  data,
}: {
  data: SessionMessageDataPart.AsksDataPart;
}) {
  const openFile = useContext(FileOpenContext);
  const counts = new Map<string, number>();
  const showFile = new Set(data.asks.map((ask) => ask.file.path)).size > 1;
  return (
    <div className="flex flex-wrap justify-end gap-1.5" data-slot="sent-asks">
      {data.asks.map((ask, index) => {
        const n = (counts.get(ask.file.path) ?? 0) + 1;
        counts.set(ask.file.path, n);
        const label = (
          <AskLabel
            excerpt={ask.excerpt}
            file={showFile ? ask.file.name : undefined}
            instruction={ask.instruction}
            target={ask.target}
          />
        );
        return (
          <AskChip
            detail={
              <AskDetail
                file={ask.file.name}
                instruction={ask.instruction}
                target={ask.target}
                {...(ask.excerpt ? { excerpt: ask.excerpt } : {})}
              />
            }
            // Sent asks never change, so their place in the list is their identity.

            key={index}
            label={
              openFile ? (
                <button
                  className="flex min-w-0 pr-1 text-left hover:text-foreground"
                  {...openClickGestures({
                    open: () => {
                      openFile(ask.file.path, {});
                    },
                    openInFront: () => {
                      openFile(ask.file.path, { gesture: "newTab" });
                    },
                    openInNewTab: () => {
                      openFile(ask.file.path, { gesture: "background" });
                    },
                  })}
                  type="button"
                >
                  {label}
                </button>
              ) : (
                // Focusable, so the tooltip reaches a keyboard too.
                <span className="flex min-w-0 pr-1" tabIndex={0}>
                  {label}
                </span>
              )
            }
            n={n}
          />
        );
      })}
    </div>
  );
}

/**
 * One ask as a chip in the shape of the draft's other chips, its number
 * where they carry an icon: its number and its label (`AskLabel`), with the
 * whole of it in its tooltip. Wider than the other chips, since its label is
 * what the person typed and a place.
 */
function AskChip({
  children,
  detail,
  label,
  n,
}: {
  /** What follows the label inside the chip: an x that takes it out. */
  children?: ReactNode;
  detail: ReactNode;
  /** What the ask says and where it is; a button that opens it, where the chip can be opened. */
  label: ReactNode;
  n: number;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            COMPOSER_CHIP_CLASSNAME,
            "max-w-[min(100%,21rem)] self-center pr-1",
          )}
          data-slot="ask-chip"
        >
          <AskNumber n={n} />
          {label}
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent collisionPadding={10} maxWidth="22rem">
        {detail}
      </TooltipContent>
    </Tooltip>
  );
}

/** The excerpt of cells marked in a spreadsheet: a Markdown table, which can't be read on one line. */
const TABLE_EXCERPT = /^\|.*\|\s*\n\|\s*-{3}/;

/** The lines a target ends with, after the kind of block or the rows they are: "Paragraph · lines 5-7". */
const TARGET_LINES = / · (lines? \d+(?:-\d+)?)$/;

/**
 * An ask on its chip, on one line: what the person typed for it, or the text
 * it marks in quotes, then where it is in gray. The words give way where
 * there is no room for both. An ask with neither says only where it is.
 */
function AskLabel({
  excerpt = "",
  file,
  instruction,
  target,
}: {
  excerpt?: string | undefined;
  /** The file's name, where the row has asks on more than one: it stands in for the lines. */
  file: string | undefined;
  instruction: string;
  target: string;
}) {
  const isQuoted = instruction === "" && !TABLE_EXCERPT.test(excerpt);
  const words = isQuoted ? excerpt : instruction;
  if (words === "") {
    return (
      <span className="min-w-0 truncate">
        {file === undefined ? target : `${file} · ${target}`}
      </span>
    );
  }
  return (
    <>
      <span className="min-w-0 truncate">
        {isQuoted && "“"}
        {words}
      </span>
      {isQuoted && <span className="shrink-0">”</span>}
      <span className="flex shrink-0 text-muted-foreground">
        <span className="whitespace-pre"> · </span>
        {file === undefined ? (
          <span className="max-w-36 truncate">
            {TARGET_LINES.exec(target)?.[1] ?? target}
          </span>
        ) : (
          <MiddleTruncate className="max-w-36" extension text={file} />
        )}
      </span>
    </>
  );
}

/** What an ask is, in full, for the tooltip over its chip. */
function AskDetail({
  excerpt,
  file,
  instruction,
  target,
}: {
  excerpt?: string;
  file: string;
  instruction: string;
  target: string;
}) {
  return (
    <span className="flex flex-col gap-1">
      <span className="font-medium">
        {file} · {target}
      </span>
      {instruction && <span>{instruction}</span>}
      {excerpt && (
        <span className="line-clamp-4 font-mono text-[11px] whitespace-pre-wrap opacity-70">
          {excerpt}
        </span>
      )}
    </span>
  );
}

/**
 * One staged ask in a composer's attachments row. Pressed, it brings the
 * place into view in the file and opens its words to change them; its x
 * takes it out.
 */
function AskPill({
  ask,
  n,
  showFile,
}: {
  ask: StagedAsk;
  n: number;
  /** Whether the chip names its file, for a row that holds more than one. */
  showFile: boolean;
}) {
  const { remove, setInstruction } = useStagedAskActions();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const where = showFile
    ? `${shownName(ask.path)} · ${ask.target}`
    : ask.target;
  return (
    <>
      <AskChip
        detail={
          <AskDetail
            file={shownName(ask.path)}
            instruction={ask.instruction}
            target={ask.target}
            {...(ask.excerpt ? { excerpt: ask.excerpt } : {})}
          />
        }
        label={
          <button
            className="flex min-w-0 pr-0.5 text-left hover:text-foreground"
            onClick={(event) => {
              revealAsk(ask);
              setAnchor(event.currentTarget);
            }}
            type="button"
          >
            <AskLabel
              excerpt={ask.excerpt}
              file={showFile ? shownName(ask.path) : undefined}
              instruction={ask.instruction}
              target={ask.target}
            />
          </button>
        }
        n={n}
      >
        <button
          aria-label={`Remove comment ${n}`}
          className="grid size-5 shrink-0 place-items-center rounded-full hover:bg-foreground/8 hover:text-foreground"
          onClick={() => {
            remove([ask.id]);
          }}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
      </AskChip>
      {anchor && (
        <AskPopover
          initial={ask.instruction}
          onCancel={() => {
            setAnchor(null);
          }}
          onRemove={() => {
            remove([ask.id]);
            setAnchor(null);
          }}
          onSubmit={(instruction) => {
            setInstruction(ask.id, instruction);
            setAnchor(null);
          }}
          reference={anchor}
          submitLabel="Save"
          target={where}
        />
      )}
    </>
  );
}
