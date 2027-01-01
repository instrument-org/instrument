import { openDefaultModelModal } from "@/client/atoms/default-model-modal";
import { openLogin } from "@/client/atoms/login-modal";
import { InstrumentSignInCheck } from "@/client/components/studio-modals/instrument-log-in";
import {
  type ConnectAnswer,
  settleAnswer,
  useConnectAnswers,
} from "@/client/lib/connect-answers";
import { showConnectToast } from "@/client/lib/connect-toast";
import { useEffect, useRef } from "react";

/**
 * Says each connect answer no surface on screen took, whichever surface
 * started it and whether or not that surface is still up: a plan's in a
 * toast, then the default model where that surface would have asked for it,
 * and an Instrument sign-in that went through by reading the account, then
 * the signed-in toast or the log-in dialog opened on the page the account
 * needs next (the plans, or billing's notice). A log-in dialog showing the
 * sign-in takes that answer in place while it is open. Mounted once beside
 * the app-wide modals, so answers wait while setup is up.
 */
export function ConnectAnswers() {
  const answers = useConnectAnswers();
  const told = useRef(new Set<number>());
  useEffect(() => {
    for (const answer of answers) {
      if (!isSignIn(answer) && !told.current.has(answer.id)) {
        told.current.add(answer.id);
        settleAnswer(answer.id);
        const { isNewAccount, provider, result } = answer;
        showConnectToast({ ...result, isNewAccount }, provider, answer.retry);
        if (answer.asksDefaultModel && result.outcome.kind === "ready") {
          openDefaultModelModal({
            // One beside others, whose models are its own.
            ...(result.outcome.account && {
              accountId: result.outcome.account.id,
            }),
            kind: "sign-in",
            provider,
          });
        }
      }
    }
  }, [answers]);
  return answers
    .filter(isSignIn)
    .map((answer) => <InstrumentAnswer answer={answer} key={answer.id} />);
}

/** An Instrument sign-in that went through, which the account check says. */
const isSignIn = (answer: ConnectAnswer) =>
  answer.provider === "instrument" && answer.result.outcome.kind === "ready";

function InstrumentAnswer({ answer }: { answer: ConnectAnswer }) {
  const { id, result, taker } = answer;
  return (
    <InstrumentSignInCheck
      onFinish={(asksDefaultModel) => {
        settleAnswer(id);
        if (taker?.isActive()) {
          taker.onFinish(asksDefaultModel);
        } else if (asksDefaultModel) {
          openDefaultModelModal({ kind: "sign-in", provider: "instrument" });
        }
      }}
      onNext={(next) => {
        settleAnswer(id);
        if (taker?.isActive()) {
          taker.onNext(next);
        } else {
          openLogin({ after: { next, result }, instrumentOnly: true });
        }
      }}
      result={result}
    />
  );
}
