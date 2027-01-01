import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  evalResultsDir,
  printedPath,
  resultsDirIn,
  shellPath,
} from "./results-dir";

let folder: string;

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "results dir-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(folder, { force: true, recursive: true });
});

describe("evalResultsDir", () => {
  it("uses the named folder when it exists", () => {
    expect(evalResultsDir(folder)).toBe(folder);
  });

  it("keeps results in the checkout, without making the folder, when it is missing", () => {
    const said = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const missing = path.join(folder, "unmounted");
    expect(path.basename(evalResultsDir(missing))).toBe("eval-results.local");
    expect(fs.existsSync(missing)).toBe(false);
    expect(said).toHaveBeenCalledOnce();
  });
});

describe("resultsDirIn", () => {
  it("reads back a printed folder with spaces in its path", () => {
    const run = path.join(folder, "run-1");
    const output = `│  Results    : ${printedPath(run, path.join(folder, "elsewhere"))}\n│  Next : x\n`;
    expect(resultsDirIn(output)).toBe(run);
  });
});

describe("shellPath", () => {
  it.each([
    ["/tmp/evals-1/work", "/tmp/evals-1/work"],
    ["/Volumes/My Drive/evals", "'/Volumes/My Drive/evals'"],
    ["/tmp/sam's evals", String.raw`'/tmp/sam'\''s evals'`],
  ])("prints %s as %s", (file, printed) => {
    expect(shellPath(file)).toBe(printed);
  });
});
