import { DrawnCheckIcon } from "@/client/components/icons/two-state-icons";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { rpcClient } from "@/client/rpc/client";
import {
  askLine,
  type ChatId,
  chooseAnswer,
  chooseInReply,
  chooseWithdrawn,
  type ChooseQuestion,
  chooseQuestions,
  type SessionMessageDataPart,
  type SessionMessagePart,
  QUESTION_SKIP,
} from "@instrument-org/workspace/client";
import { ArrowsOutSimpleIcon } from "@phosphor-icons/react/ArrowsOutSimple";
import { CaretLeftIcon } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { QuestionIcon } from "@phosphor-icons/react/Question";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  type SetStateAction,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { atom, useSetAtom } from "jotai";
import { useReducedMotion } from "motion/react";
import { z } from "zod";
import { toast } from "@/client/lib/toast";
import { keptByIdAtom, useKeptById, withKept } from "@/client/lib/kept-by-id";

import { carry, takeLeft } from "../../lib/carry";
import { cn } from "../../lib/utils";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxBody,
  ChatBoxHead,
  ChatBoxLine,
} from "../chat-box";
import { ChatLine } from "../chat-line";
import { ClippedText } from "../clipped-text";
import { Button } from "../ui/button";
import {
  DictationControls,
  DictationReadout,
  useCanDictate,
} from "../dictation-controls";
import {
  type Dictation,
  isDictating,
  useDictation,
} from "@/client/hooks/use-dictation";
import { appendDictatedText } from "@/client/lib/dictation-text";
import { focusDockedCard } from "../composer-dock";
import { CodeBlockWrapContext } from "../code-block";
import { Markdown } from "../markdown";
import { lookAtAtom } from "../window/look-at";
import { LookedAtContent } from "../window/looked-at-content";
import { SessionMarkdown } from "../session-markdown";
import { FOLD_TRANSITION } from "../transcript/card-motion";
import { ToolCardEmpty } from "./tool-card";

/** The answer to a card: a reply to each of its questions, and a note. */
export type ChooseOutput = SessionMessageDataPart.QuestionCardAnswer;

type ChoosePart = Extract<SessionMessagePart.ToolPart, { type: "tool-choose" }>;

type Choice = ChooseQuestion["choices"][number];

/** How long the pointer rests on a choice before the detail area follows it. */
const DETAIL_HOVER_REST_MS = 150;

/** How long a pick shows on its question before the card moves on or sends. */
export const PICK_SHOWN_MS = 320;

/**
 * How long a card takes no answer after it moves to another step: the second
 * click of a double click, and a click meant for the step before, would answer
 * a question not read yet.
 */
const STEP_GUARD_MS = 340;

/** How far a step slides in, from the side it is on. */
const STEP_SLIDE_PX = 72;

/** The longest label Quick Look's title shows whole in a narrow window. */
const LOOK_TITLE_CHARS = 40;

/** Where the person is with one question before they send the card. */
interface Draft {
  /** What they typed into the row for their own answer. */
  own: string;
  /** The labels of the choices they picked. */
  picked: string[];
  skipped: boolean;
}

const EMPTY_DRAFT: Draft = { own: "", picked: [], skipped: false };

/**
 * Where the person is with each open card, by its ask's id, kept with the
 * layout so a reload, a renderer crash included, opens the card as they left
 * it. Removed once its answer is taken (`forgetQuestionCardDraftsAtom`).
 */
const questionCardDraftsAtom = keptByIdAtom(
  "layout",
  "question-card-drafts.v1",
  z.array(
    z.object({
      own: z.string(),
      picked: z.array(z.string()),
      skipped: z.boolean(),
    }),
  ),
);

/** Lets go of where the person was with a card, once its answer is taken. */
export const forgetQuestionCardDraftsAtom = atom(
  null,
  (_get, set, askId: string) => {
    set(questionCardDraftsAtom, (all) => withKept(all, askId, undefined));
  },
);

function replyOf(draft: Draft): SessionMessageDataPart.QuestionReply {
  const own = draft.own.trim();
  const picked = own ? [...draft.picked, own] : draft.picked;
  return draft.skipped || picked.length === 0 ? { skipped: true } : { picked };
}

function hasReply(draft: Draft) {
  return !draft.skipped && (draft.picked.length > 0 || draft.own.trim() !== "");
}

function isSettled(draft: Draft) {
  return draft.skipped || hasReply(draft);
}

/**
 * A card of one to four questions, drawn from nothing but what it asks and
 * how it was answered, so it can be drawn without a session behind it.
 *
 * While `open`, it shows one question at a time, as tall as that question
 * needs, with where it is among several ("2 of 4") and a way back and forward
 * at its top right. A click on a choice of a question of one answer
 * is that answer: the pick shows for a moment, then the card slides on to the
 * next question still waiting. Once none is, a card of several lists every
 * answer to go back to or send, and a card of one sends. A question of several
 * answers counts its picks and moves on with its button. Every question has a
 * row for the person's own words, Skip, which drops whatever was picked or
 * typed there, and the button, which waits until the question has an answer.
 * A question whose choices carry `detail` shows it
 * beside the choices at every width, for the choice the keyboard is on or the
 * pointer rests on.
 *
 * `ended` is a card nothing is listening to any more; `closed` is one that
 * was answered or failed, `inReply` one the person answered by writing in
 * the chat instead, and `withdrawn` one the agent took down. Anything but
 * open draws whole, each question over its answer.
 *
 * `askId` keeps where the person is with the card until its answer is taken;
 * a card with none keeps it only while it is drawn.
 *
 * `sending` is an answer on its way, drawn as given before the agent has it.
 * `place` says where an open card is among several waiting ("1 of 2").
 * `onShown` hears which question is on show, so a reply typed in the chat
 * ("2") can be read against it.
 *
 * It runs as wide as the reply box it is docked over (`isWide`), and stops
 * where a chat's other boxes do in the transcript.
 *
 * Each choice carries its number as a label, so a reply typed in the chat
 * can name it.
 */
