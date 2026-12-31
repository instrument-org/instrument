import { type SessionMessageDataPart } from "@instrument-org/workspace/client";
import { createContext } from "react";

type ListAnswer = SessionMessageDataPart.ListAnswerDataPart;

/**
 * What a chat's transcript lets a list in one of its replies do: read the
 * answer the person sent from it, and send one. Absent outside a chat's own
 * conversation (a task, a file, a look back), where a list is only read.
 */
export const ListAnswersContext = createContext<
  | undefined
  | {
      answerTo: (list: ListAnswer["list"]) => ListAnswer | undefined;
      /** Sends `prompt` as the person's message, answering the list; false when nothing went out. */
      send: (sent: {
        answer: ListAnswer;
        onFailed: () => void;
        prompt: string;
      }) => boolean;
    }
>(undefined);

/** One list's key among a chat's, by its reply's part and its title. */
export const listKey = ({ partId, title }: ListAnswer["list"]) =>
  `${partId}\n${title}`;
