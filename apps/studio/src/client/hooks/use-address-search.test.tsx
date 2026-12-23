import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { useAddressSearch } from "./use-address-search";

it("keeps what was typed while the address catches up, and follows it otherwise", () => {
  const onSearch = vi.fn();
  const { rerender, result } = renderHook(
    ({ address }) => useAddressSearch(address, onSearch),
    { initialProps: { address: "" } },
  );
  const words = () => result.current[0];
  act(() => result.current[1]("き"));
  expect(words()).toBe("き");
  act(() => result.current[1]("きろ"));
  rerender({ address: "き" });
  expect(words()).toBe("きろ");
  rerender({ address: "きろ" });
  expect(words()).toBe("きろ");
  // A link, or Back.
  rerender({ address: "zoom" });
  expect(words()).toBe("zoom");
  expect(onSearch.mock.calls).toEqual([["き"], ["きろ"]]);
});
