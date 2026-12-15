import { useViewersFor } from "@/client/hooks/use-viewers";
import { BUILT_IN_VIEW, type ViewerInfo } from "@/shared/viewers";
import { renderWithProviders } from "@/tests/render";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { askWords } from "./extension-viewer";

const PIXQUARE: ViewerInfo = {
  edits: true,
  extensions: ["px"],
  folder: "Skills/pixquare/viewer",
  id: "pixquare",
  name: "Pixquare",
  version: 1,
};

vi.mock("@/client/atoms/features", async () => ({
  featuresAtom: (await import("jotai")).atom({
    context_ring: false,
    guides: false,
    viewers: true,
  }),
}));
vi.mock("@/client/rpc/client", () => ({
  rpcClient: {
    viewers: {
      choose: { call: () => new Promise(() => {}) },
      list: {
        key: () => ["viewers"],
        queryKey: () => ["viewers"],
        queryOptions: () => ({
          queryFn: () => ({ choices: {}, viewers: [PIXQUARE] }),
          queryKey: ["viewers"],
        }),
      },
    },
  },
}));

function Shown({ filename }: { filename: string }) {
  const viewers = useViewersFor(filename);
  return (
    <button
      onClick={() => {
        viewers.choose(BUILT_IN_VIEW);
      }}
      type="button"
    >
      {filename}: {viewers.shown?.name ?? "default"}
    </button>
  );
}

it("shows every file of a type with what the person picked for one of them", async () => {
  renderWithProviders(
    <>
      <Shown filename="a.px" />
      <Shown filename="b.px" />
      <Shown filename="c.pdf" />
    </>,
  );
  await waitFor(() => {
    expect(screen.getByText("b.px: Pixquare")).toBeTruthy();
  });
  fireEvent.click(screen.getByText("a.px: Pixquare"));
  expect(await screen.findByText("a.px: default")).toBeTruthy();
  expect(screen.getByText("b.px: default")).toBeTruthy();
  expect(screen.getByText("c.pdf: default")).toBeTruthy();
});

it("types a viewer's quote as a quotation ahead of its words, and refuses what doesn't read", () => {
  expect(askWords({ quote: "Flame\nSky", text: "Make these warmer" })).toBe(
    "> Flame\n> Sky\n\nMake these warmer",
  );
  expect(askWords({ text: "Why is this layer hidden?" })).toBe(
    "Why is this layer hidden?",
  );
  expect(askWords({ quote: 3, text: "x" })).toBeUndefined();
  expect(askWords({ text: "x".repeat(4001) })).toBeUndefined();
});