export function QuestionCard({
  askId,
  inReply = false,
  isWide = false,
  onAnswer,
  onShown,
  output,
  place,
  questions,
  sending,
  status,
  withdrawn = false,
}: {
  askId?: string;
  inReply?: boolean;
  isWide?: boolean;
  onAnswer: (output: ChooseOutput) => void;
  onShown?: (at: number) => void;
  output?: ChooseOutput;
  place?: string;
  questions: ChooseQuestion[];
  sending?: ChooseOutput;
  status: "closed" | "ended" | "open";
  withdrawn?: boolean;
}) {
  const [shownDrafts, setShownDrafts] = useState<Draft[]>([]);
  const [keptDrafts, keepDrafts] = useKeptById(questionCardDraftsAtom, askId);
  const drafts = askId === undefined ? shownDrafts : (keptDrafts ?? []);
  const setDrafts = (change: SetStateAction<Draft[]>) => {
    if (askId === undefined) {
      setShownDrafts(change);
      return;
    }
    keepDrafts((kept) =>
      typeof change === "function" ? change(kept ?? []) : change,
    );
  };
  const isSeveral = questions.length > 1;
  const isAllSettled = questions.every((_, index) =>
    isSettled(drafts[index] ?? EMPTY_DRAFT),
  );
  // One past the last question is the review of a card of several.
  const [step, setStep] = useState(
    isSeveral && isAllSettled ? questions.length : 0,
  );
  const isReview = step === questions.length;
  // A pick just made, shown on its question before the card moves on.
  const [isShowingPick, setIsShowingPick] = useState(false);
  // The pointer has not moved since the step came up under it, so the row it
  // is over is not one it was put on.
  const [isPointerResting, setIsPointerResting] = useState(false);
  const guardedUntil = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<HTMLDivElement>(null);
  const heightBefore = useRef<number>(undefined);
  const isReduced = useReducedMotion();

  const isOpen = status === "open" && sending === undefined;
  const draftAt = (index: number) => drafts[index] ?? EMPTY_DRAFT;
  const typeOwnAt = (index: number, typed: SetStateAction<string>) => {
    setDrafts((all) =>
      questions.map((question, each) => {
        const draft = all[each] ?? EMPTY_DRAFT;
        if (each !== index) {
          return draft;
        }
        const own = typeof typed === "function" ? typed(draft.own) : typed;
        return {
          own,
          // Their own words are the answer to a question of one choice,
          // so a choice picked before goes.
          picked: question.multiSelect || own.trim() === "" ? draft.picked : [],
          skipped: false,
        };
      }),
    );
  };
  // The question a take into the own-answer row writes into: the one on show
  // as it starts, kept until its words land, whichever step is on show then.
  const [ownAt, setOwnAt] = useState(0);
  // Finished even if the card goes away mid-recording, as it does when another
  // tab comes up: the words land in what is kept of the card.
  const ownDictation = useDictation({
    finishOnUnmount: askId !== undefined,
    onText: (text) => {
      typeOwnAt(ownAt, (own) => appendDictatedText(own, text));
    },
    surface: "question-note",
  });
  if (!isDictating(ownDictation.phase) && ownAt !== step) {
    setOwnAt(step);
  }
  // The box goes once the card stops being open, so a take still recording
  // into it is thrown away rather than left on with no controls.
  const cancelDictation = useEffectEvent(() => {
    ownDictation.cancel();
  });
  useEffect(() => {
    if (!isOpen) {
      cancelDictation();
    }
  }, [isOpen]);
  const tellShown = useEffectEvent((at: number) => {
    onShown?.(at);
  });
  useEffect(() => {
    if (isOpen) {
      tellShown(step);
    }
  }, [isOpen, step]);
  const slideIn = useEffectEvent((from: number) => {
    const shown = stepRef.current;
    if (!shown || !heightBefore.current || isReduced === true) {
      return;
    }
    const timing = {
      duration: FOLD_TRANSITION.duration * 1000,
      easing: `cubic-bezier(${FOLD_TRANSITION.ease.join(", ")})`,
    };
    // Clipped above and below alone, since the rows reach past its sides.
    const clipPath = "inset(0 -0.6875rem)";
    shown.animate(
      [
        { clipPath, height: `${String(heightBefore.current)}px` },
        { clipPath, height: `${String(shown.offsetHeight)}px` },
      ],
      timing,
    );
    shown.firstElementChild?.animate(
      [
        { opacity: 0, transform: `translateX(${String(from)}px)` },
        { opacity: 1, transform: "none" },
      ],
      timing,
    );
  });
  // Moving between steps hides the one the keyboard was in, so it goes on to
  // the step on show rather than falling out of the card.
  const shownStep = useRef(step);
  useLayoutEffect(() => {
    if (shownStep.current === step) {
      return;
    }
    const from = step > shownStep.current ? STEP_SLIDE_PX : -STEP_SLIDE_PX;
    shownStep.current = step;
    slideIn(from);
    const card = cardRef.current;
    const focused = document.activeElement;
    if (
      card &&
      focused !== null &&
      card.contains(focused) &&
      focused.closest("[inert]") !== null
    ) {
      focusDockedCard(card);
    }
  }, [step]);

  // Answering waits for dictated words, so they go with it.
  const isHolding = isDictating(ownDictation.phase);

  const goTo = (to: number) => {
    heightBefore.current = stepRef.current?.offsetHeight;
    guardedUntil.current = performance.now() + STEP_GUARD_MS;
    setIsPointerResting(true);
    setStep(to);
  };
  const send = (settled: Draft[]) => {
    if (!isHolding) {
      onAnswer({
        replies: questions.map((_, index) =>
          replyOf(settled[index] ?? EMPTY_DRAFT),
        ),
      });
    }
  };
  /**
   * Leaves the question on show for the next still waiting, or once none is,
   * for the review of a card of several. A card of one sends.
   */
  const moveOn = (settled: Draft[]) => {
    const isWaiting = (index: number) =>
      !isSettled(settled[index] ?? EMPTY_DRAFT);
    const later = questions.findIndex(
      (_, index) => index > step && isWaiting(index),
    );
    const to =
      later === -1
        ? questions.findIndex((_, index) => isWaiting(index))
        : later;
    if (to !== -1) {
      goTo(to);
    } else if (isSeveral) {
      goTo(questions.length);
    } else {
      send(settled);
    }
  };
  const endShowingPick = useEffectEvent(() => {
    setIsShowingPick(false);
    moveOn(drafts);
  });
  useEffect(() => {
    if (!isShowingPick || !isOpen) {
      return;
    }
    const timer = setTimeout(() => {
      endShowingPick();
    }, PICK_SHOWN_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [isOpen, isShowingPick]);

  if (!isOpen) {
    return (
      <AnsweredCard
        answer={output ?? sending}
        askId={askId}
        ended={status === "ended"}
        inReply={inReply && (output ?? sending) === undefined}
        isWide={isWide}
        questions={questions}
        withdrawn={withdrawn && (output ?? sending) === undefined}
      />
    );
  }

  const current = draftAt(step);
  const question = questions[step];
  const isGuarded = () =>
    isShowingPick || performance.now() < guardedUntil.current;

  /** Settles the question on show with `draft`. */
  const settle = (draft: Draft) => {
    const next = questions.map((_, index) =>
      index === step ? draft : draftAt(index),
    );
    setDrafts(next);
    return next;
  };
  const pick = (label: string) => {
    if (isGuarded()) {
      return;
    }
    if (question?.multiSelect) {
      setDrafts(
        questions.map((_, index) => {
          const draft = draftAt(index);
          return index === step
            ? {
                ...draft,
                picked: draft.picked.includes(label)
                  ? draft.picked.filter((each) => each !== label)
                  : [...draft.picked, label],
                skipped: false,
              }
            : draft;
        }),
      );
      return;
    }
    settle({ own: "", picked: [label], skipped: false });
    setIsShowingPick(true);
  };
  const submit = () => {
    if (hasReply(current) && !isGuarded()) {
      moveOn(settle(current));
    }
  };
  const skip = () => {
    if (!isGuarded()) {
      moveOn(settle({ ...EMPTY_DRAFT, skipped: true }));
    }
  };
  const pickedCount =
    current.picked.length + (current.own.trim() === "" ? 0 : 1);
  const isAnswered = hasReply(current);
  const lastStep = questions.length - (isSeveral && isAllSettled ? 0 : 1);

  return (
    <ChatBox
      className="group/question @container/question relative short:py-2"
      data-pointer-resting={isPointerResting || undefined}
      data-showing-pick={isShowingPick || undefined}
      isWide={isWide}
      onKeyDown={(event) => {
        // A Return held down would go on to answer what comes up next.
        if (event.repeat && event.key === "Enter") {
          event.preventDefault();
        }
      }}
      onPointerMove={(event) => {
        if (event.movementX !== 0 || event.movementY !== 0) {
          setIsPointerResting(false);
        }
      }}
      ref={cardRef}
    >
      <div ref={stepRef}>
        <div
          className={cn(
            isShowingPick &&
              isSeveral &&
              "animate-out delay-200 duration-120 fade-out-0 fill-mode-forwards slide-out-to-left-18 motion-reduce:animate-none",
          )}
        >
          <ChatBoxHead
            className={isSeveral ? "pr-22" : undefined}
            end={isSeveral ? undefined : place}
            icon={<QuestionIcon />}
            title={
              <p>{isReview ? "Review your answers" : question?.question}</p>
            }
          />

          {/* From the card's own edge, so each choice's number stands under the
          icon and its words under the title. */}
          <ChatBoxBody className="mt-2.5 ml-0 short:mt-1">
            {/* Every step stays mounted, so going back to one finds it as it was
            left, and only the one on show takes any room. */}
            {questions.map((each, index) => (
              <div hidden={index !== step} inert={index !== step} key={index}>
                <QuestionStep
                  dictation={index === ownAt ? ownDictation : undefined}
                  draft={draftAt(index)}
                  onOwn={(own) => {
                    typeOwnAt(index, own);
                  }}
                  onPick={pick}
                  onSubmitOwn={submit}
                  question={each}
                />
              </div>
            ))}
            {isReview ? (
              <ChoiceList isBesideDetail={false} role="group">
                {questions.map((each, index) => (
                  <ReviewRow
                    draft={draftAt(index)}
                    key={index}
                    onOpen={() => {
                      if (!isGuarded()) {
                        goTo(index);
                      }
                    }}
                    question={each}
                  />
                ))}
              </ChoiceList>
            ) : null}
          </ChatBoxBody>
        </div>
      </div>

      {/* Over the header's right end, level with the title's first line, and
          outside what slides, so it holds still as one question replaces
          another. */}
      {isSeveral ? (
        <div className="absolute top-2.5 right-1.25 flex items-center gap-0.5 text-xs text-faint-foreground tabular-nums short:top-1.5">
          <Button
            aria-label="Previous question"
            className="size-6"
            disabled={step === 0 || isShowingPick}
            onClick={() => {
              goTo(step - 1);
            }}
            size="icon"
            variant="ghost-muted"
          >
            <CaretLeftIcon className="size-3.5" />
          </Button>
          {isReview ? null : (
            <span>{`${String(step + 1)} of ${String(questions.length)}`}</span>
          )}
          <Button
            aria-label="Next question"
            className="size-6"
            disabled={step === lastStep || isShowingPick}
            onClick={() => {
              goTo(step + 1);
            }}
            size="icon"
            variant="ghost-muted"
          >
            <CaretRightIcon className="size-3.5" />
          </Button>
        </div>
      ) : null}

      <ChatBoxActions
        className="short:mt-1"
        start={
          <div className="flex items-center gap-1.5 text-xs text-faint-foreground tabular-nums">
            {isSeveral && place !== undefined ? <span>{place}</span> : null}
            {question?.multiSelect && pickedCount > 0 ? (
              <span>{`${String(pickedCount)} picked`}</span>
            ) : null}
          </div>
        }
      >
        {isReview ? null : (
          <Button
            disabled={isHolding}
            onClick={skip}
            size="compact"
            variant="ghost-muted"
          >
            {QUESTION_SKIP}
          </Button>
        )}
        <Button
          // The review opens with the keyboard on Send.
          data-card-home={isReview ? "" : undefined}
          disabled={isHolding || isShowingPick || !(isReview || isAnswered)}
          onClick={() => {
            if (!isReview) {
              submit();
            } else if (!isGuarded()) {
              send(drafts);
            }
          }}
          size="compact"
          variant="brand"
        >
          {isReview || !isSeveral ? "Send" : "Next"}
          {/* Return presses it from the person's own answer and on the review;
              on a choice it picks that choice. */}
          <span
            aria-hidden
            className="hidden group-has-[:is(textarea,[data-card-home]:not([data-choice])):focus]/question:contents"
          >
            <ShortcutKeys accelerator="Enter" />
          </span>
        </Button>
      </ChatBoxActions>
    </ChatBox>
  );
}

/** One answer on the review, under its question; pressing it goes back to that question. */
function ReviewRow({
  draft,
  onOpen,
  question,
}: {
  draft: Draft;
  onOpen: () => void;
  question: ChooseQuestion;
}) {
  const own = draft.own.trim();
  return (
    <button
      className={cn(rowClassName(false), "flex-col gap-0.5")}
      onClick={onOpen}
      type="button"
    >
      <span className="pl-7.5 text-xs text-faint-foreground">
        {question.question || question.header}
      </span>
      {hasReply(draft) ? (
        question.choices.map((choice, index) =>
          draft.picked.includes(choice.label) ? (
            <span className="flex items-start gap-2.5" key={index}>
              <NumberKey isPicked>{index + 1}</NumberKey>
              <span className="min-w-0 flex-1 text-foreground">
                {choice.label}
              </span>
            </span>
          ) : null,
        )
      ) : (
        <span className="pl-7.5">Skipped</span>
      )}
      {own && !draft.skipped ? (
        <span className="flex items-start gap-2.5">
          <NumberKey isPicked>
            <PencilSimpleIcon className="size-3" />
          </NumberKey>
          <span className="line-clamp-3 min-w-0 flex-1 text-foreground">
            {own}
          </span>
        </span>
      ) : null}
    </button>
  );
}

/**
 * One question while the card is open: its choices and a row for the
 * person's own words, and, when any choice carries detail, the area that
 * shows it beside them, headed by the number and name of the choice on show,
 * whose row has the area's shade. No other row has one, so a picked choice
 * shows by its number and its mark alone.
 */
function QuestionStep({
  dictation,
  draft,
  onOwn,
  onPick,
  onSubmitOwn,
  question,
}: {
  /** The microphone of the own-answer row, on the step a take writes into. */
  dictation?: Dictation;
  draft: Draft;
  onOwn: (own: string) => void;
  onPick: (label: string) => void;
  onSubmitOwn: () => void;
  question: ChooseQuestion;
}) {
  const canDictate = useCanDictate();
  const isMulti = question.multiSelect === true;
  const hasOwn = draft.own.trim() !== "";
  const isOwnDictating =
    dictation !== undefined && isDictating(dictation.phase);
  const hasDetail = question.choices.some((choice) => choice.detail);
  // The choice the detail area shows: the first until the keyboard or the
  // pointer says otherwise.
  const [shown, setShown] = useState(0);
  const rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stopResting = () => {
    clearTimeout(rest.current);
    rest.current = undefined;
  };
  useEffect(() => stopResting, []);
  const { isCut, ref: besideRef } = useIsCut(shown);

  const choices = (
    <ChoiceList
      isBesideDetail={hasDetail}
      role={isMulti ? "group" : "radiogroup"}
    >
      {question.choices.map((choice, index) => {
        const isSelected = draft.picked.includes(choice.label);
        const isShown = hasDetail && index === shown;
        return (
          <button
            aria-checked={isSelected}
            aria-description={hasDetail ? choice.description : undefined}
            className={cn(
              rowClassName(isSelected),
              hasDetail && isSelected && "bg-transparent",
              isShown &&
                "bg-(--question-shade) text-foreground hover:bg-(--question-shade) focus-visible:bg-(--question-shade)",
            )}
            data-card-home={index === 0 ? "" : undefined}
            data-choice=""
            data-choice-shown={isShown || undefined}
            key={index}
            onClick={() => {
              onPick(choice.label);
            }}
            onFocus={() => {
              stopResting();
              setShown(index);
            }}
            // The detail follows only a pointer that rests, so crossing other
            // choices on the way to it leaves it as it was.
            onPointerEnter={() => {
              stopResting();
              rest.current = setTimeout(() => {
                setShown(index);
              }, DETAIL_HOVER_REST_MS);
            }}
            onPointerLeave={stopResting}
            role={isMulti ? "checkbox" : "radio"}
            // Named, so the window's keyboard home lands on the first
            // choice rather than on whatever button comes first.
            tabIndex={index === 0 ? 0 : undefined}
            type="button"
          >
            {/* A label a reply typed in the chat can name it by. */}
            <NumberKey isPicked={isSelected}>{index + 1}</NumberKey>
            <span className="flex min-w-0 flex-1 flex-col">
              <span
                className={cn(hasDetail && "line-clamp-2")}
                data-may-cut={hasDetail || undefined}
              >
                {choice.label}
              </span>
              {choice.description ? (
                <span
                  aria-hidden={hasDetail || undefined}
                  className={cn(
                    "text-xs text-faint-foreground",
                    hasDetail && "hidden @2xl/question:line-clamp-2",
                  )}
                  data-may-cut={hasDetail || undefined}
                >
                  {choice.description}
                </span>
              ) : null}
            </span>
            {isMulti ? <PickMark isPicked={isSelected} /> : null}
          </button>
        );
      })}
      {/* The answer none of the choices are, as one more row: typed into
          rather than clicked, growing a line at a time like the reply box
          up to a few lines, then scrolling. */}
      <div
        className={cn(
          rowClassName(hasOwn),
          !hasOwn && "focus-within:bg-foreground/3",
        )}
      >
        <NumberKey isPicked={hasOwn}>
          <PencilSimpleIcon className="size-3" />
        </NumberKey>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex items-start gap-2">
            <textarea
              aria-label="Your own answer"
              className="field-sizing-content max-h-32 min-w-0 flex-1 resize-none scroll-py-[min(1.5rem,25%)] bg-transparent scroll-fade-y text-foreground outline-none placeholder:text-faint-foreground"
              onChange={(event) => {
                onOwn(event.target.value);
              }}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.shiftKey &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  onSubmitOwn();
                }
              }}
              placeholder="Something else…"
              rows={1}
              value={draft.own}
            />
            {dictation && (canDictate || isOwnDictating) ? (
              // Pulled into the row's padding, so the microphone leaves
              // the row a line tall.
              <DictationControls
                className="-my-1 -mr-1"
                dictation={dictation}
                size="sm"
              />
            ) : null}
          </span>
          {dictation && isOwnDictating ? (
            <DictationReadout dictation={dictation} />
          ) : null}
        </span>
      </div>
    </ChoiceList>
  );

  const shownChoice = question.choices[shown] ?? question.choices[0];
  if (!hasDetail || shownChoice === undefined) {
    return choices;
  }
  return (
    <div className="question-beside flex gap-2.5" ref={besideRef}>
      <div className="w-[43%] shrink-0 @2xl/question:w-[46%]">{choices}</div>
      <DetailArea
        choices={question.choices}
        isCut={isCut}
        picked={draft.picked}
        shown={shownChoice}
      />
    </div>
  );
}

