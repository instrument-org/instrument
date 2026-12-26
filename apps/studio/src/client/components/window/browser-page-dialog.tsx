import { dialogSurface } from "@/client/components/ui/dialog-surface";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
import { Input } from "@/client/components/ui/input";
import { useAppZoomStyle } from "@/client/hooks/use-app-zoom";
import { guestClipOf } from "@/client/hooks/use-browser-slot";
import { cn, currentOs } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type PageDialog, type PageDialogAnswer } from "@/shared/browser";
import {
  WINDOW_MENU_SHORTCUTS,
  WINDOW_SHORTCUTS,
} from "@/shared/window-shortcuts";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";

/** The oldest dialog a tab's page is waiting on, or null. */
export function useGuestPageDialog(
  targetId: BrowserTargetId | null,
): PageDialog | null {
  const { data } = useQuery(
    rpcClient.browser.live.pageDialogs.experimental_liveOptions(),
  );
  return data?.find((dialog) => dialog.targetId === targetId) ?? null;
}

/**
 * A page's own dialog over its tab, the way a browser shows one, with the
 * page in view under it (`OverPage` places it). The page writes the message,
 * at any length, so it scrolls between the site's name and the buttons, and
 * neither is ever pushed out of the page's box.
 */
function PageDialogSheet({
  dialog,
  setText,
  text,
}: {
  dialog: PageDialog;
  setText: (text: string) => void;
  text: string;
}) {
  const { isPending, mutate } = useMutation(
    rpcClient.browser.answerPageDialog.mutationOptions(),
  );
  const answer = (given: PageDialogAnswer) => {
    mutate({ answer: given, id: dialog.id });
  };
  // Worded as Safari asks when a page holds its going up.
  const going =
    dialog.kind === "leave"
      ? {
          accept: "Leave Page",
          message: "Are you sure you want to leave this page?",
        }
      : dialog.kind === "reload"
        ? {
            accept: "Reload Page",
            message: "Are you sure you want to reload this page?",
          }
        : dialog.kind === "resubmit"
          ? {
              accept: "Send",
              message:
                "Are you sure you want to send a form again? To reopen this page, the form you completed to open the page the first time will be sent again. This may cause the website to repeat actions it took the first time.",
            }
          : undefined;
  // The chord that asked to close or quit, pressed again, leaves (main
  // answers it), as the stop-before-closing dialog's does.
  const leaveKeys =
    dialog.closing === "close"
      ? WINDOW_SHORTCUTS.closeTab.accelerator
      : dialog.closing === "quit" &&
          !(
            currentOs() === "windows" &&
            // oxlint-disable-next-line typescript/no-unnecessary-condition -- `as const` makes the table's flag a literal; the check follows the table
            WINDOW_MENU_SHORTCUTS.quit.noChordOnWindows
          )
        ? WINDOW_MENU_SHORTCUTS.quit.accelerator
        : undefined;
  const title = `From “${dialog.site}”:`;
  return (
    <div
      className="absolute inset-0 z-20 flex items-center justify-center p-6"
      role="presentation"
    >
      <form
        aria-label={title}
        className={cn(
          dialogSurface,
          "flex max-h-full w-full flex-col space-y-4 rounded-2xl bg-popover p-5",
          // Room for the keys beside Leave Page.
          leaveKeys ? "max-w-80" : "max-w-72",
        )}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) {
            return;
          }
          if (event.key === "Escape") {
            event.preventDefault();
            answer({ accept: false });
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          answer(
            dialog.kind === "prompt"
              ? { accept: true, text }
              : { accept: true },
          );
        }}
        role="dialog"
      >
        <div className="flex min-h-0 flex-col space-y-1">
          <p className="shrink-0 text-sm font-semibold break-words">{title}</p>
          <p className="min-h-0 overflow-y-auto scroll-fade-y text-sm wrap-anywhere whitespace-pre-wrap">
            {going?.message ?? dialog.message}
          </p>
        </div>
        {dialog.kind === "prompt" && (
          <Input
            aria-label={dialog.message || "Answer"}
            autoFocus
            onChange={(event) => {
              setText(event.target.value);
            }}
            spellCheck={false}
            value={text}
          />
        )}
        <div className="flex shrink-0 gap-2 *:flex-1">
          {dialog.kind !== "alert" && (
            <Button
              disabled={isPending}
              onClick={() => {
                answer({ accept: false });
              }}
              type="button"
              variant="secondary"
            >
              {going && dialog.kind !== "resubmit" ? "Stay on Page" : "Cancel"}
            </Button>
          )}
          <Button
            autoFocus={dialog.kind !== "prompt"}
            disabled={isPending}
            type="submit"
            variant="brand"
          >
            {going?.accept ?? "OK"}
            {leaveKeys && (
              <span aria-hidden className="contents">
                <ShortcutKeys accelerator={leaveKeys} />
              </span>
            )}
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * What the panel shows over its page (the page's own dialog, the question
 * over a page that stopped answering), put in front from the window's top
 * over the box it is placed in, so the page stays in view under it. A page
 * a screen draws (Files) sits in the screen's own stack (`Bare` in
 * `group-item.tsx`) while the page itself is drawn over the window, so
 * anything in the screen's stack would be under it. Out of `ZoomRoot`, it
 * takes the window's zoom itself, and covers only what shows of the page
 * where a scroller cuts it. Shown only while its panel is (`isVisible`).
 *
 * In a floating host (Quick Look) it is drawn in place instead. The host is a
 * modal dialog, which takes presses and the keyboard from everything outside
 * it, a portal on the window's top included, and the panel parks the page
 * while it is up, so nothing covers it there.
 */
