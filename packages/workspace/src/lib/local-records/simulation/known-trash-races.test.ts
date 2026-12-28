import { expect, it } from "vitest";

import { isKnownTrashRace } from "./known-trash-races";

const chat = {
  fromOlderBuild: new Set(["from an older build"]),
  inTrash: new Set(["in the Trash"]),
  passedOver: new Set(["passed over"]),
  setAside: new Set(["set aside"]),
  wasPutBack: true,
  wasTrashed: true,
};

it.each([
  {
    allowed: true,
    missing: [
      "from an older build",
      "in the Trash",
      "passed over",
      "set aside",
    ],
  },
  { allowed: false, missing: ["in the Trash", "nowhere"] },
  // Something is wrong, and no message says where to look for it.
  { allowed: false, missing: [] },
  { allowed: false, change: { wasTrashed: false }, missing: ["in the Trash"] },
  {
    allowed: false,
    change: { wasPutBack: false },
    missing: ["from an older build"],
  },
  { allowed: false, change: { wasPutBack: false }, missing: ["passed over"] },
  { allowed: false, change: { wasPutBack: false }, missing: ["set aside"] },
])(
  "allows $missing missing with $change: $allowed",
  ({ allowed, change, missing }) => {
    expect(
      isKnownTrashRace({ missing, what: "" }, { ...chat, ...change }),
    ).toBe(allowed);
  },
);
