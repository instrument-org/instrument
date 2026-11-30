import { pressShortcut } from "@/client/components/window/drag/press-bookmark";
import { useOpenGestures } from "@/client/hooks/use-open-target";

/**
 * A page of the app's own drawn as a button that is a link to it, as a side
 * panel row is: a plain click does what the surface says (`open`, else
 * opens the page where a link to it would), a Cmd-click or a middle click
 * opens it in a new tab behind and a Shift-click in a new tab in front
 * (`openClickGestures`), a right click raises the link's menu, and a drag
 * holds it as a link (`pressShortcut`). Spread onto the button.
 */
export function useScreenLink(
  href: string,
  { open, title }: { open?: () => void; title: string },
) {
  const gestures = useOpenGestures({ href, kind: "screen" });
  const clicks = gestures.opening(
    open ??
      (() => {
        gestures.primary?.run();
      }),
  );
  return {
    onAuxClick: clicks.onAuxClick,
    onClick: clicks.onClick,
    onContextMenu: gestures.onContextMenu,
    onMouseDown: clicks.onMouseDown,
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      pressShortcut(event, { href, title });
    },
  };
}
