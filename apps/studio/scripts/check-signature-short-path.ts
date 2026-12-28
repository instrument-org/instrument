// Checks, on Windows, that `readSignatures` names files relative to the folder
// it is given when that folder is spelled in Windows' 8.3 short form
// (`C:\Users\LONGNA~1\...`), as an account with a long name gets its temp
// folder. A wrong name refuses every update as unsigned. ci.yml runs it, since
// Studio's tests don't run on Windows:
//
//   node scripts/check-signature-short-path.ts
//
// Fails where Windows gives the folder no short spelling, since the check
// would then prove nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readSignatures } from "../src/electron-main/lib/update-signature.ts";
import {
  windowsPowerShell,
  windowsSystemProgram,
} from "../src/electron-main/lib/windows-system-program.ts";

assert.equal(process.platform, "win32", "This check runs only on Windows");

// In the user's own folder: CI's TEMP is on another drive, whose folders have
// no short names.
const folder = fs.mkdtempSync(
  path.join(os.homedir(), "instrument signature check "),
);
try {
  const subfolder = path.join(folder, "a subfolder");
  fs.mkdirSync(subfolder);
  for (const parent of [folder, subfolder]) {
    fs.copyFileSync(
      windowsSystemProgram("whoami"),
      path.join(parent, "Instrument.exe"),
    );
  }

  const short = shortPath(folder);
  console.log(`Long:  ${folder}\nShort: ${short}`);
  assert.match(
    path.basename(short),
    /~\d/,
    "Windows gave the folder no short name, so this checks nothing",
  );
  // The name bug shows only where the two spellings differ in length.
  assert.notEqual(short.length, fs.realpathSync.native(folder).length);

  const files = (await readSignatures(short)).map((report) => report.file);
  assert.deepEqual(files.toSorted(), [
    "Instrument.exe",
    "a subfolder/Instrument.exe",
  ]);
  console.log(`Passed: ${files.join(", ")}`);
} finally {
  fs.rmSync(folder, { force: true, recursive: true });
}

function shortPath(target: string) {
  return execFileSync(
    windowsPowerShell(),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "(New-Object -ComObject Scripting.FileSystemObject).GetFolder($env:SHORT_PATH_OF).ShortPath",
    ],
    {
      encoding: "utf8",
      env: { ...process.env, SHORT_PATH_OF: target },
      windowsHide: true,
    },
  ).trim();
}
