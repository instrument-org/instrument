import type { Features } from "@/shared/features";

import { logger } from "@/client/lib/logger";
import { rpcClient } from "@/client/rpc/client";
import { atom } from "jotai";

const defaultFeatures: Features = {
  context_ring: false,
  frame_profiler: false,
  guides: false,
  other_computers: false,
  phone_notices: false,
  run_cards: false,
  workspace_process: false,
  scheduled_chats: false,
};

async function listen(
  setAtom: (features: Features) => void,
  signal: AbortSignal,
) {
  const iterator = await rpcClient.features.live.getAll.call(undefined, {
    signal,
  });
  for await (const features of iterator) {
    setAtom(features);
  }
}

export const featuresAtom = atom(defaultFeatures);

featuresAtom.onMount = (setAtom) => {
  const controller = new AbortController();
  listen(setAtom, controller.signal).catch((error: unknown) => {
    if (!controller.signal.aborted) {
      logger.error("Error listening to feature updates", error);
    }
  });

  return () => {
    controller.abort();
  };
};
