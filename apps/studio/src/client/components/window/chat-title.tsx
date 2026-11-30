import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { Spinner } from "@/client/components/ui/spinner";
import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { SparkleIcon } from "@phosphor-icons/react/Sparkle";
import { type ComponentProps } from "react";

import { type ChatRename } from "./use-chat-rename";
import { type TitleArrival } from "./use-title-arrival";

// The field's own padding plus the sparkle inside it, so a width built from the
// measured title fits the same text without truncating it on arrival.
const FIELD_PADDING = 60;
// Enough for a few words: renaming "Fix" in a field the width of "Fix" is
// worse than the small jump this costs.
const FIELD_MIN_WIDTH = 160;
// A plain medium field when the title was never measured.
const FIELD_DEFAULT_WIDTH = 320;

/**
 * What a title field renames: a chat's, which can also be named from its
 * conversation (`suggest`), or a name with no conversation behind it.
 */
export type TitleRename = Omit<ChatRename, "isSuggesting" | "suggest"> &
  Partial<Pick<ChatRename, "isSuggesting" | "suggest">>;

/**
 * Where a chat's title is renamed, in the title's place: a field the width
 * of the title it replaced, with the sparkle at its far end that names the
 * chat from its conversation, where there is one to name it from. Only where
 * the chat is being viewed, its head and its small view; the inbox's rows
 * rename from their menu's dialog.
 */
export function ChatTitleField({
  className,
  grow = false,
  placeholder,
  rename,
  width,
}: {
  /** The type the title is set in, which the field takes too. */
  className: string;
  /** Whether the field takes the row's free width rather than the title's own. */
  grow?: boolean;
  /** What the field shows while it is empty. */
  placeholder?: string;
  rename: TitleRename;
  /** The title's width in layout px, measured as renaming began; a plain medium field without one. */
  width: number | undefined;
}) {
  const { suggest } = rename;
  // select-text because the window turns selection off, which would leave a
  // name you can't drag a selection through.
  return (
    <div
      className={cn(
        "relative flex h-8 min-w-0 items-center select-text",
        grow ? "flex-1" : "max-w-96 shrink",
      )}
      style={
        grow
          ? undefined
          : {
              width:
                width === undefined
                  ? FIELD_DEFAULT_WIDTH
                  : Math.max(FIELD_MIN_WIDTH, width + FIELD_PADDING),
            }
      }
    >
      <Input
        aria-label="Chat name"
        className={cn(
          "h-7 focus-visible:-outline-offset-3",
          suggest && "pr-8",
          className,
        )}
        {...rename.inputProps}
        placeholder={placeholder}
        readOnly={rename.isSuggesting}
      />
      {suggest && (
        <div className="absolute right-1 flex">
          <ToolbarTooltip label="Name it from the conversation">
            <Button
              aria-label="Name it from the conversation"
              className="size-6"
              disabled={rename.isSuggesting}
              onClick={suggest}
              // Keeps the field focused: a blur would save and close it
              // before the press lands.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              size="icon-sm"
              variant="ghost"
            >
              {rename.isSuggesting ? (
                <Spinner className="size-3.5" delay={0} />
              ) : (
                <SparkleIcon className="size-3.5" />
              )}
            </Button>
          </ToolbarTooltip>
        </div>
      )}
    </div>
  );
}

/**
 * One half of a title and its caret, which read as one line at rest and split
 * under a hand: the half the pointer is on takes the hover fill and the other a
 * fraction of it, so the two read as one control with two presses. The fills
 * are the foreground at low alpha because `muted` and `accent` trade places
 * between the themes, and in light `muted` barely shows on the head's ground.
 */
const SEGMENT =
  "flex h-8 items-center outline-none group-hover/title:bg-foreground/5 group-has-data-[state=open]/title:bg-foreground/5 hover:bg-foreground/8 focus-visible:outline-[3px] focus-visible:-outline-offset-3 focus-visible:outline-ring/50 focus-visible:[outline-style:solid]";

/**
 * A title and the caret after it, as segments of one `group/title`. The hover
 * surface is pulled back out by its own padding, so what sits beside the title
 * stays measured from the text rather than from the fill. Held to the rename
 * field's widest, so a long title truncates there rather than running the width
 * of a wide head.
 */
export const CHAT_TITLE_GROUP =
  "group/title -mx-1.5 flex h-8 max-w-96 min-w-0 items-center";

/** A chat's title as the press that renames it, the first of its two segments. */
export function ChatTitleButton({
  arrival,
  className,
  title,
  ...props
}: Omit<ComponentProps<"button">, "title"> & {
  /** The sweep a new name arrives under, which goes on the text and not on the hover surface around it. */
  arrival?: TitleArrival;
  title: string;
}) {
  return (
    <button
      {...props}
      className={cn(
        SEGMENT,
        "min-w-0 rounded-l-lg pr-0.5 pl-1.5 text-left",
        className,
      )}
      type="button"
    >
      <span
        className={cn("min-w-0 truncate", arrival?.className)}
        onAnimationEnd={arrival?.onAnimationEnd}
      >
        {title}
      </span>
    </button>
  );
}

/**
 * The caret after a chat's title, the second of its two segments and the press
 * that opens the chat's menu, lit while it is open. Its props and ref are the
 * menu trigger's, which it stands in for.
 */
export function ChatMenuCaret(props: ComponentProps<"button">) {
  return (
    <button
      {...props}
      aria-label="Chat menu"
      className={cn(
        SEGMENT,
        "shrink-0 rounded-r-lg px-1 data-[state=open]:bg-foreground/8",
      )}
      type="button"
    >
      <CaretDownIcon className="size-3 text-muted-foreground" />
    </button>
  );
}
