import { joinQuotes, quotesOf, splitQuotes } from "@/client/lib/message-quotes";
import { type Draft, isOnItsWay } from "@/shared/drafts";
import {
  type GuideKept,
  type GuideMark,
  type GuideProgress,
  type GuideRequest,
  type GuideStepStatus,
  type GuideSteps,
} from "@/shared/guides";

/**
 * What a guide keeps of its steps, and how it changes as their requests are
 * written into a chat's box, sent, edited or taken out
 * (`docs/architecture/guides.md`). A request is the step's for as long as
 * its draft opens with the quote it was written under and has words below
 * it: the person may edit the words, and taking the quote or the words out
 * makes the draft theirs alone again.
 */

/** A step, or one choice of a step, by the page's names. */
export interface GuidePlace {
  choice?: string;
  step: string;
}

/** An object that takes any name a page gives as its own key, `__proto__` included. */
function named<Value>(entries?: Record<string, Value>): Record<string, Value> {
  return Object.assign(Object.create(null) as Record<string, Value>, entries);
}

/** A guide's progress as the store has it, copied so it can be changed. */
export function progressFrom(value: unknown): GuideProgress {
  const kept = value as GuideProgress | undefined;
  const steps = named<GuideProgress["steps"][string]>();
  for (const [step, each] of Object.entries(kept?.steps ?? {})) {
    steps[step] = {
      ...each,
      ...(each.choices
        ? {
            choices: named(
              Object.fromEntries(
                Object.entries(each.choices).map(([choice, mark]) => [
                  choice,
                  { ...mark },
                ]),
              ),
            ),
          }
        : {}),
    };
  }
  return { steps };
}

/** Everything a guide keeps a chat or a request for: each step, and each choice of it. */
function keptIn(
  progress: GuideProgress,
): { kept: GuideKept; place: GuidePlace }[] {
  return Object.entries(progress.steps).flatMap(([step, each]) => [
    { kept: each, place: { step } },
    ...Object.entries(each.choices ?? {}).map(([choice, kept]) => ({
      kept,
      place: { choice, step },
    })),
  ]);
}

/** Whether a guide keeps a request of a step's, which the drafts settle (`settle`). */
export function keepsARequest(progress: GuideProgress): boolean {
  return keptIn(progress).some(({ kept }) => kept.request !== undefined);
}

/** What is kept of a step or a choice, made where there is nothing yet. */
function keptAt(progress: GuideProgress, { choice, step }: GuidePlace) {
  const each = (progress.steps[step] ??= {});
  if (choice === undefined) {
    return each;
  }
  each.choices ??= named();
  return (each.choices[choice] ??= {});
}

/** The words a request is written into the box as: the step's name quoted over the words. */
export function requestText(quote: string, words: string): string {
  return joinQuotes([{ quote }, { words: words.trim() }]);
}

/** Whether a draft quotes a request's step. */
function isUnder(draft: Draft, request: GuideRequest): boolean {
  return quotesOf(draft.words).includes(request.quote);
}

/** Whether a draft the person has not sent still has a request in it. */
function isWaitingIn(draft: Draft, request: GuideRequest): boolean {
  const parts = splitQuotes(draft.words);
  return (
    !isOnItsWay(draft) &&
    parts.some((part) => "quote" in part && part.quote === request.quote) &&
    parts.some((part) => "words" in part && part.words.trim() !== "")
  );
}

function markOf(
  kept: GuideKept,
  drafts: readonly Draft[],
  statuses: Readonly<Record<string, GuideMark | undefined>>,
): GuideMark {
  const sentOrder =
    kept.sentOrder === undefined ? {} : { sentOrder: kept.sentOrder };
  const chat = {
    ...(kept.chat === undefined ? {} : { chat: kept.chat }),
    ...sentOrder,
  };
  const { request } = kept;
  const draft = request && drafts.find((each) => each.id === request.draft);
  if (request && draft) {
    if (isWaitingIn(draft, request)) {
      return { ...chat, status: "unsent" };
    }
    if (
      isUnder(draft, request) &&
      (draft.send?.stage === "sending" || draft.send?.stage === "sent") &&
      !(request.message !== undefined && kept.checked)
    ) {
      // Sent, and its turn not over: the chat's list may still say where
      // its turn before stood, which is done.
      const heard = statuses[draft.send.chatId]?.status;
      return {
        chat: draft.send.chatId,
        ...sentOrder,
        status: heard === undefined || heard === "done" ? "working" : heard,
      };
    }
  }
  if (kept.checked) {
    return { ...chat, status: "done" };
  }
  return kept.chat === undefined
    ? { ...chat, status: "not-started" }
    : { ...chat, status: statuses[kept.chat]?.status ?? "working" };
}

