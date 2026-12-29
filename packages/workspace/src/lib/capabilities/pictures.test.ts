import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { usePlaces } from "../../test/helpers/use-places";
import { type CapabilityContext } from "./define";
import { picturesSort } from "./pictures";

const chatId = ChatIdSchema.parse("pictures-test");

const ctx = {
  chatId,
  readableFolder: (named: string) =>
    named === "/closed"
      ? Promise.reject(new Error("/closed: Permission denied"))
      : Promise.resolve(path.resolve("/work", named)),
} as CapabilityContext;

let folder = "";

/** Stands in for the Mac helper: runs `script` in place of judging anything. */
function helperRuns(script: string) {
  fs.writeFileSync(
    path.join(folder, "instrument-mac"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${folder}/asked'\n${script}\n`,
    { mode: 0o755 },
  );
}

function helperAnswers(rows: unknown[]) {
  fs.writeFileSync(path.join(folder, "answer"), JSON.stringify(rows));
  helperRuns(`cat '${folder}/answer'`);
}

const photo = (file: string, rest: object) => ({
  beside: [],
  bytes: 2_500_000,
  date: "2026-12-01T10:00:00Z",
  path: file,
  score: 0.5,
  ...rest,
});

beforeEach(() => {
  createMockChatConfig(chatId);
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "pictures-command-"));
  usePlaces({
    macHelperBinPath: AbsolutePathSchema.parse(
      path.join(folder, "instrument-mac"),
    ),
  });
});

describe.runIf(process.platform === "darwin")(
  "instrument pictures sort",
  () => {
    it("lists the best of each folder by name, with the files beside each", async () => {
      helperAnswers([
        photo("/work/trip/a.jpg", { best: false, group: 1 }),
        photo("/work/trip/b.jpg", {
          beside: ["b.dng"],
          best: true,
          group: 1,
          score: 0.6,
        }),
        photo("/work/trip/c.jpg", { blurry: true, score: -0.2 }),
        photo("/work/trip/d.jpg", { score: 0.3 }),
      ]);
      const sorted = await picturesSort.run(
        { folders: ["trip", "./trip"], limit: 1 },
        ctx,
      );
      expect(fs.readFileSync(path.join(folder, "asked"), "utf8")).toBe(
        "sort-files\n--folders\n/work/trip\n",
      );
      expect(picturesSort.text(sorted)).toMatchInlineSnapshot(`
        "4 photos: 2 best, 1 near copies of a better one (2.5 MB), 1 blurry (2.5 MB), 0 not judged. 0 are dark, 0 utility.
        In /work/trip:
        b.jpg  0.60  group 1 best  2026-12-01T10:00:00Z  2.5 MB  beside b.dng
        Showing the first 1 of 2 photos. Pass a larger --limit for the rest."
      `);
    });

    it("names a photo whole where the list spans folders", async () => {
      helperAnswers([
        photo("/work/one/a.jpg", {}),
        photo("/work/two/a.jpg", { score: 0.4 }),
      ]);
      const text = picturesSort.text(
        await picturesSort.run({ folders: ["one", "two"], limit: 50 }, ctx),
      );
      expect(text).toContain("/work/one/a.jpg");
      expect(text).toContain("/work/two/a.jpg");
    });

    it("reads no folder the chat may not open, and passes on what the helper says", async () => {
      helperRuns("echo 'Sorting photos needs macOS 15 or later.' >&2; exit 1");
      await expect(
        picturesSort.run({ folders: ["trip", "/closed"], limit: 50 }, ctx),
      ).rejects.toThrow("Permission denied");
      expect(fs.existsSync(path.join(folder, "asked"))).toBe(false);
      await expect(
        picturesSort.run({ folders: ["trip"], limit: 50 }, ctx),
      ).rejects.toThrow("Sorting photos needs macOS 15 or later.");
    });
  },
);
