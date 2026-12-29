import { call, os } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";

const mocks = vi.hoisted(() => ({
  held: [] as unknown[],
  seamsOn: true,
}));

vi.mock("@/electron-main/rpc/base", () => ({ devOnly: os }));
vi.mock("@/electron-main/lib/workspace-host-fork", () => ({
  hostSeamsOn: () => mocks.seamsOn,
}));
vi.mock("@/electron-main/lib/workspace-host", () => ({
  markHostSeam: () => () => undefined,
}));
vi.mock("@/electron-main/lib/workspace-host-client", () => ({
  hostClient: () => ({
    internal: {
      debug: {
        crash: () => Promise.resolve(),
        hold: (input: unknown) => {
          mocks.held.push(input);
          return Promise.resolve();
        },
      },
    },
  }),
}));

const { host } = await import("./host-seams");

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

beforeEach(() => {
  mocks.held.length = 0;
  mocks.seamsOn = true;
});

describe("the workspace process's seams", () => {
  it("holds the host until the heartbeat kills it, and no longer", async () => {
    await call(host.hold, { seconds: 35 }, options);
    await expect(call(host.hold, { seconds: 60 }, options)).rejects.toThrow();
    expect(mocks.held).toEqual([{ seconds: 35 }]);
  });

  it("refuses both in a released build", async () => {
    mocks.seamsOn = false;
    await expect(call(host.hold, { seconds: 1 }, options)).rejects.toThrow(
      "The workspace process's seams are off in this build",
    );
    await expect(call(host.crash, undefined, options)).rejects.toThrow(
      "The workspace process's seams are off in this build",
    );
    expect(mocks.held).toEqual([]);
  });
});
