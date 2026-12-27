import ms from "ms";

import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { asClause } from "../../lib/as-clause";
import { describeLeftRunning } from "../../lib/chat/left-running";
import { WINDOW_COMMAND } from "../commands/window-command";
import { TASK_COMMAND } from "../commands/task-command";
import { TOOL_NAMES } from "../../tools/name";
import { sleptLine } from "./slept-line";
import { systemNote } from "./system-note";

/**
 * The note that wakes a chat: which of its tasks finished a turn,
 * what each cost, and where to read more. Points at the log rather than
 * inlining it, so a wake costs the same context whether the child wrote one
 * line or a thousand.
 */
export function taskEventModelNote(
  data: SessionMessageDataPart.TaskEventDataPart,
) {
  const lines = data.events.map((event) => {
    // What the `task` command takes for it.
    const id = event.handle ?? event.sessionId;
    const outcome =
      event.stoppedBy === "app"
        ? `did not finish: ${asClause(event.ended ?? "The app closed before it finished")}`
        : event.stoppedBy === "person"
          ? `was ${asClause(event.ended ?? "Stopped by the user")} and did not finish`
          : event.status === "error"
            ? `stopped with an error${event.ended ? `, "${event.ended}"` : ""}`
            : event.status === "overdue"
              ? "has made no progress"
              : event.status === "unstarted"
                ? // The line opens on the computer's name, kept as written.
                  event.taken
                  ? `is on another computer: ${event.ended ?? "It took it"}`
                  : `has not started: ${event.ended ?? "The other computer has not started it"}`
                : event.needs && event.needs.length > 0
                  ? data.quiet && !data.foundAtLaunch
                    ? "is waiting on the user"
                    : "is waiting on you"
                  : event.ended
                    ? `was ${asClause(event.ended)}`
                    : "finished a turn";
    // Cache reads are named beside the total because they are most of a long
    // task's tokens and cost a fraction of the rest; the bare total reads as
    // money spent at full price, and a task stopped for its bill was measured
    // on a number that overstated it tenfold.
    const cached =
      event.cachedTokens !== undefined &&
      event.tokens !== undefined &&
      event.tokens > 0
        ? `, ${Math.round((100 * event.cachedTokens) / event.tokens)}% of them cached reads`
        : "";
    const spent = [
      event.activeMs === undefined
        ? undefined
        : `${ms(Math.max(1000, event.activeMs), { long: true })} of work`,
      event.tokens === undefined
        ? undefined
        : `${formatTokens(event.tokens)} tokens so far${cached}`,
    ].filter((part) => part !== undefined);
    const cost = spent.length > 0 ? ` (${spent.join(", ")})` : "";
    // The turn's activities in order say where a task is going; its latest
    // step alone is the fallback for a turn that set none.
    const steps =
      event.steps && event.steps.length > 0
        ? ` Its steps this turn, latest last: ${event.steps.map((step) => `"${step}"`).join(", ")}.`
        : "";
    // An ending already says why there were no last words. A finished task's
    // words come as a block under the line, indented, since they are its
    // receipt: a few sentences and a files fence rather than a phrase.
    const summary = event.summary
      ? event.status === "overdue"
        ? steps
          ? ""
          : ` Its latest step: "${event.summary}"`
        : ` ${event.status === "error" ? "It had written, before that" : "It said"}:\n${indent(event.summary, "      ")}`
      : event.ended ||
          event.status === "overdue" ||
          event.status === "unstarted"
        ? ""
        : " It said nothing.";
    // What the step running now is doing, on its own line: the measure of a
    // step that may never end on its own, which its label does not give.
    const inFlight =
      event.status === "overdue" && event.inFlight
        ? `\n  Now: ${event.inFlight}.`
        : "";
    // The app's account of calls its role ruled out, beside its own words
    // of them, which have called a refusal a fault.
    const refused =
      event.refused && event.refused.length > 0
        ? `\n  Refused because it is a task: ${event.refused.map((call) => `\`${call}\``).join(", ")}.`
        : "";
    const needs =
      event.needs && event.needs.length > 0
        ? `\n  It cannot go on without:\n${event.needs.map((need) => `      ${need}`).join("\n")}`
        : "";
    // Where a result that lives on a page is: the tab, by the id `instrument window show`
    // takes, since the task's transcript holds only its account of the page.
    const tabs =
      event.tabs && event.tabs.length > 0
        ? `\n  Its pages still open in the window: ${event.tabs.map((tab) => `${tab.url ?? "a blank page"} (tab ${tab.id}${tab.theirs ? ", the user's own" : ""})`).join(", ")}.`
        : "";
    const background =
      event.running && event.running.length > 0
        ? event.running
            .map((process) => describeLeftRunning(process))
            .join(", ")
        : undefined;
    const running =
      background === undefined
        ? ""
        : event.stoppedBy === "app"
          ? `\n  The app's closing also ended what it had running in the background: ${background}. None of it is running now.`
          : `\n  It left running in the background: ${background}. Stop what the user does not need with \`${TASK_COMMAND.name} stop ${id} <bg id>\`, or all of it with \`${TASK_COMMAND.name} stop ${id} --all\`; a server they are using stays.`;
    // The user's stop is a decision, not a turn to pick up again; a task that
    // hit its step limit, lost its model to an error or was cut off by the
    // app closing is one to resume.
    const leave =
      event.stoppedBy === "person"
        ? ` Leave it stopped unless they ask for it again.`
        : event.stoppedBy === "app" || event.resumable
          ? ` \`${TASK_COMMAND.name} send ${id}\` picks it up again.`
          : "";
    return `- ${id} ("${event.title}") ${outcome}${cost}.${sleptLine(event.slept)}${leave}${steps}${summary}${inFlight}${refused}${needs}${tabs}${running}`;
  });
  // The chat's own cards as the newest event's turn ended, said once for
  // the note; none on that event means none were open.
  const chatQuestions = data.events.at(-1)?.chatQuestions;
  const openCards =
    chatQuestions && chatQuestions.length > 0
      ? `\nStill open on your own card, unanswered: ${chatQuestions.map((question) => `"${question}"`).join(", ")}.`
      : "";

  const anyWaiting = data.events.some(
    (event) => event.needs && event.needs.length > 0,
  );

  // Written as the app launched, and read with the chat's next turn: the
  // person's Continue on it, or whatever they send next.
  if (data.foundAtLaunch) {
    const restarted = data.events.every((event) => event.restarted === true);
    return systemNote`
      ${data.events.length === 1 ? "A task you created" : "Tasks you created"} ended just before ${restarted ? "the process that runs chats started again, with the app open throughout" : "the app closed"}, so nothing told you:
      ${lines.join("\n")}
      ${restarted ? "" : "The app has been opened again since. "}All the user has seen of this is that ${data.events.length === 1 ? "the task" : "each task"} ended.${data.earlier ? ` ${data.earlier.join(", ")}, started with ${data.events.length === 1 ? "it" : "them"}, finished before this, each told in a note above that did not wake you, and this answer covers them too.` : ""} What came of it is yours to pass on in this answer, beside anything else they ask: what it means for them, with what they asked for or will open in the files fence.
    `;
  }

  // Ended on a folder card, which tells the user what the task needs.
  if (data.quiet && anyWaiting) {
    return systemNote`
      A task you created is waiting on the user:
      ${lines.join("\n")}
      This note did not wake you. The card already tells the user which folder and why, and their answer on it wakes the task, so leave it unsaid unless they ask, and don't ask for the folder yourself. Words in the chat open no folder: if they say yes here, point them to the card. If they want the work done without the folder, tell the task with \`${TASK_COMMAND.name} send <id>\`.
    `;
  }

  // One of several started together, written while the rest work on. It wakes
  // nobody, and is read by whichever turn comes next.
  const stillWorking = data.stillWorking?.join(", ");
  if (data.quiet) {
    return systemNote`
      ${data.events.length === 1 ? "A task you created has finished, while others you started with it are still working" : "Tasks you created have finished, while others you started with them are still working"}${stillWorking ? ` (${stillWorking})` : ""}:
      ${lines.join("\n")}
      This note did not wake you, and the user has not been told. Leave it unsaid unless they ask: a note wakes you when the last of them is through, and one answer then covers them all. If you stop the rest yourself, give that answer then.
    `;
  }

  // Each kind of wake closes with what to do about it, since the note is read
  // at the moment it applies and the prompt need not carry every case.
  // An overdue event is a stall: a task with no progress for minutes.
  const stalled = data.events.every((event) => event.status === "overdue");
  if (stalled) {
    return systemNote`
      ${data.events.length === 1 ? "A task you created has stalled:" : "Tasks you created have stalled:"}
      ${lines.join("\n")}
      Nobody typed anything; this note is why you are awake. Steer it with \`${TASK_COMMAND.name} send <id> --now\`, or \`${TASK_COMMAND.name} stop <id>\` and do the work yourself or start it again with a narrower brief.
    `;
  }

  // A task another computer took, and has not started or took after the
  // ask was taken back here.
  if (data.events.every((event) => event.taken)) {
    return systemNote`
      ${data.events.length === 1 ? "Another computer took a task you asked it to run:" : "Other computers took tasks you asked them to run:"}
      ${lines.join("\n")}
      Nobody typed anything; this note is why you are awake. Tell the user in a line, giving only what is above. You will be told when it finishes.
    `;
  }

  // A task asked of another computer that has not started there: asleep,
  // closed, or not answering.
  if (data.events.every((event) => event.status === "unstarted")) {
    return systemNote`
      ${data.events.length === 1 ? "A task you asked another computer to run has not started:" : "Tasks you asked other computers to run have not started:"}
      ${lines.join("\n")}
      Nobody typed anything; this note is why you are awake. Tell the user in a line, giving only the reason above, and offer to run it here instead with \`${TASK_COMMAND.name} new\` without --on when it does not need that computer and that computer did not take it. You will be told if it starts and finishes later.
    `;
  }

  // Written as the next run of the workspace's host process found the tasks
  // a crash of the one before cut off, the app open throughout; it starts
  // no turn, as the quit's does.
  if (
    data.events.every(
      (event) => event.stoppedBy === "app" && event.restarted === true,
    )
  ) {
    return systemNote`
      ${data.events.length === 1 ? "Instrument ran into a problem while a task you created was working: the process that runs chats crashed and started again, with the app open throughout." : "Instrument ran into a problem while tasks you created were working: the process that runs chats crashed and started again, with the app open throughout."}
      ${lines.join("\n")}
      Pick up what the user still wants before starting anything over.
    `;
  }

  // Written as the app quit and read with the chat's next turn after
  // relaunch, which is why it starts none.
  if (data.events.every((event) => event.stoppedBy === "app")) {
    return systemNote`
      ${data.events.length === 1 ? "The app closed while a task you created was working:" : "The app closed while tasks you created were working:"}
      ${lines.join("\n")}
      The app has been opened again since, and nothing ran while it was closed. Pick up what the user still wants before starting anything over.
    `;
  }

  // Written as the user stopped a task, and read with their next message,
  // which is why it starts none.
  const allStopped = data.events.every((event) => event.stoppedBy === "person");
  const earlier = data.earlier?.join(", ");
  if (allStopped && !earlier) {
    return systemNote`
      ${data.events.length === 1 ? "The user stopped a task you created:" : "The user stopped tasks you created:"}
      ${lines.join("\n")}
    `;
  }

  const waiting = data.events.every(
    (event) => event.needs && event.needs.length > 0,
  );
  const anyTabs = data.events.some(
    (event) => event.tabs && event.tabs.length > 0,
  );
  // Said of the others in its box: the ones already through, whose answer is
  // due now, or the ones it would be too soon to answer without.
  const together = earlier
    ? ` ${earlier}, started with ${data.events.length === 1 ? "it" : "them"}, finished before this, each told in a note above that did not wake you. All of them are through now, so give the user one answer that covers them all, leaving out what you already told them.`
    : stillWorking
      ? ` ${stillWorking}, started with ${data.events.length === 1 ? "it" : "them"}, still ${data.stillWorking?.length === 1 ? "works" : "work"}, and a note wakes you when the last is through. Deal only with what is above now, and keep the answer until then.`
      : "";
  const relay =
    (waiting && !earlier) || stillWorking
      ? ""
      : ` What ${earlier ? "they" : "it"} found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.${anyTabs ? ` A result on a page is in the tab listed; \`${WINDOW_COMMAND.name} show <id>\` it when the user has something to do there. Close the ones it opened that neither the user nor a follow-up needs: \`${WINDOW_COMMAND.name} close <id>\`.` : ""}`;
  const asks = anyWaiting
    ? ` Give one waiting on you what you can with \`${TASK_COMMAND.name} send\`, ask the user in one message for the rest, and send it their answer with \`${TASK_COMMAND.name} send <id> --answer\`, which adds what they picked or wrote on your card as they gave it; weigh what it asks of them against what they asked for, and never send it back for a check the user did not ask for. An app it needs is yours to set up and connect with \`${TOOL_NAMES.connectApp}\`; once the note says it is connected, \`${TASK_COMMAND.name} send\` the task on rather than doing its work yourself.`
    : "";
  return systemNote`
    ${
      allStopped
        ? data.events.length === 1
          ? "The user stopped a task you created:"
          : "The user stopped tasks you created:"
        : waiting
          ? data.events.length === 1
            ? "A task you created is waiting on you:"
            : "Tasks you created are waiting on you:"
          : data.events.length === 1
            ? "A task you created has finished:"
            : "Tasks you created have finished:"
    }
    ${lines.join("\n")}${openCards}
    Nobody typed anything; this note is why you are awake.${together}${relay}${asks}
  `;
}

function formatTokens(tokens: number) {
  return tokens >= 1000
    ? `${(tokens / 1000).toFixed(tokens >= 10_000 ? 0 : 1)}K`
    : String(tokens);
}

function indent(text: string, prefix: string) {
  return text
    .split("\n")
    .map((line) => (line === "" ? line : `${prefix}${line}`))
    .join("\n");
}
