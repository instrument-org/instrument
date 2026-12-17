import { describe, expect, it } from "vitest";

import { foregroundProcessIdFromUser32 } from "./windows-foreground";

// koffi and its addon load, and a declaration that does not match user32's
// crashes the run or answers out of range. Whether the id is the right
// process takes a desktop in front, which a CI runner may not have.
describe.runIf(process.platform === "win32")(
  "foregroundProcessIdFromUser32",
  () => {
    it("reads a process id, or 0 with no window in front", () => {
      const processId = foregroundProcessIdFromUser32();
      expect(Number.isInteger(processId)).toBe(true);
      expect(processId).toBeGreaterThanOrEqual(0);
      expect(processId).toBeLessThan(2 ** 32);
    });
  },
);
