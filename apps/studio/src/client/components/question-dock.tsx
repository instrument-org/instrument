import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import {
  type ChatId,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { useRef, useState } from "react";

import { messageCardEditsSaved } from "../hooks/use-message-card-edits";
import { noteLeft } from "../lib/carry";
import { cn } from "../lib/utils";
import { ComposerDock, DOCKED_CARD_ENTRY } from "./composer-dock";
import {
  answeredKey,
  type ChooseOutput,
  forgetQuestionCardDraftsAtom,
  QuestionCard,
} from "./message-part/tool-choose";

/**
 * The questions the chat's agent asked in its last turn that wait by the
 * composer once that turn is over, in the order they were asked, with the way
 * to answer one. Each goes once it is answered or skipped, from any device,
 * and the next comes up. Questions an earlier build asked carry no card here
 * and stay under their calls.
 */
export function useQuestionDock(chatId: ChatId) {
  const asks = useQuery(
    rpcClient.workspace.chats.live.asks.experimental_liveOptions({
      input: { id: chatId },
    }),
  ).data;
  // Answers sent from here that the chat's asks don't show yet, so the next
  // card comes up on the click. One given while the computer that asked was
  // away comes back asking again, and shows.
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const { mutate: sendAnswer } = useMutation(
    rpcClient.workspace.chats.answerQuestion.mutationOptions(),
  );
  const forgetDrafts = useSetAtom(forgetQuestionCardDraftsAtom);
  const docked = (asks ?? []).flatMap((ask) =>
    ask.kind === "question" &&
    ask.card !== undefined &&
    ask.answerable &&
    (ask.away !== undefined || !sent.has(ask.id))
      ? [{ ...ask, card: ask.card }]
      : [],
  );
  const send = (askId: string, answered: ChooseOutput) => {
    setSent((all) => new Set(all).add(askId));
    void messageCardEditsSaved(chatId).then(() => {
      sendAnswer(
        { answer: answered, askId, id: chatId },
        {
          onSuccess: () => {
            forgetDrafts(askId);
          },
          onError: (error) => {
            setSent((all) => {
              const left = new Set(all);
              left.delete(askId);
              return left;
            });
            toast.error("Couldn’t send your answer", {
              cause: error,
            });
          },
        },
      );
    });
  };
  // Which question the card on show has up, by its index, as the card last
  // said: read when a reply is sent, never drawn.
  const shown = useRef<{ askId: string; at: number }>(undefined);
  const setShown = (askId: string, at: number) => {
    shown.current = { askId, at };
  };
  /**
   * The question up on the card on show, for a reply sent from the box
   * under it to carry, so a bare "2" reads against it. None while no card
   * is up.
   */
  const questionOnScreen = ():
    | SessionMessageDataPart.ViewContextDataPart["question"]
    | undefined => {
    const [first] = docked;
    if (first === undefined) {
      return undefined;
    }
    const at = shown.current?.askId === first.id ? shown.current.at : 0;
    const question = first.card[at];
    return question === undefined
      ? undefined
      : {
          at: at + 1,
          choices: question.choices.map((choice) => choice.label),
          of: first.card.length,
          text: question.question,
        };
  };
  return {
    docked,
    isAnswered: asks !== undefined,
    questionOnScreen,
    send,
    setShown,
  };
}

/**
 * The chat's questions by the composer (`useQuestionDock`), one card at a
 * time; the last folds away into the reply box, and the chat hears all the
 * answers together once it is done.
 */
export function QuestionDock({
  dock: { docked, isAnswered, send, setShown },
  onAnswer,
}: {
  dock: ReturnType<typeof useQuestionDock>;
  /** Told of an answer or a skip as it is clicked, before it is sent. */
  onAnswer?: () => void;
}) {
  const cardRef = useRef<HTMLDivElement>(null);
  // The card whose place its answered one in the chat has come from, so the
  // two are never both on show.
  const [taken, setTaken] = useState<string>();
  // One that comes up again, its answer never taken, is on show again.
  const first = docked[0];
  const [upId, setUpId] = useState(first?.id);
  if (first?.id !== upId) {
    setUpId(first?.id);
    if (first?.id === taken) {
      setTaken(undefined);
    }
  }
  return (
    <ComposerDock first={first} isAnswered={isAnswered}>
      {(card) => {
        const waiting = Math.max(0, docked.length - 1);
        return (
          <div className={cn("relative mb-2", waiting > 0 && "pb-4")}>
            {waiting > 1 ? (
              <div className="absolute inset-x-6 bottom-0 h-6 chat-box opacity-70" />
            ) : null}
            {waiting > 0 ? (
              <div className="absolute inset-x-3 bottom-1 h-6 chat-box" />
            ) : null}
            <div
              className={cn(
                DOCKED_CARD_ENTRY,
                card.id === taken && "invisible transition-none",
              )}
              ref={cardRef}
            >
              <QuestionCard
                askId={card.id}
                isWide
                key={card.id}
                onAnswer={(answered) => {
                  noteLeft(
                    answeredKey(card.id),
                    { card: cardRef.current?.getBoundingClientRect() },
                    () => {
                      setTaken(card.id);
                    },
                  );
                  onAnswer?.();
                  send(card.id, answered);
                }}
                onShown={(at) => {
                  setShown(card.id, at);
                }}
                place={docked.length > 1 ? `1 of ${docked.length}` : undefined}
                questions={card.card}
                status="open"
              />
            </div>
            {card.away ? (
              <p className="relative mt-1.5 px-1 text-[13px] text-muted-foreground">
                {`${card.here ? "This computer" : card.computer} wasn’t available when you answered on ${card.away.by}. Please answer again.`}
              </p>
            ) : null}
          </div>
        );
      }}
    </ComposerDock>
  );
}
