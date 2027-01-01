import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { ExtensionSidePanelView } from "@/client/components/window/extension-side-panel";
import { useBrowserSlot } from "@/client/hooks/use-browser-slot";
import { getGuestElement, initBrowserPool } from "@/client/lib/browser-pool";
import { WINDOW_LAYERS } from "@/client/lib/window-layers";
import { renderInBrowser } from "@/tests/render-browser";
import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { useLayoutEffect, useState } from "react";
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from "vitest";

import { holdPointerFromPages } from "./page-pointer";

const page = browserTargetOf(StoreId.newTabId());
const lookPage = browserTargetOf(StoreId.newTabId());
const popup = browserTargetOf(StoreId.newTabId());

/** Where main was last told to stand the popup's view, or null for hidden. */
const popupPlaced = vi.hoisted(() => ({ bounds: undefined as unknown }));

vi.mock("@/client/lib/browser-host", () => ({ WINDOW_BROWSER_HOST: "main" }));
vi.mock("@/client/lib/capture-exception", () => ({
  captureException: vi.fn(),
}));
vi.mock("@/client/rpc/client", async () => {
  // A stream that stays open without ever yielding.
  const quiet = {
    call: (_input: unknown, options?: { signal?: AbortSignal }) =>
      Promise.resolve(
        (async function* () {
          await new Promise((resolve) => {
            options?.signal?.addEventListener("abort", resolve);
          });
          yield* [];
        })(),
      ),
  };
  const done = { call: () => Promise.resolve() };
  const target = (id: string, isPopup = false) => ({
    asleep: false,
    attached: true,
    generation: 1,
    id,
    popup: isPopup,
  });
  return {
    rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
      browser: {
        events: {
          pagePressed: quiet,
          pageTyped: quiet,
          restoreHostFocus: quiet,
          setGuestSurface: quiet,
        },
        live: {
          targets: {
            call: (_input: unknown, options?: { signal?: AbortSignal }) =>
              Promise.resolve(
                (async function* () {
                  yield [target(page), target(lookPage), target(popup, true)];
                  await new Promise((resolve) => {
                    options?.signal?.addEventListener("abort", resolve);
                  });
                })(),
              ),
          },
        },
        popup: {
          capture: { call: () => Promise.resolve(null) },
          place: {
            call: ({ bounds }: { bounds: unknown }) => {
              popupPlaced.bounds = bounds;
              return Promise.resolve();
            },
          },
          state: {
            call: () =>
              Promise.resolve({
                canGoBack: false,
                canGoForward: false,
                favicons: [],
                loading: false,
                title: "",
                url: "",
                webContentsId: 1,
                zoom: 1,
              }),
          },
        },
        returnsKeyboard: { call: () => Promise.resolve(false) },
        setEmulatedDevice: done,
        syncFocus: done,
        syncGuestShown: done,
        syncGuestSurface: done,
        syncHostFocus: done,
        syncRasterBudget: done,
        syncWindowInView: done,
      },
    }),
  };
});

let stop: () => void;
beforeAll(async () => {
  window.api.onGuestState = () => () => undefined;
  stop = initBrowserPool();
  await vi.waitFor(() => {
    expect(document.querySelectorAll("webview")).toHaveLength(2);
  });
});
afterAll(() => {
  stop();
});

function Slot({
  layer,
  targetId,
  width,
}: {
  layer?: number;
  targetId: BrowserTargetId;
  width: number;
}) {
  const ref = useBrowserSlot({
    active: true,
    hasLoadError: false,
    isVisible: true,
    layer,
    targetId,
  });
  return <div data-slot={targetId} ref={ref} style={{ height: 80, width }} />;
}

/** The window's pages: one in a pane, one in Quick Look, a popup, and an extension's side panel. */
function Pages({ isLookOpen, width }: { isLookOpen: boolean; width: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Slot targetId={page} width={width} />
      {/* What Radix does to the top modal layer while one is open. */}
      <div style={isLookOpen ? { pointerEvents: "auto" } : undefined}>
        <Slot
          layer={WINDOW_LAYERS.lookPage}
          targetId={lookPage}
          width={width}
        />
      </div>
      <Slot targetId={popup} width={width} />
      <div style={{ display: "flex", height: 80, width }}>
        <ExtensionSidePanelView
          besideTab={page}
          panel={{
            extensionId: "extension",
            hiddenIn: [],
            key: "panel",
            name: "Panel",
            targetId: null,
            url: "about:blank",
          }}
        />
      </div>
    </div>
  );
}

/** What a test changes of the window it rendered. */
const windowNow: {
  openLook: (isOpen: boolean) => void;
  resize: (width: number) => void;
} = { openLook: () => undefined, resize: () => undefined };

