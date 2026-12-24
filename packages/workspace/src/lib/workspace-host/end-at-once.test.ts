import { execFile } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { stuckFile } from "../../test/helpers/stuck-file";
import { withTempDir } from "../../test/helpers/temp-dir";

const root = withTempDir("end-at-once");

// A named pipe stands in for a file iCloud evicted, and Windows has none.
describe.skipIf(process.platform === "win32")(
  "ending the host where main is gone",
  () => {
    it("runs the exit handlers and ends with a read stuck in the kernel", async () => {
      const stuck = path.join(root.path, "evicted.jsonl");
      const { release } = stuckFile(stuck);
      const code = `
      import fs from "node:fs";
      import { endAtOnce } from ${JSON.stringify(path.join(import.meta.dirname, "end-at-once.ts"))};
      process.on("exit", () => fs.writeSync(1, "handlers ran\\n"));
      fs.promises.readFile(process.argv[1]).catch(() => undefined);
      setTimeout(() => endAtOnce("its main process is gone"), 200);
    `;
      const ended = await new Promise<{
        killed: boolean;
        signal: NodeJS.Signals | null;
        stderr: string;
        stdout: string;
      }>((resolve) => {
        execFile(
          process.execPath,
          ["--import", "tsx", "--input-type=module", "-e", code, stuck],
          { timeout: 10_000 },
          (error, stdout, stderr) => {
            resolve({
              killed: error?.killed ?? false,
              signal: error?.signal ?? null,
              stderr,
              stdout,
            });
          },
        );
      });
      release();
      expect(ended).toMatchObject({
        killed: false,
        signal: "SIGKILL",
        stdout: "handlers ran\n",
      });
      expect(ended.stderr).toContain("its main process is gone");
    }, 20_000);
  },
);
