import {
  keepMiddleButtonFromScrolling,
  useOpenGestures,
  wantsOutside,
} from "@/client/hooks/use-open-target";
import { type OpenTarget } from "@/shared/open-target";
import { createContext, type ReactNode } from "react";

/** Whether an Option-click on the card around opens it outside the app, which its menu's app row says. */
export const OptionClickOpensOutsideContext = createContext(false);

/**
 * A card whose plain click is its own, given the middle and Option clicks
 * every link answers: a middle click opens the target in a tab of its own,
 * behind, and an Option-click (Alt off macOS) opens it outside the app where
 * it has a way out (`openClickGestures`). Draws no box, so the card stays the
 * item of whatever lays it out.
 */
export function MiddleOrOptionClickOpens({
  children,
  target,
}: {
  children: ReactNode;
  target: OpenTarget;
}) {
  const { onAuxClick, openOutside } = useOpenGestures(target);
  return (
    <span
      className="contents"
      // Keeps a held Alt from putting up the sidebar's group numbers.
      data-card-path={target.kind === "path" ? target.path : undefined}
      data-opens-outside={openOutside ? "" : undefined}
      onAuxClick={onAuxClick}
      // Before the card's own click, which would open it in the app.
      onClickCapture={(event) => {
        if (openOutside && wantsOutside(event)) {
          event.preventDefault();
          event.stopPropagation();
          openOutside();
        }
      }}
      onMouseDown={keepMiddleButtonFromScrolling}
    >
      <OptionClickOpensOutsideContext value={openOutside !== undefined}>
        {children}
      </OptionClickOpensOutsideContext>
    </span>
  );
}
