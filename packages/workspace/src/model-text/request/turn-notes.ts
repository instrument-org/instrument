import { systemNote } from "../notes/system-note";

/**
 * What a step is sent with when the model ran out of room to write: its reply
 * stops mid-word, and the step that follows is the rest of it. The note says
 * so, because a model handed its own unfinished text with nothing else will
 * either start over or answer as though it had finished.
 */
export const LENGTH_NOTE = systemNote`
  Your last reply was cut off at the output limit, mid-word. Carry on from exactly where it stops, without repeating what is already there and without starting over. Write less at a time.
`;

/**
 * What a step is sent with when the app closed, or chats restarted, as the
 * reply before it was being written: the person has those words on screen,
 * and the step that follows is the rest of them, as with `LENGTH_NOTE`.
 */
export const CUT_OFF_NOTE = systemNote`
  Your last reply was interrupted partway through. The user can still see what you wrote. Carry on from exactly where it stops, without repeating what is already there and without starting over.
`;

/**
 * What a step is sent with when the steps before it made the same calls and
 * got the same results (`lib/repeated-steps.ts`), and how many end the turn.
 */
export function repeatedStepsNote(steps: number, most: number): string {
  return systemNote`
    Your last ${String(steps)} steps made the same tool calls and got the same results. The turn is stopped at ${String(most)} in a row.
  `;
}
