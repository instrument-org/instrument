import {
  LENGTH_NOTE,
  SKILL_NOTE,
  TURN_NOTE,
} from "../model-text/request/turn-notes";
import { FOLDER_VARIABLES, SKILLS_FOLDER_NAME } from "../constants";
import { APP_COMMAND } from "../model-text/commands/app-command";
import { MEMORY_COMMAND } from "../model-text/commands/memory-command";
import { joinedMidTurn } from "./chat/mid-turn";
import { givenEndOfTurnNote } from "./end-of-turn-checks";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { sessionRole } from "./chat/children";
import { ChatReads } from "./chat-reads";
import { isTypedByUser } from "./typed-by-user";
import { isToolPart } from "./is-tool-part";

/**
 * Whether the next step opens a turn the user typed: the turn's message is
 * the user's own words, not a note the harness wrote, nor one that joined a
 * turn already under way, and no step of the turn has run yet. A failed step
 * does not count, since its retry is still the turn's first.
 */
export function opensTypedTurn(messages: SessionMessage.WithParts[]): boolean {
  const start = messages.findLastIndex((message) => message.role === "user");
  const opener = messages[start];
  if (opener === undefined || !isTypedByUser(opener) || joinedMidTurn(opener)) {
    return false;
  }
  return !messages
    .slice(start + 1)
    .some(
      (message) =>
        message.role === "assistant" &&
        message.metadata.error === undefined &&
        !message.metadata.synthetic,
    );
}

/**
 * Whether the next step carries on a reply the output limit cut off: the
 * turn's latest message is a step of the agent's that the model stopped
 * writing because it ran out of room.
 */
export function cutOffAtOutputLimit(
  messages: SessionMessage.WithParts[],
): boolean {
  const last = messages.at(-1);
  return (
    last?.role === "assistant" &&
    last.metadata.error === undefined &&
    !last.metadata.synthetic &&
    last.metadata.finishReason === "length"
  );
}

/** Tool calls in one turn after which a step carries `SKILL_NOTE`. */
const SKILL_NOTE_AFTER_CALLS = 5;

/**
 * Whether a call kept what the turn learned: it named the workspace's skills
 * folder, wrote an app's guide, or saved a memory. `SKILL_NOTE` names all
 * three, so a turn that kept it in one stops being asked.
 */
function keptWhatItLearned(input: string): boolean {
  return (
    input.includes(FOLDER_VARIABLES.workspaceSkills) ||
    input.includes(`/${SKILLS_FOLDER_NAME}/`) ||
    new RegExp(`${APP_COMMAND.name} guide [\\w-]+ *<`).test(input) ||
    new RegExp(`\\| *${APP_COMMAND.name} guide `).test(input) ||
    input.includes(`${MEMORY_COMMAND.name} save `)
  );
}

/**
 * Whether the next step carries `SKILL_NOTE`: a call failed and a later one
 * worked, or the turn has run at least `SKILL_NOTE_AFTER_CALLS` tool calls
 * without loading one of the workspace's own skills, and no call has kept
 * what the turn learned yet. Read from the turn's own steps, so a turn that
 * kept it stops carrying it. Once a turn, since every later request says a
 * step's note again (`data-requestNote`), so a note on each step would pile up.
 */
export function skillNoteDue(messages: SessionMessage.WithParts[]): boolean {
  const start = messages.findLastIndex((message) => message.role === "user");
  const turn = messages.slice(start + 1);
  if (
    turn.some((message) =>
      message.parts.some(
        (part) =>
          part.type === "data-requestNote" && part.data.kind === "skill",
      ),
    )
  ) {
    return false;
  }
  const calls = turn
    .filter(
      (message) =>
        message.role === "assistant" &&
        message.metadata.error === undefined &&
        !message.metadata.synthetic,
    )
    .flatMap((message) => message.parts.filter(isToolPart));
  if (
    calls.some((part) => keptWhatItLearned(JSON.stringify(part.input ?? {})))
  ) {
    return false;
  }
  const failed = calls.findIndex(
    (part) =>
      part.state === "output-error" ||
      (part.type === "tool-bash" &&
        part.state === "output-available" &&
        (part.output.exitCode ?? 0) !== 0),
  );
  const recovered =
    failed !== -1 &&
    calls
      .slice(failed + 1)
      .some(
        (part) =>
          part.state === "output-available" &&
          (part.type !== "tool-bash" || (part.output.exitCode ?? 0) === 0),
      );
  // A turn that worked from one of the workspace's own skills is asked
  // only when a call failed, which is when that skill may be wrong.
  const usedSavedSkill = calls.some(
    (part) =>
      part.type === "tool-load_skill" &&
      part.state === "output-available" &&
      JSON.stringify(part.output).includes(`/${SKILLS_FOLDER_NAME}/`),
  );
  return (
    recovered || (!usedSavedSkill && calls.length >= SKILL_NOTE_AFTER_CALLS)
  );
}

/**
 * The note a session's next step carries, read from its stored transcript:
 * `LENGTH_NOTE` on a step that carries on a reply the output limit cut off,
 * the end-of-turn checks' note on the step that corrects a reply failing one
 * (the note `endOfTurnNote` gave when it decided the turn goes on, never
 * judged again), `SKILL_NOTE` once the turn has done enough to have learned
 * something lasting, `TURN_NOTE` on the first step of a chat's typed turn,
 * otherwise none.
 */
export async function turnNoteFor({
  sessionId,
  chatId,
}: {
  sessionId: StoreId.Session;
  chatId: ChatId;
}): Promise<
  | undefined
  | {
      kind: "correction" | "output-limit" | "skill" | "turn";
      text: string;
    }
> {
  const messages = await ChatReads.history({ chatId, sessionId });
  if (messages.isErr()) {
    return undefined;
  }
  if (cutOffAtOutputLimit(messages.value)) {
    return { kind: "output-limit", text: LENGTH_NOTE };
  }
  const correction = givenEndOfTurnNote({
    messages: messages.value,
    sessionId,
  });
  if (correction !== undefined) {
    return { kind: "correction", text: correction };
  }
  // `history` leaves out the request notes `skillNoteDue` looks for to send
  // its note once a turn.
  const recorded = await ChatReads.developerHistory({ chatId, sessionId });
  if (recorded.isOk() && skillNoteDue(recorded.value)) {
    return { kind: "skill", text: SKILL_NOTE };
  }
  return sessionRole(chatId, sessionId) === "chat" &&
    opensTypedTurn(messages.value)
    ? { kind: "turn", text: TURN_NOTE }
    : undefined;
}
