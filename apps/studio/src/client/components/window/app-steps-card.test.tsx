import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { AppStepsCard, AppThenSteps } from "./app-steps-card";

const mocks = vi.hoisted(() => ({
  steps: vi.fn<(input: { slug: string; taken?: number[] }) => unknown>(),
  takeStep: vi.fn<(input: { index: number; slug: string }) => Promise<void>>(),
}));

vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    apps: {
      steps: {
        queryOptions: ({
          input,
          ...options
        }: {
          input: { slug: string; taken?: number[] };
        }) => ({
          ...options,
          queryFn: () => Promise.resolve(mocks.steps(input)),
          queryKey: ["steps", input],
        }),
      },
      takeStep: {
        mutationOptions: (options: object) => ({
          ...options,
          mutationFn: mocks.takeStep,
        }),
      },
    },
  },
}));

beforeEach(() => {
  mocks.steps.mockReset();
  mocks.takeStep.mockReset().mockResolvedValue();
});

it("shows the step that is up as one line and one button, and waits where it was once pressed", async () => {
  mocks.steps.mockReturnValue([
    { index: 0, state: "done", text: "Install Notes." },
    {
      action: { kind: "open-app" },
      index: 1,
      state: "next",
      text: "Turn on its command line.",
    },
    {
      action: { kind: "confirm" },
      index: 2,
      state: "later",
      text: "Restart Notes.",
    },
  ]);
  renderWithProviders(
    <AppStepsCard name="Notes" onAskInstrument={vi.fn()} slug="notes" />,
  );
  const open = await screen.findByRole("button", { name: "Open Notes" });
  expect(screen.getByText("Turn on its command line.")).toBeTruthy();
  expect(screen.queryByText("Install Notes.")).toBeNull();
  expect(screen.queryByText("Restart Notes.")).toBeNull();
  fireEvent.click(open);
  await waitFor(() => {
    expect(mocks.takeStep).toHaveBeenCalledWith(
      { index: 1, slug: "notes" },
      expect.anything(),
    );
  });
  expect(screen.getByText("Finish in Notes")).toBeTruthy();
  expect(open).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Turn on its command line.")).toBeTruthy();
  expect(open).toHaveProperty("disabled", false);
});

it("checks the steps again when the window comes back to the front", async () => {
  mocks.steps
    .mockReturnValueOnce([
      {
        action: { kind: "open-app" },
        index: 0,
        state: "next",
        text: "Turn on its command line.",
      },
    ])
    .mockReturnValue([]);
  renderWithProviders(
    <AppStepsCard name="Notes" onAskInstrument={vi.fn()} slug="notes" />,
  );
  await screen.findByRole("button", { name: "Open Notes" });
  fireEvent.focus(window);
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Open Notes" })).toBeNull();
  });
});

it("asks again with a step that has nothing to check once its Done is pressed", async () => {
  mocks.steps.mockImplementation(({ taken }) => [
    {
      action: { kind: "confirm" },
      index: 0,
      state: taken?.includes(0) ? "done" : "next",
      text: "Restart Notes.",
    },
  ]);
  renderWithProviders(
    <AppStepsCard name="Notes" onAskInstrument={vi.fn()} slug="notes" />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Done" }));
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  });
  expect(mocks.takeStep).not.toHaveBeenCalled();
});

it("offers what a connected app's entry says may still be done, under the directory's own words", async () => {
  mocks.steps.mockReturnValue([
    {
      action: { host: "github.com", kind: "open" },
      index: 0,
      label: "Choose repositories",
      state: "next",
      text: "Private repositories work once you choose them on GitHub.",
    },
  ]);
  renderWithProviders(<AppThenSteps name="GitHub" slug="github" />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Choose repositories" }),
  );
  await waitFor(() => {
    expect(mocks.takeStep).toHaveBeenCalledWith(
      { index: 0, slug: "github" },
      expect.anything(),
    );
  });
});
