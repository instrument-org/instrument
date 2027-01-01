import { type WorkspaceAppsConfig } from "../../types";
import { isFreshAsk } from "@instrument-org/shared";
import nodePath from "node:path";
import { ORPCError } from "@orpc/server";

import { type WorkspaceServices } from "../workspace-services";
import { publisher } from "../../rpc/publisher";
import {
  type AnswerRef,
  type AskRecord,
  type AskRecordAsker,
  isAdminDecisionHereOnly,
  isAdminOnlyDecision,
  type Outcome,
  type PermissionAskRecord,
  type PermissionDecision,
  type PrintAskRecord,
  type SystemWait,
  type Taken,
} from "../../schemas/ask";
import { type ChatId } from "../../schemas/chat-id";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { AbsolutePathSchema, type AbsolutePath } from "../../schemas/paths";
import { type StoreId } from "../../schemas/store-id";
import { recordAction } from "../actions/log";
import { recordAnswer } from "../actions/read";
import { appEventOf } from "../apps/changed";
import { appChanged } from "../apps/changed";
import { withSuggestion } from "../apps/suggestion";
import { isSameRow, rowAsk } from "../apps/card-row";
import { recordConnection, recordHostsAnswered } from "../apps/connection";
import { endPendingSignIn } from "../apps/pending-sign-ins";
import { signInProgress } from "../apps/sign-in-group";
import { signInsSettled } from "../../model-text/notes/sign-in-progress-model-text";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { createWriteQueue } from "../create-write-queue";
import { getCurrentDate } from "../get-current-date";
import {
  canonicalizeThroughMissing,
  composedPath,
  hostPathWithin,
} from "../host-path";
import { appBundleId, grantApp } from "../permissions/apps";
import { setDenied } from "../permissions/denials";
import {
  answerLocationInChat,
  setLocationLevel,
} from "../permissions/location";
import {
  lookAsTheApp,
  macAppStatus,
  macosRefusalStatus,
  watchMacosPrompt,
} from "../permissions/macos";
import {
  isInPasswordsPlace,
  type Level,
  placePaths,
} from "../permissions/places";
import { type AdminRun, runAsAdmin } from "../permissions/run-as-admin";
import {
  type PermissionSettings,
  updatePermissionSettings,
} from "../permissions/rules";
import { sessionOfChat } from "../record-folders";
import { report } from "../reporter";
import {
  cancelPrint,
  changedOnCard,
  jobDone,
  reachedPrintFile,
  sendPrint,
} from "../printing/print-job";
import { type PrintSettings } from "../../schemas/print-settings";
import { type AskState } from "./ask-states";
import {
  answerableElsewhere,
  appendAnswer,
  changeAsk,
  chatAskStates,
  computerName,
  dismissAsk,
  releaseQuestions,
  thisDevice,
} from "./asks";
import { askLine } from "../choose-call";
import { isWorking } from "./activity";
import { chatRecords } from "../records/chat-records";
import { listChatIds } from "./chat-records";
import { chatAskStatesOf } from "./chats";
import { grantFile, grantFolder } from "./grants";
import { askedFromElsewhere } from "./tasks-elsewhere";
import { wakeChatForApp } from "./wake";
import { enqueueWake, saveNote, type WakePart } from "./wake-queue";
import { chatTabs, type ChatTabsOptions } from "./chat-page-tabs";
import { type ModelAccess } from "../model-access/model-access";

/**
 * The driver: on the computer an ask belongs to, and only there, moves
 * each of its asks one step at a time, writing the ask after each, until
 * nothing is owed. Every step reads where the ask stands from the records
 * (`askStates`), so a launch after a crash picks up at the step it stopped
 * on, and an answer from any device, this one's own included, is taken the
 * same way:
 *
 * 1. Open with a fresh answer pending: take it (`taken`).
 * 2. Taken: carry it out. A failure writes `failed`, spends the answer and
 *    opens the ask again.
 * 3. Carried out: `closed` with the outcome, not woken yet.
 * 4. Closed, not woken: wake each asker with the outcome, then `woken`. A
 *    session already holding a note for the ask is not woken again.
 *
 * Only a fresh answer (`isFreshAsk`) is taken, so a computer coming back
 * from sleep or a quit never acts on answers given while it was away; and
 * an answer from before the app launched that is no longer fresh, found
 * part-way, finishes with a note that starts no turn.
 */

const startedAt = Date.now();

/**
 * When the app launched, which tells an answer a launch found from one the
 * person gave with the app open. A later run of the workspace's host
 * process goes on with those, since the person is still waiting on them.
 * Where no host process runs the workspace, when this process started.
 */
function launchedAt(): number {
  return chatRecords().launchedAt?.getTime() ?? startedAt;
}

/** One pass per chat at a time. */
const passes = createWriteQueue();

/**
 * The looks inside running for an allowed folder or app, by ask: macOS's
 * own prompt can stay up for minutes, so the look runs beside the passes,
 * and writes what it found through them.
 */
const looks = new Map<string, Promise<void>>();

/**
 * Moves every ask of this computer's in the chat as far as it goes now,
 * and settles once the looks inside it started have answered and their
 * outcomes are woken. Failures are reported, never thrown: each is written
 * on its ask.
 */
export async function driveAsks(
  chatId: ChatId,
  services: WorkspaceServices,
): Promise<void> {
  const started: Promise<void>[] = [];
  await pass(chatId, services, started);
  await Promise.all(started);
}

/** One pass over the chat's asks, after any other pass of the chat's. */
function pass(
  chatId: ChatId,
  services: WorkspaceServices,
  started: Promise<void>[],
): Promise<void> {
  return passes(chatId, async () => {
    // Bounded, since every step writes the ask and moves it on.
    for (let round = 0; round < 16; round++) {
      const own = (await chatAskStates(chatId)).filter(
        ({ ask }) => ask.device === thisDevice(),
      );
      let moved = false;
      for (const state of own) {
        try {
          moved = (await step(chatId, state, services, started)) || moved;
        } catch (error) {
          report(error);
        }
      }
      if (!moved) {
        return;
      }
    }
  });
}

