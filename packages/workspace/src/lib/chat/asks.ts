import { APP_NAME } from "@instrument-org/shared";
import { ulid } from "ulid";

import {
  type AnswerGiven,
  type AnswerRef,
  type AskRecord,
  type AskRecordAsker,
  type PermissionAskRecord,
  type PrintAskRecord,
  type RunAskRecord,
  type SystemWait,
} from "../../schemas/ask";
import { type ChatId } from "../../schemas/chat-id";
import {
  type Ask,
  type PermissionAsk,
  type PickAsk,
  type PrintAsk,
  type QuestionAsk,
  type RunAsk,
  type SignInAsk,
} from "../../schemas/chat-state";
import { type DeviceId } from "../../schemas/device-id";
import { type PrintSettings } from "../../schemas/print-settings";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { StoreId } from "../../schemas/store-id";
import { publisher } from "../../rpc/publisher";
import { createWriteQueue } from "../create-write-queue";
import { getCurrentDate } from "../get-current-date";
import { askLine, type ChooseQuestion } from "../choose-call";
import { askTargetName, siteOf } from "../permissions/ask-target";
import { readPermissionSettings } from "../permissions/rules";
import { sessionOfChat } from "../record-folders";
import { readDeviceName } from "../records/device-file";
import { writingChatRecords } from "../records/installed-records";
import { getWorkspaceConfig } from "../workspace-config";
import { localRecordsLayout } from "../local-records/local-layout";
import { TOOL_NAMES } from "../../tools/name";
import { type AskState, askStates, movedPastOf } from "./ask-states";

/**
 * What a chat waits on the person for: the folders, apps and tabs its
 * agents asked for. Each is an `ask` record in the chat's own session's
 * log, written whole by the computer it belongs to, the one whose grants
 * it is about, so every device the chat syncs to shows it. Any device
 * answers it, or stops a session on it, with an `answer` record in its own
 * log; where it stands is `askStates` over those records, and the ask's
 * computer alone acts on it (`drive-asks.ts`).
 */

/** What raised an ask: the chat and the session that asked. */
export interface Asker {
  chatId: ChatId;
  /** The call that asked, by its part's id. */
  partId?: StoreId.Part;
  sessionId: StoreId.Session;
  /** The session's command waits on what the ask is about itself (`waits` on the ask's asker). */
  waits?: true;
}

/**
 * The chat's asks and the answers to them, as its records have them with
 * this device's writes still on their way. Read through the records this
 * process has in place rather than `ChatReads`, which the permission rules
 * that raise an ask cannot import without the records' own schemas
 * reaching back to them.
 */
export async function askRecords(
  chatId: ChatId,
): Promise<
  Pick<Parameters<typeof askStates>[0], "answers" | "asks" | "movedPast">
> {
  const sessionId = sessionOfChat(chatId);
  const records = writingChatRecords();
  if (sessionId === undefined || records === undefined) {
    return { answers: [], asks: [] };
  }
  // A chat whose records cannot be read has no ask anyone can answer.
  const read = await records.read(chatId).catch(() => undefined);
  const session = read?.chat.sessions.find(({ id }) => id === sessionId);
  const movedPast = session && movedPastOf(session.messages, session.stopped);
  return {
    answers: session?.answers ?? [],
    asks: session?.asks ?? [],
    ...(movedPast && { movedPast }),
  };
}

/**
 * Whether the person said no to running `command` as an administrator in
 * this chat since they last wrote, from the card or the system's prompt,
 * Try without administrator among them.
 */
export function adminRefusedSinceTyped(
  chatId: ChatId,
  command: string,
): Promise<boolean> {
  return refusedSinceTyped(
    chatId,
    (ask) =>
      ask.kind === "permission" &&
      ask.on === "admin" &&
      ask.target === command &&
      ask.stage.is === "closed" &&
      ask.stage.outcome.kind === "permission" &&
      (ask.stage.outcome.data.answer === "declined" ||
        ask.stage.outcome.data.answer === "without-admin"),
  );
}

/** Whether the person chose Not now for `command` on a run card in this chat since they last wrote. */
export function runDeclinedSinceTyped(
  chatId: ChatId,
  command: string,
): Promise<boolean> {
  return refusedSinceTyped(
    chatId,
    (ask) =>
      ask.kind === "run" &&
      ask.command === command &&
      ask.stage.is === "closed" &&
      ask.stage.outcome.kind === "run" &&
      ask.stage.outcome.data.result === "declined",
  );
}

/** Whether an ask `said` reads as a no was asked since the person last wrote. */
async function refusedSinceTyped(
  chatId: ChatId,
  said: (ask: AskRecord) => boolean,
): Promise<boolean> {
  const records = await askRecords(chatId);
  const since = records.movedPast?.typedAt?.getTime() ?? 0;
  return askStates({ ...records, now: Date.now() }).some(
    ({ ask }) => ask.askedAt.getTime() >= since && said(ask),
  );
}

