import { execFile, spawn } from "node:child_process";
import path from "node:path";
import { expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { runProgram } from "../program-runner";
import { setHostStart } from "./host-start";
import { type MainClient } from "./main-contract";
import { type HostTree } from "./main-contract/processes";
import { notServedYetGroup } from "./not-served-yet";
import { reportTreesToMain } from "./report-trees";

const dir = withTempDir("report-trees");

it("tells main of each child this host starts and of its exit, naming the run", async () => {
  const told: string[] = [];
  const tell =
    (what: string) =>
    ({ pid, run }: HostTree) => {
      told.push(`${what} ${pid} run ${run}`);
    };
  const main: MainClient = {
    copier: notServedYetGroup("copier"),
    hostSetup: notServedYetGroup("hostSetup"),
    layoutMarks: notServedYetGroup("layoutMarks"),
    logs: notServedYetGroup("logs"),
    processes: {
      treeSettled: tell("settled"),
      treeStarted: tell("started"),
    },
    schedules: notServedYetGroup("schedules"),
    shell: notServedYetGroup("shell"),
  };
  setHostStart({
    build: "0.0.0-test",
    canAnswerTabAsks: true,
    execPath: process.execPath,
    hasCamera: true,
    hasPersonHistory: true,
    hasWindow: true,
    launchedAt: 0,
    parentPid: process.pid,
    run: 4,
    seams: false,
    workspaceMachineDir: dir.path,
  });
  reportTreesToMain(main);

  const child = spawn(process.execPath, ["-e", ""]);
  const { pid } = child;
  await new Promise((resolve) => child.once("exit", resolve));
  // A program that is not there spawns nothing.
  await new Promise((resolve) => {
    execFile(path.join(dir.path, "missing-program"), resolve);
  });

  expect(told).toEqual([`started ${pid} run 4`, `settled ${pid} run 4`]);

  // One the program runner's thread starts, as uv is.
  told.length = 0;
  const run = await runProgram({
    args: ["-e", "console.log(process.pid)"],
    env: { PATH: process.env.PATH },
    file: process.execPath,
  });

  expect(told).toEqual([
    `started ${run.stdout} run 4`,
    `settled ${run.stdout} run 4`,
  ]);
});
