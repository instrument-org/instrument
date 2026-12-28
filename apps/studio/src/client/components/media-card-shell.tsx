import { type ViewerFile } from "@/client/atoms/viewer-file";
import { useFileDrag } from "@/client/hooks/use-file-drag";
import { cn } from "@/client/lib/utils";
import { useContext } from "react";

import { CardVersionContext } from "./card-version";
import { ChatFileMenuItems } from "./chat-file-menu";
import { MEDIA_CARD_ASPECT, type MediaCardShape } from "./media-card-shape";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { contextMenuComponents } from "./ui/menu-components";

export function MediaCardShell({
  bottomBar,
  children,
  className,
  disabled = false,
  file,
  line,
  onClick,
  onReach,
  shape = "square",
}: {
  bottomBar?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /**
   * The card stands for a file that opens nothing now: no press, no drag, no
   * menu, and no line of controls.
   */
  disabled?: boolean;
  file: ViewerFile;
  /** The line under the tile (`PictureLine`), its controls shown while the card is hovered or has focus. */
  line: React.ReactNode;
  onClick: () => void;
  /** The pointer or the keyboard has come to the card, so its controls are about to be wanted. */
  onReach: () => void;
  shape?: MediaCardShape;
}) {
  const dragProps = useFileDrag(file);
  const version = useContext(CardVersionContext);

  const card = (
    <div
      className="group/picture select-none"
      onFocus={onReach}
      onMouseEnter={onReach}
      {...(disabled ? {} : dragProps)}
    >
      <div
        className={cn(
          // isolate: the open button, the badge and the version stack against
          // each other and nothing else. Without it they join whatever
          // stacking context the page happens to give them and outrank chrome
          // that is nowhere near this card.
          //
          // One of two fixed shapes, never the media's own. The grid lays
          // these out several to a row, so a card that took its own shape
          // would set the row's height by whichever of them happened to be
          // tallest -- and that height would then change as the rest of the
          // row arrived. The media letterboxes into the box instead.
          "relative isolate w-full overflow-hidden rounded-2xl bg-card shadow-sm dark:bg-muted",
          MEDIA_CARD_ASPECT[shape],
          className,
        )}
      >
        {children}

        {/* The card itself, and the only thing that names it to a screen reader
            or to a script driving the app -- unlabeled it is a bare `button`
            reachable by position and nothing else. */}
        <button
          aria-label={`Open ${file.filename}`}
          className="absolute inset-0 z-0 size-full rounded-2xl outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:[outline-style:solid]"
          disabled={disabled}
          onClick={onClick}
          type="button"
        />

        {bottomBar}

        {version && (
          <span className="pointer-events-none absolute top-2.5 right-2.5 z-10 inline-flex h-5 items-center rounded-md bg-black/55 px-1.5 text-xs font-semibold text-white tabular-nums backdrop-blur">
            v{version.number}
          </span>
        )}
      </div>
      {!disabled && line}
    </div>
  );

  if (disabled) {
    return card;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{card}</ContextMenuTrigger>
      <ContextMenuContent>
        <ChatFileMenuItems file={file} menuComponents={contextMenuComponents} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
