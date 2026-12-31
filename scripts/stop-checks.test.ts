import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

const root = path.join(import.meta.dirname, "..");
const HOOKS = "node_modules/@instrument-org/agent-hooks";

// The hook in a repo of its own, where a slot and the checks only say so.
// agent-hooks' own format.mjs records the edits, so a ledger that moves fails here.
function repo() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "stop-checks-"));
  const script = path.join(folder, ".claude/hooks/stop-checks.sh");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.mkdirSync(path.join(folder, HOOKS), { recursive: true });
  fs.copyFileSync(path.join(root, ".claude/hooks/stop-checks.sh"), script);
  fs.writeFileSync(
    path.join(folder, HOOKS, "format.mjs"),
    "process.stdin.pipe(process.stdout);",
  );
  fs.writeFileSync(
    path.join(folder, HOOKS, "check-slots.sh"),
    "take_check_slot() { echo took a slot; }\n",
  );
  const run = (command: string, file: string, input: object) =>
    spawnSync(command, [file], {
      cwd: folder,
      encoding: "utf8",
      env: { ...process.env, TMPDIR: folder },
      input: JSON.stringify(input),
    }).stdout;
  return {
    edit: (ids: object) =>
      run(process.execPath, path.join(root, HOOKS, "format.mjs"), {
        ...ids,
        hook_event_name: "PostToolUse",
        tool_input: { file_path: path.join(folder, "a.txt") },
        tool_name: "Edit",
      }),
    ledgers: path.join(folder, "instrument-agent-hooks"),
    checks: (ids: object, event = "Stop") => {
      const input = { ...ids, hook_event_name: event };
      const printed = run("bash", script, input);
      expect(["", `took a slot\n${JSON.stringify(input)}\n`]).toContain(
        printed,
      );
      return printed !== "";
    },
  };
}

const session = { session_id: "s-1" };

it("checks only a session with edits to check", () => {
  const { edit, checks } = repo();
  expect(checks(session)).toBe(false);
  edit(session);
  expect(checks({ ...session, agent_id: "a1" }, "SubagentStop")).toBe(false);
  expect(checks(session)).toBe(true);
  const other = { session_id: "s-2" };
  edit({ ...other, agent_id: "a1" });
  expect(checks(other)).toBe(false);
  expect(checks({ ...other, agent_id: "a1" }, "SubagentStop")).toBe(true);
});

it("checks edits an interrupted Stop left, and a Stop it cannot tell the owner of", () => {
  const { edit, ledgers, checks } = repo();
  expect(checks({})).toBe(true);
  expect(checks({ ...session, agent_id: 7 })).toBe(true);
  edit(session);
  fs.renameSync(
    path.join(ledgers, "s-1.txt"),
    path.join(ledgers, "s-1.txt.pending"),
  );
  expect(checks(session)).toBe(true);
});
