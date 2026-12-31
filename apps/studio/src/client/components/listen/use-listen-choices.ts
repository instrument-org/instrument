import { rpcClient } from "@/client/rpc/client";
import { DEFAULT_SPEECH_VOICE } from "@instrument-org/shared/speech";
import { useQuery } from "@tanstack/react-query";

/** The voice and speed replies are read in, as picked in Settings or on the player. */
export function useListenChoices() {
  const { data } = useQuery(
    rpcClient.preferences.live.get.experimental_liveOptions(),
  );
  return {
    speed: data?.listenSpeed ?? 1,
    voice: data?.listenVoice ?? DEFAULT_SPEECH_VOICE,
  };
}