/** The run cards up in the chat now, on any computer, oldest first. */
export async function openRunCards(chatId: ChatId): Promise<RunAskRecord[]> {
  return (await chatAskStates(chatId)).flatMap(({ ask, live }) =>
    live && ask.kind === "run" ? [ask] : [],
  );
}

/**
 * The commands whose cards to run them as an administrator are up in the
 * chat now, on any computer, oldest first: still to answer, or waiting on
 * the system's prompt.
 */
export async function openAdminCommands(chatId: ChatId): Promise<string[]> {
  return (await chatAskStates(chatId)).flatMap(({ ask, live }) =>
    live &&
    ask.kind === "permission" &&
    ask.on === "admin" &&
    ask.stage.is !== "closed"
      ? [ask.target]
      : [],
  );
}

/** Where each of the chat's asks stands now, every computer's, oldest first. */
export async function chatAskStates(chatId: ChatId): Promise<AskState[]> {
  return askStates({ ...(await askRecords(chatId)), now: Date.now() });
}

/** The records this process writes the chat's asks and answers to. */
function askWriter(chatId: ChatId) {
  const records = writingChatRecords();
  if (records === undefined) {
    throw new Error(`No records are in place to write chat ${chatId} to`);
  }
  return records;
}

/**
 * This device's id, which an ask it raises names as its computer: the one
 * its records are written as.
 */
export function thisDevice(): DeviceId {
  return writingChatRecords()?.device ?? getWorkspaceConfig().deviceId;
}

/**
 * Changes to this device's asks, one at a time per chat, so each reads what
 * the last one wrote: raising one, and every step the driver takes.
 */
const askWrites = createWriteQueue();

/**
 * Changes one of this device's asks and writes it whole, answering the ask
 * as written, or nothing when `change` leaves it be. `change` is handed the
 * ask's state as the records have it now, and nothing is asked of an ask
 * that is another computer's or gone.
 */
export function changeAsk(
  chatId: ChatId,
  askId: string,
  change: (state: AskState) => AskRecord | undefined,
): Promise<AskRecord | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    return Promise.resolve(undefined);
  }
  return askWrites(chatId, async () => {
    const state = (await chatAskStates(chatId)).find(
      ({ ask }) => ask.id === askId && ask.device === thisDevice(),
    );
    const changed = state && change(state);
    if (changed !== undefined) {
      await askWriter(chatId).ask(chatId, sessionId, changed);
    }
    return changed;
  });
}

/** What a permission ask about the system's own answer says: macOS asking, refusing, or private, or Windows blocking. */
export type MacosAskStatus = SystemWait;

/**
 * Records that the agent asked for a folder, an app or a tab the person
 * has not answered for, so the chat shows the card on every computer it
 * is open on. One ask per thing: asking again while it is up raises
 * nothing new, and another session that asks joins it, to be woken with
 * its answer too. `status` raises it, or turns the one already up, into
 * one about the system's own answer (macOS, with `automation` for its
 * Automation permission where an app's data has a setting of its own, or
 * Windows' ransomware protection, with the `programs` it blocked), for a
 * thing the person's rules already allow. A tab's ask carries its `page`,
 * and a folder ask for one file directly in the home folder `file`.
 * Answers its id.
 */
