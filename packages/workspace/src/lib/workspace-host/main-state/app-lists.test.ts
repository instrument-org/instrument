import { expect, it, vi } from "vitest";

import { publisher } from "../../../rpc/publisher";
import { createSnapshot } from "../../snapshot";
import { type MainState } from "../protocol";
import { applyMainStateChange } from ".";
import { appListsReads } from "./app-lists";

it("has the lists of apps read again with the order and icon style main says", () => {
  const read: unknown[] = [];
  const copy = createSnapshot<MainState>("Main's state");
  copy.set({ appLists: { use: {} } } as unknown as MainState);
  const { appUse, macIconStyle } = appListsReads(copy);
  const updated = vi.fn(() => {
    read.push([appUse(), macIconStyle()]);
  });
  const stop = publisher.subscribe("app.updated", updated);

  applyMainStateChange(copy, {
    appLists: { macIconStyle: "Dark", use: { notes: 2 } },
  });
  applyMainStateChange(copy, { timeZone: "Asia/Tokyo" });
  stop();

  expect(read).toEqual([[{ notes: 2 }, "Dark"]]);
});