/**
 * Whether the choice on show has more than the card draws: words cut at two
 * lines (`data-may-cut`), a detail that scrolls, or a picture, which is drawn
 * no larger than the area.
 */
function useIsCut(shown: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [isCut, setIsCut] = useState(false);
  useLayoutEffect(() => {
    const beside = ref.current;
    const area = beside?.querySelector("[data-detail-shown]");
    if (!beside || !area) {
      return;
    }
    const measure = () => {
      const parts = beside.querySelectorAll(
        "[data-choice-shown] [data-may-cut], [data-detail-shown] [data-may-cut], [data-detail-shown] :is(.markdown-table-frame, pre)",
      );
      setIsCut(
        area.querySelector("img") !== null ||
          [...parts].some(
            (each) =>
              each.scrollHeight > each.clientHeight + 1 ||
              each.scrollWidth > each.clientWidth + 1,
          ),
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(beside);
    for (const each of area.querySelectorAll("[data-may-cut] > *")) {
      observer.observe(each);
    }
    return () => {
      observer.disconnect();
    };
  }, [shown]);
  return { isCut, ref };
}

/**
 * What the choice on show means: its number and name, its description, where
 * the card is too narrow for one under each choice, and its detail as
 * Markdown, scrolling under them. A choice with no detail has its description
 * at every width.
 *
 * With more than fits (`isCut`), a button in its corner opens the whole of it
 * in Quick Look, and so does a press anywhere on the area that isn't on a
 * link or a control or the end of selecting words.
 *
 * It is as tall as the choices or the tallest of `choices`' details up to a
 * share of the chat's height, and never changes height under the pointer:
 * the card sits on the composer, so any change in its height moves the
 * choices, and would slide another one under a pointer at rest, which would
 * then show its own detail, and so on.
 */
function DetailArea({
  choices,
  isCut,
  picked,
  shown,
}: {
  choices: Choice[];
  isCut: boolean;
  /** The labels of the choices picked. */
  picked: string[];
  shown: Choice;
}) {
  const lookId = useId();
  const setLookAt = useSetAtom(lookAtAtom);
  const open = () => {
    setLookAt({
      content: { id: lookId, title: shown.label },
      kind: "content",
    });
  };
  return (
    <div
      className={cn(
        "question-detail relative -mr-1.5 min-h-16 min-w-0 flex-1 rounded-lg bg-(--question-shade)",
        isCut && "cursor-pointer",
      )}
      data-detail=""
      onClick={(event) => {
        const isOnControl =
          event.target instanceof Element &&
          event.target.closest("a, button, summary, [role=link]") !== null;
        if (isCut && !isOnControl && window.getSelection()?.isCollapsed) {
          open();
        }
      }}
    >
      {/* Every choice's detail laid out unseen in one cell gives the area its
          height. */}
      <div
        aria-hidden
        className="invisible grid max-h-[min(13.5rem,calc(var(--conversation-height,40rem)*0.4))] overflow-hidden *:col-start-1 *:row-start-1 *:min-w-0"
        inert
      >
        {choices.map((each, index) => (
          <div className="flex flex-col" key={index}>
            <DetailContent
              choice={each}
              isPicked={picked.includes(each.label)}
              number={index + 1}
            />
          </div>
        ))}
      </div>
      <div className="absolute inset-0 flex flex-col" data-detail-shown="">
        <DetailContent
          choice={shown}
          isPicked={picked.includes(shown.label)}
          key={choices.indexOf(shown)}
          number={choices.indexOf(shown) + 1}
        />
      </div>
      {isCut ? (
        <Button
          aria-label="Open detail"
          className="absolute top-1 right-1 size-6"
          onClick={open}
          size="icon"
          variant="ghost-muted"
        >
          <ArrowsOutSimpleIcon className="size-3.5" />
        </Button>
      ) : null}
      <LookedAtContent id={lookId}>
        {shown.label.length > LOOK_TITLE_CHARS ? (
          <p className="font-medium">{shown.label}</p>
        ) : null}
        {shown.description ? <p>{shown.description}</p> : null}
        {shown.detail ? (
          <CodeBlockWrapContext value={false}>
            <Markdown markdown={shown.detail} />
          </CodeBlockWrapContext>
        ) : null}
      </LookedAtContent>
    </div>
  );
}

/**
 * A choice's number and name over its description and detail. The name is
 * level with the first choice's label, and its line ends clear of the corner
 * the open button stands in.
 */
function DetailContent({
  choice,
  isPicked,
  number,
}: {
  choice: Choice;
  isPicked: boolean;
  number: number;
}) {
  return (
    <>
      <div className="flex shrink-0 items-start gap-2 pt-1.5 pr-8 pb-1 pl-3 text-[13px] leading-5 font-medium">
        <NumberKey isPicked={isPicked}>{number}</NumberKey>
        <span className="min-w-0 truncate">{choice.label}</span>
      </div>
      {choice.description ? (
        <p
          className={cn(
            "px-3 text-xs leading-4.5 text-muted-foreground",
            choice.detail
              ? "mb-1 line-clamp-2 shrink-0 @2xl/question:hidden"
              : "overflow-y-auto scroll-fade-y pb-2",
          )}
          data-may-cut=""
        >
          {choice.description}
        </p>
      ) : null}
      {choice.detail ? (
        <div
          className="min-h-0 flex-1 overflow-y-auto scroll-fade-y px-3 pb-2"
          data-may-cut=""
        >
          <CodeBlockWrapContext value={false}>
            <SessionMarkdown
              className="text-[13px] leading-5"
              markdown={choice.detail}
            />
          </CodeBlockWrapContext>
        </div>
      ) : null}
    </>
  );
}

/**
 * The rows of a question, pulled out by their own padding so the marks line
 * up with the question while a highlighted row still has room around its
 * text. In a chat's composer they stop at a share of the chat's height
 * (`--conversation-height`, set by the chat) and scroll, with a fade along
 * each edge while there is more past it, so the question and Skip stay in
 * view. A field typed into keeps its whole row in view as it grows, so the
 * line being written is never under the fade.
 */
function ChoiceList({
  children,
  isBesideDetail,
  role,
}: {
  children: ReactNode;
  /** Whether the rows end short of the detail area rather than at the card's edge. */
  isBesideDetail: boolean;
  role: "group" | "radiogroup";
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ above: false, below: false });
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const observer = new ResizeObserver(() => {
      revealTypedRow(list);
      setMore(moreOf(list));
    });
    observer.observe(list);
    for (const row of list.children) {
      observer.observe(row);
    }
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    // Positioned, so each row's offsetTop is measured from the list. The
    // fade is a mask, so it comes out to whatever the box is drawn on.
    <div
      className={cn(
        "relative -ml-1.5 flex max-h-[calc(var(--conversation-height)*0.4)] flex-col gap-0.5 overflow-y-auto scroll-fade-none *:shrink-0",
        !isBesideDetail && "-mr-1.5",
        more.above && "mask-t-from-[calc(100%-2.5rem)]",
        more.below && "mask-b-from-[calc(100%-2.5rem)]",
      )}
      data-more-above={more.above || undefined}
      data-more-below={more.below || undefined}
      onFocus={(event) => {
        revealTypedRow(event.currentTarget);
      }}
      onScroll={(event) => {
        setMore(moreOf(event.currentTarget));
      }}
      ref={listRef}
      role={role}
    >
      {children}
    </div>
  );
}

