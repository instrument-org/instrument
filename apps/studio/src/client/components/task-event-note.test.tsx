import { renderWithProviders } from "@/tests/render";
import { type StoreId } from "@instrument-org/workspace/client";
import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TaskEventNote } from "./task-event-note";

const SESSION = "ses_01K4M7V0A7T2B9S6QH4Z3X1C5D" as StoreId.Session;

describe("TaskEventNote", () => {
  it.each([
    { event: { status: "done" as const }, text: "Finished: Audit the vault" },
    {
      // It ran into its step limit or ran out of room to write.
      event: { resumable: true, status: "done" as const },
      text: "Stopped: Audit the vault",
    },
    {
      event: { status: "done" as const, stoppedBy: "person" as const },
      text: "You stopped: Audit the vault",
    },
    {
      event: {
        needs: ["folder: ~/Documents/Pantry, on the card in this chat"],
        status: "done" as const,
      },
      text: "Waiting on you: Audit the vault",
    },
    {
      event: { status: "done" as const, stoppedBy: "app" as const },
      text: "Interrupted when the app closed: Audit the vault",
    },
    {
      event: {
        elsewhere: { computer: "MacBook", outcome: "running" },
        status: "unstarted" as const,
        taken: true as const,
      },
      text: "Started on MacBook: Audit the vault",
    },
    {
      event: {
        elsewhere: { computer: "MacBook", outcome: "stopped" },
        status: "done" as const,
      },
      text: "Stopped before it started on MacBook: Audit the vault",
    },
    {
      event: {
        elsewhere: { computer: "MacBook", outcome: "finished" },
        status: "done" as const,
      },
      text: "Finished on MacBook: Audit the vault",
    },
  ])("says $text", ({ event, text }) => {
    renderWithProviders(
      <TaskEventNote
        data={{
          events: [{ ...event, sessionId: SESSION, title: "Audit the vault" }],
        }}
      />,
    );
    expect(screen.getByText(text)).toBeTruthy();
  });

  it.each([1, 2])("offers Continue once for %i tasks", (count) => {
    const onContinue = vi.fn();
    renderWithProviders(
      <TaskEventNote
        data={{
          events: Array.from({ length: count }, (_, index) => ({
            sessionId: `${SESSION.slice(0, -1)}${index}` as StoreId.Session,
            status: "done" as const,
            stoppedBy: "app" as const,
            title: `Task ${index}`,
          })),
        }}
        onContinue={onContinue}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledOnce();
  });
});
