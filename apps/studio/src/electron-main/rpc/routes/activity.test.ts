import { type Action } from "@instrument-org/workspace/actions";
import { call, os } from "@orpc/server";
import { expect, it, vi } from "vitest";

import { type InitialRPCContext } from "../context";

const cleared = vi.hoisted(
  (): {
    kinds: Record<string, boolean>;
    otherKinds: boolean;
    since?: number;
  }[] => [],
);

vi.mock("@/electron-main/rpc/base", () => ({ base: os }));
vi.mock("@/electron-main/browser-view/download-list", () => ({
  clearDownloads: vi.fn(),
  removeDownloadsAt: vi.fn(),
}));
vi.mock("@/electron-main/browser-view/history-store", () => ({
  getHistoryStore: () => ({ clearFileOpens: vi.fn() }),
}));
const clearOutsideLinks = vi.hoisted(() => vi.fn());
vi.mock("@/electron-main/outside-links/serve-outside-links", () => ({
  clearOutsideLinks,
}));
vi.mock("electron", () => ({ app: {}, BrowserWindow: {}, dialog: {} }));
vi.mock("@/electron-main/windows/calling-window", () => ({
  getCallingWindow: vi.fn(),
}));
/** Fails the next call to the host where set, as a run ending under it does. */
const host = vi.hoisted(() => ({ endsUnder: undefined as Error | undefined }));
function answer<T>(value: T): Promise<T> {
  const { endsUnder } = host;
  host.endsUnder = undefined;
  return endsUnder ? Promise.reject(endsUnder) : Promise.resolve(value);
}
vi.mock(
  import("@/electron-main/lib/workspace-host-client"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    hostClient: () =>
      ({
        internal: {
          activity: {
            clearActions: (input: (typeof cleared)[number]) => {
              cleared.push(input);
              return answer(undefined);
            },
            clearOwnActivity: vi.fn(),
            countOwnActivity: () => Promise.resolve(3),
            readActions: () => answer(ROWS),
            readActionsNewestFirst: () =>
              answer({ actions: ROWS, more: false }),
          },
        },
        // A test double: these routes ask the host for nothing else.
      }) as never,
  }),
);

import { LinkClosedError } from "@instrument-org/workspace/workspace-host-link";

import { actions as actionRoutes } from "./actions";
import { activity } from "./activity";

const at = new Date(0).toISOString();
const ROWS = [
  { at, did: "allowed", kind: "permission", path: "/Users/mac-user" },
  { at, kind: "folder", path: "/Users/mac-user/Documents" },
  { at, kind: "edit", path: "/Users/mac-user/Documents/list.md" },
  { at, did: "added", kind: "change", name: "Recipes", thing: "bookmark" },
  // A capped line that stopped the whole day.
  { at, dropped: 3, kind: "capped", of: "day" },
] satisfies Action[];

// Nothing of the context is read on these paths.
const options = { context: {} as unknown as InitialRPCContext };

it("reads History again in the host's next run where one ended under the read", async () => {
  host.endsUnder = new LinkClosedError();
  expect(
    (await call(actionRoutes.list, { since: 0 }, options)).actions,
  ).toHaveLength(ROWS.length);

  host.endsUnder = new LinkClosedError();
  expect(await call(activity.summary, {}, options)).toMatchObject({
    requests: 3,
  });
});

it("clears nothing a second time where the host's run ended under it", async () => {
  cleared.length = 0;
  host.endsUnder = new LinkClosedError();
  await expect(
    call(
      activity.clear,
      { changes: true, opened: true, requests: false },
      options,
    ),
  ).rejects.toThrow();
  expect(cleared).toHaveLength(1);
});

it.each([
  { changes: true, opened: true, taken: [false, true, true, true, true] },
  { changes: false, opened: true, taken: [false, true, false, false, false] },
])(
  "takes what the boxes picked and keeps a permission row (changes $changes, opened $opened)",
  async ({ changes, opened, taken }) => {
    cleared.length = 0;
    await call(activity.clear, { changes, opened, requests: false }, options);
    const [{ kinds, otherKinds } = { kinds: {}, otherKinds: false }] = cleared;
    // As the action log reads the kinds it is handed (`clearActions`).
    const takes = (action: Action) => {
      const kind = action.kind === "capped" ? action.of : action.kind;
      return Object.hasOwn(kinds, kind) ? kinds[kind] : otherKinds;
    };
    expect(ROWS.map(takes)).toEqual(taken);
  },
);

it("clears the list of links with what the person opened, and only then", async () => {
  clearOutsideLinks.mockClear();
  const boxes = { changes: true, requests: false, since: 5 };
  await call(activity.clear, { ...boxes, opened: false }, options);
  expect(clearOutsideLinks).not.toHaveBeenCalled();
  await call(activity.clear, { ...boxes, opened: true }, options);
  expect(clearOutsideLinks).toHaveBeenCalledWith(5);
});
