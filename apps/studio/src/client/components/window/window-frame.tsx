import { SetupHost } from "@/client/components/setup/setup-host";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { StudioModals } from "@/client/components/studio-modals/studio-modals";
import { TOAST_WIDTH, Toaster } from "@/client/components/ui/toaster";
import { PageOpenContext } from "@/client/components/page-open-context";
import { useBillingStatusUpdates } from "@/client/hooks/use-billing-status";
import { ChromeInsetProvider } from "@/client/hooks/use-chrome-inset";
import { TOOLBAR_HEIGHT, windowCardTop } from "@/shared/constants";
import { type CSSProperties, type ReactNode, type Ref, useState } from "react";

import { cn, isMacOS } from "@/client/lib/utils";
import { ChatsDownloadingToast } from "./chats-downloading-toast";
import { MediaModelResetToast } from "./media-model-reset-toast";
import { FeedbackBar } from "./feedback-bar";
import { LinkSurface } from "./link-surface";
import { RightClickMenu } from "./right-click-menu";

/** How far in from the window's right edge toasts stand, and the least room they leave at its left. */
const TOAST_WINDOW_INSET = 16;
/** The space between the tab row's foot and the top toast. */
const TOAST_TAB_ROW_GAP = 8;

/** The card everything past the rail stands on: rounded, lifted off the window's ground. */
export const WINDOW_CARD =
  "overflow-hidden rounded-pane bg-background shadow-xs";

/** The ground left between the card and the window's edges, in layout px, and between two cards side by side. */
export { WINDOW_CARD_GAP } from "@/shared/constants";

/**
 * The window's chrome: no title bar, so it drags by its top-left corner,
 * which is the chat pane's top, past the traffic lights.
 */
