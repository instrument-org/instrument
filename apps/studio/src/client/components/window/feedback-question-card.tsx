import { fieldSurface } from "@/client/components/ui/field-surface";
import { SendKeys } from "@/client/components/send-keys";
import {
  DictationControls,
  DictationReadout,
  useCanDictate,
  useDictatedText,
} from "@/client/components/dictation-controls";
import { Button } from "@/client/components/ui/button";
import { Textarea } from "@/client/components/ui/textarea";
import { isDictating } from "@/client/hooks/use-dictation";
import { takeSendKey } from "@/client/lib/send-key";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  FEEDBACK_ANSWERS,
  FEEDBACK_FOLLOW_UPS,
  FEEDBACK_QUESTION,
  type FeedbackAnswer,
  type FeedbackFollowUp,
  MISSED_PARTS,
  type MissedPart,
} from "@/shared/feedback-question";
import { REPORT_NOTE_MAX_LENGTH } from "@/shared/problem-reports";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtom } from "jotai";
import ms from "ms";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { shuffle } from "radashi";

/** Room for the question, which goes under the note in the report. */
const NOTE_MAX_LENGTH = REPORT_NOTE_MAX_LENGTH - 200;

/** How long the thanks stays before the card folds away. */
const THANKS_MS = ms("4 seconds");

/**
 * Where this window is past the question itself. Kept outside the card, so
 * hiding the sidebar halfway through loses nothing typed.
 */
type Step =
  | {
      followUp: FeedbackFollowUp;
      kind: "follow-up";
      note: string;
      /** In an order drawn once, so no part is picked for being first. */
      parts: readonly MissedPart[];
    }
  | { kind: "thanks" };
const feedbackQuestionStepAtom = atom<null | Step>(null);

/**
 * The question asked at the sidebar's foot, in the What's new card's place
 * and shape, and what follows its answer. Main says when it is up
 * (`lib/feedback-question.ts`); once answered here, the card stays for the
 * follow-up and a thanks, then folds away.
 */
