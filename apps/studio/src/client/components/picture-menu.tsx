import { type ViewerFile } from "@/client/atoms/viewer-file";
import { WindowContext } from "@/client/components/window/context";
import {
  type PendingAsk,
  useAskCard,
} from "@/client/components/window/use-ask-card";
import { ChatCircleIcon } from "@phosphor-icons/react/ChatCircle";
import { type ReactNode, useContext, useRef, useState } from "react";

import { ShownFileMenuItems } from "./file-actions-menu";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "./ui/context-menu";

/**
 * The right-click menu of a picture's file. Pressed on the picture itself, it
 * leads with Comment…, which opens the comment card at that point.
 */
export function PictureMenu({
  children,
  file,
}: {
  children: ReactNode;
  file: ViewerFile;
}) {
  const appWindow = useContext(WindowContext);
  const { begin, card } = useAskCard(file.hostPath);
  const [spot, setSpot] = useState<null | PendingAsk>(null);
  const isCommenting = useRef(false);
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger
          className="size-full"
          onContextMenu={(event) => {
            setSpot(
              event.target instanceof HTMLImageElement
                ? spotIn(event.target, event.clientX, event.clientY)
                : null,
            );
          }}
        >
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent
          onCloseAutoFocus={(event) => {
            // Opened once the menu is gone, which would take the keyboard
            // back from the card's field.
            if (isCommenting.current && spot) {
              event.preventDefault();
              begin(spot);
            }
            isCommenting.current = false;
          }}
        >
          {appWindow && spot && (
            <>
              <ContextMenuItem
                onSelect={() => {
                  isCommenting.current = true;
                }}
              >
                <ChatCircleIcon className="size-4" />
                Comment…
              </ContextMenuItem>
              <ContextMenuSeparator />
            </>
          )}
          <ShownFileMenuItems file={file} />
        </ContextMenuContent>
      </ContextMenu>
      {card}
    </>
  );
}

/** The point pressed, on screen for the card and in the picture's own px for the agent. */
function spotIn(
  image: HTMLImageElement,
  clientX: number,
  clientY: number,
): null | PendingAsk {
  const { naturalHeight, naturalWidth } = image;
  const box = image.getBoundingClientRect();
  if (naturalWidth === 0 || box.width === 0 || box.height === 0) {
    return null;
  }
  const x = Math.round(((clientX - box.x) / box.width) * naturalWidth);
  const y = Math.round(((clientY - box.y) / box.height) * naturalHeight);
  const place = new DOMRect(clientX, clientY, 0, 0);
  return {
    context: `The spot is at x ${x}, y ${y} from the top left of the picture, which is ${naturalWidth} by ${naturalHeight} px.`,
    reference: { getBoundingClientRect: () => place },
    target: "Spot in the picture",
  };
}
