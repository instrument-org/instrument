import { useDictationModels } from "@/client/components/dictation-download";
import { rpcClient } from "@/client/rpc/client";
import { dictationPlace } from "@/shared/dictation";
import { useQuery } from "@tanstack/react-query";

/**
 * Whether the language picked can be dictated on this computer, so dictation
 * works signed out and with Instrument's servers out of reach, whichever way
 * Transcribe with is set.
 */
export function useDictatesHere() {
  const { data: preferences } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  return (
    dictationPlace({
      language: preferences?.dictationLanguage,
      models: useDictationModels(),
    }) === "here"
  );
}