export async function recordAsk(
  asker: Asker & { reason?: string; title?: string },
  kind: PermissionAskRecord["on"],
  target: string,
  extra?:
    | {
        allowed: "allowed" | "always";
        automation?: true;
        programs?: string[];
        status: MacosAskStatus;
      }
    | { page: NonNullable<PermissionAskRecord["page"]> }
    | { file: true },
): Promise<string> {
  const system = extra && "status" in extra ? extra : undefined;
  const page = extra && "page" in extra ? extra.page : undefined;
  const file = extra && "file" in extra ? extra.file : undefined;
  const joining = {
    at: getCurrentDate(),
    ...(asker.partId && { partId: asker.partId }),
    ...(asker.reason && { reason: asker.reason }),
    sessionId: asker.sessionId,
    ...(asker.title && { title: asker.title }),
    ...(asker.waits && { waits: true as const }),
  };
  const sessionId = sessionOfChat(asker.chatId);
  const id = ulid();
  if (sessionId === undefined) {
    return id;
  }
  return askWrites(asker.chatId, async () => {
    const open = (await chatAskStates(asker.chatId)).find(
      ({ ask, live }) =>
        live &&
        ask.device === thisDevice() &&
        ask.kind === "permission" &&
        ask.on === kind &&
        ask.target === target &&
        ask.automation === system?.automation,
    );
    const waiting = system && {
      allowed: system.allowed,
      is: "waiting" as const,
      on: system.status,
    };
    if (open?.ask.kind !== "permission") {
      await askWriter(asker.chatId).ask(asker.chatId, sessionId, {
        askedAt: joining.at,
        askers: [joining],
        ...(system?.automation && { automation: true }),
        device: thisDevice(),
        ...(file && { file }),
        id,
        kind: "permission",
        on: kind,
        ...(page && { page }),
        ...(system?.programs && { programs: system.programs }),
        stage: waiting ?? { is: "open" },
        target,
      });
      publisher.publish("ask.opened", {
        askId: id,
        byTask: asker.sessionId !== sessionId,
        id: asker.chatId,
      });
      return id;
    }
    const { ask, askers } = open;
    const on = askers.find((one) => one.sessionId === asker.sessionId);
    // A session already on the ask whose command waited on it, asking now
    // with a call that ends its turn, is woken by the answer from now on.
    const stopsWaiting = on?.waits === true && asker.waits !== true;
    if (on !== undefined && !stopsWaiting && waiting === undefined) {
      return ask.id;
    }
    const taken = ask.stage.is === "taken" ? ask.stage.answer : undefined;
    await askWriter(asker.chatId).ask(asker.chatId, sessionId, {
      ...ask,
      askers:
        on === undefined
          ? [...askers, joining]
          : stopsWaiting
            ? askers.map((one) => (one === on ? joining : one))
            : askers,
      ...(system?.programs && { programs: system.programs }),
      ...(waiting && {
        stage: {
          ...waiting,
          ...(taken && { answer: { at: taken.at, device: taken.device } }),
        },
      }),
    });
    return ask.id;
  });
}

/**
 * Records the card the chat's agent put to the person with `choose`, by
 * the call that asked it, whose part's id is the ask's, on every device,
 * until it is answered or the person moves past it. One asked while its
 * turn runs is `held` (`releaseQuestions` lets it go once the session is at
 * rest) and joins the set of the questions held with it, which the person
 * goes through together. A new set leaves what an earlier turn asked
 * behind (`askStates`), so only the newest set waits on the person.
 */
export async function recordQuestion(
  asker: Asker & { messageId: StoreId.Message; partId: StoreId.Part },
  card: ChooseQuestion[],
  { held = false }: { held?: boolean } = {},
): Promise<void> {
  const questions = card.map(({ question }) => question);
  if (questions.length === 0) {
    return;
  }
  // Only the chat's own session asks, so its log is the one asking.
  await askWrites(asker.chatId, async () => {
    const heldSet = held
      ? (await chatAskStates(asker.chatId)).find(
          ({ ask, live }) =>
            live &&
            ask.kind === "question" &&
            ask.held &&
            ask.device === thisDevice(),
        )?.ask
      : undefined;
    const set =
      (heldSet?.kind === "question" ? heldSet.set : undefined) ?? asker.partId;
    const at = getCurrentDate();
    await askWriter(asker.chatId).ask(asker.chatId, asker.sessionId, {
      askedAt: at,
      askers: [{ at, partId: asker.partId, sessionId: asker.sessionId }],
      card,
      device: thisDevice(),
      ...(held && { held: true as const }),
      id: asker.partId,
      kind: "question",
      messageId: asker.messageId,
      partId: asker.partId,
      questions,
      set,
      stage: { is: "open" },
    });
  });
}

/**
 * Records the card the chat's agent put up with `pick_files`, by the call's
 * part id, asking the person to choose files or photos on this computer.
 * What they choose is copied into the chat's attachments and sent as a
 * message of theirs, which moves the card past as any message they write
 * does; no answer record settles it.
 */
export async function recordPick(
  asker: Asker & { messageId: StoreId.Message; partId: StoreId.Part },
  { of, what, why }: { of: "files" | "photos"; what: string; why: string },
): Promise<void> {
  await askWrites(asker.chatId, async () => {
    const at = getCurrentDate();
    await askWriter(asker.chatId).ask(asker.chatId, asker.sessionId, {
      askedAt: at,
      askers: [{ at, partId: asker.partId, sessionId: asker.sessionId }],
      device: thisDevice(),
      id: asker.partId,
      kind: "pick",
      messageId: asker.messageId,
      of,
      partId: asker.partId,
      stage: { is: "open" },
      what,
      why,
    });
  });
}

/**
 * Records the print card the chat's agent put up with `instrument printers
 * print`: the file and the settings it asked for, on this computer, the
 * one that prints. Print, Don’t print or the system Print dialog answer it
 * (`drive-asks.ts`), and the answer wakes the agent.
 */
