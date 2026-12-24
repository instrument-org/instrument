import ms from "ms";
import { dedent } from "radashi";

/**
 * What the job commands are called and how they are described to the agent,
 * apart from the code that implements them.
 *
 * Split out because the renderer needs these names too: the note that tells the
 * model what is still running names the commands for managing it, and that note
 * is rendered in the chat as well. The implementations reach the process
 * registry, which reaches `node:fs`, which does not exist in a browser.
 */

/** Ceiling on one `fg`, matching the longest a single tool call may run. */
export const MAX_WAIT_MS = ms("10 minutes");

/**
 * A promoted run nobody polls or kills is stopped at this age: long enough to
 * cover a slow build or a dev server the user is still looking at, short enough
 * that a leaked process does not outlive interest in it.
 *
 * Here with the descriptions rather than with the registry that enforces it,
 * because it is a number the agent and the user are both told, and only the
 * descriptions can be read from the renderer.
 */
export const MAX_RUNNING_AGE_MS = ms("2 hours");

export const JOBS_COMMAND = {
  description: dedent`
    List the background processes this session started, from every call: check it before starting a second copy. \`-l\` adds their pids, \`-p\` prints only those, \`--json\`.
  `.trim(),
  name: "jobs",
} as const;

export const KILL_COMMAND = {
  description: dedent`
    \`kill [-SIGNAL] <bg_1|%1|pid>...\`: stop a process your commands started, children included (\`lsof -ti :3000 | xargs kill\` frees a port your server holds), escalating until it has exited; other signals (\`-HUP\`, \`-0\`) are sent as given. Processes you did not start are the person's and are refused.
  `.trim(),
  name: "kill",
} as const;

export const FG_COMMAND = {
  description: dedent`
    \`fg [<id>...] [--timeout <ms>]\`: print what a background process (by default each one running) wrote since your last read, and wait for it to exit, with its exit code (\`fg bg_1 && pnpm test\`), or 124 while it is still running, so a build is waited out in one call, not polled. \`--timeout 0\` glances without waiting. It never waits past this call's \`yieldMs\`: raise \`yieldMs\` to wait longer. Reading consumes, so \`fg bg_1 | rg error\` drops the rest; the full output stays in the process's log file.
  `.trim(),
  name: "fg",
} as const;
