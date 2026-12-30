import { WORKSPACE_PORT_CHANNEL } from "@/shared/workspace-port";
import { type HostPortGrant } from "@instrument-org/workspace/workspace-host-protocol";
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));
vi.mock("./electron-logger", () => ({ logger: { warn: vi.fn() } }));

const { windowHostPorts } = await import("./window-host-ports");

/** A channel's end, named for the channel it belongs to and which end it is. */
type End = string;

/** A window's `webContents`, noting what it is posted. */
function windowContents(id: number) {
  const posted: { message: unknown; ports: End[] }[] = [];
  let crashed = false;
  let destroyed = false;
  let onDestroyed: (() => void) | undefined;
  return {
    crash: () => {
      crashed = true;
    },
    destroy: () => {
      destroyed = true;
      onDestroyed?.();
    },
    id,
    isDestroyed: () => destroyed,
    once: (_event: "destroyed", listener: () => void) => {
      onDestroyed = listener;
    },
    postMessage: (channel: string, message: unknown, ports: End[]) => {
      expect(channel).toBe(WORKSPACE_PORT_CHANNEL.port);
      if (crashed) {
        throw new Error(
          "Render frame was disposed before WebFrameMain could be accessed",
        );
      }
      posted.push({ message, ports });
    },
    posted,
  };
}

/** A run of the host, noting the ports granted to it. */
function hostRun(run: number) {
  const granted: { grant: HostPortGrant; port: End }[] = [];
  return {
    grant: (grant: HostPortGrant, port: End) => {
      granted.push({ grant, port });
    },
    granted,
    run,
  };
}

function portsForWindows() {
  let made = 0;
  return windowHostPorts<End>({
    makeChannel: () => {
      made += 1;
      return { port1: `host end ${made}`, port2: `page end ${made}` };
    },
  });
}

describe("windowHostPorts", () => {
  it("gives a window that asks before any run started a port once one starts, and again on each run", () => {
    const windows = portsForWindows();
    const window = windowContents(7);
    windows.asked(window, "nonce-7");
    const first = hostRun(1);
    windows.linked(first);
    expect(window.posted).toEqual([]);

    windows.started(1);
    windows.ended(1);
    const second = hostRun(2);
    windows.linked(second);
    windows.started(2);

    expect(first.granted).toEqual([
      {
        grant: { name: "window", t: "port", webContentsId: 7 },
        port: "host end 1",
      },
    ]);
    expect(second.granted).toEqual([
      {
        grant: { name: "window", t: "port", webContentsId: 7 },
        port: "host end 2",
      },
    ]);
    expect(window.posted).toEqual([
      {
        message: { nonce: "nonce-7", run: 1, type: "workspace-port" },
        ports: ["page end 1"],
      },
      {
        message: { nonce: "nonce-7", run: 2, type: "workspace-port" },
        ports: ["page end 2"],
      },
    ]);
  });

  it("gives a page that loads during a run a port at once, with its new nonce", () => {
    const windows = portsForWindows();
    const run = hostRun(1);
    windows.linked(run);
    windows.started(1);
    const window = windowContents(7);

    windows.asked(window, "first page");
    windows.asked(window, "page loaded again");

    expect(window.posted.map(({ message }) => message)).toEqual([
      { nonce: "first page", run: 1, type: "workspace-port" },
      { nonce: "page loaded again", run: 1, type: "workspace-port" },
    ]);
  });

  it("gives a destroyed window no port on the next run", () => {
    const windows = portsForWindows();
    const kept = windowContents(7);
    const closed = windowContents(8);
    windows.asked(kept, "nonce-7");
    windows.asked(closed, "nonce-8");

    closed.destroy();
    const run = hostRun(1);
    windows.linked(run);
    windows.started(1);

    expect(run.granted.map(({ grant }) => grant)).toEqual([
      { name: "window", t: "port", webContentsId: 7 },
    ]);
    expect(closed.posted).toEqual([]);
  });

  it("gives every other window its port, and word of no run, where one's renderer has crashed", () => {
    const windows = portsForWindows();
    const crashed = windowContents(7);
    const open = windowContents(8);
    windows.asked(crashed, "nonce-7");
    windows.asked(open, "nonce-8");
    crashed.crash();

    const run = hostRun(1);
    windows.linked(run);
    windows.started(1);
    windows.ended(1);
    windows.stoppedForGood();

    expect(open.posted.map(({ message }) => message)).toEqual([
      { nonce: "nonce-8", run: 1, type: "workspace-port" },
      { nonce: "nonce-8", type: "workspace-stopped" },
    ]);
    expect(run.granted.map(({ grant }) => grant)).toEqual([
      { name: "window", t: "port", webContentsId: 8 },
    ]);
  });

  it("gives no port to a run that ended before it started", () => {
    const windows = portsForWindows();
    const window = windowContents(7);
    windows.asked(window, "nonce-7");
    const run = hostRun(1);
    windows.linked(run);

    windows.ended(1);
    windows.started(1);

    expect(run.granted).toEqual([]);
    expect(window.posted).toEqual([]);
  });

  it("tells every window, and each that asks after, that no run follows", () => {
    const windows = portsForWindows();
    const open = windowContents(7);
    windows.asked(open, "nonce-7");
    const run = hostRun(1);
    windows.linked(run);
    windows.started(1);
    windows.ended(1);

    windows.stoppedForGood();
    const later = windowContents(8);
    windows.asked(later, "nonce-8");

    expect(open.posted.map(({ message }) => message)).toEqual([
      { nonce: "nonce-7", run: 1, type: "workspace-port" },
      { nonce: "nonce-7", type: "workspace-stopped" },
    ]);
    expect(later.posted).toEqual([
      { message: { nonce: "nonce-8", type: "workspace-stopped" }, ports: [] },
    ]);
  });

  it("has a window that asks once a host is started afresh wait for its run, and for the next after it ends", () => {
    const windows = portsForWindows();
    windows.linked(hostRun(1));
    windows.ended(1);
    windows.stoppedForGood();

    windows.expectRuns();
    const early = windowContents(6);
    windows.asked(early, "nonce-6");
    windows.linked(hostRun(2));
    windows.started(2);
    windows.ended(2);
    const later = windowContents(7);
    windows.asked(later, "nonce-7");
    windows.linked(hostRun(3));
    windows.started(3);

    const heard = [early, later].map(({ posted }) =>
      posted.map(({ message }) => message),
    );
    expect(heard).toEqual([
      [
        { nonce: "nonce-6", run: 2, type: "workspace-port" },
        { nonce: "nonce-6", run: 3, type: "workspace-port" },
      ],
      [{ nonce: "nonce-7", run: 3, type: "workspace-port" }],
    ]);
  });
});
