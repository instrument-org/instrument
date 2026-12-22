import { expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  appSession: {},
  listeners: new Map<string, unknown>(),
  upgraded: [] as number[],
}));

vi.mock("electron", () => ({
  ipcMain: {
    on: (channel: string, listener: unknown) => {
      state.listeners.set(channel, listener);
    },
  },
}));
vi.mock("@orpc/server/message-port", () => ({
  RPCHandler: class {
    upgrade(
      _port: unknown,
      { context }: { context: { webContentsId: number } },
    ) {
      state.upgraded.push(context.webContentsId);
    }
  },
}));
vi.mock("@/electron-main/lib/electron-logger", () => ({
  logger: { scope: () => ({ error: vi.fn(), info: vi.fn() }) },
}));
vi.mock("@instrument-org/workspace/electron", () => ({
  isReportableRPCError: () => false,
}));
vi.mock("../lib/actions", () => ({ recordPersonAction: vi.fn() }));
vi.mock("../lib/app-session", () => ({
  getAppSession: () => state.appSession,
}));
vi.mock("../lib/breadcrumbs", () => ({ breadcrumbRPC: vi.fn() }));
vi.mock("../lib/capture-server-exception", () => ({
  captureServerException: vi.fn(),
}));
vi.mock("../lib/main-thread-stalls", () => ({ trackRPCForStalls: vi.fn() }));
vi.mock("../lib/rpc-payloads", () => ({ meterRPCPayloads: vi.fn() }));
vi.mock("./error-interceptor", () => ({
  createErrorClientInterceptor: vi.fn(),
}));
vi.mock("./person-actions", () => ({ actionsOfCall: () => [] }));
vi.mock("./routes", () => ({ router: {} }));

const { initializeRPC } = await import("./initialize");

it("opens main's router only to the app's own windows, never a page in a tab", () => {
  initializeRPC({ appUpdater: {} as never });
  const listener = state.listeners.get("start-orpc-server");
  if (typeof listener !== "function") {
    throw new Error("No listener for the RPC handshake");
  }
  const connect = (
    id: number,
    { session, type }: { session: object; type: string },
  ) => {
    const mainFrame = {};
    const port = { on: vi.fn(), start: vi.fn() };
    listener({
      ports: [port],
      sender: { getType: () => type, id, mainFrame, session },
      senderFrame: mainFrame,
    });
  };
  connect(1, { session: state.appSession, type: "window" });
  connect(2, { session: state.appSession, type: "webview" });
  connect(3, { session: {}, type: "window" });
  expect(state.upgraded).toEqual([1]);
});