function Window() {
  const [width, setWidth] = useState(300);
  const [isLookOpen, setLookOpen] = useState(false);
  useLayoutEffect(() => {
    windowNow.openLook = setLookOpen;
    windowNow.resize = setWidth;
  }, []);
  return <Pages isLookOpen={isLookOpen} width={width} />;
}

/** Whether a press over each page would reach it. */
const takes = () => {
  const host = getGuestElement(page);
  const lookHost = getGuestElement(lookPage);
  const panel = document.querySelector(
    'webview[partition^="persist:extension-side-panel:"]',
  );
  const presses = (element: Element | null | undefined) =>
    element ? getComputedStyle(element).pointerEvents !== "none" : undefined;
  return {
    look: presses(lookHost),
    // The page itself as well as its container, since the stylesheet
    // turns presses off on the page during a press.
    page: presses(host) === true && presses(host?.querySelector("webview")),
    panel: presses(panel),
    popup: popupPlaced.bounds !== null,
  };
};

const everyPage = { look: true, page: true, panel: true, popup: true };

it.each([
  {
    hold: () => holdPointerFromPages("tab-held"),
    kind: "a held tab or gutter",
    during: { look: false, page: false, panel: false, popup: false },
  },
  {
    hold: () => holdPointerFromPages("pressing"),
    kind: "a press that may become a drag",
    // A press leaves slots as they are: the stylesheet turns presses off on
    // the pages themselves, and a native popup view cannot be.
    during: { look: true, page: false, panel: false, popup: true },
  },
  {
    hold: () => {
      // What a modal layer opening over Quick Look's page does.
      windowNow.openLook(true);
      document.body.style.pointerEvents = "none";
      return () => {
        document.body.style.pointerEvents = "";
        windowNow.openLook(false);
      };
    },
    kind: "a modal layer",
    during: { look: true, page: false, panel: false, popup: false },
  },
])("pages take presses again once $kind lets go", async ({ during, hold }) => {
  await renderInBrowser(<Window />);
  await vi.waitFor(() => {
    expect(takes()).toEqual(everyPage);
  });

  const letGo = hold();
  // A failure while held leaves no hold for the next row.
  onTestFinished(letGo);
  await vi.waitFor(() => {
    expect(takes()).toEqual(during);
  });
  // Every slot measured again while the hold is on, as a gutter's drag
  // measures the sides it resizes.
  windowNow.resize(320);
  await vi.waitFor(() => {
    expect(
      document.querySelector<HTMLElement>("[data-slot]")?.offsetWidth,
    ).toBe(320);
  });
  await vi.waitFor(() => {
    expect(takes()).toEqual(during);
  });

  letGo();
  await vi.waitFor(() => {
    expect(takes()).toEqual(everyPage);
  });
});

it("keeps presses off the page under a dialog without turning them off for the window", async () => {
  const dialog = { open: (_: "hidden" | "no" | "yes") => undefined as void };
  function Dialogs() {
    const [open, setOpen] = useState<"hidden" | "no" | "yes">("no");
    useLayoutEffect(() => {
      dialog.open = setOpen;
    }, []);
    return (
      <Dialog open={open !== "no"}>
        <DialogContent
          overlayClassName={open === "hidden" ? "invisible" : undefined}
        >
          <DialogTitle>About</DialogTitle>
        </DialogContent>
      </Dialog>
    );
  }
  const { container } = await renderInBrowser(
    <>
      <Window />
      <Dialogs />
    </>,
  );
  container.id = "root";
  const root = () => getComputedStyle(container).pointerEvents;
  const slot = container.querySelector(`[data-slot="${page}"]`);
  const atSlot = () => {
    const { x, y } = slot?.getBoundingClientRect() ?? { x: 0, y: 0 };
    return document.elementFromPoint(x + 5, y + 5)?.getAttribute("data-slot");
  };
  await vi.waitFor(() => {
    expect(takes()).toEqual(everyPage);
  });

  dialog.open("yes");
  await vi.waitFor(() => {
    expect(takes().page).toBe(false);
  });
  expect(document.body.style.pointerEvents).toBe("none");
  expect(root()).toBe("auto");
  expect(atSlot()).toBe("dialog-overlay");

  // An overlay out of sight takes no presses, so the window has to refuse them.
  dialog.open("hidden");
  await vi.waitFor(() => {
    expect(root()).toBe("none");
  });
  expect(takes().page).toBe(false);

  dialog.open("no");
  await vi.waitFor(() => {
    expect(takes()).toEqual(everyPage);
  });
  expect(root()).toBe("auto");
});