/** A step with choices stands where the furthest along of them does, in this order. */
const FURTHEST_FIRST: GuideStepStatus[] = [
  "unsent",
  "working",
  "waiting",
  "stopped",
  "done",
];

/**
 * Where each step of a guide stands, for its page: from the requests
 * waiting in `drafts` and where the window says each chat stands
 * (`statuses`, by chat).
 */
export function stepsOf(
  progress: GuideProgress,
  drafts: readonly Draft[],
  statuses: Readonly<Record<string, GuideMark | undefined>>,
): GuideSteps {
  const steps = named<GuideSteps[string]>();
  for (const [step, each] of Object.entries(progress.steps)) {
    const own = markOf(each, drafts, statuses);
    const choices = Object.entries(each.choices ?? {}).map(
      ([choice, kept]) => [choice, markOf(kept, drafts, statuses)] as const,
    );
    if (choices.length === 0) {
      steps[step] = own;
      continue;
    }
    const marks = [own, ...choices.map(([, mark]) => mark)];
    // A request waiting in the box comes before a step marked done, as it
    // does for a step with no choices.
    const status = marks.some((mark) => mark.status === "unsent")
      ? "unsent"
      : each.checked
        ? "done"
        : (FURTHEST_FIRST.find((one) =>
            marks.some((mark) => mark.status === one),
          ) ?? "not-started");
    steps[step] = {
      ...(each.chat === undefined ? {} : { chat: each.chat }),
      choices: named(Object.fromEntries(choices)),
      ...(each.sentOrder === undefined ? {} : { sentOrder: each.sentOrder }),
      status,
    };
  }
  return steps;
}

/** The chats a guide's steps were sent to. */
export function chatsOf(progress: GuideProgress): string[] {
  return keptIn(progress).flatMap(({ kept }) =>
    kept.chat === undefined ? [] : [kept.chat],
  );
}

/**
 * Brings a guide's progress up to the drafts, changing `progress` in place:
 * a request the person sent gives its step the chat it went to, and makes
 * every other step and choice that chat was for done, since the chat is
 * this one's from here, and counts it among the guide's sent requests,
 * once for each message it is sent as; a request no longer in its draft is
 * forgotten, and so is one whose draft is gone, as it is once the turn it
 * started ends, when `seen` says this process saw the draft with it. A
 * draft another device made may not have reached this one yet, so a
 * request whose draft was never here is left as it is. `seen` is the
 * drafts this process has seen a request in, by id, which settling adds to
 * and takes from. Answers what was sent, and the requests forgotten from a
 * draft left with no words at all (`emptied`: taken out by the person, or
 * for a request written into another box), whose files the guide gave the
 * draft are to be taken back; or undefined when nothing changed.
 */
export function settle(
  progress: GuideProgress,
  drafts: readonly Draft[],
  seen: Set<string>,
):
  | undefined
  | { emptied: GuideRequest[]; sent: (GuidePlace & { chat: string })[] } {
  const sent: (GuidePlace & { chat: string })[] = [];
  const emptied: GuideRequest[] = [];
  let isChanged = false;
  for (const { kept, place } of keptIn(progress)) {
    const { request } = kept;
    if (!request) {
      continue;
    }
    const draft = drafts.find((each) => each.id === request.draft);
    if (draft?.send?.stage === "sent" && isUnder(draft, request)) {
      seen.add(draft.id);
      const { chatId: chat, messageId: message } = draft.send;
      if (request.message === message) {
        continue;
      }
      const step = progress.steps[place.step];
      let sentOrder = 1;
      for (const other of keptIn(progress)) {
        sentOrder = Math.max(sentOrder, (other.kept.sentOrder ?? 0) + 1);
        if (other.kept.chat === chat && other.kept !== step) {
          other.kept.checked = true;
        }
      }
      if (step) {
        step.chat = chat;
        step.checked = false;
        step.sentOrder = sentOrder;
      }
      kept.chat = chat;
      kept.checked = false;
      kept.sentOrder = sentOrder;
      kept.request = { ...request, message };
      sent.push({ ...place, chat });
      isChanged = true;
    } else if (
      draft
        ? isOnItsWay(draft)
          ? !isUnder(draft, request)
          : !isWaitingIn(draft, request)
        : seen.has(request.draft)
    ) {
      if (draft && !isOnItsWay(draft) && draft.words.trim() === "") {
        emptied.push(request);
      }
      seen.delete(request.draft);
      delete kept.request;
      isChanged = true;
    } else if (draft) {
      seen.add(draft.id);
    }
  }
  return isChanged ? { emptied, sent } : undefined;
}

