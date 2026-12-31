import { type SessionMessage } from "../schemas/session/message";
import { SessionMessageDataPart } from "../schemas/session/message-data-part";

const WITHHELD_NOTES_ENV_VAR = "INSTRUMENT_WITHHELD_NOTES";

type BashOutput = Extract<
  SessionMessage.WithParts["parts"][number],
  { state: "output-available"; type: "tool-bash" }
>["output"];

/** What a shell call's result says beside what the command printed. */
const RESULT_NOTES = [
  "appBesides",
  "appWaits",
  "browserFailures",
  "browserNews",
  "browserSkill",
  "connectionDrops",
  "diskSpace",
  "hiddenErrors",
  "jobsEnded",
  "pageAfter",
  "pageDownloads",
  "repoInstructions",
  "screenshot",
  "tabPlace",
  "unshownRefusals",
  "windowPicture",
] as const satisfies readonly (keyof BashOutput)[];

/**
 * The notes a run can be told to leave out, by the name each is stored under:
 * the ones beside a shell call's output, and the ones the app puts on a
 * message. What the person or the chat wrote is not a note, and the notes one
 * request goes out with (`requestNote`) are placed after this is read.
 */
function withholdableNotes(): string[] {
  return [
    ...RESULT_NOTES,
    ...Object.entries(SessionMessageDataPart.KINDS).flatMap(([name, kind]) =>
      kind.author === "any" && name !== "requestNote" ? [name] : [],
    ),
  ].sort();
}

/**
 * The notes this process sends no model, which `pnpm eval run --without` sets
 * to compare a note with its absence at one commit. The records keep every
 * note, and what a note says once per session still counts as said.
 */
export function withheldNotes(): string[] {
  const names = process.env[WITHHELD_NOTES_ENV_VAR];
  return names ? names.split(",") : [];
}

/** Has this process and the ones it starts leave out the notes named. */
export function withholdNotes(names: readonly string[]) {
  const known = withholdableNotes();
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length > 0) {
    throw new Error(
      `No note is named ${unknown.join(", ")}. The names are ${known.join(", ")}.`,
    );
  }
  process.env[WITHHELD_NOTES_ENV_VAR] = names.join(",");
}

/** The messages without the notes this process withholds, one for one. */
export function withoutWithheldNotes<M extends SessionMessage.WithParts>(
  messages: M[],
): M[] {
  const withheld = withheldNotes();
  if (withheld.length === 0) {
    return messages;
  }
  const fields = RESULT_NOTES.filter((name) => withheld.includes(name));
  return messages.map((message) => ({
    ...message,
    parts: message.parts.flatMap((part) => {
      if (part.type.startsWith("data-")) {
        return withheld.includes(part.type.slice("data-".length)) ? [] : [part];
      }
      if (part.type !== "tool-bash" || part.state !== "output-available") {
        return [part];
      }
      const output = { ...part.output };
      for (const field of fields) {
        delete output[field];
      }
      return [{ ...part, output }];
    }),
  }));
}
