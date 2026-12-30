import { describe, expect, it } from "vitest";

import { appListChanged } from "./apps/changed";
import { appListChanges } from "./host-events";

describe("host events", () => {
  it("hands the host each change to the apps", async () => {
    const controller = new AbortController();
    const changes = appListChanges(controller.signal);
    const next = changes.next();
    appListChanged();
    expect((await next).done).toBe(false);
    controller.abort();
  });
});
