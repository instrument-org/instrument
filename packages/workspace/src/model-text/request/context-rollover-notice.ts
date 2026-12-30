import { OWN_RECORD_FOLDER } from "../commands/chats-command";
import { neutralizeTags, NOTE_TAG } from "../notes/system-note";

/**
 * What the agent is handed once its own earlier turns have stopped being sent.
 *
 * The notes are inlined rather than pointed at, which is the whole lesson of
 * the version this replaces. Told where its notes were and to go and read them,
 * an agent mid-task did not: it costs a tool call and a decision, against a
 * user message right in front of it asking for something else. What arrives in
 * the request costs neither.
 *
 * Added once per boundary, after everything stored, and recorded on the reply
 * it went out with, so every later request in the window says it again in
 * place: the notes it hands back are the ones there when the window began.
 *
 * After a summarized rollover the summary is the record, so the agent is not
 * asked for notes: it was not running out of room, and an agent asked for
 * notes on every request writes them as a visible step and then tells the
 * person about them.
 *
 * A run of the chat's schedule that starts fresh (`freshStart`) ran out of
 * nothing, so it is told why its window is new and not asked for notes. A
 * summary it carries was written for an earlier window, and what the carried
 * replies say is newer.
 *
 * `kept` is what of the agent's own turns is still in the window: `replies`,
 * what it said to the user (`carriedReply`), `lastRun`, the last run's steps a
 * fresh start has (`lastRunSteps`), and `step`, the step the cut came right
 * after (`carriedStep`), so the agent continues from what its last call
 * returned.
 */
export function contextRolloverNotice(
  notes: string | undefined,
  notesPath: string,
  mark: { freshStart?: true; summary?: string } = {},
  kept: { lastRun?: boolean; replies: boolean; step: boolean } = {
    replies: false,
    step: false,
  },
): string {
  const { freshStart = false, summary: summarized } = mark;
  // A fresh start's step is one the last run ended on, hours old by now, so it
  // is that run's work and nothing to continue from.
  const lastRun = kept.lastRun || kept.step;
  const carried =
    "The user's messages have been carried across newest first, up to a size budget: older ones may have been dropped whole, and a bracketed [context rollover omitted ...] line stands where the middle of an oversized one was cut. Treat a line like that, or an earlier instruction you cannot find, as something to look up rather than something that never existed.";
  const replies = kept.replies
    ? " Your newest final replies and `send_to_user` messages have been carried across too, each where it was in the conversation."
    : "";
  const beyond = [
    ...(kept.replies ? ["those replies"] : []),
    ...(kept.step ? ["your last step"] : []),
  ].join(" and ");
  const lastStep = kept.step
    ? " Your last step before the cut, its calls and their results, is carried across as it was: continue from those results rather than calling again."
    : "";
  const search = `as \`rg -o '.{0,200}<words>.{0,200}' ${OWN_RECORD_FOLDER}\` does`;
  const record = freshStart
    ? `Your older replies and the rest of your work are not above. All of it is in this chat's record, word for word, in ${OWN_RECORD_FOLDER}. The moment this run needs something you do not see above (a file an earlier run read is gone, or you are missing an instruction, a name, a number, what something said last time or whether you reported it), search the record, ${search}: an earlier run most likely had it. Do that before you look elsewhere on the computer, leave it blank, guess, ask the user, or say you do not have it.`
    : `Nothing said or done here is lost: this chat's record has every message, every call and what it printed, word for word, in ${OWN_RECORD_FOLDER}. When you need something that is not in front of you (an instruction, a name, a figure, what a command or a page said), search there first, ${search}, before you redo the work, guess, ask the user, or say it was not kept.`;
  const preamble = freshStart
    ? [
        "This run starts in a fresh window, because the chat had grown long and sat idle for hours. To the user it is still one chat.",
        `${carried} What they asked for or corrected along the way still holds.`,
        ...(kept.replies
          ? [
              `Your newest replies${lastRun ? ", and your work in the last run," : ""} are above too, each run's after a line saying when it started. The user has read those replies, so what one of them reported is not news in this run. Each says how things were that day. Files, pages and figures change between runs, so where one differs from what you find now, it changed since.${lastRun ? " What the last run read is from that run: read its source again before you answer." : ""}`,
            ]
          : []),
        ...(summarized === undefined
          ? []
          : [
              "The summary below covers an earlier part of the chat, as you wrote it then: anything above it is newer, and wins where the two differ.",
            ]),
      ].join("\n\n")
    : summarized === undefined
      ? `This conversation ran out of context and continued in a fresh window. ${carried}${replies} Your own earlier turns have not been carried across${beyond === "" ? " at all" : `, except ${beyond}`}: the work you did, what you read, and anything you worked out before ${kept.step ? "that step" : "the cut"} are no longer in front of you.${lastStep}`
      : `This conversation was summarized to keep it small, and continued in a fresh window. ${carried}${replies} ${kept.replies ? "The rest of your own earlier turns is" : "Your own earlier turns are"} replaced by the summary below, which you wrote at the cut: treat what it says as established rather than something to rediscover. It covers the conversation only up to the cut, though it comes last here: anything in this window from after the cut, your own turns included, is newer, and wins where the two differ.${lastStep}`;
  const summary =
    summarized === undefined
      ? []
      : ["", "<summary>", fenced(summarized), "</summary>"];

  const wasFull = !freshStart && summarized === undefined;
  const handedBack =
    notes === undefined
      ? wasFull
        ? [
            "",
            `No handoff notes were found at \`${notesPath}\`. Treat what is in this window as the remainder of the task rather than the whole of it, and write your notes there before the room runs out again.`,
          ]
        : []
      : [
          "",
          `These are the handoff notes you left at \`${notesPath}\`. They are your own account of the work above${wasFull ? ", and the only one still in front of you" : ""}, so treat what they say about the task as established rather than something to rediscover:`,
          "",
          fenced(notes),
          ...(wasFull
            ? ["", `Keep them current at \`${notesPath}\` as the task moves.`]
            : []),
        ];

  return [
    `<${NOTE_TAG}>`,
    preamble,
    "",
    record,
    ...summary,
    ...handedBack,
    "",
    CONTEXT_PRIVATE,
    `</${NOTE_TAG}>`,
  ].join("\n");
}

/**
 * Said wherever the agent is told about rollovers or its notes. The notes file
 * sits in the chat's folder beside what the agent made, so without this an
 * agent offers it to the person as one more result.
 */
const CONTEXT_PRIVATE =
  "Rollovers, summaries and handoff notes are your own bookkeeping, not part of the answer: never mention them or link the notes file in a reply. Asking the user about a detail you lost and could not find is fine.";

/** Model-written text set inside this notice, kept from closing it. */
function fenced(text: string) {
  return neutralizeTags(text, ["summary"]);
}
