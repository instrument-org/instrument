import { openLogin } from "@/client/atoms/login-modal";
import { useOfferCopy } from "@/client/hooks/use-offer-copy";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import {
  dismissedOffersIn,
  readImageModelOffer,
} from "@/client/lib/model-status";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { APP_NAME } from "@instrument-org/shared";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";

/**
 * The model every chat makes images with, as Settings' Image model row and
 * the composer's Images tab both offer it: the connections that make images
 * and their models, the one chosen, and its newer release while one is
 * offered. A provider added from either comes back as the image model.
 * `enabled` false reads nothing, for a surface that only sometimes shows it.
 */
export function useImageModel({ enabled = true }: { enabled?: boolean } = {}) {
  const { data: modelURI } = useQuery(
    rpcClient.preferences.live.imageModelURI.experimental_liveOptions({
      input: enabled ? undefined : skipToken,
    }),
  );
  const {
    data: list,
    isError,
    isLoading,
    refetch,
  } = useQuery(
    rpcClient.gateway.imageModels.live.list.experimental_liveOptions({
      input: enabled ? undefined : skipToken,
    }),
  );
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions({
      input: enabled ? undefined : skipToken,
    }),
  );
  const { dismiss, dismissals } = useDismissals();
  const offerCopy = useOfferCopy({ enabled: enabled && hasToken === false });
  const setImageModel = useMutation(
    rpcClient.preferences.setImageModelURI.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t change the image model", { cause: error });
      },
    }),
  );
  // The connections listed when a provider is added, so the one it adds is the new one.
  const pickAdded = () => {
    const known = new Set(list?.connections.map((connection) => connection.id));
    return () => {
      void pickAddedImageModel(known);
    };
  };
  const offer = readImageModelOffer({
    dismissedOffers: dismissedOffersIn(dismissals),
    models: list?.models,
    modelURI,
  });

  return {
    dismissOffer: () => {
      if (offer) {
        dismiss(dismissalKey.modelOffer(offer.offerKey));
      }
    },
    offer,
    /** What `ImageModelPicker` and the composer's Images tab take. */
    picker: {
      connections: list?.connections ?? [],
      errors: list?.errors ?? [],
      isError,
      isLoading,
      models: list?.models ?? [],
      modelURI,
      onAddProvider: () => {
        openLogin({ imagesOnly: true }, pickAdded());
      },
      onRetry: () => {
        void refetch();
      },
      onValueChange: (uri: AIGatewayModelURI.Type) => {
        setImageModel.mutate({ modelURI: uri });
      },
      trial:
        hasToken === false
          ? {
              label: offerCopy.action,
              line: offerCopy.isTrial
                ? "Start a free trial, or add a provider that makes images."
                : `Sign in to ${APP_NAME}, or add a provider that makes images.`,
              onStart: () => {
                openLogin({ instrumentOnly: true }, pickAdded());
              },
            }
          : undefined,
    },
  };
}

/**
 * Makes the first pick of a connection that makes images and is not among
 * `known`, the one just added, the image model.
 */
async function pickAddedImageModel(known: ReadonlySet<string>) {
  try {
    const list = await rpcClient.gateway.imageModels.list.call();
    const added = list.connections.find(
      (connection) => !known.has(connection.id),
    )?.firstModelURI;
    if (added) {
      await rpcClient.preferences.setImageModelURI.call({ modelURI: added });
    }
  } catch (error) {
    toast.error("Couldn’t change the image model", { cause: error });
  }
}
