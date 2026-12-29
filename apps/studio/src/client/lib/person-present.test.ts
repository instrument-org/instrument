import { afterEach, expect, it, vi } from "vitest";

import { heardAgainFor } from "./person-present";

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  { focused: true, reason: "return", used: true },
  { focused: true, reason: "restore", used: false },
  { focused: false, reason: "restore", used: false },
  { focused: false, reason: null, used: true },
])(
  "hears a page made again for $reason: used $used, focused $focused",
  ({ focused, reason, used }) => {
    vi.stubGlobal("document", { hasFocus: () => focused });
    vi.stubGlobal("navigator", { userActivation: { hasBeenActive: used } });

    expect(heardAgainFor()).toBe(reason);
  },
);
