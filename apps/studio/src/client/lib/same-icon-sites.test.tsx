import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { askIconLook } from "@/client/lib/icon-looks";

import { useSameIconSites } from "./same-icon-sites";

vi.mock("@/client/lib/icon-looks", () => ({
  askIconLook: vi.fn(),
  iconLookNow: () => undefined,
  subscribeToIconLooks: () => () => undefined,
}));

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

it("asks for a row's icons again in the theme the window changes to", async () => {
  const urls = ["https://zendesk.com"];
  renderHook(() => useSameIconSites(urls));
  const themes = () =>
    vi
      .mocked(askIconLook)
      .mock.calls.map(([address]) =>
        new URL(address).searchParams.get("theme"),
      );
  expect(themes()).toEqual(["light"]);
  act(() => {
    document.documentElement.classList.add("dark");
  });
  await waitFor(() => {
    expect(themes()).toEqual(["light", "dark"]);
  });
});
