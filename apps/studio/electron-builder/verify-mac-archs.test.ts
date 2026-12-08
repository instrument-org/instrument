import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { machOFilesMissingArch } from "./verify-mac-archs";

const X86_64 = 0x01_00_00_07;
const ARM64 = 0x01_00_00_0c;

function thin(cpuType: number) {
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfe_ed_fa_cf, 0);
  header.writeInt32LE(cpuType, 4);
  return header;
}

function fat(cpuTypes: number[]) {
  const header = Buffer.alloc(8 + cpuTypes.length * 20);
  header.writeUInt32BE(0xca_fe_ba_be, 0);
  header.writeUInt32BE(cpuTypes.length, 4);
  for (const [index, cpuType] of cpuTypes.entries()) {
    header.writeInt32BE(cpuType, 8 + index * 20);
  }
  return header;
}

describe("machOFilesMissingArch", () => {
  it("names the Mach-O files with no slice for the arch, and nothing else", () => {
    const app = mkdtempSync(path.join(tmpdir(), "mac-archs-"));
    const files: Record<string, Buffer> = {
      "Contents/MacOS/App": thin(X86_64),
      "Contents/Resources/bin/helper": fat([ARM64, X86_64]),
      "Contents/Resources/node_modules/rg-arm64/bin/rg": thin(ARM64),
      "Contents/Resources/tool-arm64-only": fat([ARM64]),
      // A Java class file shares the fat magic; its version sits where a
      // slice count would.
      "Contents/Resources/Main.class": Buffer.from([
        0xca, 0xfe, 0xba, 0xbe, 0x00, 0x00, 0x00, 0x34,
      ]),
      "Contents/Resources/notes.txt": Buffer.from("text"),
    };
    for (const [name, bytes] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(app, name)), { recursive: true });
      writeFileSync(path.join(app, name), bytes);
    }

    expect(machOFilesMissingArch(app, "x64")).toMatchInlineSnapshot(`
      {
        "checked": 4,
        "missing": [
          "Contents/Resources/node_modules/rg-arm64/bin/rg",
          "Contents/Resources/tool-arm64-only",
        ],
      }
    `);
  });
});
