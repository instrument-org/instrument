import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { type Memory } from "@instrument-org/workspace/client";
import { useMutation } from "@tanstack/react-query";

import { cleanUpOffer } from "./memory-groups";

/** How long after a clean-up starts the memories its chat saves count as its own. */
const CLEAN_UP_OWN_MS = 60 * 60 * 1000;

/**
 * What a clean-up asks the conversation: the same words every time, since
 * the agent reads the memories itself and nothing from the page goes with
 * them. Forgotten memories go to the Trash, so it acts and reports rather
 * than asking first.
 */
const CLEAN_UP_PROMPT = `Clean up my memories.

Go through every memory you have about me. Merge memories that say the same thing into one. Where two disagree, keep the newer and tell me which you dropped. Forget memories that are out of date or were only about one conversation. Keep my own words. Tell me what you merged, changed and forgot.`;

/**
 * The offer of a chat that cleans the memories up, on the Memory page and
 * over a new tab's box: its words, the request it writes, and the ways it
 * goes. Null while `cleanUpOffer` finds no need of one. Both ways of going
 * hold in both places, on every computer that shares the workspace.
 */
export function useMemoryCleanUp({
  memories,
  since,
}: {
  memories: Memory[];
  /** When memories start counting, kept in the workspace's synced memory store. */
  since: number;
}) {
  const sinceMutation = useMutation(
    rpcClient.workspace.memory.setCleanUpSince.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t save the change", { cause: error });
      },
    }),
  );
  const offer = cleanUpOffer(
    memories,
    sinceMutation.isPending ? sinceMutation.variables.since : since,
  );
  if (!offer) {
    return null;
  }
  return {
    ...(offer.isPastFull
      ? {
          // copy: jeremy
          body: "Chats read your newest memories first. Combine similar ones and remove any that are out of date.",
          // copy: jeremy
          title: "Make older memories easier to find",
        }
      : {
          body:
            offer.batch === null
              ? "Merge duplicates and remove outdated memories."
              : `${offer.batch} memories were added at once. Some may be duplicates.`,
          title: "Clean up memories",
        }),
    dismiss: () => {
      sinceMutation.mutate({ since: Date.now() });
    },
    /** There are more than a new chat is told in full. */
    isPastFull: offer.isPastFull,
    label: "Clean up",
    /** Counts the clean-up as begun, for the press that writes the request. */
    noteStarted: () => {
      sinceMutation.mutate({ since: Date.now() + CLEAN_UP_OWN_MS });
    },
    prompt: CLEAN_UP_PROMPT,
  };
}
