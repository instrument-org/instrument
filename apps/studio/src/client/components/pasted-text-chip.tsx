import { CopyButton } from "@/client/components/copy-button";
import {
  INLINE_CHIP_CLASS_NAME,
  INLINE_CHIP_ICON_CLASS_NAME,
  INLINE_CHIP_ICON_SLOT_CLASS_NAME,
} from "@/client/components/inline-link";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/client/components/ui/popover";
import { displayLocale } from "@/client/lib/display-locale";
import { cn } from "@/client/lib/utils";
import { lineCount } from "@instrument-org/shared/pasted-text";
import { ClipboardTextIcon } from "@phosphor-icons/react/ClipboardText";

/** Lines the preview draws, however long the paste: it scrolls past a dozen. */
const PREVIEW_LINES = 40;

/** What a paste's token says: its lines, or its characters when it is one line. */
function pastedTextLabel(text: string) {
  const lines = lineCount(text);
  return lines > 1
    ? `Pasted text · ${lines.toLocaleString(displayLocale)} lines`
    : `Pasted text · ${text.length.toLocaleString(displayLocale)} characters`;
}

/**
 * A long paste as one token in a sentence, in the composer and in the sent
 * message alike. A press shows the start of it read-only, with Copy, and in
 * the composer Insert, which puts the words in the token's place.
 */
export function PastedTextChip({
  onClose,
  onInsert,
  text,
}: {
  /** Where focus goes when the preview closes; the token itself when absent. */
  onClose?: () => void;
  onInsert?: () => void;
  text: string;
}) {
  const lines = text.split("\n");
  const shown = lines.slice(0, PREVIEW_LINES).join("\n");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          className={cn(INLINE_CHIP_CLASS_NAME, "whitespace-nowrap")}
          // The composer's own controls stay the tab order.
          tabIndex={onInsert ? -1 : undefined}
          type="button"
        >
          <span className={INLINE_CHIP_ICON_SLOT_CLASS_NAME}>
            <ClipboardTextIcon className={INLINE_CHIP_ICON_CLASS_NAME} />
          </span>
          {pastedTextLabel(text)}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[28rem] overflow-hidden p-0"
        onCloseAutoFocus={
          onClose
            ? (event) => {
                event.preventDefault();
                onClose();
              }
            : undefined
        }
        side="top"
      >
        <pre className="max-h-56 overflow-y-auto px-3 pt-2.5 pb-2 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground/80 scroll-fade-y">
          {shown}
          {lines.length > PREVIEW_LINES && "\n…"}
        </pre>
        <div className="flex items-center gap-1.5 border-t px-3 py-1.5 text-xs">
          <span className="min-w-0 flex-1 text-muted-foreground">
            {`${lineCount(text).toLocaleString(displayLocale)} lines · ${text.length.toLocaleString(displayLocale)} characters`}
          </span>
          <CopyButton
            className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-foreground/6 hover:text-foreground"
            iconSize={14}
            onCopy={() => navigator.clipboard.writeText(text)}
            tooltip="Copy"
          />
          {onInsert && (
            <Button onClick={onInsert} size="xs" variant="outline">
              Insert
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