function moreOf(list: HTMLElement) {
  return {
    above: list.scrollTop > 1,
    below: list.scrollHeight - list.scrollTop - list.clientHeight > 1,
  };
}

/** Scrolls the list until the row of a focused field in it ends inside it. */
function revealTypedRow(list: HTMLElement) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLTextAreaElement) || !list.contains(focused)) {
    return;
  }
  const row = [...list.children].find((each) => each.contains(focused));
  if (!(row instanceof HTMLElement)) {
    return;
  }
  const bottom = row.offsetTop + row.offsetHeight;
  if (bottom > list.scrollTop + list.clientHeight) {
    list.scrollTop = bottom - list.clientHeight;
  }
}

/** What a question card answered over the reply box is known by on its way to its place in the chat. */
export const answeredKey = (askId: string) => `answered:${askId}`;

/**
 * A question that is no longer open, kept whole where it was asked and drawn
 * as the card the person answered: each question's own words, then every
 * choice in its place with its number, so a reply that goes on to discuss
 * the answers (grading a quiz) reads against what was there to pick. A
 * picked choice keeps its filled mark and its description, and words the
 * person typed sit in a row of their own under the pencil, long ones cut
 * with Show more. The rest
 * are bare gray numbers with nothing to press. A question skipped, or left
 * when the card ended, says so beside it; a card answered by a reply in the
 * chat says so once, under its questions. One answered over the reply box
 * comes up from there.
 */
