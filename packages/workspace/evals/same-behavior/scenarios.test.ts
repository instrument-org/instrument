import { getCommandNames } from "just-bash";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

import { ampersandUse } from "../../src/lib/background-ampersand";
import { type Scenario, scenarios } from "./scenarios";

const all = scenarios({
  buttonPage: "http://127.0.0.1:1/button",
  largePage: "http://127.0.0.1:1/large",
  outsideFolder: path.join(os.tmpdir(), "same-behavior-outside"),
});

function bashCommands(scenario: Scenario): string[] {
  return Object.values(scenario.scripts)
    .flat()
    .flatMap((reply) => (typeof reply === "string" ? [] : (reply.tools ?? [])))
    .filter(({ tool }) => tool === "bash")
    .map(({ input }) => String(input?.command));
}

it("scripts only bash calls the bash tool runs", () => {
  const refused = all.flatMap((scenario) =>
    bashCommands(scenario)
      .filter((command) => ampersandUse(command) === "refused")
      .map((command) => `${scenario.id} ${scenario.name}: ${command}`),
  );
  expect(refused).toEqual([]);
});

it("starts the background job a crash or quit checks as a process with a pid", () => {
  // just-bash runs these itself, in the shell's own process, so a job of
  // one has no pid of its own to print or to find gone.
  const inShell = new Set(getCommandNames());
  const jobs = all
    .filter(
      (scenario) => scenario.crashHostOnceRunning ?? scenario.quitOnceRunning,
    )
    .flatMap((scenario) =>
      bashCommands(scenario)
        .filter((command) => ampersandUse(command) === "trailing")
        .map((command) => ({ command, scenario })),
    );
  expect(jobs.map(({ scenario }) => scenario.name).sort()).toEqual([
    "host-crash",
    "quit",
  ]);
  expect(
    jobs
      .filter(({ command }) =>
        inShell.has(command.trim().split(/\s+/)[0] ?? ""),
      )
      .map(
        ({ command, scenario }) =>
          `${scenario.id} ${scenario.name}: ${command}`,
      ),
  ).toEqual([]);
});
