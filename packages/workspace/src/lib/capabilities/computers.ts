import { z } from "zod";

import { COMPUTERS_COMMAND } from "../../model-text/commands/computers-command";
import { TASK_COMMAND } from "../../model-text/commands/task-command";
import { type Computer, listComputers, otherComputersOn } from "../computers";
import { defineCapability } from "./define";
import { TASKS_ARE_THE_CHATS } from "./task/roles";

const PLATFORM_NAMES: Record<string, string> = {
  darwin: "macOS",
  linux: "Linux",
  win32: "Windows",
};

/**
 * Why a private chat asks nothing of another computer: its records never
 * leave this one, so no other computer could read what was asked.
 */
export const NO_OTHER_COMPUTERS_IN_PRIVATE =
  "a private chat stays on this computer. Run the work here.";

/**
 * `instrument computers list`: the person's computers using this
 * workspace, this one first, each with what `task new --on` needs to know
 * of it. There only while this computer's flag for tasks on other
 * computers is on.
 */
export const computersList = defineCapability({
  input: z.object({}),
  name: "computers.list",
  output: z.array(
    z.object({
      device: z.string(),
      form: z.string().optional(),
      here: z.boolean(),
      name: z.string(),
      platform: z.string(),
      state: z.string(),
      takesTasks: z.boolean(),
    }),
  ),
  async run() {
    return (await listComputers()).map((computer) => ({
      device: computer.device,
      ...(computer.form && { form: computer.form }),
      here: computer.here,
      name: computer.name,
      platform: PLATFORM_NAMES[computer.platform] ?? computer.platform,
      state: stateWords(computer),
      takesTasks: computer.takesTasks,
    }));
  },
  summary: COMPUTERS_COMMAND.summary,
  surfaces: {
    cli: {
      help: `Name one to \`${TASK_COMMAND.name} new --on\` by its name, or by its id when two share a name.`,
      words: ["computers", "list"],
    },
  },
  text: (computers) =>
    computers
      .map(
        (computer) =>
          `${computer.name} (${[computer.form, computer.platform].filter(Boolean).join(", ")}; id ${computer.device}): ${
            computer.here
              ? "this computer"
              : `${computer.state}, ${computer.takesTasks ? "takes tasks" : "does not take tasks"}`
          }`,
      )
      .join("\n"),
  where: {
    ...TASKS_ARE_THE_CHATS,
    available: otherComputersOn,
    privateRefusal: NO_OTHER_COMPUTERS_IN_PRIVATE,
  },
});

function stateWords({ state }: Computer): string {
  switch (state.kind) {
    case "awake":
      return "awake";
    case "asleep":
    case "closed":
      return `${state.kind} since ${state.since.toISOString()}`;
    case "unknown":
      return "state unknown";
  }
}