export function FeedbackQuestionCard() {
  const [step, setStep] = useAtom(feedbackQuestionStepAtom);
  const { data: isUp } = useQuery(
    rpcClient.feedbackQuestion.live.isUp.experimental_liveOptions(),
  );
  const isReduced = useReducedMotion() === true;
  // Mounted with its answer, so what was up before it is drawn as it stands
  // and only a later change moves.
  if (step === null && isUp === undefined) {
    return null;
  }
  return (
    <AnimatePresence initial={false}>
      {(step ?? isUp) && (
        <motion.div
          animate={{ height: "auto", opacity: 1 }}
          className="shrink-0 overflow-hidden"
          exit={{ height: 0, opacity: 0 }}
          initial={{ height: 0, opacity: 0 }}
          transition={{ duration: isReduced ? 0 : 0.2 }}
        >
          <div className="p-2">
            <div className="relative rounded-xl bg-popover p-3 shadow-float-sm">
              {step === null ? (
                <Question
                  onAnswer={({ followUp }) => {
                    setStep({
                      followUp,
                      kind: "follow-up",
                      note: "",
                      parts: shuffle(MISSED_PARTS),
                    });
                  }}
                />
              ) : step.kind === "follow-up" ? (
                <FollowUp
                  followUp={step.followUp}
                  note={step.note}
                  onClose={() => {
                    setStep(null);
                  }}
                  onNote={(note) => {
                    setStep({ ...step, note });
                  }}
                  onSaid={() => {
                    setStep({ kind: "thanks" });
                  }}
                  parts={step.parts}
                />
              ) : (
                <Thanks
                  onDone={() => {
                    setStep(null);
                  }}
                />
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Question({
  onAnswer,
}: {
  onAnswer: (answer: FeedbackAnswer) => void;
}) {
  const { mutate: noteShown } = useMutation(
    rpcClient.feedbackQuestion.shown.mutationOptions(),
  );
  const answer = useMutation(
    rpcClient.feedbackQuestion.answer.mutationOptions(),
  );
  const close = useMutation(rpcClient.feedbackQuestion.close.mutationOptions());
  useEffect(() => {
    noteShown({});
  }, [noteShown]);
  return (
    <>
      <Title
        onClose={() => {
          close.mutate({});
        }}
      >
        {FEEDBACK_QUESTION}
      </Title>
      <Rows
        onPick={(picked) => {
          answer.mutate({ id: picked.id });
          onAnswer(picked);
        }}
        rows={FEEDBACK_ANSWERS}
      />
    </>
  );
}

function FollowUp({
  followUp,
  note,
  onClose,
  onNote,
  onSaid,
  parts,
}: {
  followUp: FeedbackFollowUp;
  note: string;
  onClose: () => void;
  onNote: (note: string) => void;
  onSaid: () => void;
  parts: readonly MissedPart[];
}) {
  const say = useMutation(
    rpcClient.feedbackQuestion.followUp.mutationOptions(),
  );
  return (
    <>
      <Title onClose={onClose}>{FEEDBACK_FOLLOW_UPS[followUp]}</Title>
      {followUp === "miss" && (
        <Rows
          onPick={(part) => {
            say.mutate({ followUp, part: part.id });
            onSaid();
          }}
          rows={parts}
        />
      )}
      <NoteBox
        label={FEEDBACK_FOLLOW_UPS[followUp]}
        note={note}
        onNote={onNote}
        onSend={() => {
          say.mutate({ followUp, note });
          onSaid();
        }}
        startsAsRow={followUp === "miss"}
      />
    </>
  );
}

/**
 * The box for someone's own words, with the microphone and Send along its
 * foot. After a list it starts as the list's last row, one line high, and
 * grows once it is clicked. It never takes the keyboard by itself.
 */
function NoteBox({
  label,
  note,
  onNote,
  onSend,
  startsAsRow,
}: {
  label: string;
  note: string;
  onNote: (note: string) => void;
  onSend: () => void;
  startsAsRow: boolean;
}) {
  const dictation = useDictatedText({
    maxLength: NOTE_MAX_LENGTH,
    onChange: onNote,
    surface: "report",
    value: note,
  });
  const canDictate = useCanDictate();
  const isTaking = isDictating(dictation.phase);
  const canSend = note.trim() !== "" && !isTaking;
  return (
    <div
      className={cn("group/note relative", startsAsRow ? "mt-1.5" : "mt-2.5")}
      data-open={!startsAsRow || note !== "" || isTaking || undefined}
    >
      <div
        className={cn(
          fieldSurface,
          "rounded-lg focus-within:outline-[3px] focus-within:outline-offset-0 focus-within:outline-ring/50 focus-within:[outline-style:solid] dark:focus-within:border-ring dark:focus-within:outline-ring/25",
        )}
      >
        <Textarea
          aria-label={label}
          className={cn(
            "max-h-40 min-h-18.5 scroll-py-[min(1.5rem,25%)] rounded-lg scroll-fade-y px-2.5 pt-1.5 pb-10 text-[13px] leading-[18px] md:text-[13px]",
            "bg-none shadow-none focus-visible:outline-0 focus-visible:[outline-style:none] dark:border-0 dark:bg-transparent",
            startsAsRow &&
              "not-group-focus-within/note:not-group-data-open/note:h-8 not-group-focus-within/note:not-group-data-open/note:min-h-0 not-group-focus-within/note:not-group-data-open/note:pb-1.5",
          )}
          maxLength={NOTE_MAX_LENGTH}
          onChange={(event) => {
            onNote(event.target.value);
          }}
          onKeyDown={(event) => {
            if (takeSendKey(event) && canSend) {
              onSend();
            }
          }}
          placeholder={startsAsRow ? "Something else…" : undefined}
          value={note}
        />
      </div>
      <div
        className={cn(
          "pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center gap-1 [&>*]:pointer-events-auto",
          startsAsRow &&
            "not-group-focus-within/note:not-group-data-open/note:hidden",
        )}
      >
        <DictationReadout className="pl-1 text-[13px]" dictation={dictation} />
        <div className="ml-auto flex items-center gap-1">
          {(canDictate || isTaking) && (
            <DictationControls
              dictation={dictation}
              size="sm"
              waveClassName="w-12"
            />
          )}
          {/* Nothing can be sent mid-dictation, and a narrow sidebar has no room for both. */}
          {!isTaking && (
            <Button
              disabled={!canSend}
              onClick={onSend}
              size="compact"
              variant="brand"
            >
              Send
              <SendKeys />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Thanks({ onDone }: { onDone: () => void }) {
  useEffect(() => {
    const timer = setTimeout(onDone, THANKS_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [onDone]);
  return (
    <div
      className="flex items-center gap-2 text-[13px] leading-[18px] font-semibold"
      role="status"
    >
      <CheckIcon className="size-4 text-brand-text" weight="bold" />
      Thanks!
    </div>
  );
}

function Title({
  children,
  onClose,
}: {
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <>
      <div className="pr-6 text-[13px] leading-[18px] font-semibold">
        {children}
      </div>
      <button
        aria-label="Close"
        className="absolute top-2.5 right-2.5 grid size-5 place-items-center rounded-md text-foreground/60 hover:bg-foreground/5 hover:text-foreground"
        onClick={onClose}
        type="button"
      >
        <XIcon className="size-3" />
      </button>
    </>
  );
}

function Rows<Row extends { id: string; label: string }>({
  onPick,
  rows,
}: {
  onPick: (row: Row) => void;
  rows: readonly Row[];
}) {
  return (
    <div className="mt-2.5 flex flex-col gap-1.5">
      {rows.map((row) => (
        <Button
          className="w-full justify-start border-foreground/13 px-2.5 text-[13px] text-foreground dark:border-foreground/13"
          key={row.id}
          onClick={() => {
            onPick(row);
          }}
          // The keyboard stays where the person was typing.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
          size="sm"
          variant="outline"
        >
          {row.label}
        </Button>
      ))}
    </div>
  );
}
