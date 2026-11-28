import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { homeFolderFor } from "./harness";

describe("homeFolderFor", () => {
  let home = "";
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "home-folder-for-"));
  });
  afterEach(() => {
    fs.rmSync(home, { force: true, recursive: true });
  });

  it("puts a folder at the top of the home, under its own name", () => {
    expect(path.relative(home, homeFolderFor("Bills", home))).toBe("Bills");
  });

  it("keeps the name and moves into Documents, Desktop, then Downloads while it is taken", () => {
    const placed: string[] = [];
    for (let run = 0; run < 4; run++) {
      const at = homeFolderFor("Bills", home);
      fs.mkdirSync(at, { recursive: true });
      placed.push(path.relative(home, at));
    }
    expect(placed).toEqual([
      "Bills",
      path.join("Documents", "Bills"),
      path.join("Desktop", "Bills"),
      path.join("Downloads", "Bills"),
    ]);
  });

  it("refuses once every place is taken", () => {
    for (const parent of ["", "Documents", "Desktop", "Downloads"]) {
      fs.mkdirSync(path.join(home, parent, "Bills"), { recursive: true });
    }
    expect(() => homeFolderFor("Bills", home)).toThrow(/is taken/);
  });
});