function AnsweredCard({
  answer,
  askId,
  ended,
  inReply,
  isWide,
  questions,
  withdrawn,
}: {
  answer: ChooseOutput | undefined;
  askId: string | undefined;
  ended: boolean;
  inReply: boolean;
  isWide: boolean;
  questions: ChooseQuestion[];
  withdrawn: boolean;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const from =
      askId === undefined ? undefined : takeLeft(answeredKey(askId))?.card;
    if (from && cardRef.current) {
      carry(cardRef.current, from);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, as the answered card comes up
  }, []);
  return (
    <ChatBox className="flex flex-col gap-3" isWide={isWide} ref={cardRef}>
      {questions.map((question, index) => {
        const reply = answer?.replies[index];
        const picked = reply && "picked" in reply ? reply.picked : [];
        const labels = new Set(question.choices.map((choice) => choice.label));
        const own = picked.filter((each) => !labels.has(each));
        const status = inReply
          ? undefined
          : withdrawn
            ? "No longer needed"
            : reply && "skipped" in reply
              ? "Skipped"
              : !reply && ended
                ? "No answer"
                : undefined;
        return (
          <div
            className={cn(index > 0 && "border-t border-border pt-3")}
            key={index}
          >
            <ChatBoxHead
              {...(status !== undefined && { end: status })}
              icon={<QuestionIcon />}
              title={question.question || question.header}
            />
            <ul className="mt-1 flex flex-col">
              {question.choices.map((choice, at) => {
                const isPicked = picked.includes(choice.label);
                return (
                  <li className={answeredRowClassName} key={at}>
                    {isPicked ? (
                      <NumberKey isPicked>{at + 1}</NumberKey>
                    ) : (
                      <span
                        aria-hidden
                        className={cn(numberClassName, "text-faint-foreground")}
                      >
                        {at + 1}
                      </span>
                    )}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span
                        className={cn(
                          "text-pretty",
                          !isPicked && "text-muted-foreground",
                        )}
                      >
                        {isPicked ? (
                          <span className="sr-only">Picked: </span>
                        ) : null}
                        {choice.label}
                      </span>
                      {isPicked && choice.description ? (
                        <span className="text-xs text-pretty text-faint-foreground">
                          {choice.description}
                        </span>
                      ) : null}
                    </span>
                  </li>
                );
              })}
              {own.map((words, at) => (
                <li className={answeredRowClassName} key={`own-${String(at)}`}>
                  <NumberKey isPicked>
                    <PencilSimpleIcon className="size-3" />
                  </NumberKey>
                  <span className="min-w-0 flex-1 text-pretty">
                    <span className="sr-only">Your own answer: </span>
                    <ClippedText
                      keptAs={`answer:${question.question}:${String(at)}`}
                      linePx={20}
                      lines={5}
                      text={words}
                    />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {inReply ? (
        <ChatBoxLine className="mt-0 ml-7.5">
          Answered in your reply
        </ChatBoxLine>
      ) : null}
      {answer?.note ? (
        <ChatBoxLine className="mt-0 ml-7.5 border-l-2 pl-2.5 whitespace-pre-wrap">
          {answer.note}
        </ChatBoxLine>
      ) : null}
    </ChatBox>
  );
}

/** A row of an answered card, spaced as the open card's rows are. */
const answeredRowClassName =
  "flex items-start gap-2.5 py-1 text-[13px] leading-5";

export function ToolChoose({
  part,
  chatId,
}: {
  part: ChoosePart;
  chatId: ChatId;
}) {
  const forgetDrafts = useSetAtom(forgetQuestionCardDraftsAtom);
  const answer = useMutation(
    rpcClient.workspace.chats.answerQuestion.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t send your answer", { cause: error });
      },
    }),
  );

  // The card stays open on the chat until it is answered, skipped, or the
  // person writes in the chat instead, whatever has happened to the turn
  // that asked it. One that carries its card waits by the composer instead
  // (`QuestionDock`), once the turn that asked it is over.
  const asks = useQuery(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }),
  ).data;
  const ask = asks?.find(
    (open): open is Extract<typeof open, { kind: "question" }> =>
      open.kind === "question" &&
      open.askers.some((asker) => asker.partId === part.metadata.id),
  );
  // Held from the click until the answer lands in the part, not just while
  // the call is pending: the call settles before the part's update brings the
  // answer, and the card falling back to open in between reads as the click
  // not taking. A failure clears it so the card opens again.
  const [sending, setSending] = useState<ChooseOutput>();

  const questions = chooseQuestions(part.input);
  // Asked, and not yet on record. Its line stands from here until the card
  // goes up by the composer, in the place the step that wrote it had.
  if (
    ask === undefined &&
    (part.state === "input-streaming" || part.state === "input-available")
  ) {
    return questions.length === 0 ? null : (
      <ChatLine icon={<QuestionIcon />}>{askLine(questions)}</ChatLine>
    );
  }
  if (questions.length === 0) {
    return <ToolCardEmpty message="The question has not arrived yet." />;
  }

  const output =
    part.state === "output-available" ? chooseAnswer(part.output) : undefined;
  const inReply =
    part.state === "output-available" && chooseInReply(part.output);
  const withdrawn =
    part.state === "output-available" && chooseWithdrawn(part.output);
  // Answered on any device and not taken yet by the computer that asked,
  // which writes it onto the call: drawn as given meanwhile.
  const given = output === undefined ? ask?.answered : undefined;
  // Answerable once the call has returned, which is what the answer is
  // written onto, and until any device answers it.
  const isOpen =
    ask !== undefined &&
    ask.answerable &&
    output === undefined &&
    !inReply &&
    !withdrawn &&
    part.state === "output-available";
  if (
    ask?.card !== undefined &&
    output === undefined &&
    !inReply &&
    !withdrawn &&
    given === undefined &&
    sending === undefined
  ) {
    return (
      <ChatLine icon={<QuestionIcon />}>
        {ask.question}
        {!ask.held && (
          <span className="text-faint-foreground"> You can answer below.</span>
        )}
      </ChatLine>
    );
  }
  const line =
    ask === undefined || output !== undefined
      ? undefined
      : given && !ask.here
        ? `You answered from ${given.by}. ${ask.computer} needs to be on for it to take effect.`
        : !given && ask.away
          ? `${ask.here ? "This computer" : ask.computer} wasn’t available when you answered on ${ask.away.by}. Please answer again.`
          : undefined;

  const card = (
    <QuestionCard
      askId={ask?.id}
      inReply={inReply}
      onAnswer={(answered) => {
        if (!ask) {
          return;
        }
        setSending(answered);
        answer.mutate(
          { answer: answered, askId: ask.id, id: chatId },
          {
            onError: () => {
              setSending(undefined);
            },
            onSuccess: () => {
              forgetDrafts(ask.id);
            },
          },
        );
      }}
      output={output}
      questions={questions}
      sending={output === undefined ? (sending ?? given?.answer) : undefined}
      status={
        // Closed with no answer drawn while the chat's asks load, so the card
        // neither offers buttons nor says it ended before it knows.
        output !== undefined || inReply || withdrawn || asks === undefined
          ? "closed"
          : isOpen || sending !== undefined || given !== undefined
            ? "open"
            : "ended"
      }
      withdrawn={withdrawn}
    />
  );
  return line === undefined ? (
    card
  ) : (
    <div>
      {card}
      <p className="mt-1.5 px-1 text-[13px] text-muted-foreground">{line}</p>
    </div>
  );
}

/** A choice's number, 18px in the 20px column a box's icon stands in. */
const numberClassName =
  "mx-px mt-px grid size-4.5 shrink-0 place-items-center text-[11px] leading-none tabular-nums";

/**
 * A choice's number on a small key, so it reads as the label a reply can name
 * it by, filled once picked. The row for the person's own words has a pencil
 * on it.
 */
function NumberKey({
  children,
  isPicked,
}: {
  children: ReactNode;
  isPicked: boolean;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        numberClassName,
        "rounded-[5px] font-medium",
        isPicked
          ? "bg-brand-600 text-brand-foreground group-data-showing-pick/question:animate-in group-data-showing-pick/question:duration-200 group-data-showing-pick/question:zoom-in-75 motion-reduce:animate-none"
          : "bg-foreground/5 text-muted-foreground inset-ring inset-ring-foreground/10",
      )}
    >
      {children}
    </span>
  );
}

