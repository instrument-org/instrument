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
import {
  COUNT_SEPARATOR,
  pastedTextLabel,
} from "@/client/lib/pasted-text-label";
import { cn } from "@/client/lib/utils";
import { lineCount } from "@instrument-org/shared/pasted-text";
import { ClipboardTextIcon } from "@phosphor-icons/react/ClipboardText";

/** Lines the preview draws, however long the paste: it scrolls past a dozen. */
const PREVIEW_LINES = 40;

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
  const { count, words } = pastedTextLabel(text);
  const plainLabel = `Pasted text${COUNT_SEPARATOR}${count}`;
  const icon = (
    <span className={INLINE_CHIP_ICON_SLOT_CLASS_NAME}>
      <ClipboardTextIcon className={INLINE_CHIP_ICON_CLASS_NAME} />
    </span>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          aria-label={
            words && `Pasted text: “${words}”${COUNT_SEPARATOR}${count}`
          }
          className={cn(
            INLINE_CHIP_CLASS_NAME,
            "max-w-(--chip-max-width,100%) whitespace-pre",
          )}
          // The composer's own controls stay the tab order.
          tabIndex={onInsert ? -1 : undefined}
          type="button"
        >
          {words ? (
            <>
              {/* What a selection across the chip copies. The parts drawn below
                  would each copy as a line of their own. */}
              <span className="sr-only">{plainLabel}</span>
              <span className="inline-flex max-w-full items-baseline select-none">
                <span className="shrink-0">{icon}</span>
                <span>“</span>
                {/* As long as it is in letters, and no wider in a script twice
                    their width. Clipped across only, since an emoji stands
                    taller than the line. */}
                <span
                  className="max-w-72 min-w-0 overflow-x-clip text-ellipsis"
                  dir="auto"
                >
                  {words}
                </span>
                <span>
                  ”
                  <span className="font-normal text-foreground/75">
                    {`${COUNT_SEPARATOR}${count}`}
                  </span>
                </span>
              </span>
            </>
          ) : (
            <>
              {icon}
              {plainLabel}
            </>
          )}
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
