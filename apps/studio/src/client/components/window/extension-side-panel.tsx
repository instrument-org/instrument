import { visitIdOf } from "@/shared/window/tab-history";
import { toast } from "@/client/lib/toast";
import { pageZoom } from "@/client/lib/page-zoom";
import { noteWakeOnlyArea } from "@/client/lib/wake-only-areas";
import { rpcClient } from "@/client/rpc/client";
import {
  type ExtensionSidePanel,
  sidePanelPartition,
} from "@/shared/browser-extensions";
import {
  type BrowserTargetId,
  browserTargetOf,
} from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { atom, useAtomValue, useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useRef } from "react";

import { useWindowTabs } from "./window-tabs";

/**
 * Each extension side panel in this window, by its key: a `<webview>` kept
 * in `document.body` for as long as the panel is open, so its page lives on
 * while another panel shows, and through tab switches for a window's panel,
 * and laid over the side panel's column while it shows.
 */
const mounted = new Map<string, { url: string; webview: HTMLElement }>();

/** The tab whose extension side panel the window shows now. */
const shownPanelAtom = atom<BrowserTargetId | null>(null);

/** How many still frames a shown panel waits before it stops following its column. */
const STILL_FRAMES = 30;

/** The extension side panels of this window and its tabs, kept current. */
function useExtensionSidePanels(): ExtensionSidePanel[] {
  const { data } = useQuery(
    rpcClient.browserExtensions.live.sidePanels.experimental_liveOptions(),
  );
  return data ?? [];
}

/** The panel shown beside a tab: its own, else the window's where that shows beside it. */
function panelBeside(
  panels: ExtensionSidePanel[],
  targetId: BrowserTargetId,
): ExtensionSidePanel | undefined {
  return (
    panels.find((panel) => panel.targetId === targetId) ??
    panels.find(
      (panel) => panel.targetId === null && !panel.hiddenIn.includes(targetId),
    )
  );
}

/** The extension side panel shown beside a tab, when one is. */
export function useExtensionSidePanelOf(
  targetId: BrowserTargetId | undefined,
): ExtensionSidePanel | undefined {
  const panels = useExtensionSidePanels();
  return targetId === undefined ? undefined : panelBeside(panels, targetId);
}

/** Whether the window shows the extension side panel of the tab on `targetId`. */
export function useIsExtensionSidePanelShown(
  targetId: BrowserTargetId | undefined,
): boolean {
  const shown = useAtomValue(shownPanelAtom);
  return targetId !== undefined && shown === targetId;
}

/** Closes the extension side panel shown beside a tab, its own or the window's. */
export function closeExtensionSidePanel(targetId: BrowserTargetId): void {
  void rpcClient.browserExtensions.closeSidePanel
    .call({ targetId })
    .catch((error: unknown) => {
      toast.error("Couldn’t close the side panel", { cause: error });
    });
}

function hide(webview: HTMLElement) {
  Object.assign(webview.style, {
    pointerEvents: "none",
    visibility: "hidden",
  } satisfies Partial<CSSStyleDeclaration>);
}

/**
 * The panel's `<webview>`, mounted now beside `besideTab` when it has none,
 * or sent to the page it shows now.
 */
function mount(
  panel: Pick<ExtensionSidePanel, "key" | "url">,
  besideTab: BrowserTargetId,
): HTMLElement {
  const kept = mounted.get(panel.key);
  if (kept) {
    if (kept.url !== panel.url) {
      kept.url = panel.url;
      kept.webview.setAttribute("src", panel.url);
    }
    return kept.webview;
  }
  // oxlint-disable-next-line studio/no-raw-webview -- an extension's page, not a tab's guest: nothing drives it, and the pool never sees it
  const webview = document.createElement("webview");
  // The partition names a tab the panel shows beside, and main gives the
  // panel the tab's session in `will-attach-webview` once it finds this page
  // shown there.
  webview.setAttribute("partition", sidePanelPartition(besideTab));
  webview.setAttribute("src", panel.url);
  Object.assign(webview.style, {
    border: "0",
    height: "480px",
    left: "0",
    overflow: "hidden",
    position: "fixed",
    top: "0",
    width: "320px",
    zIndex: "0",
  } satisfies Partial<CSSStyleDeclaration>);
  webview.style.setProperty("-webkit-app-region", "no-drag");
  hide(webview);
  document.body.append(webview);
  mounted.set(panel.key, { url: panel.url, webview });
  return webview;
}

