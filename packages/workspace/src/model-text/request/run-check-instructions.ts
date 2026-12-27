import { dedent } from "radashi";

/**
 * What the check of a scheduled run is asked (`scheduledRunVerdict`): the
 * run's last reply is its prompt, and its answer's last line is the verdict.
 */
export const RUN_CHECK_INSTRUCTIONS = dedent`
  An AI agent just finished a scheduled run of a chat, with nobody watching. Read its last reply and say how the run ended.

  - done: the work the run was for is finished, there was nothing to do this time, or the agent left it undone on purpose because its time had passed.
  - working: the agent says something it started is still running and will report back.
  - waiting: the agent needs the person: a question, a choice, a sign-in, or something only they can do.
  - stalled: the agent stopped partway, said it would continue, or gave up on an error, with nothing left running.

  First write one sentence on why. Then, on the last line, write only one word: done, working, waiting or stalled.
`;
