import { toast } from "@/client/lib/toast";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { hasRunLeft } from "@/client/lib/schedule-times";
import { type RPCInput, rpcClient } from "@/client/rpc/client";
import { LinkClosedError } from "@/client/rpc/host-link";
import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isEqual } from "radashi";
import { useState } from "react";

/** Saves the model new chats start with, saying so where it is not saved. */
export function useSaveDefaultModel({
  onError,
}: { onError?: () => void } = {}) {
  return useMutation(
    rpcClient.workspace.models.setDefaultModelURI.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the default model", { cause: error });
        onError?.();
      },
      // One the host's run ended under is saved in the next.
      retry: (_count, error) => error instanceof LinkClosedError,
      retryDelay: 0,
    }),
  );
}

/**
 * Saves a model picked in a chat as the one new chats start with, but for a
 * pick in a scheduled chat, which is that chat's alone.
 */
export function useSavePickAsDefault(chatId: string | undefined) {
  const queryClient = useQueryClient();
  const { mutate } = useSaveDefaultModel();
  return (pick: RPCInput["workspace"]["models"]["setDefaultModelURI"]) => {
    const chat = queryClient
      .getQueryData(chatListOptions().queryKey)
      ?.find(({ id }) => id === chatId);
    if (!hasRunLeft(chat?.schedule, Date.now())) {
      mutate(pick);
    }
  };
}

export function useDefaultModelURI() {
  const { data: serverModelURI } = useQuery(
    rpcClient.workspace.models.live.defaultModelURI.experimental_liveOptions(),
  );
  const { data: serverChoice } = useQuery(
    rpcClient.workspace.models.live.defaultModelChoice.experimental_liveOptions(),
  );
  const [localChoice, setLocalChoice] = useState<{
    choice: ModelChoice | undefined;
  }>();
  const [localModelURI, setLocalModelURI] = useState<
    AIGatewayModelURI.Type | undefined
  >(undefined);
  const { mutate: saveDefaultModel } = useSaveDefaultModel({
    onError: () => {
      setLocalModelURI(undefined);
      setLocalChoice(undefined);
    },
  });

  // A pick not yet sent gives way when the saved default changes, from
  // Settings or another window, so the next new chat opens with that one.
  const [seenServer, setSeenServer] = useState({
    serverChoice,
    serverModelURI,
  });
  if (
    seenServer.serverModelURI !== serverModelURI ||
    !isEqual(seenServer.serverChoice, serverChoice)
  ) {
    setSeenServer({ serverChoice, serverModelURI });
    setLocalModelURI(undefined);
    setLocalChoice(undefined);
  }

  const modelURI = localModelURI ?? serverModelURI;

  const setModelURI = (
    uri: AIGatewayModelURI.Type,
    choice: ModelChoice | undefined,
  ) => {
    setLocalModelURI(uri);
    setLocalChoice({ choice });
  };

  // One not saved gives way to the default that stands.
  const saveModelURI = (
    uri: AIGatewayModelURI.Type,
    choice: ModelChoice | undefined,
  ) => {
    saveDefaultModel({ choice, modelURI: uri });
  };

  /** Saves the model a new chat was sent with, which may only have been gone along with. */
  const saveSentModelURI = (
    uri: AIGatewayModelURI.Type,
    choice: ModelChoice | undefined,
  ) => {
    saveDefaultModel({
      choice,
      modelURI: uri,
      // Going along with the model new chats start on is no pick of it: that
      // one may only be in use while the default can't be reached.
      onlyChoice: localModelURI === undefined && uri === serverModelURI,
    });
  };

  // What was chosen for the model, beside it: it names the model it is for,
  // so it says nothing once another is the default.
  const choice = localChoice ? localChoice.choice : serverChoice;
  const setChoice = (next: ModelChoice | undefined) => {
    setLocalChoice({ choice: next });
  };

  return [
    modelURI,
    setModelURI,
    saveModelURI,
    choice,
    setChoice,
    saveSentModelURI,
  ] as const;
}