/**
 * Keeps a page for each extension side panel of this window and its tabs,
 * and lets go of the rest: closed, or their tab gone from the window.
 */
export function useExtensionSidePanelPages() {
  const panels = useExtensionSidePanels();
  const windowTabs = useWindowTabs();
  const here = windowTabs.allTabs
    .filter((tab) => tab.kind === "page")
    .map((tab) => browserTargetOf(visitIdOf(tab)));
  const wanted = panels.flatMap((panel) => {
    const beside = here.find((targetId) =>
      panel.targetId === null
        ? !panel.hiddenIn.includes(targetId)
        : panel.targetId === targetId,
    );
    return beside === undefined ? [] : [{ beside, panel }];
  });
  useEffect(() => {
    const kept = new Set(wanted.map(({ panel }) => panel.key));
    for (const [key, entry] of mounted) {
      if (!kept.has(key)) {
        entry.webview.remove();
        mounted.delete(key);
      }
    }
    for (const { beside, panel } of wanted) {
      mount(panel, beside);
    }
  });
}

/**
 * The extension side panel beside a tab in the side panel's column, in
 * place of the column's own contents: the panel's page laid over this
 * element, following it as the column slides, resizes or the window does.
 * A window's panel stays put as the tab beside it changes.
 */
export function ExtensionSidePanelView({
  besideTab,
  panel,
}: {
  besideTab: BrowserTargetId;
  panel: ExtensionSidePanel;
}) {
  const slotRef = useRef<HTMLDivElement>(null);
  const setShown = useSetAtom(shownPanelAtom);
  const { key, name, url } = panel;
  const mountHere = useEffectEvent(() => mount({ key, url }, besideTab));
  useEffect(() => {
    setShown(besideTab);
    return () => {
      setShown((shown) => (shown === besideTab ? null : shown));
    };
  }, [besideTab, setShown]);
  useEffect(() => {
    const slot = slotRef.current;
    if (!slot) {
      return;
    }
    const webview = mountHere();
    let frame = 0;
    let still = 0;
    let last = "";
    const place = () => {
      const rect = slot.getBoundingClientRect();
      const at = `${rect.x} ${rect.y} ${rect.width} ${rect.height}`;
      if (at === last) {
        still += 1;
      } else {
        last = at;
        still = 0;
        // Presses reach the panel's page as the body passes them on, so a
        // held tab or gutter (`page-pointer.ts`) and an open modal layer
        // turn them off here as they do for everything else on the body.
        Object.assign(webview.style, {
          borderRadius: getComputedStyle(slot).borderRadius,
          height: `${rect.height}px`,
          left: `${rect.x}px`,
          pointerEvents: "",
          top: `${rect.y}px`,
          visibility: "visible",
          width: `${rect.width}px`,
        } satisfies Partial<CSSStyleDeclaration>);
        const zoom = pageZoom();
        noteWakeOnlyArea(key, {
          height: rect.height * zoom,
          width: rect.width * zoom,
          x: rect.x * zoom,
          y: rect.y * zoom,
        });
      }
      frame = still < STILL_FRAMES ? requestAnimationFrame(place) : 0;
    };
    const follow = () => {
      still = 0;
      if (frame === 0) {
        frame = requestAnimationFrame(place);
      }
    };
    const observer = new ResizeObserver(follow);
    observer.observe(slot);
    observer.observe(document.documentElement);
    follow();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      hide(webview);
      noteWakeOnlyArea(key, null);
    };
  }, [key, url]);
  return (
    <div
      aria-label={name}
      className="min-h-0 flex-1 overflow-hidden rounded-xl bg-card [-webkit-app-region:no-drag]"
      ref={slotRef}
      role="region"
    />
  );
}
