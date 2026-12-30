import { describe, expect, it, vi } from "vitest";

const recorded = vi.hoisted((): unknown[] => []);
const captured = vi.hoisted((): unknown[] => []);
const workspace = vi.hoisted((): { failure?: Error; running: boolean } => ({
  running: true,
}));

vi.mock("./capture-server-exception", () => ({
  captureServerException: (error: unknown) => {
    captured.push(error);
  },
}));

vi.mock("./workspace-host-client", async (original) => ({
  ...(await original<typeof import("./workspace-host-client")>()),
  hostClient: () => {
    if (!workspace.running) {
      throw new Error("The workspace was asked for before it started");
    }
    return {
      internal: {
        activity: {
          recordAction: ({ action }: { action: unknown }) => {
            if (workspace.failure) {
              return Promise.reject(workspace.failure);
            }
            recorded.push(action);
            return Promise.resolve(true);
          },
        },
      },
    };
  },
}));

vi.mock("./dev-file-logger", () => ({ writeDevLogEntry: () => {} }));

import { WorkspaceNotStartedError } from "@instrument-org/workspace/workspace-host-main";

import {
  noteInstalledUpdate,
  recordInstalledUpdate,
  recordPersonAction,
  windowActionOf,
} from "./actions";

describe("an update the launch found", () => {
  it("goes in the first workspace's log once it starts, and only once", () => {
    recordInstalledUpdate();
    expect(recorded).toEqual([]);
    noteInstalledUpdate({ from: "2.0.13", to: "2.0.14" });
    recordInstalledUpdate();
    recordInstalledUpdate();
    expect(recorded).toEqual([
      { from: "2.0.13", kind: "update", to: "2.0.14" },
    ]);
  });
});

describe("an update found before any workspace runs", () => {
  it("waits for one to take it", () => {
    workspace.running = false;
    noteInstalledUpdate({ from: "2.0.14", to: "2.0.15" });
    recordInstalledUpdate();
    expect(recorded).not.toContainEqual(
      expect.objectContaining({ to: "2.0.15" }),
    );
    workspace.running = true;
    recordInstalledUpdate();
    expect(recorded).toContainEqual({
      from: "2.0.14",
      kind: "update",
      to: "2.0.15",
    });
  });
});

describe("an action once no run of the workspace's process follows", () => {
  it("reports nothing", async () => {
    workspace.failure = new WorkspaceNotStartedError();
    recordPersonAction({ kind: "screen", name: "Settings › General" });
    await new Promise((resolve) => setImmediate(resolve));
    workspace.failure = undefined;
    expect(captured).toEqual([]);
  });
});

describe("windowActionOf", () => {
  it.each([
    [{ kind: "screen", name: "Settings › General" }],
    [
      {
        kind: "folder",
        path: "/Users/sam/Downloads",
        selected: ["a.pdf", "Taxes/"],
      },
    ],
    [{ id: "kitchen-quotes", kind: "chat", title: "Kitchen remodel quotes" }],
    [{ kind: "error", message: "Couldn't move that file." }],
    [{ did: "added", kind: "change", name: "Trip plans", thing: "bookmark" }],
  ])("takes what a window sees: %j", (payload) => {
    expect(windowActionOf(payload)).toEqual(payload);
  });

  it("takes the window's word without a time of its own", () => {
    expect(
      windowActionOf({
        at: "2020-01-01T00:00:00.000Z",
        kind: "screen",
        name: "Apps",
      }),
    ).toEqual({ kind: "screen", name: "Apps" });
  });

  it.each([
    // Kinds the main process records where they happen.
    [{ kind: "page", url: "https://example.test/" }],
    [{ kind: "file", path: "/Users/sam/Downloads/a.pdf" }],
    [{ kind: "edit", path: "/Users/sam/a.md" }],
    [{ dropped: 5, kind: "capped", of: "day" }],
    [{ did: "trashed", kind: "change", name: "Roof quotes", thing: "chat" }],
    // What the schema would not keep.
    [{ kind: "folder" }],
    [{ kind: "screen", name: 3 }],
    [{ kind: "nothing" }],
    ["screen"],
    [null],
  ])("refuses %j", (payload) => {
    expect(windowActionOf(payload)).toBeUndefined();
  });
});