export async function recordPrint(
  asker: Asker,
  print: { file: string; pageCount: number; settings: PrintSettings },
): Promise<string> {
  const sessionId = sessionOfChat(asker.chatId);
  const id = ulid();
  if (sessionId === undefined) {
    return id;
  }
  await askWrites(asker.chatId, async () => {
    const at = getCurrentDate();
    await askWriter(asker.chatId).ask(asker.chatId, sessionId, {
      askedAt: at,
      askers: [
        {
          at,
          ...(asker.partId && { partId: asker.partId }),
          sessionId: asker.sessionId,
        },
      ],
      device: thisDevice(),
      file: print.file,
      id,
      kind: "print",
      pageCount: print.pageCount,
      settings: print.settings,
      stage: { is: "open" },
    });
    publisher.publish("ask.opened", {
      askId: id,
      byTask: asker.sessionId !== sessionId,
      id: asker.chatId,
    });
  });
  return id;
}

/**
 * Records the run card the chat's agent put up with `instrument card run`:
 * the command, what tapping its button does and why, and the button's word,
 * on this computer, the one that runs it. Any device answers it
 * (`drive-asks.ts`), and the answer wakes the agent.
 */
export async function recordRun(
  asker: Asker,
  run: {
    action?: string;
    command: string;
    detail?: string;
    reason: string;
    title: string;
  },
): Promise<string> {
  const sessionId = sessionOfChat(asker.chatId);
  const id = ulid();
  if (sessionId === undefined) {
    return id;
  }
  await askWrites(asker.chatId, async () => {
    const at = getCurrentDate();
    await askWriter(asker.chatId).ask(asker.chatId, sessionId, {
      ...(run.action !== undefined && { action: run.action }),
      askedAt: at,
      askers: [
        {
          at,
          ...(asker.partId && { partId: asker.partId }),
          sessionId: asker.sessionId,
        },
      ],
      command: run.command,
      ...(run.detail !== undefined && { detail: run.detail }),
      device: thisDevice(),
      id,
      kind: "run",
      reason: run.reason,
      stage: { is: "open" },
      title: run.title,
    });
    publisher.publish("ask.opened", {
      askId: id,
      byTask: asker.sessionId !== sessionId,
      id: asker.chatId,
    });
  });
  return id;
}

/**
 * Lets the person see and answer the questions a session asked during its
 * turn, now the turn is over: this computer's held questions of that
 * session, written again without `held`.
 */
export async function releaseQuestions(
  chatId: ChatId,
  sessionId: StoreId.Session,
): Promise<void> {
  if (sessionOfChat(chatId) !== sessionId) {
    return;
  }
  await askWrites(chatId, async () => {
    for (const { ask, live } of await chatAskStates(chatId)) {
      if (
        live &&
        ask.kind === "question" &&
        ask.held &&
        ask.device === thisDevice()
      ) {
        const { held: _held, ...shown } = ask;
        await askWriter(chatId).ask(chatId, sessionId, shown);
      }
    }
  });
}

/**
 * Records the sign-in card a `connect_app` call put up, by the call's part
 * id: its rows, each waiting, and the apps the call could not ask for. An
 * app asked for again belongs to the newer card, so it leaves the rows of
 * this computer's earlier ones in the chat, and one left with no row
 * closes, waking nobody.
 */
export async function recordSignIn(
  asker: Asker & { messageId: StoreId.Message; partId: StoreId.Part },
  apps: { name: string; plan?: "grok"; slug: string }[],
  notOnCard: SessionMessageDataPart.NotOnCard | undefined,
  { id = asker.partId, since }: { id?: string; since?: StoreId.Message } = {},
): Promise<void> {
  if (apps.length === 0) {
    return;
  }
  const slugs = new Set(apps.map((app) => app.slug));
  await askWrites(asker.chatId, async () => {
    const writer = askWriter(asker.chatId);
    for (const { ask, live } of await chatAskStates(asker.chatId)) {
      if (
        !live ||
        ask.kind !== "sign-in" ||
        ask.device !== thisDevice() ||
        !ask.apps.some((app) => slugs.has(app.slug))
      ) {
        continue;
      }
      const left = ask.apps.filter((app) => !slugs.has(app.slug));
      const notAsked = ask.notOnCard?.filter((app) => !slugs.has(app.slug));
      await writer.ask(asker.chatId, asker.sessionId, {
        ...ask,
        // A card left with no row keeps its rows as they were, closed.
        apps: left.length > 0 ? left : ask.apps,
        notOnCard: notAsked?.length ? notAsked : undefined,
        ...(left.length === 0 && {
          stage: {
            closedAt: getCurrentDate(),
            is: "closed",
            outcome: { kind: "left" },
            woken: true,
          },
        }),
      });
    }
    const at = getCurrentDate();
    await writer.ask(asker.chatId, asker.sessionId, {
      apps: apps.map(({ name, plan, slug }) => ({
        name,
        ...(plan && { plan }),
        slug,
        standing: "waiting",
      })),
      askedAt: at,
      askers: [{ at, partId: asker.partId, sessionId: asker.sessionId }],
      device: thisDevice(),
      id,
      kind: "sign-in",
      messageId: asker.messageId,
      ...(notOnCard && { notOnCard }),
      partId: asker.partId,
      ...(since && { since }),
      stage: { is: "open" },
    });
  });
}

