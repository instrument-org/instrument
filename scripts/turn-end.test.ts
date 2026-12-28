import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

import {
  answersFor,
  docsProblems,
  onlyTimedOut,
  turnEndTests,
} from "./turn-end.ts";

const root = path.join(import.meta.dirname, "..");
const tests = turnEndTests(root);
const due = (file: string, text = "") =>
  tests
    .filter((test) => answersFor(test, [file], () => text))
    .map((test) => path.posix.basename(test.file))
    .sort();

// One of each kind of subject: by place, by place and text, and regenerated.
it.each([
  [
    "apps/studio/src/client/components/settings/pane.tsx",
    "",
    [
      "product-guide-places.test.tsx",
      "product-guide.test.ts",
      "settings-index.test.ts",
    ],
  ],
  [
    "apps/studio/src/client/components/toolbar.tsx",
    "<div />",
    ["product-guide-places.test.tsx"],
  ],
  [
    "apps/studio/src/client/components/toolbar.tsx",
    "<TooltipTrigger>",
    ["icon-button-accessible-name.test.ts", "product-guide-places.test.tsx"],
  ],
  [
    "apps/studio/src/electron-main/rpc/routes/a.ts",
    "throw errors.GONE()",
    ["report-policy.test.ts", "workspace-boundary.test.ts"],
  ],
  [
    "apps/studio/src/electron-main/menus/app-window.ts",
    "",
    ["product-guide.test.ts", "workspace-boundary.test.ts"],
  ],
  [
    "packages/workspace/src/lib/titles.ts",
    "await generateText({",
    ["every-model-call-names-a-purpose.test.ts"],
  ],
  [
    "packages/workspace/src/lib/a.ts",
    "[x](instrument://settings/x)",
    ["product-guide.test.ts"],
  ],
  [
    "packages/workspace/src/model-text/notes/a-model-text.ts",
    "",
    ["model-text-bytes.test.ts", "model-text-home.test.ts"],
  ],
  [
    "packages/workspace/src/lib/records/record.ts",
    "",
    ["records-guide.test.ts"],
  ],
  [
    "packages/workspace/src/lib/shell-commands/native-text.ts",
    "",
    ["native-text-doc.test.ts"],
  ],
  [
    "packages/directory/services/slack/service.json",
    "",
    [
      "app-catalog.test.ts",
      "app-new.test.ts",
      "model-text-bytes.test.ts",
      "product-guide-capabilities.test.ts",
    ],
  ],
])("an edit to %s with %j runs %j", (file, text, expected) => {
  expect(due(file, text)).toEqual(expected);
});

it("marks every test that runs on every landing", () => {
  const landing = execFileSync(
    "git",
    ["grep", "-l", "^// land: every landing", "--", "*.test.ts", "*.test.tsx"],
    { cwd: root, encoding: "utf8" },
  )
    .trim()
    .split("\n");
  const marked = new Set(tests.map(({ file }) => file));
  expect(landing.filter((file) => !marked.has(file))).toEqual([]);
});

it("passes over a failure only when all of it is time limits", () => {
  const late = "TestTimeoutError: Test timed out in 5000ms.\nIf this is a";
  expect(
    onlyTimedOut([late, "HookTimeoutError: Hook timed out in 10ms."]),
  ).toBe(true);
  expect(onlyTimedOut([late, "AssertionError: expected 1 to be 2"])).toBe(
    false,
  );
  expect(onlyTimedOut([])).toBe(false);
});

it("leaves out a doc another session is still writing", () => {
  const mine = "docs/a.md: link to b.md goes nowhere";
  const committed = "docs/c.md: link to a-renamed.md goes nowhere";
  const theirs = "docs/d.md: link to e.md goes nowhere";
  expect(
    docsProblems(
      `${mine}\n${committed}\n${theirs}\n\n3 problem(s) in docs/.\n`,
      ["docs/a.md"],
      ["docs/a.md", "docs/d.md", ""],
    ),
  ).toEqual([mine, committed]);
});