/** Takes one step on an ask, answering whether it wrote anything. */
async function step(
  chatId: ChatId,
  state: AskState,
  services: WorkspaceServices,
  started: Promise<void>[],
): Promise<boolean> {
  const { apps } = services;

  const { ask, askers, live, pending } = state;
  const { stage } = ask;
  if (stage.is === "closed") {
    if (stage.woken) {
      return false;
    }
    const markWoken = () =>
      write(chatId, ask.id, (now) =>
        now.ask.stage.is === "closed"
          ? { ...now.ask, stage: { ...now.ask.stage, woken: true } }
          : undefined,
      );
    const { delivering } = await wake(chatId, state, services);
    if (delivering) {
      // Written woken once it has been delivered or dropped; one that
      // failed is woken by a later pass.
      delivering.then(markWoken).catch(report);
      return false;
    }
    return markWoken();
  }
  if (askers.length === 0) {
    return close(chatId, ask.id, { kind: "left" }, undefined, true);
  }
  if (!live) {
    // The person wrote past it or stopped the chat: it closes, waking nobody.
    // A question written past was answered in that message, which the call
    // records for the card to say.
    if (state.replied && ask.kind === "question") {
      await markClosedUnanswered(chatId, ask, { inReply: true });
    }
    return close(chatId, ask.id, { kind: "left" }, undefined, true);
  }
  // A held question is answered by nobody until its turn is over, whatever
  // a device that does not know it is held wrote.
  if (pending && !(ask.kind === "question" && ask.held)) {
    // Read again: an asker may have joined since this round read the ask.
    return write(chatId, ask.id, (now) => {
      if (!sameAnswer(now.pending, pending)) {
        return undefined;
      }
      const { failed: _failed, ...rest } = now.ask;
      // A card macOS keeps private has only OK, which no answer gets past:
      // it closes on it as no refusal, and nothing is carried out.
      if (
        rest.kind === "permission" &&
        rest.on === "folder" &&
        rest.stage.is === "waiting" &&
        rest.stage.on === "macos-private"
      ) {
        return {
          ...rest,
          stage: closedStage(
            permissionOutcome({
              answer: "declined",
              kind: "folder",
              macosPrivate: true,
              target: rest.target,
            }),
            pending,
          ),
        };
      }
      return { ...rest, stage: { answer: pending, is: "taken" } };
    });
  }
  if (
    stage.is === "taken" &&
    ask.kind === "question" &&
    stage.answer.kind === "question"
  ) {
    const { answer } = stage;
    try {
      await writeOntoCall(chatId, ask, answer.answer);
    } catch (error) {
      await failTaken(chatId, ask.id, answer, error);
      throw error;
    }
    return close(
      chatId,
      ask.id,
      { answer: answer.answer, kind: "question" },
      answer,
    );
  }
  if (
    stage.is === "taken" &&
    ask.kind === "sign-in" &&
    stage.answer.kind === "sign-in"
  ) {
    // Not now from another device: this computer turns down every app on
    // the card not connected or turned down already, as read now, as its
    // own Not now does, and the card settles. Turning down a row asking for
    // a Grok plan, or for an app's key to go to further addresses, leaves the
    // app connected: the addresses are kept as turned down beside its
    // connection, and the plan on the card alone (`refreshSignIn`).
    for (const app of (await signInProgress(ask.apps, {
      apps,
      models: services.models,
    })) ?? []) {
      if (app.standing !== "connected" && app.standing !== "declined") {
        if (app.hosts !== undefined) {
          await recordHostsAnswered(apps, app.slug, app.hosts, "declined");
        } else if (app.plan === undefined) {
          endPendingSignIn(app.slug);
          await recordConnection(apps, app.slug, { status: "declined" });
        }
        const { slug, ...asked } = rowAsk(app);
        await appChanged(apps, slug, { event: "declined", ...asked });
      }
    }
    return refreshSignIn(chatId, ask.id, undefined, services);
  }
  if (
    stage.is === "waiting" &&
    ask.kind === "permission" &&
    ask.on === "admin" &&
    !looks.has(ask.id)
  ) {
    // The app closed while the command waited on the system's prompt, or
    // ran: nobody can say which.
    return close(
      chatId,
      ask.id,
      permissionOutcome({
        answer: stage.allowed,
        kind: "admin",
        run: { is: "unknown" },
        target: ask.target,
      }),
      stage.answer,
    );
  }
  if (
    stage.is === "taken" &&
    ask.kind === "print" &&
    stage.answer.kind === "print"
  ) {
    const { answer } = stage;
    if (looks.has(ask.id)) {
      return false;
    }
    if (answer.decision !== "print") {
      return close(
        chatId,
        ask.id,
        printOutcome(
          ask,
          answer.decision === "declined" ? "declined" : "in-dialog",
        ),
        answer,
      );
    }
    started.push(startPrint(chatId, ask, answer, services));
    return false;
  }
  if (stage.is === "taken" && ask.kind === "permission") {
    const { answer } = stage;
    // A yes whose look is running is the look's to finish.
    if (
      answer.kind !== "permission" ||
      (answer.decision !== "declined" && looks.has(ask.id))
    ) {
      return false;
    }
    const carried = await carryOut(chatId, ask, answer, services);
    if (carried) {
      started.push(carried.look);
    }
    return true;
  }
  return false;
}

/** Writes one of this computer's asks through `changeAsk`, answering whether it wrote. */
async function write(
  chatId: ChatId,
  askId: string,
  change: Parameters<typeof changeAsk>[2],
): Promise<boolean> {
  return (await changeAsk(chatId, askId, change)) !== undefined;
}

/** Closes an ask with its outcome, to be woken with next (or `woken` already, for one nobody hears). */
function close(
  chatId: ChatId,
  askId: string,
  outcome: Outcome,
  answer: AnswerRef | undefined,
  woken = false,
): Promise<boolean> {
  return write(chatId, askId, ({ ask }) =>
    ask.stage.is === "closed"
      ? undefined
      : { ...ask, stage: closedStage(outcome, answer, woken) },
  );
}

/**
 * An ask's closed stage, by this computer's clock. One that closes on a
 * stale answer from before the app launched, which an earlier launch
 * took and never carried out, is told with a note that starts no turn.
 */
function closedStage(
  outcome: Outcome,
  answer: AnswerRef | undefined,
  woken = false,
) {
  return {
    ...(answer && { answer: { at: answer.at, device: answer.device } }),
    closedAt: getCurrentDate(),
    is: "closed" as const,
    outcome,
    ...(answer &&
      answer.at.getTime() < launchedAt() &&
      !isFreshAsk(answer.at) && { quiet: true as const }),
    woken,
  };
}

/** Whether two answers are the same one: the same device, at the same moment by its clock. */
function sameAnswer(a: AnswerRef | undefined, b: AnswerRef): boolean {
  return (
    a !== undefined &&
    a.device === b.device &&
    a.at.getTime() === b.at.getTime()
  );
}

/** Carries out a permission's taken answer. */
async function carryOut(
  chatId: ChatId,
  ask: PermissionAskRecord,
  answer: AnswerRef & { decision: PermissionDecision },
  services: WorkspaceServices,
): Promise<{ look: Promise<void> } | undefined> {
  const pageStands = () =>
    pageNow(
      { browser: services.browser, chatId, tabHost: services.tabHost },
      ask,
    );
  const data = {
    kind: ask.on,
    ...(ask.page && { page: ask.page }),
    target: ask.target,
  };
  if (
    answer.decision === "ran-by-hand" ||
    answer.decision === "without-admin"
  ) {
    // A command's answers that run nothing here: the person ran it, or wants
    // a way that needs no administrator, which the note says.
    await close(
      chatId,
      ask.id,
      permissionOutcome({ ...data, answer: answer.decision }),
      answer,
    );
    return undefined;
  }
  if (answer.decision === "declined") {
    // Kept before the close, so an asker that asks again meets it; one
    // that cannot be kept is reported, and the askers still hear the no.
    if (ask.on === "location") {
      await answerLocationInChat(chatId, "declined").catch(report);
      if ("never" in answer && answer.never === true) {
        await setLocationLevel("never").catch(report);
      }
    }
    if (ask.on === "app" || ask.on === "folder") {
      const denied = await setDenied(chatId, ask.on, ask.target, true).then(
        () => true,
        (error: unknown) => {
          report(error);
          return false;
        },
      );
      if (denied) {
        await recordAnswer(chatId, {
          did: "refused",
          ...(ask.on === "folder" ? { path: ask.target } : { app: ask.target }),
        });
      }
      if ("never" in answer && answer.never === true) {
        await setEveryChatLevel(ask, "never").catch(report);
      }
    }
    await close(
      chatId,
      ask.id,
      permissionOutcome({
        ...data,
        ...(ask.on === "page" && (await pageStands())),
        answer: "declined",
      }),
      answer,
    );
    return undefined;
  }
  if (ask.on === "location") {
    // Kept before the close, so the command the note says to run again
    // finds the yes. Nothing to look inside: the place was looked up
    // already, and the command reads it again.
    try {
      const covers = { exact: ask.exact === true };
      await answerLocationInChat(chatId, "allowed", covers);
      if (answer.decision === "always") {
        await setLocationLevel("allow", covers);
      }
    } catch (error) {
      await failTaken(chatId, ask.id, answer, error);
      throw error;
    }
    await close(
      chatId,
      ask.id,
      permissionOutcome({
        ...data,
        answer: answer.decision === "always" ? "always" : "allowed",
      }),
      answer,
    );
    return undefined;
  }
  if (ask.on === "page") {
    // Done: the page goes back to the agent as it stands now, which is what
    // the note that wakes it says.
    await close(
      chatId,
      ask.id,
      permissionOutcome({
        ...data,
        ...(await pageStands()),
        answer: "allowed",
      }),
      answer,
    );
    return undefined;
  }
  if (ask.on === "admin") {
    return { look: startAdminRun(chatId, ask, answer, services) };
  }
  const home = "home" in answer && answer.home === true;
  // Another device can answer always, not knowing this computer's sign-in
  // folders, and its yes is taken for this chat.
  const decision = isSignInFolder(ask) ? "allowed" : answer.decision;
  try {
    await grant(chatId, ask, decision, home);
  } catch (error) {
    await failTaken(chatId, ask.id, answer, error);
    throw error;
  }
  // Wrapped, so awaiting the carrying out does not wait for the look.
  return {
    look: startLook(chatId, ask, decision, services, home),
  };
}