/**
 * Has the chat wait again on an app the person answers on a card it no
 * longer waits on (a sign-in to an app they skipped there, after the card
 * settled or after they wrote past it): a one-app sign-in on the same
 * call, which the answer then settles and wakes the chat with. Nothing
 * when a live card already has the app, or no card of this computer's in
 * the chat ever asked for it. `plan` is for a row asking for X's Grok
 * plan, which only a row asking for the plan matches.
 */
export async function waitInChat(
  slug: string,
  chatId: ChatId,
  { plan }: { plan?: "grok" } = {},
): Promise<void> {
  const isRow = (app: { plan?: "grok"; slug: string }) =>
    app.slug === slug && app.plan === plan;
  const states = await chatAskStates(chatId);
  const own = states.flatMap(({ ask, live }) =>
    ask.kind === "sign-in" &&
    ask.device === thisDevice() &&
    ask.apps.some(isRow)
      ? [{ ask, live }]
      : [],
  );
  const asked = own.at(-1)?.ask;
  if (own.some(({ live }) => live) || asked === undefined) {
    return;
  }
  const [asker] = asked.askers;
  const app = asked.apps.find(isRow);
  if (asker === undefined || app === undefined) {
    return;
  }
  await recordSignIn(
    {
      chatId,
      messageId: asked.messageId,
      partId: asked.partId,
      sessionId: asker.sessionId,
    },
    [{ name: app.name, ...(app.plan && { plan: app.plan }), slug }],
    undefined,
    // Waiting from now, past whatever the person wrote since the call.
    { id: ulid(), since: StoreId.newMessageId() },
  );
}

/** Each computer's name by its device, once read. */
const computerNames = new Map<DeviceId, string>();

/**
 * The name a computer goes by, from its device file; "another computer" for
 * one whose file has not arrived yet.
 */
export async function computerName(device: DeviceId): Promise<string> {
  const known = computerNames.get(device);
  if (known !== undefined) {
    return known;
  }
  const name = await readDeviceName({
    device,
    // The local copy, which the copier takes each device's file into.
    devicesDir: localRecordsLayout(getWorkspaceConfig().workspaceMachineDir)
      .devicesDir,
  });
  if (name === undefined) {
    return device === thisDevice() ? "this computer" : "another computer";
  }
  computerNames.set(device, name);
  return name;
}

/**
 * Whether a device other than the ask's computer may answer it: while it
 * is open with no answer pending, and not about a tab or a page, which is
 * moved or finished on the screen it is on, nor the location, which is the
 * place that computer's lookup found and shows only there, as the system's own prompts and
 * blocks are answered there, nor files to pick or a page to print, which
 * are that computer's, nor a question held while the turn that asked it
 * runs.
 */
export function answerableElsewhere(state: AskState): boolean {
  return (
    state.live &&
    state.pending === undefined &&
    state.ask.stage.is === "open" &&
    !(
      state.ask.kind === "permission" &&
      (state.ask.on === "page" || state.ask.on === "location")
    ) &&
    state.ask.kind !== "pick" &&
    state.ask.kind !== "print" &&
    !(state.ask.kind === "question" && state.ask.held)
  );
}

