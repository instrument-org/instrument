import { ToolbarTooltip } from "@/client/components/toolbar-tooltip";
import { TOOLBAR_CONTROL_CLASSNAME } from "@/client/components/toolbar-control";
import { cn } from "@/client/lib/utils";
import { displayLocale } from "@/client/lib/display-locale";
import { type DocxCommentCardRenderProps } from "@extend-ai/react-docx";
import { ChatTextIcon } from "@phosphor-icons/react/ChatText";

import { type DocxMatch } from "./docx-find";
import { ACTIVE_MATCH_COLOR, MATCH_COLOR } from "./use-find-highlights";

const counted = (count: number, one: string) =>
  `${count.toLocaleString(displayLocale)} ${one}${count === 1 ? "" : "s"}`;

/**
 * How many tracked changes and comments a Word document has, pressed while its
 * pages show them. In a narrow row it is its icon and one number.
 */
export function DocxMarkupToggle({
  changes,
  comments,
  onToggle,
  shown,
}: {
  changes: number;
  comments: number;
  onToggle: () => void;
  shown: boolean;
}) {
  const kinds = [
    ...(changes > 0 ? ["changes"] : []),
    ...(comments > 0 ? ["comments"] : []),
  ].join(" and ");
  const counts = [
    ...(changes > 0 ? [counted(changes, "change")] : []),
    ...(comments > 0 ? [counted(comments, "comment")] : []),
  ].join(", ");
  return (
    <ToolbarTooltip label={shown ? `Hide ${kinds}` : `Show ${kinds}`}>
      <button
        aria-pressed={shown}
        className={cn(
          TOOLBAR_CONTROL_CLASSNAME,
          "flex h-7 shrink-0 items-center gap-1.5 px-2 text-[13px] whitespace-nowrap tabular-nums",
          "aria-pressed:bg-foreground/8 aria-pressed:text-foreground",
        )}
        onClick={onToggle}
        type="button"
      >
        <ChatTextIcon className="size-4" />
        <span className="@max-[40rem]/viewer-toolbar:hidden">{counts}</span>
        <span className="hidden @max-[40rem]/viewer-toolbar:inline">
          {(changes + comments).toLocaleString(displayLocale)}
        </span>
      </button>
    </ToolbarTooltip>
  );
}

/**
 * A comment beside the page, to read: the library's own card has a Resolve
 * button, which does nothing in a file the viewer doesn't save. In the page's
 * light colors at every app theme, as the page is.
 */
export function DocxCommentCard({
  active,
  card,
  matches,
}: {
  active: DocxMatch | undefined;
  card: DocxCommentCardRenderProps;
  matches: readonly DocxMatch[];
}) {
  const { comment, formattedDate, style } = card;
  const pieces: { match?: DocxMatch; text: string }[] = [];
  let from = 0;
  for (const match of matches) {
    if (match.comment?.id !== comment.id) {
      continue;
    }
    pieces.push(
      { text: comment.text.slice(from, match.comment.start) },
      { match, text: match.content },
    );
    from = match.comment.end;
  }
  pieces.push({ text: comment.text.slice(from) });
  return (
    <div
      className="rounded-lg bg-white p-3 font-sans text-[13px] leading-snug text-black/85 shadow-sm ring-1 ring-black/10"
      // As tall as its words: the library's estimate is for its own card.
      style={{ ...style, minHeight: 0 }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate font-medium">
          {comment.author?.trim() || "Unknown author"}
        </span>
        <span className="shrink-0 text-xs text-black/50">
          {comment.resolved ? "Resolved" : formattedDate}
        </span>
      </div>
      <p className="mt-0.5 wrap-break-word whitespace-pre-wrap text-black/65">
        {pieces.map(({ match, text }, index) =>
          match ? (
            <mark
              className="text-inherit"
              key={index}
              style={{
                backgroundColor:
                  match.id === active?.id ? ACTIVE_MATCH_COLOR : MATCH_COLOR,
              }}
            >
              {text}
            </mark>
          ) : (
            text
          ),
        )}
      </p>
    </div>
  );
}
