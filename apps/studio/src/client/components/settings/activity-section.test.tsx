import { clearBrowsingDataModalAtom } from "@/client/atoms/clear-browsing-data-modal";
import { toast } from "@/client/lib/toast";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ActivitySection } from "./activity-section";

const { calls, data } = vi.hoisted(() => ({
  calls: new Map<string, (input: unknown) => unknown>(),
  data: new Map<string, unknown>(),
}));

/**
 * Every route as a query whose data is `data`'s entry for it, and as a call
 * or a mutation answered by `calls`' entry, so the section reads and asks
 * what each test sets.
 */
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      call: (route, input) => calls.get(route)?.(input) ?? null,
      mutate: (route, input) => calls.get(route)?.(input) ?? null,
      query: (route) => data.get(route) ?? null,
    },
  ),
}));

beforeEach(() => {
  calls.clear();
  data.clear();
  data.set("preferences.live.get", {
    keepHistory: true,
    shareActionsWithChats: true,
  });
});

describe("ActivitySection", () => {
  it("turns off letting chats see the person's activity", async () => {
    const setShare = vi.fn(() => null);
    calls.set("preferences.setShareActionsWithChats", setShare);
    renderWithProviders(<ActivitySection />);
    const toggle = await screen.findByRole("switch", {
      name: "Share recent activity with chats",
    });
    await waitFor(() => {
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
    fireEvent.click(toggle);
    await waitFor(() => {
      expect(setShare).toHaveBeenCalledWith({ enabled: false });
    });
  });

  it("asks before it stops keeping a history, and clears it only when the box is ticked", async () => {
    const setKeep = vi.fn(() => null);
    const clear = vi.fn(() => null);
    calls.set("preferences.setKeepHistory", setKeep);
    const clearPages = vi.fn(() => null);
    calls.set("history.clear", clearPages);
    calls.set("activity.clear", clear);
    renderWithProviders(<ActivitySection />);
    const toggle = await screen.findByRole("switch", {
      name: "Save history",
    });
    await waitFor(() => {
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
    fireEvent.click(toggle);
    expect(await screen.findByText("Stop saving history?")).toBeTruthy();
    expect(setKeep).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Also clear the history you have" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(clear).toHaveBeenCalledWith({
        changes: true,
        opened: true,
        requests: true,
      });
      expect(clearPages).toHaveBeenCalledWith({ closedTabs: true });
    });
    expect(setKeep).toHaveBeenCalledWith({ enabled: false });
  });

  it("says the clearing failed, where history is off all the same", async () => {
    const error = vi.spyOn(toast, "error");
    calls.set("activity.clear", () => Promise.reject(new Error("disk")));
    renderWithProviders(<ActivitySection />);
    const toggle = await screen.findByRole("switch", { name: "Save history" });
    await waitFor(() => {
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
    fireEvent.click(toggle);
    fireEvent.click(
      await screen.findByRole("checkbox", {
        name: "Also clear the history you have",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => {
      expect(screen.queryByText("Stop saving history?")).toBeNull();
    });
    expect(error.mock.calls.map(([title]) => title)).toEqual([
      "Couldn’t clear your history",
    ]);
  });

  it("says the history is off and turns it back on", async () => {
    const setKeep = vi.fn(() => null);
    calls.set("preferences.setKeepHistory", setKeep);
    data.set("preferences.live.get", { keepHistory: false });
    renderWithProviders(<ActivitySection />);
    expect(await screen.findByText("History is turned off.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => {
      expect(setKeep).toHaveBeenCalledWith({ enabled: true });
    });
  });

  it("clears what the person picks from the last hour, saying how much is there", async () => {
    const clear = vi.fn(() => null);
    calls.set("activity.clear", clear);
    data.set("activity.summary", { changes: 3, opened: 14, requests: 1 });
    renderWithProviders(<ActivitySection />);
    await pickClear("Clear Instrument History…");
    expect(await screen.findByText("14 things")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "AI usage" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Changes you made" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear history" }));
    await waitFor(() => {
      expect(clear).toHaveBeenCalledWith({
        changes: false,
        opened: true,
        requests: true,
        since: expect.any(Number),
      });
    });
  });

  it("opens the browser's own dialog for the websites", async () => {
    renderWithProviders(<ActivitySection />);
    await pickClear("Clear Browsing Data…");
    expect(getDefaultStore().get(clearBrowsingDataModalAtom)).toBe(true);
  });
});

/** Opens the Clear history menu and picks one of its two. */
async function pickClear(item: string) {
  fireEvent.keyDown(
    await screen.findByRole("button", { name: "Clear history" }),
    { key: "Enter" },
  );
  fireEvent.click(await screen.findByRole("menuitem", { name: item }));
}