/** Whether an ask of this computer's is for a folder or file of sign-ins, which no answer opens to every chat. */
function isSignInFolder({ on, target }: PermissionAskRecord): boolean {
  return on === "folder" && isInPasswordsPlace(target);
}

/**
 * Gives up on an answer an ask took and could not carry out: the ask is
 * open again, says why on `failed`, and the answer is spent, so the next
 * one given is taken rather than this one again.
 */
async function failTaken(
  chatId: ChatId,
  askId: string,
  answer: AnswerRef,
  error: unknown,
): Promise<void> {
  await changeAsk(chatId, askId, ({ ask: now }) =>
    now.stage.is === "taken"
      ? {
          ...now,
          failed: {
            ...now.stage.answer,
            message: error instanceof Error ? error.message : String(error),
          },
          spent: [
            ...(now.spent ?? []),
            { at: answer.at, device: answer.device },
          ],
          stage: { is: "open" },
        }
      : undefined,
  );
}

/** Writes a question's answer onto the `choose` call that asked it, for the card to draw. */
async function writeOntoCall(
  chatId: ChatId,
  ask: Extract<AskRecord, { kind: "question" }>,
  answer: SessionMessageDataPart.QuestionCardAnswer,
): Promise<void> {
  const [asker] = ask.askers;
  if (asker === undefined) {
    return;
  }
  const written = await ChatWrites.updatePart(
    {
      chatId,
      messageId: ask.messageId,
      partId: ask.partId,
      sessionId: asker.sessionId,
    },
    (part) =>
      part.type === "tool-choose" &&
      part.state === "output-available" &&
      "asked" in part.output
        ? { ...part, output: { ...part.output, answer } }
        : part,
  );
  if (written.isErr()) {
    throw written.error;
  }
}

/**
 * Writes onto a question's call how its card closed with no answer on it: the
 * person's message in the chat answered it, or the agent took it down.
 */
async function markClosedUnanswered(
  chatId: ChatId,
  ask: Extract<AskRecord, { kind: "question" }>,
  how: { inReply: true } | { withdrawn: true },
): Promise<void> {
  const [asker] = ask.askers;
  if (asker === undefined) {
    return;
  }
  const written = await ChatWrites.updatePart(
    {
      chatId,
      messageId: ask.messageId,
      partId: ask.partId,
      sessionId: asker.sessionId,
    },
    (part) =>
      part.type === "tool-choose" &&
      part.state === "output-available" &&
      "asked" in part.output &&
      part.output.answer === undefined
        ? { ...part, output: { ...part.output, ...how } }
        : part,
  );
  if (written.isErr()) {
    throw written.error;
  }
}

function permissionOutcome(
  data: Extract<Outcome, { kind: "permission" }>["data"],
): Outcome {
  return { data, kind: "permission" };
}

/**
 * Looks inside an allowed folder or app as the app, beside the passes, and
 * writes what it found: closed with the yes once the system lets the app
 * in, or waiting on the system. Whoever asks while it runs waits for the
 * same look.
 */
function startLook(
  chatId: ChatId,
  ask: PermissionAskRecord,
  decision: "allowed" | "always",
  services: WorkspaceServices,
  /** The yes was to the whole home folder, given on a card for one file in it. */
  home = false,
): Promise<void> {
  const running = looks.get(ask.id);
  if (running) {
    return running;
  }
  const from: SystemWait | undefined =
    ask.stage.is === "waiting" ? ask.stage.on : undefined;
  const answer =
    ask.stage.is === "taken" || ask.stage.is === "waiting"
      ? ask.stage.answer
      : undefined;
  // Raised for macOS's refusal alone, with no yes of the person's for `grant`
  // to act on, so it gave the chat no folder.
  const isMacosAlone =
    answer === undefined &&
    (from === "macos-asking" || from === "macos-refused");
  // The folder `grant` gave the chat: the one asked for, or for a file in
  // the home folder, the home folder when the yes was to it whole.
  const grantedFolder =
    ask.on !== "folder" || isMacosAlone
      ? undefined
      : !ask.file
        ? ask.target
        : home
          ? nodePath.dirname(ask.target)
          : undefined;
  // A yes still under way: a no given meanwhile closed it, or took its place.
  const stillYes = (now: AskState) =>
    now.ask.stage.is === "waiting" ||
    (now.ask.stage.is === "taken" &&
      now.ask.stage.answer.kind === "permission" &&
      now.ask.stage.answer.decision !== "declined");
  const waitOn = (on: SystemWait) =>
    changeAsk(chatId, ask.id, (now) =>
      stillYes(now) &&
      !(now.ask.stage.is === "waiting" && now.ask.stage.on === on)
        ? {
            ...now.ask,
            stage: {
              allowed: decision,
              ...(answer && {
                answer: { at: answer.at, device: answer.device },
              }),
              is: "waiting",
              on,
            },
          }
        : undefined,
    );
  const look = (async () => {
    const kept = await macosKeepsOut(ask, async () => {
      await waitOn("macos-asking");
    });
    if (kept !== undefined) {
      await waitOn(kept);
      return;
    }
    await changeAsk(chatId, ask.id, (now) =>
      stillYes(now)
        ? {
            ...now.ask,
            stage: closedStage(
              permissionOutcome({
                answer: decision,
                ...(ask.file && { file: true }),
                ...(grantedFolder && {
                  folders: [{ device: ask.device, path: grantedFolder }],
                }),
                ...(home && { home: true }),
                kind: ask.on,
                target: ask.target,
                ...(from === "windows-blocked" && {
                  through: "windows-protection" as const,
                }),
                // One of the Mac's own apps is connected for every chat, so
                // an ask about one only ever stood for macOS's prompt.
                ...((ask.on === "app" || isMacosAlone) &&
                  (from === "macos-asking" || from === "macos-refused") && {
                    through: "macos" as const,
                  }),
              }),
              answer,
            ),
          }
        : undefined,
    );
  })().finally(() => {
    looks.delete(ask.id);
  });
  looks.set(ask.id, look);
  // The look's outcome is woken by the pass after it.
  return look.then(() => driveAsks(chatId, services));
}

/**
 * Runs an allowed command as an administrator, beside the passes, since the
 * system's prompt can stay up for minutes: the ask waits on the prompt
 * (`admin-prompt`) while it runs, then closes with how the run went, which
 * the pass after it wakes the askers with. Canceling the prompt is a no.
 */
