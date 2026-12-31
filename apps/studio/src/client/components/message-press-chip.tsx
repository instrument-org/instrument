import { listWords } from "@/client/lib/browsing-data";
import {
  type SessionMessageDataPart,
  type StoreId,
  type TranscriptMessage,
  withAddressesWrittenOut,
} from "@instrument-org/workspace/client";
import { type ReactNode, use } from "react";

import {
  CardPressesContext,
  doneWords,
  type PressState,
} from "./message-card-sends";
import { messageKindOf, pluralOf } from "./message-kind";
import { PressChip, type PressStanding } from "./press-chip";
import { useGroupTab } from "./window/group-tab";
import { jumpToReply } from "./window/reply-jumps";

type Pressed = SessionMessageDataPart.MessageActionDataPart;

/** The message cards' button a message of the person's pressed, one from before buttons had names included. */
export function cardPressIn({
  parts,
}: Pick<TranscriptMessage, "parts">): Pressed | undefined {
  for (const part of parts) {
    if (part.type === "data-messageAction" && part.data.messages.length > 0) {
      return part.data;
    }
    if (part.type === "data-messageSend") {
      return { action: "Send", messages: [part.data] };
    }
  }
  return undefined;
}

const STANDING: Record<PressState["state"], PressStanding> = {
  done: "done",
  over: "idle",
  sending: "working",
  stopped: "stopped",
  waiting: "waiting",
};

/**
 * A press on a message card's button, as the chip that says which message it
 * was for and what came of it (`PressChip`). Pressing it goes to the card.
 */
export function MessagePressChip({
  buttons,
  isQueued,
  press,
  pressed,
}: {
  buttons?: ReactNode;
  isQueued: boolean;
  /** The person's message that pressed it. */
  press: StoreId.Message;
  pressed: Pressed;
}) {
  const tabId = useGroupTab()?.id;
  const stateOf = use(CardPressesContext);
  const { action, messages } = pressed;
  const [first] = messages;
  if (!first) {
    return null;
  }
  const { as, at, done, state }: PressState = stateOf?.(press) ?? {
    done: 0,
    state: "over",
  };
  const { icon } = messageKindOf(first.kind);
  const { name, words } = pressedOn(messages, first);
  return (
    <PressChip
      buttons={buttons}
      end={
        state === "waiting"
          ? "Waiting for your answer"
          : done > 0 && done < messages.length
            ? `${String(done)} of ${String(messages.length)}`
            : undefined
      }
      icon={icon}
      isQueued={isQueued}
      name={name}
      onOpen={
        tabId === undefined
          ? undefined
          : () => {
              jumpToReply(tabId, {
                cards: messages.map(({ card }) => card),
                messageId: first.card.messageId,
              });
            }
      }
      says={
        state === "stopped"
          ? "Stopped"
          : state === "done" && as !== undefined
            ? doneWords(as, at)
            : action
      }
      standing={isQueued ? "idle" : STANDING[state]}
      words={words}
    />
  );
}

/** Who a press's messages are for and the first of their words, or how many there are and who they are all for. */
function pressedOn(
  messages: Pressed["messages"],
  first: Pressed["messages"][number],
): { name: string; words: string } {
  const kind = messageKindOf(first.kind).label;
  const names = [
    ...new Set(messages.flatMap(({ to }) => (to ? [namesOf(to)] : []))),
  ];
  if (messages.length > 1) {
    return {
      name: `${String(messages.length)} ${pluralOf(first.called ?? kind.toLowerCase())}`,
      words: names.length > 0 ? listWords(names) : (first.via ?? ""),
    };
  }
  return {
    name: names[0] ?? first.via ?? first.called ?? kind,
    words: withAddressesWrittenOut(first.subject || first.body)
      .replaceAll(/\s+/g, " ")
      .trim(),
  };
}

/** Who a message goes to, by name where there is one: "Dana <dana@example.com>" is Dana. */
function namesOf(to: string): string {
  return to
    .split(",")
    .map((each) => {
      const name = each.replaceAll(/<[^<>]*>/g, "").trim();
      return name === "" ? each.replaceAll(/[<>]/g, "").trim() : name;
    })
    .join(", ");
}
