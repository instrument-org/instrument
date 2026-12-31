import { unsentAsksAtom } from "@/client/drafts/store";
import { useAtomValue } from "jotai";

/** What the line says of a draft a phone asked this computer to send, let go of unsent. */
export const UNSENT_ASK_WORDS = "This message from your phone wasn’t sent";

/** Whether a draft is one a phone asked this computer to send, let go of unsent (`unsentAsks`). */
export function useIsUnsentAsk(draftId: string | undefined): boolean {
  const unsent = useAtomValue(unsentAsksAtom);
  return draftId !== undefined && unsent.has(draftId);
}

/**
 * A quiet line over a chat's box whose reply a phone asked this computer to
 * send, and which it let go of unsent (too old by the time it arrived, or
 * something only the person can send): the words in the box went nowhere.
 */
export function UnsentAskNote({ draftId }: { draftId: string | undefined }) {
  if (!useIsUnsentAsk(draftId)) {
    return null;
  }
  return (
    <p className="mb-1.5 px-3 text-xs text-muted-foreground">
      {UNSENT_ASK_WORDS}
    </p>
  );
}