function startAdminRun(
  chatId: ChatId,
  ask: PermissionAskRecord,
  answer: AnswerRef,
  services: WorkspaceServices,
): Promise<void> {
  const running = looks.get(ask.id);
  if (running) {
    return running;
  }
  const given = { at: answer.at, device: answer.device };
  const run = (async () => {
    const waiting = await changeAsk(chatId, ask.id, (now) =>
      now.ask.stage.is === "taken"
        ? {
            ...now.ask,
            stage: {
              allowed: "allowed",
              answer: given,
              is: "waiting",
              on: "admin-prompt",
            },
          }
        : undefined,
    );
    if (waiting === undefined) {
      return;
    }
    const ran = await runAsAdmin(ask.target);
    await changeAsk(chatId, ask.id, (now) =>
      now.ask.stage.is === "waiting"
        ? {
            ...now.ask,
            stage: closedStage(adminOutcome(ask.target, ran), given),
          }
        : undefined,
    );
  })().finally(() => {
    looks.delete(ask.id);
  });
  looks.set(ask.id, run);
  return run.then(() => driveAsks(chatId, services));
}

/** What a print card closes with. */
function printOutcome(
  ask: PrintAskRecord,
  result: SessionMessageDataPart.PrintAnswerDataPart["result"],
  extra: Partial<SessionMessageDataPart.PrintAnswerDataPart> = {},
): Outcome {
  return {
    data: { ask: ask.id, file: ask.file, result, ...extra },
    kind: "print",
  };
}

/**
 * Sends a print card's job, unless an earlier run of the app already did,
 * and follows it until the printer is done with it, then closes the card
 * with what printed. A job that could not be sent opens the card again,
 * saying why.
 */
function startPrint(
  chatId: ChatId,
  ask: PrintAskRecord,
  answer: Extract<Taken, { kind: "print" }>,
  services: WorkspaceServices,
): Promise<void> {
  const running = looks.get(ask.id);
  if (running) {
    return running;
  }
  const given = { at: answer.at, device: answer.device };
  const run = (async () => {
    let job = ask.job;
    if (job === undefined && sameAnswer(ask.sending, answer)) {
      // An earlier run of the app took this Print and quit before it wrote
      // the job down: it may have printed, so it is never sent again.
      await changeAsk(chatId, ask.id, (now) =>
        now.ask.stage.is === "taken"
          ? {
              ...now.ask,
              stage: closedStage(printOutcome(ask, "interrupted"), given),
            }
          : undefined,
      );
      return;
    }
    if (job === undefined) {
      const settings = answer.settings ?? ask.settings;
      await changeAsk(chatId, ask.id, (now) =>
        now.ask.stage.is === "taken" && now.ask.kind === "print"
          ? { ...now.ask, sending: given }
          : undefined,
      );
      let sent: Awaited<ReturnType<typeof sendPrint>>;
      try {
        sent = await sendPrint(
          chatId,
          ask.id,
          await reachedPrintFile(chatId, ask),
          settings,
          services.printing,
        );
      } catch (error) {
        await failTaken(chatId, ask.id, answer, error);
        return;
      }
      job = {
        changed: changedOnCard(ask.settings, settings, sent.printerLabel),
        id: sent.id,
        line: sent.line,
        settings,
      };
      const sentJob = job;
      await changeAsk(chatId, ask.id, (now) =>
        now.ask.stage.is === "taken" && now.ask.kind === "print"
          ? { ...now.ask, job: sentJob }
          : undefined,
      );
    }
    const ended = await jobDone(ask.id, job.id, job.settings.printer);
    const { changed, id, line } = job;
    await changeAsk(chatId, ask.id, (now) =>
      now.ask.stage.is === "taken"
        ? {
            ...now.ask,
            stage: closedStage(
              printOutcome(ask, ended.result, {
                ...(changed.length > 0 && { changed }),
                ...(ended.message !== undefined && { message: ended.message }),
                job: id,
                settings: line,
              }),
              given,
            ),
          }
        : undefined,
    );
  })().finally(() => {
    looks.delete(ask.id);
  });
  looks.set(ask.id, run);
  return run.then(() => driveAsks(chatId, services));
}

/** What a run as administrator closes its ask with: a canceled prompt is a no. */
function adminOutcome(command: string, run: AdminRun): Outcome {
  return permissionOutcome({
    answer: run.is === "canceled" ? "declined" : "allowed",
    kind: "admin",
    run,
    target: command,
  });
}

/** How long the wake for a set of questions waits for another call under its key. */
const QUESTION_SET_WAKE_DEBOUNCE_MS = 300;

/** Each set's wake from when it is asked for until it is delivered or dropped, by chat and set. */
const setWakes = new Map<string, Promise<void>>();

/**
 * Wakes each asker of a closed ask with its outcome: every one still on
 * it, but for a yes, one whose own command waits on what it asked for and
 * carries on by itself. A session already holding a note for this ask is
 * not woken again. An answer from before this process started that is no
 * longer fresh leaves its note without starting a turn, read with the
 * person's next message.
 *
 * A question of a set wakes once for the set: each of its questions but
 * the last to be told leaves its note without starting a turn, and the
 * last wakes the session once it is at rest, which the returned promise
 * settles on. The ask is written woken only after that. The page cards one
 * step put up wake their session once too, on the last of them closed.
 */
async function wake(
  chatId: ChatId,
  { ask, askers }: AskState,
  services: WorkspaceServices,
): Promise<{ delivering?: Promise<void> }> {
  const { stage } = ask;
  if (stage.is !== "closed" || stage.outcome.kind === "left") {
    return {};
  }
  const yes =
    stage.outcome.kind === "permission" &&
    (stage.outcome.data.answer === "allowed" ||
      stage.outcome.data.answer === "always") &&
    ask.kind === "permission" &&
    (ask.on === "app" || ask.on === "folder");
  // Loud only for an ask that closed since the app launched: one owed since
  // before (the app quit between closing and waking) is read with the
  // person's next message.
  const quiet =
    stage.quiet === true ||
    stage.closedAt === undefined ||
    stage.closedAt.getTime() < launchedAt();
  const ofSet =
    ask.kind === "question" && ask.set !== undefined && !quiet
      ? { last: await lastOfSet(chatId, ask), set: ask.set }
      : undefined;
  const setKey = ofSet && JSON.stringify([chatId, ofSet.set]);
  // Until its note is written, a pass finds none and would wake again.
  const onItsWay = setKey === undefined ? undefined : setWakes.get(setKey);
  if (ofSet?.last && onItsWay) {
    return { delivering: onItsWay };
  }
  let delivering: Promise<void> | undefined;
  for (const asker of askers) {
    if (
      (yes && asker.waits === true) ||
      (await holdsNote(chatId, asker.sessionId, ask.id))
    ) {
      continue;
    }
    if (stage.outcome.kind === "sign-in") {
      const { events, notOnCard, signIns } = stage.outcome;
      await wakeChatForApp(events, services, chatId, {
        ask: ask.id,
        ...(notOnCard && { notOnCard }),
        // A task another computer asked for starts no turn in the chat
        // here: the chat runs on that computer.
        quiet:
          quiet ||
          (await askedFromElsewhere(chatId, asker.sessionId)) !== undefined,
        ...(signIns && { signIns }),
      });
      continue;
    }
    const part = wakePartOf(
      stage.outcome,
      ask,
      ask.kind === "question"
        ? await openSignInsOf(chatId, {
            apps: services.apps,
            models: services.models,
          })
        : undefined,
    );
    if (part === undefined) {
      continue;
    }
    if (
      quiet ||
      ofSet?.last === false ||
      (await waitsOnOtherPages(chatId, ask, asker))
    ) {
      await saveNote(chatId, asker.sessionId, part);
    } else if (ofSet) {
      delivering = enqueueWake({
        chatId,
        debounceMs: QUESTION_SET_WAKE_DEBOUNCE_MS,
        key: `questions:${ofSet.set}`,
        // The set's wake is already on its way: it stays as it is.
        merge: () => undefined,
        part,
        restingOnly: true,
        sessionId: asker.sessionId,
        services,
      });
      if (setKey !== undefined) {
        const key = setKey;
        setWakes.set(key, delivering);
        void delivering
          .catch(() => {})
          .finally(() => {
            setWakes.delete(key);
          });
      }
    } else {
      await enqueueWake({
        chatId,
        part,
        sessionId: asker.sessionId,
        services,
      });
    }
  }
  return delivering ? { delivering } : {};
}

