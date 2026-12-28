import { describe, expect, it } from "vitest";
import { parseCLI } from "vitest/node";

import { updateRefusal } from "./test-turn.ts";

function refusalOf(command: string) {
  return updateRefusal(parseCLI(command).options.update);
}

describe("updateRefusal", () => {
  it.each([
    "vitest run -u src/a.test.ts",
    "vitest run --update src/a.test.ts",
    "vitest run -u src/a.test.ts src/b.test.ts",
  ])("refuses %s", (command) => {
    expect(refusalOf(command)).toContain("vitest run src/a.test.ts -u");
  });

  it.each([
    "vitest run src/a.test.ts",
    "vitest run src/a.test.ts -u",
    "vitest run -u",
    "vitest run -u --project browser src/a.test.ts",
    "vitest run -u new src/a.test.ts",
    "vitest run --update=all src/a.test.ts",
  ])("allows %s", (command) => {
    expect(refusalOf(command)).toBeUndefined();
  });
});