/**
 * Where a step's request goes when its button is pressed: the chat of the
 * step it continues, else the chat the step itself was sent to, else a new
 * chat's box; the draft a request of this guide
 * already waits in there, which the new one takes the place of; whether
 * that one is this same request (`isAgain`), which is left as the person
 * has it; and the drafts requests of this guide wait in in other boxes
 * (`waitingElsewhere`), which are taken out as this one is written, so a
 * guide has one request waiting.
 */
export function placeFor(
  progress: GuideProgress,
  drafts: readonly Draft[],
  {
    continues,
    digest,
    place,
    quote,
  }: { continues?: string; digest: string; place: GuidePlace; quote: string },
): {
  chat?: string;
  draft?: string;
  isAgain: boolean;
  waitingElsewhere: string[];
} {
  const own = progress.steps[place.step];
  const chat =
    (continues === undefined ? undefined : progress.steps[continues]?.chat) ??
    own?.chat;
  const asked = place.choice === undefined ? own : own?.choices?.[place.choice];
  /** The draft a request kept for a step or choice still waits in. */
  const waitingIn = (kept: GuideKept | undefined) => {
    const request = kept?.request;
    const draft = request && drafts.find((each) => each.id === request.draft);
    return request && draft && isWaitingIn(draft, request) ? draft : undefined;
  };
  const all = keptIn(progress).map(({ kept }) => kept);
  const waiting = [asked, ...all].find((kept) => {
    const draft = waitingIn(kept);
    return draft !== undefined && draft.chatId === chat;
  });
  const isAgain =
    waiting !== undefined &&
    waiting === asked &&
    waiting.request?.digest === digest &&
    waiting.request.quote === quote;
  const elsewhere = new Set(
    isAgain
      ? []
      : all.flatMap((kept) => {
          const draft = waitingIn(kept);
          return draft && draft.id !== waiting?.request?.draft
            ? [draft.id]
            : [];
        }),
  );
  return {
    ...(chat === undefined ? {} : { chat }),
    ...(waiting?.request ? { draft: waiting.request.draft } : {}),
    isAgain,
    waitingElsewhere: [...elsewhere],
  };
}

/**
 * The requests of a guide still waiting in a box, unsent, which clearing
 * its progress takes out of their boxes. Each is forgotten from
 * `progress` in place, so what is left is the progress an undo puts back.
 */
export function takeWaiting(
  progress: GuideProgress,
  drafts: readonly Draft[],
): GuideRequest[] {
  const taken: GuideRequest[] = [];
  for (const { kept } of keptIn(progress)) {
    const { request } = kept;
    const draft = request && drafts.find((each) => each.id === request.draft);
    if (request && draft && isWaitingIn(draft, request)) {
      taken.push(request);
      delete kept.request;
    }
  }
  return taken;
}

/** The request a guide keeps for a draft and the step or choice it is for, when it keeps one. */
export function keptForDraft(
  progress: GuideProgress,
  draft: string,
): undefined | { place: GuidePlace; request: GuideRequest } {
  for (const { kept, place } of keptIn(progress)) {
    if (kept.request?.draft === draft) {
      return { place, request: kept.request };
    }
  }
  return undefined;
}

/** The request a guide keeps for a draft, when it keeps one. */
export function requestIn(
  progress: GuideProgress,
  draft: string,
): GuideRequest | undefined {
  return keptIn(progress).find(({ kept }) => kept.request?.draft === draft)
    ?.kept.request;
}

/**
 * Keeps a request for the step or choice it was written for, changing
 * `progress` in place. A draft has one request, so any other kept for the
 * same draft is forgotten.
 */
export function keepRequest(
  progress: GuideProgress,
  place: GuidePlace,
  request: GuideRequest,
) {
  for (const { kept } of keptIn(progress)) {
    if (kept.request?.draft === request.draft) {
      delete kept.request;
    }
  }
  keptAt(progress, place).request = request;
}

/** Marks a step done or not, as the person ticked it, changing `progress` in place. */
export function keepCheck(
  progress: GuideProgress,
  step: string,
  done: boolean,
) {
  keptAt(progress, { step }).checked = done;
}