/**
 * Whether a closed question is the last of its set to be told: every other
 * question asked with it is closed, and none that closed and was not told
 * yet was asked after it, so the set wakes its session once.
 */
async function lastOfSet(
  chatId: ChatId,
  ask: Extract<AskRecord, { kind: "question" }>,
): Promise<boolean> {
  const after = (other: AskRecord) =>
    other.askedAt.getTime() === ask.askedAt.getTime()
      ? other.id > ask.id
      : other.askedAt.getTime() > ask.askedAt.getTime();
  return (await chatAskStates(chatId)).every(
    ({ ask: other }) =>
      other.id === ask.id ||
      other.kind !== "question" ||
      other.set !== ask.set ||
      other.device !== ask.device ||
      (other.stage.is === "closed" && (other.stage.woken || !after(other))),
  );
}

/**
 * Whether the person still has another page to finish of those the asker's
 * step handed them with this one: its card is up, or closed and about to wake
 * the session after this one. Five sites to sign in to, a card each, wake the
 * chat once.
 */
async function waitsOnOtherPages(
  chatId: ChatId,
  ask: AskRecord,
  { partId, sessionId }: AskRecordAsker,
): Promise<boolean> {
  const isPage = (each: AskRecord) =>
    each.kind === "permission" && each.on === "page";
  if (!isPage(ask) || partId === undefined) {
    return false;
  }
  const states = await chatAskStates(chatId);
  const position = states.findIndex((state) => state.ask.id === ask.id);
  const otherParts = states.flatMap(({ ask: other, askers, live }, index) => {
    const isWaiting =
      other.stage.is === "closed"
        ? !other.stage.woken &&
          other.stage.outcome.kind !== "left" &&
          index > position
        : live;
    const asked = askers.find((each) => each.sessionId === sessionId)?.partId;
    return other.id !== ask.id &&
      other.device === ask.device &&
      isPage(other) &&
      isWaiting &&
      asked !== undefined
      ? [asked]
      : [];
  });
  if (otherParts.length === 0 || otherParts.includes(partId)) {
    return otherParts.length > 0;
  }
  // Calls made side by side in one step are parts of one message.
  const history = await ChatReads.history({ chatId, sessionId });
  return (
    history.isOk() &&
    history.value.messages.some(
      ({ parts }) =>
        parts.some((part) => part.metadata.id === partId) &&
        parts.some((part) => otherParts.includes(part.metadata.id)),
    )
  );
}

/**
 * The note an outcome wakes its askers with, naming the ask. A question's
 * carries the chat's sign-ins still waiting, so the agent knows where they
 * are without saying so.
 */
function wakePartOf(
  outcome: Outcome,
  ask: AskRecord,
  signIns: SessionMessageDataPart.SignInProgress | undefined,
): WakePart | undefined {
  switch (outcome.kind) {
    case "permission":
      return {
        data: { ...outcome.data, ask: ask.id },
        type: "data-permissionAnswer",
      };
    case "print":
      return { data: outcome.data, type: "data-printAnswer" };
    case "question":
      return ask.kind === "question"
        ? {
            data: {
              answer: outcome.answer,
              ask: ask.id,
              partId: ask.partId,
              questions: ask.questions,
              ...(signIns && { signIns }),
            },
            type: "data-questionAnswer",
          }
        : undefined;
    case "left":
    case "sign-in":
      return undefined;
  }
}

/**
 * The chat's sign-ins still waiting on the person, each card whole as this
 * computer's connections stand, for a note that wakes the chat about
 * something else; undefined when none waits.
 */
export async function openSignInsOf(
  chatId: ChatId,
  {
    apps,
    models,
  }: {
    apps: Pick<WorkspaceAppsConfig, "connections" | "getCredentials">;
    models: Pick<ModelAccess, "getAIProviderConfigs">;
  },
): Promise<SessionMessageDataPart.SignInProgress | undefined> {
  const open: SessionMessageDataPart.SignInProgress = [];
  for (const { ask, live } of await chatAskStates(chatId)) {
    if (!live || ask.kind !== "sign-in") {
      continue;
    }
    const progress =
      ask.device === thisDevice()
        ? await signInProgress(ask.apps, { apps, models })
        : ask.apps;
    if (progress !== undefined && !signInsSettled(progress)) {
      open.push(...progress);
    }
  }
  return open.length === 0 ? undefined : open;
}

/**
 * Brings one of this computer's sign-ins up to date with its apps'
 * connections, after `event` (something the person did to one of them) or
 * a Not now: its rows are written as they stand, so every device draws
 * them; a sign-in that did not connect wakes the chat at once with the
 * card as it stands, and the ask stays up to try again; and once no app on
 * it waits, it closes with what happened to each, which wakes the chat
 * once. A card of one app its call asked for alone is told as that app's
 * event alone. The launch's pass (`isLaunchPass`), which comes with no event,
 * closes one quietly unless an app on it was connected since the launch: read
 * after the rows, since the person may connect one as the pass goes.
 */
export async function refreshSignIn(
  chatId: ChatId,
  askId: string,
  event: AppEventLine | undefined,
  services: WorkspaceServices,
  { isLaunchPass = false }: { isLaunchPass?: boolean } = {},
): Promise<boolean> {
  const { apps, preferences } = services;

  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId && ask.device === thisDevice(),
  );
  if (state?.ask.kind !== "sign-in") {
    return false;
  }
  const { ask } = state;
  const taken = ask.stage.is === "taken" ? ask.stage.answer : undefined;
  // The decline of a row asking for a Grok plan, or for a key to go to
  // further addresses, is read from the card, since the app itself stays
  // connected: Not now from any device (the ask taken) turns it down, and
  // so does the event of the same row turned down.
  const asked = ask.apps.map((app) =>
    (app.plan !== undefined || app.hosts !== undefined) &&
    (taken !== undefined ||
      (event?.event === "declined" && isSameRow(event, app)))
      ? { ...app, standing: "declined" as const }
      : app,
  );
  const progress = await signInProgress(asked, {
    apps,
    models: services.models,
  });
  // Every app on it is gone since it asked: nothing left to answer.
  if (progress === undefined) {
    return close(
      chatId,
      ask.id,
      event ? { events: [event], kind: "sign-in" } : { kind: "left" },
      taken,
      event === undefined,
    );
  }
  const card = ask.apps.length > 1 || ask.notOnCard !== undefined;
  // News of the app that no row here asked about (its key saved again, with
  // a card up for a further address) moves the rows and is not their answer.
  const answer =
    event && progress.some((app) => isSameRow(app, event)) ? event : undefined;
  if (answer?.event === "failed" || !signInsSettled(progress)) {
    // Rows that did not change write nothing, so nothing goes round again.
    const wrote = await write(chatId, ask.id, ({ ask: now }) =>
      now.kind === "sign-in" &&
      now.stage.is !== "closed" &&
      JSON.stringify(now.apps) !== JSON.stringify(progress)
        ? { ...now, apps: progress }
        : undefined,
    );
    if (answer?.event === "failed") {
      await wakeChatForApp(
        [answer],
        services,
        chatId,
        card ? { signIns: progress } : {},
      );
    }
    return wrote;
  }
  const quiet = isLaunchPass && !(await connectedSinceLaunch(apps, progress));
  const others = progress.filter(
    (app) => answer === undefined || !isSameRow(app, answer),
  );
  const events = await Promise.all(
    [
      ...(answer ? [answer] : []),
      ...others.map((app) => {
        const { slug, ...told } = rowAsk(app);
        return app.standing === "connected"
          ? connectedEvent(apps, slug, ask.askedAt, told)
          : appEventOf(apps, slug, { event: "declined", ...told });
      }),
    ].map(async (told) => withSuggestion(preferences, await told)),
  );
  return write(chatId, ask.id, ({ ask: now }) =>
    now.kind === "sign-in" && now.stage.is !== "closed"
      ? {
          ...now,
          apps: progress,
          stage: {
            ...closedStage(
              {
                events,
                kind: "sign-in",
                ...(card && ask.notOnCard && { notOnCard: ask.notOnCard }),
                ...(card && { signIns: progress }),
              },
              taken,
            ),
            ...(quiet && { quiet: true as const }),
          },
        }
      : undefined,
  );
}

