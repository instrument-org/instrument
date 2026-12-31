import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { type StoreId } from "@instrument-org/workspace/client";
import { createContext } from "react";

import { type RunAgain } from "../message-error";

/** What a row calls back with, and what it reads of the session's state. */
export interface TranscriptActions {
  /** The note over the reply box gives the way past what Instrument's account stopped (`ChatNote.isAboutInstrument`). */
  isAccountNoted?: boolean;
  /** The bar over the reply box says the app closed on the last reply, and offers Continue. */
  isCutOffInBar?: boolean;
  isRunning: boolean;
  /** Starts a new chat with the conversation up to `upTo`, a reply's last message; only a chat's own transcript can. */
  onBranch?: (upTo: StoreId.Message) => Promise<void>;
  /** Opens the chat's model picker, the one in its reply box. */
  onChooseModel?: () => void;
  onModelChange?: (modelURI: AIGatewayModelURI.Type) => void;
  onRetry: (prompt: string) => void;
  onRunAgain?: RunAgain;
  /** Stops the step in flight and sends a queued message; only a chat's own transcript can. */
  onSendQueued?: (messageId: StoreId.Message) => void;
  /** Takes a queued message back into the reply box; only a chat's own transcript can. */
  onUndoSend?: (messageId: StoreId.Message) => void;
  /** The message waiting for another computer to answer, which Undo send takes back too. */
  waitingElsewhere?: StoreId.Message;
}

export const TranscriptActionsContext = createContext<TranscriptActions>({
  isRunning: false,
  onRetry: () => {},
});