/** The checkbox at the end of a choice that is one of several to pick, which tells it from one that answers at a press. */
function PickMark({ isPicked }: { isPicked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mt-0.75 grid size-3.5 shrink-0 place-items-center rounded-sm",
        isPicked
          ? "bg-brand-600 text-brand-foreground"
          : "bg-foreground/5 inset-ring inset-ring-foreground/25",
      )}
    >
      <DrawnCheckIcon className="size-2.5" isShown={isPicked} />
    </span>
  );
}

function rowClassName(isSelected: boolean) {
  // Rows as a menu draws them, highlighted under the pointer rather than each
  // boxed in a border: the marks already say these are things to pick.
  // The ring sits inside the row: the list scrolls, and clips anything
  // drawn past its sides.
  return cn(
    "flex w-full items-start gap-2.5 rounded-lg p-1.5 text-left text-[13px] leading-5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/60 short:py-1",
    isSelected
      ? "bg-foreground/6 text-foreground"
      : "text-muted-foreground transition-opacity group-data-showing-pick/question:opacity-35 hover:bg-foreground/3 hover:text-foreground group-data-pointer-resting/question:hover:bg-transparent group-data-pointer-resting/question:hover:text-muted-foreground focus-visible:bg-foreground/3 focus-visible:text-foreground",
  );
}