type AppEventLine = SessionMessageDataPart.AppEventDataPart["events"][number];

/**
 * An app's connection told as the event that made it, as `announceConnected`
 * tells it; for a row asking for the Grok plan, the plan signing in, and for
 * one asking for its key to go to further addresses, that it may. The
 * other sites its sign-in left cookies on go with it only when that sign-in
 * came after the card asked (`since`), as an app signed in earlier on a card
 * of several apps did, whose own event woke nothing; an earlier sign-in's
 * were told with that one.
 */
async function connectedEvent(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
  since: Date,
  asked: Omit<ReturnType<typeof rowAsk>, "slug">,
): Promise<AppEventLine> {
  if (asked.plan !== undefined || asked.hosts !== undefined) {
    return appEventOf(apps, slug, { event: "connected", ...asked });
  }
  const connection = await apps.connections.get(slug);
  const { signInCookieSites, ...told } = await appEventOf(apps, slug, {
    ...(connection?.toolCount === undefined
      ? {}
      : { detail: `${connection.toolCount} tools` }),
    event: "connected",
  });
  return signInCookieSites !== undefined &&
    connection !== undefined &&
    connection.updatedAt >= since.getTime()
    ? { ...told, signInCookieSites }
    : told;
}

/**
 * Not now to a sign-in, given on this device: appended like any device's,
 * and taken at once on the computer that asked. Signing in itself happens
 * there alone.
 */
export async function declineSignInAsk(
  chatId: ChatId,
  askId: string,
  services: WorkspaceServices,
): Promise<void> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (!state || state.ask.kind !== "sign-in" || !answerableElsewhere(state)) {
    throw new ORPCError("NOT_FOUND", {
      message: "That request was already answered.",
    });
  }
  await appendAnswer(chatId, askId, { decision: "declined", kind: "sign-in" });
  if (state.ask.device === thisDevice()) {
    await driveAsks(chatId, services);
  }
}

/**
 * Takes one of the chat's questions down unanswered, as its agent asks once
 * what happened since has settled it, waking nobody, and answers the
 * question. One with an answer given, or that no longer waits on the person,
 * is refused. Only the question's own computer writes its call, so another's
 * closes there saying no more than that it had no answer.
 */
export async function withdrawQuestion(
  chatId: ChatId,
  askId: string,
): Promise<string> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask }) => ask.kind === "question" && ask.id === askId,
  );
  if (state?.ask.kind !== "question") {
    throw new Error(`No question of yours has the id ${askId}.`);
  }
  const { ask, live, pending } = state;
  if (pending !== undefined || ask.stage.is === "taken") {
    throw new Error(
      "The user already answered that question. Their answer reaches you as a message of its own.",
    );
  }
  if (!live) {
    throw new Error("That question is no longer up.");
  }
  await dismissAsk(chatId, askId);
  if (ask.device === thisDevice()) {
    await markClosedUnanswered(chatId, ask, { withdrawn: true });
  }
  return askLine(ask.questions.map((question) => ({ question })));
}

/**
 * The person's answers to a question, given on this device: appended like
 * any device's, and on the computer that asked, taken at once, written onto
 * the call, and the chat woken with them. Elsewhere they wait for that
 * computer, and the card shows them answered meanwhile. Refused once the
 * question has an answer, from any device.
 */
export async function answerQuestionAsk(
  chatId: ChatId,
  askId: string,
  answer: SessionMessageDataPart.QuestionCardAnswer,
  services: WorkspaceServices,
): Promise<void> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (!state || state.ask.kind !== "question" || !answerableElsewhere(state)) {
    throw new ORPCError("NOT_FOUND", {
      message: "That question was already answered.",
    });
  }
  const { questions } = state.ask;
  if (answer.replies.length !== questions.length) {
    throw new ORPCError("BAD_REQUEST", {
      message: `The card asks ${questions.length} questions, and the answer has ${answer.replies.length} replies.`,
    });
  }
  await appendAnswer(chatId, askId, { answer, kind: "question" });
  if (state.ask.device === thisDevice()) {
    await driveAsks(chatId, services);
  }
}

/**
 * The person's answer to a print card, given on the computer that asked,
 * the only one that prints: Print with the settings the card shows, Don’t
 * print, or printed from the system Print dialog. Settles once the answer
 * is recorded; the job is sent and followed after it, which the card shows.
 */
export async function answerPrintAsk(
  chatId: ChatId,
  askId: string,
  given: {
    decision: "declined" | "in-dialog" | "print";
    settings?: PrintSettings;
  },
  services: WorkspaceServices,
): Promise<void> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (
    !state ||
    state.ask.kind !== "print" ||
    state.ask.stage.is !== "open" ||
    state.pending !== undefined
  ) {
    throw new ORPCError("NOT_FOUND", {
      message: "That print card was already answered.",
    });
  }
  if (state.ask.device !== thisDevice()) {
    throw new ORPCError("BAD_REQUEST", {
      message: `Only ${await computerName(state.ask.device)} can print this.`,
    });
  }
  await appendAnswer(chatId, askId, { kind: "print", ...given });
  driveAsks(chatId, services).catch(report);
}

/**
 * Answers this computer's open cards for a file the person printed from its
 * own tab, in every chat, as printed from the system Print dialog: the card
 * would otherwise go on asking to print what is already on paper.
 */
export async function answerPrintedFile(
  file: AbsolutePath,
  services: WorkspaceServices,
): Promise<void> {
  // As a card's file is kept: with every link on its way followed.
  const printed = canonicalizeThroughMissing(file) ?? file;
  for (const chatId of listChatIds()) {
    try {
      for (const { ask, live, pending } of await chatAskStatesOf(
        services.workspace,
        chatId,
      )) {
        if (
          live &&
          pending === undefined &&
          ask.kind === "print" &&
          ask.stage.is === "open" &&
          ask.device === thisDevice() &&
          hostPathWithin(ask.file, printed) === "/"
        ) {
          await answerPrintAsk(
            chatId,
            ask.id,
            { decision: "in-dialog" },
            services,
          );
        }
      }
    } catch (error) {
      report(error);
    }
  }
}

/** Cancels the job a print card is printing; the card closes once the printer lets it go. */
export async function cancelPrintAsk(
  chatId: ChatId,
  askId: string,
): Promise<void> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (state?.ask.kind !== "print" || state.ask.device !== thisDevice()) {
    throw new ORPCError("NOT_FOUND", {
      message: "That print card isn’t printing.",
    });
  }
  if (state.ask.job === undefined) {
    throw new ORPCError("BAD_REQUEST", {
      message: "The job is still on its way to the printer.",
    });
  }
  await cancelPrint(askId, state.ask.job.id);
}

/** Whether a session already holds the note for an ask. */
async function holdsNote(
  chatId: ChatId,
  sessionId: StoreId.Session,
  askId: string,
): Promise<boolean> {
  const history = await ChatReads.history({ chatId, sessionId });
  return (
    history.isOk() &&
    history.value.messages.some(
      (message) =>
        message.role === "user" &&
        message.parts.some(
          (part) =>
            (part.type === "data-permissionAnswer" ||
              part.type === "data-printAnswer" ||
              part.type === "data-questionAnswer" ||
              part.type === "data-appEvent") &&
            part.data.ask === askId,
        ),
    )
  );
}

