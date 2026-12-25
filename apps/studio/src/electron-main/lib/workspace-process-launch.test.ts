import {
  WORKSPACE_PORT_ARGUMENT,
  WORKSPACE_PORT_CHANNEL,
} from "@/shared/workspace-port";
import { nameAppWindow } from "@/electron-main/windows/app-window-ids";
import { ipcMain } from "electron";
import { expect, it, vi } from "vitest";

import {
  onWorkspacePortAsk,
  workspacePortArguments,
} from "./workspace-process-launch";

const listeners = vi.hoisted(() => new Map<string, unknown>());

vi.mock("electron", () => ({
  ipcMain: {
    on: vi.fn((channel: string, listener: unknown) => {
      listeners.set(channel, listener);
    }),
  },
}));
vi.mock("./electron-logger", () => ({
  logger: { scope: () => ({ error: vi.fn() }) },
}));

it("starts each window's preload with the argument to reach the workspace in its host process, listening for its ask", () => {
  expect(workspacePortArguments()).toEqual([WORKSPACE_PORT_ARGUMENT]);
  expect(ipcMain.on).toHaveBeenCalledWith(
    WORKSPACE_PORT_CHANNEL.ask,
    expect.any(Function),
  );
});

it("hands on only an app window's ask, never another web contents' top frame", () => {
  workspacePortArguments();
  const listener = listeners.get(WORKSPACE_PORT_CHANNEL.ask);
  if (typeof listener !== "function") {
    throw new Error("No listener for the port ask");
  }
  const taken: number[] = [];
  onWorkspacePortAsk((contents) => {
    taken.push(contents.id);
  });
  const ask = (id: number) => {
    const sender = { id, mainFrame: {} };
    listener({ sender, senderFrame: sender.mainFrame }, "nonce");
  };
  nameAppWindow(3, "app");
  ask(3);
  // A page in a tab, or the window out of sight that mounts pages.
  ask(4);
  expect(taken).toEqual([3]);
});
