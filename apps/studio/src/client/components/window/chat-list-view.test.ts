import { clearKeptState, writeKept } from "@/client/lib/kept-state";
import { createStore } from "jotai";
import { afterEach, expect, it } from "vitest";

import { sidePanelRowDensityAtom } from "./chat-list-view";

afterEach(clearKeptState);

it("reads the three lines an earlier build kept as two", () => {
  writeKept("view", "side-panel-chat-row-density.v1", "three");
  const store = createStore();
  // Mounted, as a list reading it is, so it is read again from what is kept.
  store.sub(sidePanelRowDensityAtom, () => undefined);

  expect(store.get(sidePanelRowDensityAtom)).toBe("two");
});
