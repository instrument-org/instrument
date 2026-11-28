import { renderWithProviders } from "@/tests/render";
import { act } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, expect, it, vi } from "vitest";

import { usePlaceInto } from "./place-into";

// The files routes a move or a copy goes through: what would be replaced,
// then the placing itself.
const routes = vi.hoisted(() => {
  const placing = (how: "copied" | "moved") =>
    vi.fn(({ folder, paths }: { folder: string; paths: string[] }) =>
      Promise.resolve({
        failure: null,
        journalId: "journal-1",
        placed: paths.map((from) => ({
          from,
          how,
          path: `${folder}/${from.split("/").at(-1) ?? ""}`,
          replaced: false,
        })),
        protection: null,
        skipped: [],
        trashed: [],
      }),
    );
  return {
    clashes: vi.fn(() => Promise.resolve({ clashes: [] })),
    copyInto: placing("copied"),
    moveInto: placing("moved"),
  };
});
vi.mock("@/client/rpc/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/client/rpc/client")>();
  const files = new Proxy(actual.rpcClient.files, {
    get: (target, key, receiver) =>
      typeof key === "string" && key in routes
        ? { call: routes[key as keyof typeof routes] }
        : Reflect.get(target, key, receiver),
  });
  return {
    ...actual,
    rpcClient: new Proxy(actual.rpcClient, {
      get: (target, key, receiver) =>
        key === "files" ? files : Reflect.get(target, key, receiver),
    }),
  };
});

type Placing = ReturnType<typeof usePlaceInto>;

/** The hook as a place that takes drops mounts it, with what it was told once things were placed. */
function mount() {
  const onPlaced = vi.fn();
  const focus = vi.fn();
  const mounted: { placing?: Placing } = {};
  function Harness() {
    const placing = usePlaceInto({ focus, onPlaced });
    useEffect(() => {
      mounted.placing = placing;
    });
    return placing.dialog;
  }
  renderWithProviders(<Harness />);
  return {
    focus,
    onPlaced,
    place: (...args: Parameters<Placing["placeInto"]>) =>
      act(async () => {
        await mounted.placing?.placeInto(...args);
      }),
  };
}

beforeEach(() => {
  for (const route of Object.values(routes)) {
    route.mockClear();
  }
});

it("moves files into a folder once nothing there is in their way", async () => {
  const { focus, onPlaced, place } = mount();

  await place(
    "move",
    [{ hostPath: "/Users/sam/Downloads/a.pdf", isFolder: false }],
    { hostPath: "/Users/sam/Work" },
  );

  expect(routes.clashes).toHaveBeenCalledWith({
    folder: "/Users/sam/Work",
    op: "move",
    paths: ["/Users/sam/Downloads/a.pdf"],
  });
  expect(routes.moveInto).toHaveBeenCalledWith({
    folder: "/Users/sam/Work",
    paths: ["/Users/sam/Downloads/a.pdf"],
    replacing: {},
    resolutions: {},
  });
  expect(routes.copyInto).not.toHaveBeenCalled();
  expect(onPlaced).toHaveBeenCalledWith({
    folders: new Set(),
    into: { hostPath: "/Users/sam/Work" },
    placed: [
      {
        from: "/Users/sam/Downloads/a.pdf",
        how: "moved",
        path: "/Users/sam/Work/a.pdf",
        replaced: false,
      },
    ],
  });
  expect(focus).toHaveBeenCalledOnce();
});

it("copies files from elsewhere, and says which of them are folders", async () => {
  const { onPlaced, place } = mount();

  await place(
    "copy",
    [
      { hostPath: "/Volumes/Stick/Photos", isFolder: true },
      { hostPath: "/Volumes/Stick/a.pdf", isFolder: false },
    ],
    { hostPath: "/Users/sam/Work" },
  );

  expect(routes.copyInto).toHaveBeenCalledOnce();
  expect(routes.moveInto).not.toHaveBeenCalled();
  expect(onPlaced.mock.calls[0]?.[0]).toMatchObject({
    folders: new Set(["/Volumes/Stick/Photos"]),
  });
});

it("moves nothing when one of the computer's own folders is among them", async () => {
  const { onPlaced, place } = mount();

  await place(
    "move",
    [
      { hostPath: "/Users/sam/Downloads/a.pdf", isFolder: false },
      { hostPath: "/Users/sam/Desktop", isFolder: true },
    ],
    { hostPath: "/Users/sam/Work" },
  );

  expect(routes.clashes).not.toHaveBeenCalled();
  expect(routes.moveInto).not.toHaveBeenCalled();
  expect(onPlaced).not.toHaveBeenCalled();
});

it("places nothing with nothing held", async () => {
  const { place } = mount();

  await place("move", [], { hostPath: "/Users/sam/Work" });

  expect(routes.clashes).not.toHaveBeenCalled();
});
