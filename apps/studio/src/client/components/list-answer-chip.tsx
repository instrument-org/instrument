import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { ListChecksIcon } from "@phosphor-icons/react/ListChecks";
import { type ReactNode } from "react";

import { PressChip } from "./press-chip";
import { decideAnswerSummary } from "./reply-blocks/decide-answer-text";
import { useGroupTab } from "./window/group-tab";
import { jumpToReply } from "./window/reply-jumps";

/**
 * The answer to a list in a reply, as the chip that says which list and how
 * much of it was selected (`PressChip`), since the list shows every line and
 * note itself. Pressing it goes to the list. The records don't say what came
 * of an answer, so it keeps the button's words.
 */
export function ListAnswerChip({
  answer,
  buttons,
  isQueued,
  text,
}: {
  answer: SessionMessageDataPart.ListAnswerDataPart;
  buttons?: ReactNode;
  isQueued: boolean;
  /** The message as it was sent, which the button's words open. */
  text: string;
}) {
  const tabId = useGroupTab()?.id;
  const { list } = answer;
  const { act, facts } = decideAnswerSummary(text, answer);
  return (
    <PressChip
      buttons={buttons}
      end={facts || undefined}
      icon={<ListChecksIcon />}
      isQueued={isQueued}
      // A list with no title goes by its button.
      name={list.title === act ? undefined : list.title}
      onOpen={
        tabId === undefined
          ? undefined
          : () => {
              jumpToReply(tabId, { list });
            }
      }
      says={act}
      standing="idle"
    />
  );
}