export function WindowFrame({
  aside,
  bar,
  children,
  corner,
  hasBar = true,
  isOpening = false,
  rail,
  rowRef,
}: {
  /** The column down the window's right edge, past the card, on the window's own ground as the rail is. */
  aside?: ReactNode;
  bar?: ReactNode;
  children?: ReactNode;
  /** Laid over the window's top left corner, where it stays whatever comes and goes under it. */
  corner?: ReactNode;
  /** Whether the window keeps a row across its top; without one, the columns reach the top and drag the window there themselves. */
  hasBar?: boolean;
  /**
   * Whether the window has yet to open (`workspace.window.ensure`). It then
   * draws no ground or card of its own, so the window keeps the shape drawn
   * under the page until its frame is up (`launch-shape.ts`), its card where
   * the window left it, rather than a card across the whole window that
   * moves once the window opens.
   */
  isOpening?: boolean;
  /** The rail down the window's left edge, outside the row the columns share. */
  rail?: ReactNode;
  /** The row the columns share, for whoever sizes them against it. */
  rowRef?: Ref<HTMLDivElement>;
}) {
  // Setup covers the window, so the app behind it takes no input, and what
  // the app would put up over itself (a dialog, a toast)
  // waits rather than landing over setup.
  const isSetupUp = useIsSetupUp();
  useBillingStatusUpdates();
  const cardTop = windowCardTop(isMacOS());
  const [windowWidth, setWindowWidth] = useState(0);
  // Toasts stand at the window's top right, just under the tab row at the
  // card's top (and so under the caption buttons off the Mac), whatever is
  // open in it: a split, the side panel, a page and its toolbar.
  const toastCorner = {
    right: TOAST_WINDOW_INSET,
    top: cardTop + TOOLBAR_HEIGHT + TOAST_TAB_ROW_GAP,
  };
  // Narrower than usual when the window is, so it never runs past an edge
  // (a narrow window, a large zoom).
  const toastWidth =
    windowWidth === 0
      ? TOAST_WIDTH
      : Math.min(TOAST_WIDTH, windowWidth - 2 * TOAST_WINDOW_INSET);
  // React's style type has no custom properties; the toaster sizes every
  // toast from this one.
  const toastStyle = { "--width": `${toastWidth}px` } as CSSProperties;
  const frameRef = (frame: HTMLDivElement | null) => {
    if (!frame) {
      return;
    }
    const observer = new ResizeObserver(() => {
      setWindowWidth(frame.offsetWidth);
    });
    observer.observe(frame);
    return () => {
      observer.disconnect();
    };
  };
  return (
    // The band across the top is the window's, so every menu, popover and
    // tooltip is held below it: on macOS the traffic lights are drawn over that
    // strip of web contents and what lands under them cannot be clicked at all.
    <ChromeInsetProvider top={TOOLBAR_HEIGHT}>
      {/* `h-full` rather than the viewport: this is drawn inside `ZoomRoot`,
        which is already the real window scaled to the zoom the UI is laid out
        at, so a viewport height would apply that zoom a second time. */}
      {/* Marked once the window is up, which is when it has its bar: the
        packaged-app smoke test waits for this rather than a loading frame. */}
      <div
        className={cn(
          "relative flex h-full flex-col",
          !isOpening && "bg-ground",
        )}
        data-testid={bar || !hasBar ? "app-page" : undefined}
        inert={isSetupUp}
        ref={frameRef}
      >
        {/* The bar is the window's own row and reserves the band the traffic
          lights are drawn in, so no column below has to leave a gap for them. */}
        {hasBar &&
          (bar ?? (
            <div
              className="shrink-0 [-webkit-app-region:drag]"
              style={{ height: `${TOOLBAR_HEIGHT}px` }}
            />
          ))}
        {/* The ground over the card drags the window too. */}
        {!hasBar && (
          <div
            aria-hidden
            className="absolute inset-x-0 top-0 [-webkit-app-region:drag]"
            style={{ height: cardTop }}
          />
        )}
        <div className={cn("flex min-h-0 flex-1", isOpening && "invisible")}>
          {rail}
          {/* Measured on its own, past the rail, so a column sized against
            the row is sized against the width the columns actually share. */}
          {/* Two planes: the rail and the bar on the window's own ground,
            and everything else on one card inset from it, rounded, with room
            left at its right and foot. A view that draws cards of its own
            (`data-own-cards`) stands in the card's place, which keeps only
            its bounds. */}
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              className={cn(
                "relative mr-2 mb-2 flex min-h-0 min-w-0 flex-1 flex-col [--background:var(--pane)] [--guest-bottom-radius:var(--pane-radius)]",
                WINDOW_CARD,
                "has-[[data-own-cards]]:overflow-visible has-[[data-own-cards]]:bg-transparent has-[[data-own-cards]]:shadow-none",
                // Clear of the rail too, which comes and goes beside it.
                !hasBar && "ml-2",
              )}
              style={hasBar ? undefined : { marginTop: cardTop }}
              ref={rowRef}
            >
              <div className="flex min-h-0 min-w-0 flex-1">
                {/* A plain link anywhere in the window stays in it. */}
                <LinkSurface>{children}</LinkSurface>
              </div>
            </div>
          </div>
          {aside}
        </div>
        {corner}
        {!isSetupUp && (
          <>
            {/* Feedback put down, at the right end of the window's own foot. */}
            <FeedbackBar />
            {/* Chats on their way to this computer, said in the corner. */}
            <ChatsDownloadingToast />
            {/* A removed connection took the image or video model with it. */}
            <MediaModelResetToast kind="image" />
            <MediaModelResetToast kind="video" />
            {/* Settings, the report and the other dialogs belong to no
              chat, so a page they link to opens in the default browser
              rather than beside whatever chat is on screen behind them. */}
            <PageOpenContext value={null}>
              <StudioModals />
            </PageOpenContext>
            {/* The menu a right click on a link, a path or a file row raises. */}
            <RightClickMenu />
            <Toaster offset={toastCorner} style={toastStyle} />
          </>
        )}
      </div>
      <PageOpenContext value={null}>
        <SetupHost />
      </PageOpenContext>
    </ChromeInsetProvider>
  );
}
