import { renderWithProviders } from "@/tests/render";
import { type DueUpgradeIntro } from "@/shared/upgrade-intros";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UpgradeIntro } from "./upgrade-intro";

const { app } = vi.hoisted(() => ({
  app: {
    ask: vi.fn(),
    claim: vi.fn(() => Promise.resolve(true)),
    due: null as unknown,
    finish: vi.fn(() => Promise.resolve()),
    setOpen: vi.fn(),
  },
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    upgradeIntros: {
      claim: { mutationOptions: () => ({ mutationFn: app.claim }) },
      finish: { mutationOptions: () => ({ mutationFn: app.finish }) },
      live: {
        due: {
          experimental_liveOptions: () => ({
            queryFn: () => app.due,
            queryKey: ["due"],
          }),
        },
      },
    },
  }),
}));
vi.mock("@/client/components/window/context", async (original) => ({
  ...(await original<object>()),
  useWindow: () => ({ ask: app.ask }),
}));
vi.mock("@/client/components/window/side-panel-state", async (original) => ({
  ...(await original<object>()),
  useSidePanel: () => ({ setOpen: app.setOpen }),
}));

const owed: DueUpgradeIntro = { id: "scheduled-chats", replay: 0 };

/** The app's side panel with its Scheduled section, where the panel shows its sections. */
function addPanel() {
  const panel = document.createElement("div");
  panel.dataset.sidePanel = "";
  const section = document.createElement("div");
  section.dataset.panelSection = "scheduled";
  section.scrollIntoView = vi.fn();
  panel.append(section);
  for (const element of [panel, section]) {
    element.getBoundingClientRect = () =>
      DOMRect.fromRect({ height: 60, width: 240 });
  }
  document.body.append(panel);
  return panel;
}

async function settle(ms = 100) {
  await act(() => vi.advanceTimersByTimeAsync(ms));
}

async function showIntro(due: DueUpgradeIntro, isNewChatUp = true) {
  app.due = due;
  const { queryClient, rerender } = renderWithProviders(
    <UpgradeIntro groupUp="group" isNewChatUp={isNewChatUp} />,
  );
  await settle();
  return {
    goTo: async (page: "chat" | "new chat") => {
      rerender(
        <UpgradeIntro groupUp="group" isNewChatUp={page === "new chat"} />,
      );
      await settle();
    },
    setDue: async (next: DueUpgradeIntro | null) => {
      act(() => {
        queryClient.setQueryData(["due"], next);
      });
      await settle();
    },
  };
}

const mark = () => screen.queryByRole("dialog");

describe("UpgradeIntro for scheduled chats", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    document.querySelector("[data-side-panel]")?.remove();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it("waits for a new chat to be up, then opens the side panel and shows", async () => {
    addPanel();
    const { goTo } = await showIntro(owed, false);
    await settle(60_000);
    expect(app.claim).not.toHaveBeenCalled();
    expect(app.setOpen).not.toHaveBeenCalled();
    await goTo("new chat");
    expect(app.setOpen).toHaveBeenCalledWith(true);
    expect(mark()).not.toBeNull();
    expect(app.finish).not.toHaveBeenCalled();
  });

  it("goes while another page is up, still due, and comes back with a new chat", async () => {
    addPanel();
    const { goTo } = await showIntro(owed);
    await goTo("chat");
    expect(mark()).toBeNull();
    await settle(60_000);
    expect(app.finish).not.toHaveBeenCalled();
    await goTo("new chat");
    expect(mark()).not.toBeNull();
    expect(app.claim).toHaveBeenCalledOnce();
  });

  it("goes once it is no longer due, as when a chat is scheduled while it is up", async () => {
    addPanel();
    const { setDue } = await showIntro(owed);
    await setDue(null);
    expect(mark()).toBeNull();
    expect(app.ask).not.toHaveBeenCalled();
  });

  it.each([
    ["Schedule a chat", 1],
    ["Got it", 0],
  ])("is done with %s, asking for a chat %i times", async (name, asks) => {
    addPanel();
    await showIntro(owed);
    fireEvent.click(screen.getByRole("button", { name }));
    await settle();
    expect(mark()).toBeNull();
    expect(app.finish).toHaveBeenCalledOnce();
    expect(app.ask).toHaveBeenCalledTimes(asks);
  });

  it("stays due, starting nothing, when the panel never shows the section", async () => {
    await showIntro(owed);
    await settle(3000);
    addPanel();
    await settle();
    expect(mark()).toBeNull();
    expect(app.claim).toHaveBeenCalledOnce();
    expect(app.finish).not.toHaveBeenCalled();
    expect(app.ask).not.toHaveBeenCalled();
  });

  it("is done, starting nothing, when the panel is closed under it", async () => {
    const panel = addPanel();
    await showIntro(owed);
    expect(mark()).not.toBeNull();
    panel.remove();
    await settle();
    await settle(3000);
    expect(app.finish).toHaveBeenCalledOnce();
    expect(app.ask).not.toHaveBeenCalled();
  });

  it("leaves the caret where the person is typing", async () => {
    addPanel();
    const box = document.createElement("textarea");
    document.body.append(box);
    box.focus();
    await showIntro(owed);
    expect(mark()).not.toBeNull();
    expect(document.activeElement).toBe(box);
    box.remove();
  });
});
