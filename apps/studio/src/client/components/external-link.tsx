import { useOpenGestures } from "@/client/hooks/use-open-target";
import { cn } from "@/client/lib/utils";

/**
 * A link to a page, answering the gestures every openable thing answers.
 *
 * A click opens the page in the app wherever the surface has a place for it
 * (the tab or the chat it was clicked in, as `clickPlaceOf` places it), and
 * in the OS browser where the surface has none (setup, a dialog). A middle or Cmd-click opens a tab of
 * its own; a right click offers the rest, the OS browser included. The anchor
 * keeps its href so the URL is inspectable and copyable; the navigation it
 * would do belongs to the gestures. It drags only where a caller says so: a
 * link in what is being read, never one of the app's own controls.
 */
export function ExternalLink(
  props: React.ComponentProps<"a"> & {
    addReferral?: boolean;
  },
) {
  const { addReferral = true, className, href, onClick, ...rest } = props;
  const gestures = useOpenGestures(
    { kind: "page", url: href ?? "" },
    { addReferral, isLink: true },
  );

  return (
    // oxlint-disable-next-line studio/no-raw-anchor -- ExternalLink is the anchor every other link goes through
    <a
      draggable={false}
      {...rest}
      className={cn("cursor-pointer!", className)}
      href={href}
      onAuxClick={gestures.onAuxClick}
      onClick={(event) => {
        gestures.onClick(event);
        onClick?.(event);
      }}
      onContextMenu={gestures.onContextMenu}
    />
  );
}
