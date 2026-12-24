import { afterEach, expect, it } from "vitest";

import { getWorkspaceConfig } from "../../workspace-config";
import { mainStateInbox } from "../internal/inbox/main-state";
import { mainStateOf } from ".";

const AT = Date.UTC(2026, 6, 1, 12);

function zoneHere() {
  return {
    offset: new Date(AT).getTimezoneOffset(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    TZ: process.env.TZ,
  };
}

afterEach(() => {
  delete process.env.TZ;
});

// With `TZ` set, the zone the system has is not the one this process reads.
it.skipIf(process.env.TZ !== undefined)(
  "takes the zone main reads where the host still reads the one before",
  () => {
    const system = zoneHere();
    // The zone the host read as it started, before the system's changed.
    for (const zone of ["Asia/Tokyo", "Europe/Paris"]) {
      process.env.TZ = zone;
      if (zoneHere().offset !== system.offset) {
        break;
      }
    }
    expect(zoneHere().offset).not.toBe(system.offset);
    mainStateInbox.mainState({ state: mainStateOf(getWorkspaceConfig()) });

    mainStateInbox.mainStateChanged({ changed: { timeZone: system.timeZone } });

    expect(zoneHere()).toEqual(system);
  },
);
