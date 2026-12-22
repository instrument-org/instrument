import {
  WORKSPACE_PORT_ARGUMENT,
  WORKSPACE_PORT_CHANNEL,
} from "@/shared/workspace-port";
import { ipcMain } from "electron";
import { expect, it, vi } from "vitest";

import { workspacePortArguments } from "./workspace-process-launch";

vi.mock("electron", () => ({ ipcMain: { on: vi.fn() } }));

it("starts each window's preload with the argument to reach the workspace in its host process, listening for its ask", () => {
  expect(workspacePortArguments()).toEqual([WORKSPACE_PORT_ARGUMENT]);
  expect(ipcMain.on).toHaveBeenCalledWith(
    WORKSPACE_PORT_CHANNEL.ask,
    expect.any(Function),
  );
});