/** A live permission ask as this device's readers draw it. */
async function permissionAskOf(
  state: AskState & { ask: PermissionAskRecord },
  chatId: ChatId,
  chatSession: StoreId.Session | undefined,
): Promise<PermissionAsk> {
  const { ask, askers, away, pending } = state;
  const { stage } = ask;
  const here = ask.device === thisDevice();
  const taken =
    stage.is === "taken" && stage.answer.kind === "permission"
      ? stage.answer
      : undefined;
  const answer = taken ?? pending;
  const waitingOn =
    stage.is === "waiting" && stage.answer ? stage.answer : undefined;
  const otherChatsAllowed =
    here && !ask.file && stage.is === "open"
      ? await otherChatsAllowing(chatId, ask)
      : 0;
  return {
    ...(stage.is === "waiting" && { allowed: stage.allowed }),
    ...(answer?.kind === "permission" && {
      answered: {
        by: await computerName(answer.device),
        decision: answer.decision,
        taken: answer === taken,
      },
    }),
    ...(waitingOn &&
      stage.is === "waiting" && {
        answered: {
          by: await computerName(waitingOn.device),
          decision: stage.allowed,
          taken: true,
        },
      }),
    answerable: here || answerableElsewhere(state),
    askedAt: ask.askedAt,
    askers,
    ...(ask.automation && { automation: true }),
    ...(askers.some((asker) => asker.sessionId !== chatSession) && {
      byTask: true,
    }),
    ...(ask.file && { file: true }),
    ...(away?.kind === "permission" && {
      away: { by: await computerName(away.device), decision: away.decision },
    }),
    computer: await computerName(ask.device),
    device: ask.device,
    ...(ask.failed?.kind === "permission" && {
      failed: { decision: ask.failed.decision, message: ask.failed.message },
    }),
    here,
    id: ask.id,
    kind: ask.on,
    ...(otherChatsAllowed > 0 && { otherChatsAllowed }),
    ...(ask.page && { page: ask.page }),
    ...(ask.programs && { programs: ask.programs }),
    status: stage.is === "waiting" ? stage.on : "open",
    target: ask.target,
  };
}

/** How many of this computer's other chats were allowed the ask's folder or app. */
async function otherChatsAllowing(
  chatId: ChatId,
  { on, target }: PermissionAskRecord,
): Promise<number> {
  if (on !== "folder" && on !== "app") {
    return 0;
  }
  const { chats } = await readPermissionSettings();
  return Object.entries(chats).filter(
    ([id, held]) =>
      id !== chatId &&
      (on === "folder"
        ? held.grants.some(
            (grant) => grant.kind !== "file" && grant.path === target,
          )
        : held.appGrants.some(
            (grant) => grant.app.toLowerCase() === target.toLowerCase(),
          )),
  ).length;
}

/** A live question as this device's readers draw it. */
async function questionAskOf(
  state: AskState & { ask: Extract<AskRecord, { kind: "question" }> },
): Promise<QuestionAsk> {
  const { ask, askers, away, pending } = state;
  const taken = ask.stage.is === "taken" ? ask.stage.answer : undefined;
  const answer = taken ?? pending;
  return {
    ...(answer?.kind === "question" && {
      answered: {
        answer: answer.answer,
        by: await computerName(answer.device),
        taken: answer === taken,
      },
    }),
    answerable: answerableElsewhere(state),
    askedAt: ask.askedAt,
    askers,
    ...(away && { away: { by: await computerName(away.device) } }),
    ...(ask.card && { card: ask.card }),
    computer: await computerName(ask.device),
    device: ask.device,
    ...(ask.held && { held: true as const }),
    here: ask.device === thisDevice(),
    id: ask.id,
    kind: "question",
    messageId: ask.messageId,
    question: askLine(ask.questions.map((question) => ({ question }))),
    questions: ask.questions,
  };
}

/** A live sign-in as this device's readers draw it. */
async function signInAskOf(
  state: AskState & { ask: Extract<AskRecord, { kind: "sign-in" }> },
): Promise<SignInAsk> {
  const { ask, askers, pending } = state;
  const taken = ask.stage.is === "taken" ? ask.stage.answer : undefined;
  const answer = taken ?? pending;
  return {
    ...(answer && {
      answered: {
        by: await computerName(answer.device),
        taken: answer === taken,
      },
    }),
    answerable: answerableElsewhere(state),
    apps: ask.apps,
    askedAt: ask.askedAt,
    askers,
    computer: await computerName(ask.device),
    device: ask.device,
    here: ask.device === thisDevice(),
    id: ask.id,
    kind: "sign-in",
    messageId: ask.messageId,
    partId: ask.partId,
  };
}

/** A live pick card as this device's readers draw it. */
async function pickAskOf(
  state: AskState & { ask: Extract<AskRecord, { kind: "pick" }> },
): Promise<PickAsk> {
  const { ask, askers } = state;
  return {
    askedAt: ask.askedAt,
    askers,
    computer: await computerName(ask.device),
    device: ask.device,
    here: ask.device === thisDevice(),
    id: ask.id,
    kind: "pick",
    messageId: ask.messageId,
    of: ask.of,
    partId: ask.partId,
    what: ask.what,
    why: ask.why,
  };
}

/** A live print card as this device's readers draw it. */
async function printAskOf(
  state: AskState & { ask: PrintAskRecord },
): Promise<PrintAsk> {
  const { ask, askers, pending } = state;
  const { stage } = ask;
  const pressed =
    stage.is === "taken" &&
    stage.answer.kind === "print" &&
    stage.answer.decision === "print"
      ? stage.answer.settings
      : pending?.kind === "print" && pending.decision === "print"
        ? pending.settings
        : undefined;
  const printing = ask.job
    ? { job: ask.job.id, settings: ask.job.settings }
    : pressed
      ? { settings: pressed }
      : undefined;
  return {
    askedAt: ask.askedAt,
    askers,
    computer: await computerName(ask.device),
    device: ask.device,
    ...(ask.failed && { failed: { message: ask.failed.message } }),
    file: ask.file,
    here: ask.device === thisDevice(),
    id: ask.id,
    kind: "print",
    pageCount: ask.pageCount,
    ...(printing && { printing }),
    settings: ask.settings,
  };
}

