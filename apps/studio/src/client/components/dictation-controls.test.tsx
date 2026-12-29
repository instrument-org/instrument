import { type Dictation } from "@/client/hooks/use-dictation";
import { renderWithProviders } from "@/tests/render";
import { act, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DictationControls, DictationReadout } from "./dictation-controls";

const dictation = (
  phase: Dictation["phase"],
  live: Dictation["live"],
): Dictation => ({
  cancel: () => undefined,
  live,
  phase,
  start: () => undefined,
  stop: () => undefined,
  stream: undefined,
});

describe("DictationReadout when the live stream is gone", () => {
  // The whole take is transcribed at Stop, so a gone stream loses no words
  // and the line shows nothing about it: while recording, the words it
  // settled stay and the stretch it was still hearing (which would never
  // change again) goes; once stopped (a stream closing on the way out, or
  // losing the race with Stop) it reads like any other transcription.
  it.each([
    [
      "dropped after some words",
      { kind: "recording" },
      { interim: "and then", settled: "The first part", status: "lost" },
      "The first part",
    ],
    [
      "never opened",
      { kind: "recording" },
      { interim: "", settled: "", status: "unavailable" },
      "Listening…",
    ],
    [
      "closed after Stop",
      { kind: "transcribing" },
      { interim: "", settled: "", status: "lost" },
      "Transcribing…",
    ],
    [
      "lost the race with Stop",
      { kind: "transcribing" },
      { interim: "", settled: "", status: "unavailable" },
      "Transcribing…",
    ],
  ] satisfies [string, Dictation["phase"], Dictation["live"], string][])(
    "%s",
    (_, phase, live, line) => {
      renderWithProviders(
        <DictationReadout dictation={dictation(phase, live)} />,
      );
      expect(screen.getByRole("status").textContent).toBe(line);
    },
  );
});

describe("the microphone's button while the microphone opens", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("stays a microphone until the wait is long enough for a spinner", () => {
    vi.useFakeTimers();
    renderWithProviders(
      <DictationControls
        dictation={dictation({ kind: "starting" }, undefined)}
      />,
    );
    const button = screen.getByRole("button", {
      name: "Starting the microphone",
    });
    const microphone = button.querySelector("svg");
    expect(microphone).not.toBeNull();
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(button.contains(microphone)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(100);
    });
    expect(button.contains(microphone)).toBe(false);
  });
});
