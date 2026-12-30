import { dismissalKey } from "@/client/lib/dismissal-keys";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { UpdateMemoriesIntro } from "./update-memories-intro";

const { app } = vi.hoisted(() => ({
  app: {
    claim: vi.fn<() => boolean>(),
    dismissals: {} as object | undefined,
    due: null as unknown,
    set: vi.fn(),
  },
}));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        if (route === "upgradeIntros.claimUpdateMemories") {
          return app.claim();
        }
        app.set(route, input);
        return null;
      },
      query: (route) =>
        route === "workspace.dismissals.live.list"
          ? app.dismissals
          : route === "upgradeIntros.live.due"
            ? app.due
            : undefined,
    },
  ),
}));

/** Says whether the row is in sight, as the window's own observer would. */
let see: (isIntersecting: boolean) => void = () => undefined;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  app.claim.mockReturnValue(true);
  app.dismissals = {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        see = (isIntersecting) => {
          callback([{ isIntersecting }]);
        };
      }
      disconnect = vi.fn();
      observe = vi.fn();
    },
  );
  // jsdom lays nothing out, and the mark points only at what has a size.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ height: 30, width: 240 }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Panel() {
  const row = useRef<HTMLButtonElement>(null);
  return (
    <div data-side-panel="">
      <button ref={row} type="button">
        Update memories
      </button>
      <UpdateMemoriesIntro row={row} />
    </div>
  );
}

const settle = () => act(() => vi.advanceTimersByTimeAsync(100));
const mark = () => screen.queryByText("Memories now update every week");

async function showPanel() {
  const shown = renderWithProviders(<Panel />);
  await settle();
  return shown;
}

async function rowComesIntoSight() {
  act(() => {
    see(true);
  });
  await settle();
}

it("shows once the row is in sight, and Got it is for good", async () => {
  await showPanel();
  expect(app.claim).not.toHaveBeenCalled();
  await rowComesIntoSight();
  expect(mark()).not.toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Got it" }));
  await settle();
  expect(mark()).toBeNull();
  expect(app.set).toHaveBeenCalledWith("workspace.dismissals.set", {
    dismissals: {
      [dismissalKey.updateMemoriesIntro]: { at: expect.any(Number) },
    },
  });
});

it("never asks to show where the person had it on any computer, or before that is known", async () => {
  app.dismissals = { [dismissalKey.updateMemoriesIntro]: { at: 1 } };
  const { unmount } = await showPanel();
  await rowComesIntoSight();
  expect(screen.getByText("Update memories")).toBeTruthy();
  expect(mark()).toBeNull();
  unmount();

  app.dismissals = undefined;
  await showPanel();
  await rowComesIntoSight();
  expect(app.claim).not.toHaveBeenCalled();
});

it("waits while another introduction is owed, and asks again as the row comes back into sight", async () => {
  app.claim.mockReturnValue(false);
  await showPanel();
  await rowComesIntoSight();
  expect(mark()).toBeNull();

  app.claim.mockReturnValue(true);
  act(() => {
    see(false);
  });
  await rowComesIntoSight();
  expect(mark()).not.toBeNull();
});