/** A live run card as this device's readers draw it. */
async function runAskOf(
  state: AskState & { ask: RunAskRecord },
): Promise<RunAsk> {
  const { ask, askers, away, pending } = state;
  const taken =
    ask.stage.is === "taken" && ask.stage.answer.kind === "run"
      ? ask.stage.answer
      : undefined;
  const answer = taken ?? (pending?.kind === "run" ? pending : undefined);
  return {
    ...(ask.action !== undefined && { action: ask.action }),
    ...(answer && {
      answered: {
        by: await computerName(answer.device),
        decision: answer.decision,
        taken: answer === taken,
      },
    }),
    answerable: answerableElsewhere(state),
    askedAt: ask.askedAt,
    askers,
    ...(away && { away: { by: await computerName(away.device) } }),
    command: ask.command,
    computer: await computerName(ask.device),
    ...(ask.detail !== undefined && { detail: ask.detail }),
    device: ask.device,
    here: ask.device === thisDevice(),
    id: ask.id,
    kind: "run",
    reason: ask.reason,
    ...(taken?.decision === "run" && { running: { since: taken.at } }),
    title: ask.title,
  };
}

/**
 * The sign-in a `connect_app` call put up, as this device's readers draw
 * it, whether or not it still waits: the one of the call's asks still up,
 * else its newest. None for a call that raised no ask.
 */
export async function signInOfCall(
  chatId: ChatId,
  partId: StoreId.Part,
): Promise<(SignInAsk & { live: boolean }) | null> {
  const ofCall = (await chatAskStates(chatId)).filter(
    ({ ask }) => ask.kind === "sign-in" && ask.partId === partId,
  );
  const state =
    ofCall.find(({ live }) => live) ??
    ofCall.toSorted(
      (a, b) => b.ask.askedAt.getTime() - a.ask.askedAt.getTime(),
    )[0];
  if (state?.ask.kind !== "sign-in") {
    return null;
  }
  return {
    ...(await signInAskOf({ ...state, ask: state.ask })),
    live: state.live,
  };
}

/** The live asks among `states`, the chat's, as this device's readers draw them, oldest first. */
export function asksOf(
  chatId: ChatId,
  states: readonly AskState[],
): Promise<Ask[]> {
  const chatSession = sessionOfChat(chatId);
  return Promise.all(
    states.flatMap((state): Promise<Ask>[] => {
      if (!state.live) {
        return [];
      }
      switch (state.ask.kind) {
        case "permission":
          return [
            permissionAskOf({ ...state, ask: state.ask }, chatId, chatSession),
          ];
        case "question":
          return [questionAskOf({ ...state, ask: state.ask })];
        case "sign-in":
          return [signInAskOf({ ...state, ask: state.ask })];
        case "pick":
          return [pickAskOf({ ...state, ask: state.ask })];
        case "print":
          return [printAskOf({ ...state, ask: state.ask })];
        case "run":
          return [runAskOf({ ...state, ask: state.ask })];
      }
    }),
  );
}

/** The chat's open permission asks, every computer's, oldest first. */
export async function openPermissionAsks(
  chatId: ChatId,
): Promise<PermissionAsk[]> {
  return (await asksOf(chatId, await chatAskStates(chatId))).filter(
    (ask): ask is PermissionAsk =>
      ask.kind !== "question" &&
      ask.kind !== "sign-in" &&
      ask.kind !== "pick" &&
      ask.kind !== "print" &&
      ask.kind !== "run",
  );
}

/** Asks oldest first. */
export function sortAsks<T extends { askedAt: Date }>(asks: T[]): T[] {
  return asks.toSorted((a, b) => a.askedAt.getTime() - b.askedAt.getTime());
}

/**
 * What an open ask waits on the user for: the question itself, or the
 * folder or app it asks about.
 */