/**
 * The person's answer to a permission ask, given on this device: appended
 * like any device's. On the ask's own computer a pass takes it at once,
 * and the call settles once it is carried out and, on macOS, once the
 * system lets the app in, failing with why when it could not be. Elsewhere
 * it is recorded for that computer to take, and refused for an ask only
 * its screen can answer.
 */
export async function answerAsk(
  chatId: ChatId,
  askId: string,
  decision: PermissionDecision,
  services: WorkspaceServices,
  /** A yes to the whole home folder, on a card asking for one file in it. */
  home = false,
  /** A no for every chat on this computer, from the card's remember box. */
  never = false,
): Promise<void> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (!state || state.ask.kind !== "permission") {
    throw new ORPCError("NOT_FOUND", {
      message: "That request was already answered.",
    });
  }
  const { ask } = state;
  if (ask.on === "admin" && ask.stage.is === "waiting") {
    throw new ORPCError("BAD_REQUEST", {
      message: "That command is waiting on the system.",
    });
  }
  // A command runs as an administrator once, and only where it was asked.
  if (ask.on === "admin" && decision === "always") {
    throw new ORPCError("BAD_REQUEST", {
      message: "A command can only be allowed to run once.",
    });
  }
  // A file is opened in this chat alone, and so is the home folder.
  if (ask.on === "folder" && ask.file && decision === "always") {
    throw new ORPCError("BAD_REQUEST", {
      message: "A file can only be allowed in this chat.",
    });
  }
  // Sign-ins are opened to one chat at a time.
  if (
    decision === "always" &&
    ask.device === thisDevice() &&
    isSignInFolder(ask)
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: "A folder with your sign-ins can only be allowed in this chat.",
    });
  }
  if (home && !(ask.on === "folder" && ask.file && decision === "allowed")) {
    throw new ORPCError("BAD_REQUEST", {
      message: "Only a card for a file in the home folder can allow it whole.",
    });
  }
  if (
    never &&
    !(
      decision === "declined" &&
      (ask.on === "app" ||
        ask.on === "location" ||
        (ask.on === "folder" && !ask.file))
    )
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message:
        "Only a no to a folder, an app or the location can be kept for every chat.",
    });
  }
  if (ask.on !== "admin" && isAdminOnlyDecision(decision)) {
    throw new ORPCError("BAD_REQUEST", {
      message: "That answer is only for a command to run as administrator.",
    });
  }
  if (
    ask.on === "admin" &&
    isAdminDecisionHereOnly(decision) &&
    ask.device !== thisDevice()
  ) {
    throw new ORPCError("BAD_REQUEST", {
      message: `That command runs on ${await computerName(ask.device)}. Open this chat there to run it.`,
    });
  }
  if (ask.device !== thisDevice()) {
    if (!answerableElsewhere(state)) {
      const answered = state.pending !== undefined || ask.stage.is === "taken";
      throw new ORPCError(answered ? "CONFLICT" : "BAD_REQUEST", {
        message: answered
          ? "That request was already answered."
          : `That request needs answering on ${await computerName(ask.device)}.`,
      });
    }
    await appendAnswer(chatId, askId, {
      decision,
      ...(home && { home: true }),
      kind: "permission",
      ...(never && { never: true }),
    });
    return;
  }
  // A yes on an ask waiting on the system is the system's to answer; the
  // person's no still closes it, and a yes on one being carried out joins it.
  if (ask.stage.is === "waiting" && decision !== "declined") {
    throw new ORPCError("BAD_REQUEST", {
      message: "That request is waiting on the system.",
    });
  }
  const yes = decision === "allowed" || decision === "always";
  const joins = ask.stage.is === "taken" && yes;
  const given = joins
    ? undefined
    : await appendAnswer(chatId, askId, {
        decision,
        ...(home && { home: true }),
        kind: "permission",
        ...(never && { never: true }),
      });
  await driveAsks(chatId, services);
  // A yes joining one already under way waits for its look, and its wake.
  const running = yes ? looks.get(askId) : undefined;
  if (running) {
    await running;
    await driveAsks(chatId, services);
  }
  const failed = (await chatAskStates(chatId)).find(
    (now) => now.ask.id === askId,
  )?.ask.failed;
  if (
    given !== undefined &&
    failed !== undefined &&
    failed.device === given.device &&
    failed.at.getTime() === given.at.getTime()
  ) {
    throw new Error(failed.message);
  }
}

/**
 * Asks the system again about a folder or app an ask of this computer's
 * waits on it for, after the person let the app in through the system's
 * own ways, or after Windows let its programs through, and wakes the
 * askers with the yes once the app gets in. Resolves once it has looked.
 */
export async function retryAsk(
  chatId: ChatId,
  askId: string,
  services: WorkspaceServices,
): Promise<void> {
  const ask = await ownWaitingAsk(chatId, askId);
  if (ask.stage.is !== "waiting") {
    return;
  }
  await startLook(chatId, ask, ask.stage.allowed, services);
}

/** One of this computer's permission asks waiting on the system, which only it can act on. */
export async function ownWaitingAsk(
  chatId: ChatId,
  askId: string,
): Promise<PermissionAskRecord> {
  const state = (await chatAskStates(chatId)).find(
    ({ ask, live }) => live && ask.id === askId,
  );
  if (!state || state.ask.kind !== "permission") {
    throw new ORPCError("NOT_FOUND", {
      message: "That request was already answered.",
    });
  }
  if (state.ask.device !== thisDevice()) {
    throw new ORPCError("BAD_REQUEST", {
      message: `That request needs answering on ${await computerName(state.ask.device)}.`,
    });
  }
  if (state.ask.stage.is !== "waiting") {
    throw new ORPCError("BAD_REQUEST", {
      message: "That request isn't waiting on the system.",
    });
  }
  return state.ask;
}

/**
 * Drives this computer's asks as their records change, from any device,
 * and once per chat at launch for what was left part-way or answered
 * while it was off (which, no longer fresh, is not taken).
 */
export function startAskDriver(services: WorkspaceServices): void {
  const drive = (chatId: ChatId) => {
    driveAsks(chatId, services).catch(report);
  };
  publisher.subscribe("record.changed", ({ id, kind }) => {
    if (kind === "session") {
      drive(id);
    }
  });
  // The questions a turn asked go up once it is over.
  publisher.subscribe("session.done", ({ id, sessionId }) => {
    releaseQuestions(id, sessionId).catch(report);
  });
  driveOwedAsks(services).catch(report);
}

/** Whether the person connected any of these apps since the app launched. */
async function connectedSinceLaunch(
  { connections }: Pick<WorkspaceAppsConfig, "connections">,
  apps: readonly { slug: string }[],
): Promise<boolean> {
  const found = await Promise.all(
    apps.map(({ slug }) => connections.get(slug)),
  );
  return found.some(
    (connection) => (connection?.connectedAt ?? 0) >= launchedAt(),
  );
}

/**
 * The launch's pass: drives each chat with an ask of this computer's that
 * something is owed on, read from its digest so a chat whose records have
 * not changed costs no read. An answer given while the computer was away
 * is no longer fresh and is not taken, and one found part-way finishes
 * with a note that starts no turn (`wake`). A sign-in still waiting is read
 * against its apps' connections first, since one the app quit or the host
 * process ended while finishing is connected with no event left to settle
 * its card. Connected since the app launched, it starts the chat's turn as
 * its event would have.
 */
