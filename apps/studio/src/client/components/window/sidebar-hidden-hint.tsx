import { sidebarOpenAtom } from "@/client/atoms/tab-groups";
import { useIsSetupUp } from "@/client/components/setup/use-setup-state";
import { Button } from "@/client/components/ui/button";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/client/components/ui/popover";
import {
  CoachRing,
  useTargetBox,
} from "@/client/components/upgrade-intro/coach-mark";
import { formatAcceleratorText } from "@/client/lib/format-accelerator";
import { useHint } from "@/client/lib/hints";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { useAtomValue } from "jotai";
import { useEffect, useEffectEvent, useRef, useState } from "react";

/**
 * The sidebar toggle on screen: every group's strip has one, and only the
 * group up shows its own. Undefined when none shows.
 */
function findToggle(): DOMRect | undefined {
  for (const toggle of document.querySelectorAll("[data-sidebar-toggle]")) {
    const box = toggle.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) {
      return box;
    }
  }
  return undefined;
}

/**
 * The first time the sidebar is put away on this computer, however it was,
 * a ring around its toggle and a card under it saying how to bring it back.
 * It shows once, never over setup or with no toggle on screen, and a look
 * while ⌃ is held (`sidebarPeekAtom`) never puts the sidebar away. It goes on
 * Got it, a click elsewhere, Escape, or the sidebar coming back.
 */
export function SidebarHiddenHint() {
  const isSidebarOpen = useAtomValue(sidebarOpenAtom);
  const isSetupUp = useIsSetupUp();
  const hint = useHint("sidebar-hidden");
  const [isShown, setShown] = useState(false);
  const wasOpen = useRef(isSidebarOpen);
  const sidebarChanged = useEffectEvent((isPutAway: boolean) => {
    if (!isPutAway) {
      setShown(false);
      return;
    }
    if (hint.isSeen || isSetupUp || findToggle() === undefined) {
      return;
    }
    hint.markSeen();
    setShown(true);
  });
  useEffect(() => {
    if (wasOpen.current === isSidebarOpen) {
      return;
    }
    wasOpen.current = isSidebarOpen;
    sidebarChanged(!isSidebarOpen);
  }, [isSidebarOpen]);
  if (!isShown) {
    return null;
  }
  return (
    <SidebarHiddenCard
      onClose={() => {
        setShown(false);
      }}
    />
  );
}

function SidebarHiddenCard({ onClose }: { onClose: () => void }) {
  const box = useTargetBox(findToggle);
  if (!box) {
    return null;
  }
  const anchor = {
    current: {
      getBoundingClientRect: () =>
        DOMRect.fromRect({
          height: box.height,
          width: box.width,
          x: box.left,
          y: box.top,
        }),
    },
  };
  return (
    <>
      <CoachRing box={box} />
      <Popover
        onOpenChange={(isOpen) => {
          if (!isOpen) {
            onClose();
          }
        }}
        open
      >
        <PopoverAnchor virtualRef={anchor} />
        <PopoverContent
          align="start"
          aria-label="Sidebar hidden"
          className="rounded-2xl shadow-float-md"
          collisionPadding={16}
          data-sidebar-hidden-hint=""
          // Whatever had the keys when the sidebar went away keeps them.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
          }}
          side="bottom"
          sideOffset={10}
          updatePositionStrategy="always"
        >
          <h2 className="text-[15px] leading-6 font-semibold">
            Sidebar hidden
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-pretty text-muted-foreground">
            Click this button or press{" "}
            {formatAcceleratorText(WINDOW_SHORTCUTS.toggleSidebar.accelerator)}{" "}
            to show it again.
          </p>
          <div className="mt-4 flex justify-end">
            <Button onClick={onClose} size="sm" variant="brand">
              Got it
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </>
  );
}
