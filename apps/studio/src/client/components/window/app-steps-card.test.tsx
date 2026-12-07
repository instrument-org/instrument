import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { AppStepsCard } from "./app-steps-card";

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

it("offers only the next step's button, and takes that step when it is pressed", async () => {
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
  fireEvent.click(await screen.findByRole("button", { name: "Open Notes" }));
  await waitFor(() => {
    expect(mocks.takeStep).toHaveBeenCalledWith(
      { index: 1, slug: "notes" },
      expect.anything(),
    );
  });
  expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
  expect(screen.getAllByRole("img", { name: "Done" })).toHaveLength(1);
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
  await screen.findByRole("img", { name: "Done" });
  expect(mocks.takeStep).not.toHaveBeenCalled();
});