export async function driveOwedAsks(
  services: WorkspaceServices,
): Promise<void> {
  for (const chatId of listChatIds()) {
    try {
      const states = (await chatAskStatesOf(services.workspace, chatId)).filter(
        ({ ask }) => ask.device === thisDevice(),
      );
      // Held by a turn that ended while the app was not running to hear it.
      const sessionId = sessionOfChat(chatId);
      if (
        sessionId !== undefined &&
        states.some(
          ({ ask, live }) => live && ask.kind === "question" && ask.held,
        ) &&
        !isWorking(services.workspace, chatId, sessionId)
      ) {
        await releaseQuestions(chatId, sessionId);
      }
      let refreshed = false;
      for (const { ask, live, pending } of states) {
        if (
          live &&
          pending === undefined &&
          ask.kind === "sign-in" &&
          ask.stage.is !== "closed" &&
          ask.stage.is !== "taken"
        ) {
          refreshed =
            (await refreshSignIn(chatId, ask.id, undefined, services, {
              isLaunchPass: true,
            })) || refreshed;
        }
      }
      const owed = states.some(
        ({ ask, live, pending }) =>
          pending !== undefined ||
          ask.stage.is === "taken" ||
          (ask.stage.is === "closed" && !ask.stage.woken) ||
          (!live && ask.stage.is !== "closed") ||
          // A command left waiting on the system's prompt by a quit.
          (ask.kind === "permission" &&
            ask.on === "admin" &&
            ask.stage.is === "waiting"),
      );
      if (owed || refreshed) {
        await driveAsks(chatId, services);
      }
    } catch (error) {
      report(error);
    }
  }
}

/**
 * Closes a page's card because the human check the page was has been passed
 * (`watch-human-check.ts`), unless an answer to it is already on its way.
 */
export async function closePassedCheck(
  { browser, chatId, tabHost }: ChatTabsOptions,
  ask: PermissionAskRecord,
): Promise<void> {
  const outcome = permissionOutcome({
    answer: "allowed",
    checkPassed: true,
    kind: ask.on,
    target: ask.target,
    ...(await pageNow({ browser, chatId, tabHost }, ask)),
  });
  await write(chatId, ask.id, ({ ask: now, pending }) =>
    now.stage.is === "open" && !pending
      ? { ...now, stage: closedStage(outcome, undefined) }
      : undefined,
  );
}

/**
 * Where a waited-on page stands as the person answers: the chat's tab as the
 * window has it now, or as the card showed it when the window does not say.
 * A tab gone from the chat's group is `closed`, as when a sign-in finished
 * in a tab of its own.
 */
async function pageNow(
  options: ChatTabsOptions,
  ask: PermissionAskRecord,
): Promise<{
  closed?: true;
  page?: { title: string; url: string };
}> {
  const listed = await chatTabs(options).catch(() => undefined);
  const tab = listed?.pages.find((each) => each.id === ask.target);
  if (tab) {
    return { page: { title: tab.title, url: tab.url } };
  }
  return {
    ...(listed?.standing !== undefined && { closed: true }),
    ...(ask.page && { page: ask.page }),
  };
}

/**
 * Settings with a folder set to `level`. A folder that is a built-in place
 * on its own (Documents, Desktop, Downloads) changes that place instead, so
 * the list never shows one folder twice with two answers. A place made of
 * several folders, or one that also holds the home folder's hidden entries,
 * keeps a rule for the one folder, which opens no more than was asked.
 */
export function withFolderLevel(
  settings: PermissionSettings,
  folder: AbsolutePath,
  level: Level,
): PermissionSettings {
  const isFolder = (held: { path: string }) =>
    composedPath(held.path) === composedPath(folder);
  for (const place of placePaths()) {
    const [only, ...others] = place.paths;
    if (
      place.id !== "output" &&
      only !== undefined &&
      others.length === 0 &&
      !place.closedUnlessAllowed &&
      hostPathWithin(only, folder) === "/"
    ) {
      return {
        ...settings,
        folders: settings.folders.filter((f) => !isFolder(f)),
        places: { ...settings.places, [place.id]: level },
      };
    }
  }
  const known = settings.folders.find(isFolder);
  return {
    ...settings,
    folders: known
      ? settings.folders.map((f) => (isFolder(f) ? { ...f, level } : f))
      : [
          ...settings.folders,
          { addedAt: getCurrentDate(), level, path: folder },
        ],
  };
}

/**
 * Lets the chat use what the ask is for, and every chat with Always allow.
 * A card for one file directly in the home folder opens that file alone in
 * this chat, and with `home` the whole home folder too; the places in it
 * keep their own rules.
 */
async function grant(
  chatId: ChatId,
  ask: PermissionAskRecord,
  decision: "allowed" | "always",
  home = false,
): Promise<void> {
  const { on, target } = ask;
  if (on === "page" || on === "admin" || on === "location") {
    return;
  }
  await setDenied(chatId, on, target, false);
  if (on === "folder" && ask.file) {
    await grantFile({ chatId, path: target, source: "card" });
    await recordAnswer(chatId, { did: "allowed", path: target });
    if (home) {
      // The folder the file is directly in.
      await grantFolder({
        chatId,
        path: nodePath.dirname(target),
        source: "card",
      });
      await recordAnswer(chatId, {
        did: "allowed",
        path: nodePath.dirname(target),
      });
    }
    return;
  }
  if (on === "folder") {
    await grantFolder({ chatId, path: target, source: "card" });
    await recordAnswer(chatId, { did: "allowed", path: target });
  } else {
    await grantApp(chatId, target);
    await recordAnswer(chatId, { app: target, did: "allowed" });
  }
  if (decision === "always") {
    await setEveryChatLevel(ask, "allow");
  }
}

/** Sets the rule every chat on this computer meets for the ask's folder or app. */
async function setEveryChatLevel(
  ask: PermissionAskRecord,
  level: "allow" | "never",
): Promise<void> {
  const { on, target } = ask;
  if (on === "folder") {
    const folder = AbsolutePathSchema.parse(target);
    await updatePermissionSettings((settings) =>
      withFolderLevel(settings, folder, level),
    );
    recordAction({
      did: EVERY_CHAT_DID[level],
      kind: "permission",
      path: folder,
    });
    return;
  }
  if (on !== "app") {
    return;
  }
  const bundleId = await appBundleId(target);
  await updatePermissionSettings((settings) => ({
    ...settings,
    apps: [
      ...settings.apps.filter(
        (app) => app.name.toLowerCase() !== target.toLowerCase(),
      ),
      { addedAt: getCurrentDate(), bundleId, level, name: target },
    ],
  }));
  recordAction({ app: target, did: EVERY_CHAT_DID[level], kind: "permission" });
}

const EVERY_CHAT_DID = { allow: "allowed", never: "refused" } as const;

/**
 * How macOS keeps the app from what `ask` is for, once the person said
 * yes: what it waits on, or undefined when it lets the app in (or off
 * macOS). A folder is looked inside, and an app asked of macOS, which raises
 * the system's prompt nobody has answered yet; `onAsking` runs once when
 * that prompt is on screen while the answer waits.
 */
async function macosKeepsOut(
  ask: PermissionAskRecord,
  onAsking: () => Promise<void>,
): Promise<
  Exclude<SystemWait, "macos-asking" | "windows-blocked"> | undefined
> {
  if (process.platform !== "darwin") {
    return undefined;
  }
  // The home folder's own files are no folder macOS guards.
  if (ask.on === "folder" && ask.file) {
    return undefined;
  }
  if (ask.on === "folder") {
    return (await lookAsTheApp(ask.target, onAsking)) === "system"
      ? macosRefusalStatus(ask.target)
      : undefined;
  }
  const bundleId = await appBundleId(ask.target);
  if (bundleId === undefined) {
    return undefined;
  }
  const status = macAppStatus(
    { bundleId, name: ask.target },
    { automation: ask.automation, request: true },
  );
  const watched = watchMacosPrompt(status, onAsking);
  const answer = await status;
  await watched;
  return answer === "denied" ? "macos-refused" : undefined;
}
