import {
  DEVELOPER_STRIP_HEIGHT,
  useDeveloperStripShown,
} from "@/client/atoms/developer-strip";
import { SetupHost } from "@/client/components/setup/setup-host";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { StudioModals } from "@/client/components/studio-modals/studio-modals";
import {
  NOTICE_TOASTER,
  TOAST_WIDTH,
  Toaster,
} from "@/client/components/ui/sonner";
import { PageOpenContext } from "@/client/components/page-open-context";
import { ChromeInsetProvider } from "@/client/hooks/use-chrome-inset";
import {
  TOOLBAR_HEIGHT,
  WINDOW_CARD_GAP,
  windowCardTop,
} from "@/shared/constants";
import { type CSSProperties, type ReactNode, type Ref, useState } from "react";

import { cn, isMacOS } from "@/client/lib/utils";
import { ChatsDownloadingToast } from "./chats-downloading-toast";
import { FeedbackBar } from "./feedback-bar";
import { LinkSurface } from "./link-surface";
import { RightClickMenu } from "./right-click-menu";

/** How far inside the card's lower left corner a notice stands, from its left and its foot alike. */
const TOAST_CARD_INSET = 8;

/** How far above the window's foot a toast stands, and the least room it leaves at either side. */
const TOAST_WINDOW_INSET = 20;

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
  rail,
  rowRef,
}: {
  /** The column down the window's right edge, past the card, on the window's own ground as the rail is. */
  aside?: ReactNode;
  bar?: ReactNode;
  children: ReactNode;
  /** Laid over the window's top left corner, where it stays whatever comes and goes under it. */
  corner?: ReactNode;
  /** Whether the window keeps a row across its top; without one, the columns reach the top and drag the window there themselves. */
  hasBar?: boolean;
  /** The rail down the window's left edge, outside the row the columns share. */
  rail?: ReactNode;
  /** The row the columns share, for whoever sizes them against it. */
  rowRef?: Ref<HTMLDivElement>;
}) {
  // Setup covers the window, so the app behind it takes no input, and what
  // the app would put up over itself (a dialog, a toast)
  // waits rather than landing over setup.
  const isSetupUp = useIsSetupUp();
  const isStripShown = useDeveloperStripShown();
  const cardTop = windowCardTop(isMacOS());
  // Where the card's column starts: past the rail, however wide it is
  // dragged, opened or shut.
  const [columnBounds, setColumnBounds] = useState({ left: 0, width: 0 });
  const [windowWidth, setWindowWidth] = useState(0);
  const cardLeft = columnBounds.left + (hasBar ? 0 : WINDOW_CARD_GAP);
  // Both are placed from the viewport's foot, which the developer band sits
  // on.
  const footInset = isStripShown ? DEVELOPER_STRIP_HEIGHT : 0;
  // Toasts stand at the window's bottom center, whatever is open in it.
  const toastFoot = { bottom: footInset + TOAST_WINDOW_INSET };
  // Notices stand in the card's lower left corner, as far from its left as
  // from its foot, whether the sidebar is out or not: clear of the sidebar's
  // account, History and Help, and of the card's edge, which a notice's
  // outline would run into.
  const noticeCorner = {
    bottom: footInset + WINDOW_CARD_GAP + TOAST_CARD_INSET,
    left: cardLeft + TOAST_CARD_INSET,
  };
  // Each is narrower than usual when what it stands in is, so it never runs
  // past an edge (a narrow window, a wide sidebar, a large zoom). The card
  // ends `WINDOW_CARD_GAP` short of the column's right.
  const cardWidth =
    columnBounds.left + columnBounds.width - WINDOW_CARD_GAP - cardLeft;
  const toastWidth =
    windowWidth === 0
      ? TOAST_WIDTH
      : Math.min(TOAST_WIDTH, windowWidth - 2 * TOAST_WINDOW_INSET);
  const noticeWidth =
    columnBounds.width === 0
      ? TOAST_WIDTH
      : Math.min(TOAST_WIDTH, cardWidth - 2 * TOAST_CARD_INSET);
  // React's style type has no custom properties; Sonner sizes its stack and
  // every toast in it from this one.
  const toastStyle = { "--width": `${toastWidth}px` } as CSSProperties;
  const noticeStyle = { "--width": `${noticeWidth}px` } as CSSProperties;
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
        className="relative flex h-full flex-col bg-ground"
        data-testid={bar || !hasBar ? "app-page" : undefined}
        inert={isSetupUp}
        ref={(frame) => {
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
        }}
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
        <div className="flex min-h-0 flex-1">
          {rail}
          {/* Measured on its own, past the rail, so a column sized against
            the row is sized against the width the columns actually share. */}
          {/* Two planes: the rail and the bar on the window's own ground,
            and everything else on one card inset from it, rounded, with room
            left at its right and foot. A view that draws cards of its own
            (`data-own-cards`) stands in the card's place, which keeps only
            its bounds. */}
          <div
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            ref={(column) => {
              if (!column) {
                return;
              }
              // The column narrows as the rail widens, which is when it
              // moves.
              const observer = new ResizeObserver(() => {
                setColumnBounds({
                  left: column.offsetLeft,
                  width: column.offsetWidth,
                });
              });
              observer.observe(column);
              return () => {
                observer.disconnect();
              };
            }}
          >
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
            {/* Settings, the report and the other dialogs belong to no
              chat, so a page they link to opens in the default browser
              rather than beside whatever chat is on screen behind them. */}
            <PageOpenContext value={null}>
              <StudioModals />
            </PageOpenContext>
            {/* The menu a right click on a link, a path or a file row raises. */}
            <RightClickMenu />
            <Toaster
              mobileOffset={toastFoot}
              offset={toastFoot}
              style={toastStyle}
            />
            {/* A notice toast draws its own card, so the toaster only
              gives it the popover's surface and width. */}
            <Toaster
              id={NOTICE_TOASTER}
              mobileOffset={noticeCorner}
              offset={noticeCorner}
              position="bottom-left"
              style={noticeStyle}
              visibleToasts={3}
              toastOptions={{
                classNames: {
                  toast:
                    // A card stacked behind another is cut to the front one's
                    // height, so what's in it hides until the stack opens.
                    "w-(--width) overflow-hidden rounded-[10px] bg-popover p-1 text-popover-foreground shadow-float-md data-[expanded=false]:data-[front=false]:*:opacity-0",
                },
                style: { pointerEvents: "auto" },
                unstyled: true,
              }}
            />
          </>
        )}
      </div>
      <PageOpenContext value={null}>
        <SetupHost />
      </PageOpenContext>
    </ChromeInsetProvider>
  );
}
