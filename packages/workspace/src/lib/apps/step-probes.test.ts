import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { stepProbesHere } from "./step-probes";

// Windows has no mode that keeps a file's owner from opening it.
it.skipIf(process.platform === "win32")(
  "has a file there only when this app can open it",
  async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), "step-probes-"));
    const open = path.join(folder, "open");
    const kept = path.join(folder, "kept");
    await fs.writeFile(open, "");
    await fs.writeFile(kept, "", { mode: 0o000 });

    const { fileReadable } = await stepProbesHere({ steps: [] });
    expect(
      await Promise.all(
        [open, kept, path.join(folder, "missing")].map(fileReadable),
      ),
    ).toEqual([true, false, false]);
  },
);
