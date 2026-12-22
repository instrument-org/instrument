import {
  type ShellService,
  notServedYet,
} from "@instrument-org/workspace/electron";

/** Main's side of the agent's shell processes main forks (K2-shell). */
export function shellService(): ShellService {
  return {
    start: notServedYet("shell.start"),
  };
}