export function cardLine(
  card:
    | Ask
    | Pick<PermissionAsk, "kind" | "page" | "status" | "target">
    | AskRecord,
): string {
  if (card.kind === "question") {
    return "question" in card
      ? card.question.trim() || "Waiting for you to answer"
      : card.questions[0]?.trim() || "Waiting for you to answer";
  }
  if (card.kind === "pick") {
    return `Waiting for you to choose ${card.what.trim() || card.of}`;
  }
  if (card.kind === "print") {
    return `Print “${card.file.split(/[\\/]/).pop() ?? card.file}”?`;
  }
  if (card.kind === "run") {
    return card.title;
  }
  if (card.kind === "sign-in") {
    const waiting = card.apps.filter((app) => app.standing === "waiting");
    return `Waiting for you to connect ${(waiting.length > 0 ? waiting : card.apps).map((app) => app.name).join(", ")}`;
  }
  const kind = card.kind === "permission" ? card.on : card.kind;
  const status =
    card.kind === "permission"
      ? card.stage.is === "waiting"
        ? card.stage.on
        : "open"
      : card.status;
  if (kind === "page") {
    const title = "askers" in card ? card.askers[0]?.title : undefined;
    return title ?? `Waiting for you on ${siteOf(card.page?.url) ?? "a page"}`;
  }
  if (kind === "location") {
    return "Can Instrument use your location?";
  }
  if (kind === "admin") {
    return status === "admin-prompt"
      ? "Waiting for the administrator prompt"
      : "Run as administrator?";
  }
  const name = askTargetName(kind, card.target);
  switch (status) {
    case "macos-asking":
      return `Your Mac is asking about ${name}`;
    case "windows-blocked":
      return `Windows is blocking changes to ${name}`;
    default:
      return `Waiting for your OK to use ${name}`;
  }
}

/**
 * Appends this device's answer to an ask, whichever computer it belongs
 * to: answers who gave it and when. The first fresh answer in log order
 * wins; this one may come after another.
 */
export async function appendAnswer(
  chatId: ChatId,
  askId: string,
  given: AnswerGiven,
): Promise<AnswerRef | undefined> {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    return undefined;
  }
  return askWriter(chatId).answer(chatId, sessionId, { ask: askId, given });
}

/**
 * Takes a session the person stopped off the asks it is on, or with no
 * session every session off every ask of the chat's, answering none: the
 * Stop ends what the session waited on them for, and an answer would start
 * it again. An ask another session still waits on stays up for that one,
 * and one nobody is left on closes. A later ask for the same thing raises
 * an ask of its own. Every device, the ask's own computer too, writes the
 * Stop as a `stopped` answer naming the asker entries it takes off, which
 * every reader folds the same way and the ask's computer writes into the
 * ask. A run card whose Run was taken stays: the Stop stops its command
 * (`stopRunsOf`), and the card closes with what it printed.
 */
export function closeAsksOf(
  chatId: ChatId,
  sessionId: StoreId.Session | undefined,
): Promise<void> {
  return stopAskers(
    chatId,
    (ask, asker) =>
      !(ask.kind === "run" && ask.stage.is === "taken") &&
      (sessionId === undefined || asker.sessionId === sessionId),
  );
}

/**
 * Takes every session off one ask, answering none, as a Stop of each
 * would: the person letting go of a card from any device, above all one
 * whose computer is not there to act on the answer they gave. Its
 * computer closes it once it reads the records, waking nobody.
 */
export function dismissAsk(chatId: ChatId, askId: string): Promise<void> {
  return stopAskers(chatId, (ask) => ask.id === askId);
}

/** Writes a `stopped` answer naming the live asks' asker entries `picks` takes off. */
async function stopAskers(
  chatId: ChatId,
  picks: (ask: AskRecord, asker: AskRecordAsker) => boolean,
): Promise<void> {
  const leaving = (await chatAskStates(chatId)).flatMap(
    ({ ask, askers, live }) => {
      const off = askers.filter((asker) => picks(ask, asker));
      return live && off.length > 0 ? [{ ask, off }] : [];
    },
  );
  await Promise.all(
    leaving.map(({ ask, off }) =>
      // The entries as this device saw the ask, so no clock but the ask's
      // own is read.
      appendAnswer(chatId, ask.id, {
        askers: off.map(({ at, sessionId: asking }) => ({
          at,
          sessionId: asking,
        })),
        kind: "stopped",
      }),
    ),
  );
}

/**
 * What the agent reads when it runs into something the person must allow
 * first: `what` it was kept from, and the folder or app to ask for.
 */
export function askFirstNote(what: string, ask: string): string {
  return `${what} needs the person's yes. If the work needs it, ask for ${ask} with ${TOOL_NAMES.askPermission}.`;
}

/**
 * What the agent is told when macOS itself refused a path the person's
 * rules allow: the card `ask` raises is the person's way to let the app in,
 * which the system's settings would otherwise be the only one of.
 */
export function macosRefusalNote(shown: string): string {
  return `macOS itself refused ${shown}, not the person's settings. If the work needs it, ask for ${shown} with ${TOOL_NAMES.askPermission}: its card shows them how to let ${APP_NAME} in. Never suggest Full Disk Access.`;
}
