import {
  keepMiddleButtonFromScrolling,
  useOpenGestures,
} from "@/client/hooks/use-open-target";
import { type OpenTarget } from "@/client/lib/open-target";
import { type ReactNode } from "react";

/**
 * A card whose plain click is its own, given the middle click every link
 * answers: the target opens in a tab of its own, behind (`openClickGestures`).
 * Draws no box, so the card stays the item of whatever lays it out.
 */
export function MiddleClickOpens({
  children,
  target,
}: {
  children: ReactNode;
  target: OpenTarget;
}) {
  const { onAuxClick } = useOpenGestures(target);
  return (
    <span
      className="contents"
      onAuxClick={onAuxClick}
      onMouseDown={keepMiddleButtonFromScrolling}
    >
      {children}
    </span>
  );
}
