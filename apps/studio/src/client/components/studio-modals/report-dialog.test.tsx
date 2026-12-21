import { reportDialogAtom } from "@/client/atoms/report-dialog";
import { ReportDialog } from "@/client/components/studio-modals/report-dialog";
import { pendingProblemReport } from "@/client/lib/problem-reports";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, within } from "@testing-library/react";
import { act } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(),
}));

vi.mock("@/client/components/dictation-controls", async () => {
  const { Textarea } = await import("@/client/components/ui/textarea");
  return {
    DictatedTextarea: ({
      dictation: _dictation,
      ...props
    }: Parameters<typeof Textarea>[0] & { dictation: unknown }) => (
      <Textarea {...props} />
    ),
    useDictatedText: () => ({ phase: { kind: "idle" } }),
  };
});

const crash = (fingerprint: string) =>
  pendingProblemReport({
    count: 1,
    details: "the crash",
    fingerprint,
    firstAt: 0,
    kind: "crash",
    lastAt: 0,
    title: "Crashed",
  });

/** The report dialog in a window of its own, a fresh store as a reloaded window starts with. */
function reportWindow(request: ReturnType<typeof crash>) {
  const { store, unmount } = renderWithProviders(<ReportDialog />);
  act(() => {
    store.set(reportDialogAtom, request);
  });
  return {
    close: () => {
      act(() => {
        store.set(reportDialogAtom, null);
      });
    },
    note: () =>
      within(
        screen.getAllByRole("dialog").at(-1)!,
      ).getByRole<HTMLTextAreaElement>("textbox"),
    unmount,
  };
}

it("keeps the note typed into a report through a reload, for that report alone", () => {
  const first = reportWindow(crash("crash-a"));
  fireEvent.change(first.note(), { target: { value: "It froze on sign in." } });

  // A reload unmounts nothing.
  const reloaded = reportWindow(crash("crash-a"));
  expect(reloaded.note().value).toBe("It froze on sign in.");
  const other = reportWindow(crash("crash-b"));
  expect(other.note().value).toBe("");

  // Closing it lets the note go.
  first.close();
  first.unmount();
  const again = reportWindow(crash("crash-a"));
  expect(again.note().value).toBe("");
});
