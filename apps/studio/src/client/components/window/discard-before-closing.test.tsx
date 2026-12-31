import { registerOpenEditor } from "@/client/lib/unsaved-files";
import { createSaveQueue } from "@/client/lib/live-file";
import { renderWithProviders } from "@/tests/render";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { useDiscardBeforeClosing } from "./discard-before-closing";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

const taken: (() => void)[] = [];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  for (const take of taken.splice(0)) {
    take();
  }
  vi.useRealTimers();
});

/** An editor on a file in a tab, just typed in, whose saves do as `save` does. */
function typedIn(name: string, save: () => Promise<void>) {
  const saves = createSaveQueue({ label: "test", onStatus: vi.fn(), save });
  taken.push(
    registerOpenEditor({
      discard: saves.discard,
      flush: saves.flush,
      hasFailed: saves.hasFailed,
      hostPath: `/Garden/${name}`,
      isUnsaved: saves.isUnsaved,
      tabId: name,
    }),
  );
  saves.schedule();
  return saves;
}

const refused = () => vi.fn(() => Promise.reject(new Error("read-only")));

/** Closes each tab, as Close Other Tabs does, and answers which went. */
async function closing(tabIds: string[]) {
  let ask: ReturnType<typeof useDiscardBeforeClosing>["ask"] | undefined;
  function Harness() {
    const discarding = useDiscardBeforeClosing();
    ask = discarding.ask;
    return discarding.dialog;
  }
  renderWithProviders(<Harness />);
  const closed: string[] = [];
  const canceled: string[] = [];
  await act(async () => {
    for (const id of tabIds) {
      ask?.(
        [id],
        (discard) => {
          discard();
          closed.push(id);
        },
        () => canceled.push(id),
      );
    }
    await vi.advanceTimersByTimeAsync(100);
  });
  return { canceled, closed };
}

const press = (name: RegExp) =>
  act(async () => {
    screen.getByRole("button", { name }).click();
    await vi.advanceTimersByTimeAsync(0);
  });

it("closes without asking once the last save lands", async () => {
  typedIn("beds.md", () => Promise.resolve());
  // Another tab's file is not this close's to ask about.
  typedIn("elsewhere.md", refused());
  const { closed } = await closing(["beds.md"]);
  expect(closed).toEqual(["beds.md"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("asks once for every file a last save could not save, and keeps them all", async () => {
  const save = refused();
  const beds = typedIn("beds.md", save);
  typedIn("seeds.csv", save);
  const { canceled, closed } = await closing(["beds.md", "seeds.csv"]);
  expect(closed).toEqual([]);
  expect(screen.getAllByRole("listitem").map((row) => row.textContent)).toEqual(
    ["beds.md", "seeds.csv"],
  );

  await press(/Keep editing/);
  expect(canceled).toEqual(["beds.md", "seeds.csv"]);
  expect(closed).toEqual([]);
  expect(beds.isUnsaved()).toBe(true);
});

it("closes on Discard, and the closing editor saves nothing", async () => {
  const save = refused();
  const beds = typedIn("beds.md", save);
  const { closed } = await closing(["beds.md"]);
  expect(closed).toEqual([]);
  const tries = save.mock.calls.length;

  await press(/Discard/);
  expect(closed).toEqual(["beds.md"]);
  // The editor's own save as it unmounts.
  await beds.flush();
  expect(save).toHaveBeenCalledTimes(tries);
});

it("says a slow save is not done, and closes by itself once it lands", async () => {
  let land = () => {};
  typedIn("beds.md", () => new Promise((resolve) => (land = resolve)));
  const { closed } = await closing(["beds.md"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(screen.getByRole("alertdialog").textContent).toContain(
    "haven’t been saved yet",
  );
  expect(closed).toEqual([]);

  await act(async () => {
    land();
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(closed).toEqual(["beds.md"]);
  expect(screen.queryByRole("alertdialog")).toBeNull();
});

it("says a slow save failed once it has", async () => {
  let fail = (_: Error) => {};
  typedIn("beds.md", () => new Promise((_, reject) => (fail = reject)));
  const { closed } = await closing(["beds.md"]);
  await act(() => vi.advanceTimersByTimeAsync(1500));
  await act(async () => {
    fail(new Error("read-only"));
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(screen.getByRole("alertdialog").textContent).toContain(
    "couldn’t be saved",
  );
  expect(closed).toEqual([]);
});

it("closes once for a close asked for twice while its save is waited on", async () => {
  typedIn("beds.md", () => Promise.resolve());
  const { closed } = await closing(["beds.md", "beds.md"]);
  expect(closed).toEqual(["beds.md"]);
});

it("keeps the typing on Return, which someone still typing may press", async () => {
  typedIn("beds.md", refused());
  const { closed } = await closing(["beds.md"]);
  await act(async () => {
    const at = document.activeElement;
    expect(screen.getByRole("alertdialog").contains(at)).toBe(true);
    fireEvent.keyDown(at ?? document.body, { key: "Enter" });
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(closed).toEqual([]);
  expect(screen.getByRole("alertdialog")).toBeTruthy();
});
