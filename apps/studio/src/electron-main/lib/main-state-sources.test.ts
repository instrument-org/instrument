import { describe, expect, it } from "vitest";

import { fullMainState, pushMainStateChanges } from "./main-state-sources";

describe("main's state the host reads", () => {
  it("is whole from every source, and pushes nothing until a source changes", () => {
    const pushed: unknown[] = [];
    const stop = pushMainStateChanges((changed) => pushed.push(changed));
    stop();

    expect(fullMainState()).toEqual({});
    expect(pushed).toEqual([]);
  });
});
