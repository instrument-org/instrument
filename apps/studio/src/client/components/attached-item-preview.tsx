import type { MouseEvent, ReactNode, Ref } from "react";

import { MiddleTruncate } from "./middle-truncate";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import {
  keepMiddleButtonFromScrolling,
  type OutsideApp,
  useGesturesFor,
} from "@/client/hooks/use-open-target";
import { type OpenTarget } from "@/shared/open-target";
import { ITEM_IN } from "@/client/lib/motion";
import { cn } from "@/client/lib/utils";
import { motion, useIsPresent } from "motion/react";
import { XIcon } from "@phosphor-icons/react/X";

import { OutsideHintTooltip } from "./outside-hint";

/**
 * The look every chip over a composer's words shares, what was attached and
 * what goes with the message alike: one quiet line on a faint fill with a
 * hairline ring, its mark and its name, and an x inside its end.
 *
 * In the row over a sent message the chip is larger, with the bubble's
 * corners and near its one-line height, so the chip and the bubble under it
 * read as one stack.
 * It is a little wider there, to fit the same name in the larger text.
 */
export const COMPOSER_CHIP_CLASSNAME = [
  "inline-flex h-7 max-w-[min(100%,14rem)] min-w-0 shrink-0 items-center gap-1.5 rounded-[9px] bg-foreground/4 pl-1.5 text-[12.5px] text-foreground ring-1 ring-border",
  "in-data-[slot=sent-with-message]:h-9 in-data-[slot=sent-with-message]:max-w-[min(100%,16rem)] in-data-[slot=sent-with-message]:gap-2 in-data-[slot=sent-with-message]:rounded-2xl in-data-[slot=sent-with-message]:pr-3.5 in-data-[slot=sent-with-message]:pl-2.5 in-data-[slot=sent-with-message]:text-sm",
].join(" ");

/** The look of the chip that is up, among chips that are a band's tabs. */
export const COMPOSER_CHIP_SELECTED_CLASSNAME =
  "bg-foreground/[0.09] font-medium ring-foreground/20";

/**
 * One chip over a composer's words arriving and leaving: it grows into place
 * and shrinks away, the way a tab does, so what is added and what is taken
 * off is seen to be. Under an `AnimatePresence`, keyed by what it names. It
 * takes no press on its way out, which would act on what is already gone.
 */
export function ChipPresence({ children }: { children: ReactNode }) {
  const isPresent = useIsPresent();
  return (
    <motion.div
      animate={{ opacity: 1, scale: 1 }}
      // The chip's own cap, again here: a percentage of this box can't narrow
      // the width this box takes in the row, so without it every slot is as
      // wide as the whole name and the row wraps one chip to a line.
      className="flex max-w-[min(100%,14rem)] min-w-0"
      exit={{ opacity: 0, scale: 0.9 }}
      inert={!isPresent}
      initial={{ opacity: 0, scale: 0.9 }}
      transition={ITEM_IN}
    >
      {children}
    </motion.div>
  );
}

/**
 * Something attached to the message, as a chip: its mark (a file's type, a
 * folder, a picture's own thumbnail) and its name, pressed to look at it, and
 * an x that takes it out. A right click raises the menu of what it names
 * (`target`), as the same file or folder raises it anywhere else.
 */
export function AttachedItemPreview({
  className,
  extension = false,
  buttonRef,
  hostPath,
  icon,
  isSelected = false,
  label,
  onAuxClick,
  onClick,
  onRemove,
  outsideApp,
  target,
  tooltip,
}: {
  /** Classes over the chip's own, as for a quieter chip. */
  className?: string;
  /** Whether the label is a file name, whose extension stays whole when the name is cut in its middle. */
  extension?: boolean;
  /** The chip's own button, for a caller that keeps track of where it is. */
  buttonRef?: Ref<HTMLButtonElement>;
  /** Where it is on disk, which dragging it out of the window carries; none for words pasted in. */
  hostPath?: string;
  icon: ReactNode;
  /** Whether what it names is the one shown under the composer or beside it. */
  isSelected?: boolean;
  label: string;
  /** A middle click on the chip, which asks for a place of its own. */
  onAuxClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  /** A press on the chip, with what held keys say about where it opens. */
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  onRemove?: () => void;
  /** Where an Option-click on the chip opens what it names, which its tooltip says while Option is held. */
  outsideApp?: OutsideApp | undefined;
  /** What the chip names, whose menu a right click raises; none for words pasted in. */
  target?: OpenTarget;
  tooltip?: ReactNode;
}) {
  const dragProps = useFileDrag(hostPath ? { hostPath } : undefined);
  const gesturesFor = useGesturesFor();
  const body = (
    <button
      {...dragProps}
      aria-pressed={onClick ? isSelected : undefined}
      className="flex h-full min-w-0 cursor-default items-center gap-1.5 rounded-md"
      onAuxClick={onAuxClick}
      onClick={onClick}
      onContextMenu={target && gesturesFor(target).onContextMenu}
      {...(onAuxClick ? { onMouseDown: keepMiddleButtonFromScrolling } : {})}
      ref={buttonRef}
      type="button"
    >
      <span className="grid size-4 shrink-0 place-items-center overflow-hidden rounded-[3px] [&_img]:size-4 [&_svg]:size-4">
        {icon}
      </span>
      <MiddleTruncate extension={extension} text={label} />
    </button>
  );
  return (
    <span
      className={cn(
        COMPOSER_CHIP_CLASSNAME,
        onRemove ? "pr-1" : "pr-2",
        isSelected && COMPOSER_CHIP_SELECTED_CLASSNAME,
        className,
      )}
      data-chip-name={label}
      data-slot="attached-chip"
    >
      <OutsideHintTooltip
        app={outsideApp}
        className="wrap-break-word"
        collisionPadding={10}
        content={tooltip}
        detail={label}
        maxWidth="500px"
      >
        {body}
      </OutsideHintTooltip>
      {onRemove && (
        <button
          aria-label={`Remove ${label}`}
          className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-foreground/8 hover:text-foreground"
          onClick={onRemove}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
      )}
    </span>
  );
}
