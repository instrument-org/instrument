import { describe, expect, it } from "vitest";

import { appChanged } from "./apps/changed";
import { createMemoryAppsConfig } from "./apps/memory-config";
import { appListChanges } from "./host-events";

describe("host events", () => {
  it("hands the host each change to the apps", async () => {
    const controller = new AbortController();
    const changes = appListChanges(controller.signal);
    const next = changes.next();
    const apps = createMemoryAppsConfig();
    await appChanged(apps, "drafts");
    expect((await next).done).toBe(false);
    controller.abort();
  });
});
