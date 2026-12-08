import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ dialog: {} }));

const { createRendererLossRecovery, REPEATED_LOSS_MS } =
  await import("./renderer-loss");

function lostWindow() {
  let destroyed = false;
  return {
    destroy: vi.fn(() => {
      destroyed = true;
    }),
    isDestroyed: () => destroyed,
    webContents: { reload: vi.fn() },
  };
}

function recovery(answer: boolean) {
  let time = 0;
  const ask = vi.fn(async () => answer);
  const recover = createRendererLossRecovery({ ask, now: () => time });
  return {
    ask,
    recover,
    wait: (ms: number) => {
      time += ms;
    },
  };
}

it("reloads a window whose renderer was killed, without asking", async () => {
  const { ask, recover } = recovery(true);
  const window = lostWindow();
  await recover(window, "killed");
  expect(window.webContents.reload).toHaveBeenCalledOnce();
  expect(ask).not.toHaveBeenCalled();
});

it("leaves a renderer that exited cleanly alone", async () => {
  const { recover } = recovery(true);
  const window = lostWindow();
  await recover(window, "clean-exit");
  expect(window.webContents.reload).not.toHaveBeenCalled();
});

it.each([
  { answer: true, closed: false, reloads: 2 },
  { answer: false, closed: true, reloads: 1 },
])(
  "asks on a second loss soon after a reload: answering $answer",
  async ({ answer, closed, reloads }) => {
    const { ask, recover, wait } = recovery(answer);
    const window = lostWindow();
    await recover(window, "crashed");
    wait(REPEATED_LOSS_MS - 1);
    await recover(window, "crashed");
    expect(ask).toHaveBeenCalledOnce();
    expect(window.webContents.reload).toHaveBeenCalledTimes(reloads);
    expect(window.isDestroyed()).toBe(closed);
  },
);

it("reloads without asking once the last reload has stood a while", async () => {
  const { ask, recover, wait } = recovery(false);
  const window = lostWindow();
  await recover(window, "oom");
  wait(REPEATED_LOSS_MS);
  await recover(window, "oom");
  expect(ask).not.toHaveBeenCalled();
  expect(window.webContents.reload).toHaveBeenCalledTimes(2);
});