export function OverPage({
  children,
  inFloatingHost = false,
  isVisible,
}: {
  children: ReactNode;
  /** Whether the page's panel is in a floating host (`layer` on `BrowserPanel`). */
  inFloatingHost?: boolean;
  isVisible: boolean;
}) {
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState<null | {
    height: number;
    left: number;
    top: number;
    width: number;
  }>(null);
  const zoomStyle = useAppZoomStyle();
  useLayoutEffect(() => {
    if (!place || !isVisible || inFloatingHost) {
      return;
    }
    // Only what shows of the page, as the guest is cut to it
    // (`guestClipOf`), so the dialog's overlay catches no click beside it.
    const measure = () => {
      const rect = place.getBoundingClientRect();
      const clip = guestClipOf(place);
      const left = Math.max(rect.left, clip?.x ?? rect.left);
      const top = Math.max(rect.top, clip?.y ?? rect.top);
      const right = Math.min(
        rect.right,
        clip ? clip.x + clip.width : rect.right,
      );
      const bottom = Math.min(
        rect.bottom,
        clip ? clip.y + clip.height : rect.bottom,
      );
      setBox({
        height: Math.max(bottom - top, 0),
        left,
        top,
        width: Math.max(right - left, 0),
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(place);
    window.addEventListener("resize", measure);
    // A scroller around the page (a narrow split's sides) moves it
    // without resizing it.
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && event.target.contains(place)) {
        measure();
      }
    };
    document.addEventListener("scroll", onScroll, {
      capture: true,
      passive: true,
    });
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [place, isVisible, inFloatingHost]);
  if (inFloatingHost) {
    return isVisible ? children : null;
  }
  return (
    <div aria-hidden className="absolute inset-0" ref={setPlace}>
      {box &&
        isVisible &&
        createPortal(
          <div
            className="fixed z-(--layer-page-dialog)"
            style={{
              height: box.height,
              left: box.left,
              top: box.top,
              width: box.width,
            }}
          >
            <div className="absolute inset-0" style={zoomStyle}>
              {children}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

/**
 * A page's dialog over the page (`OverPage` places it), which keeps what
 * was typed into a prompt while its panel is hidden.
 */
export function PageDialogOver({
  dialog,
  inFloatingHost,
  isVisible,
}: {
  dialog: PageDialog;
  inFloatingHost?: boolean;
  isVisible: boolean;
}) {
  const [text, setText] = useState(dialog.defaultValue ?? "");
  return (
    <OverPage inFloatingHost={inFloatingHost} isVisible={isVisible}>
      <PageDialogSheet dialog={dialog} setText={setText} text={text} />
    </OverPage>
  );
}
