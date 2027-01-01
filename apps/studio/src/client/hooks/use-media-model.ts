import { openLogin } from "@/client/atoms/login-modal";
import { useOfferCopy } from "@/client/hooks/use-offer-copy";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { type MediaKind } from "@/client/lib/media-kind";
import {
  readMediaModels,
  saveMediaModel,
  sayMediaModelNotSaved,
} from "@/client/lib/media-models";
import {
  dismissedOffersIn,
  readMediaModelOffer,
  type ReplaceableModel,
} from "@/client/lib/model-status";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import {
  type AIProviderType,
  APP_NAME,
  OUR_MODELS,
} from "@instrument-org/shared";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

/**
 * The model every chat makes images with, as Settings' Image model row and
 * the composer's Images tab both offer it: the connections that make images
 * and their models, the one chosen, and its newer release while one is
 * offered. A provider added from either comes back as the image model.
 * `enabled` false reads nothing, for a surface that only sometimes shows it.
 */
export function useImageModel({ enabled = true }: { enabled?: boolean } = {}) {
  const input = enabled ? undefined : skipToken;
  const { data: modelURI } = useQuery(
    rpcClient.workspace.imageModels.live.modelURI.experimental_liveOptions({
      input,
    }),
  );
  const list = useQuery(
    rpcClient.workspace.imageModels.live.list.experimental_liveOptions({
      input,
    }),
  );
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions({ input }),
  );
  const offerCopy = useOfferCopy({ enabled: enabled && hasToken === false });
  return useMediaModel({
    kind: "image",
    list,
    modelURI,
    trial:
      hasToken === false
        ? {
            label: offerCopy.action,
            line: offerCopy.isTrial
              ? "Start a free trial or add a provider to use image generation."
              : `Sign in to ${APP_NAME} or add a provider to use image generation.`,
          }
        : undefined,
  });
}

/**
 * The model every chat makes videos with, as Settings' Video model row offers
 * it. Instrument's plans include none, so there is no trial to offer.
 */
export function useVideoModel() {
  const { data: modelURI } = useQuery(
    rpcClient.workspace.videoModels.live.modelURI.experimental_liveOptions(),
  );
  const list = useQuery(
    rpcClient.workspace.videoModels.live.list.experimental_liveOptions(),
  );
  return useMediaModel({
    kind: "video",
    list,
    modelURI,
  });
}

type Connections = RPCOutput["workspace"]["imageModels"]["list"]["connections"];

/** What `workspace.imageModels` and `workspace.videoModels` both answer. */
interface MediaList<Model> {
  connections: Connections;
  errors: RPCOutput["workspace"]["imageModels"]["list"]["errors"];
  models: Model[];
}

function useMediaModel<Model extends ReplaceableModel>({
  kind,
  list: { data: list, dataUpdatedAt, isError, isLoading, refetch },
  modelURI,
  trial,
}: {
  kind: MediaKind;
  list: {
    data: MediaList<Model> | undefined;
    dataUpdatedAt: number;
    isError: boolean;
    isLoading: boolean;
    refetch: () => Promise<unknown>;
  };
  modelURI: AIGatewayModelURI.Type | undefined;
  trial?: { label: string; line: string };
}) {
  const { dismiss, dismissals } = useDismissals();
  // When the list a retry was pressed over was read: any later one answers it.
  const [retriedOver, setRetriedOver] = useState<number>();
  const setModel = useMutation({
    mutationFn: (uri: AIGatewayModelURI.Type) => saveMediaModel(kind, uri),
    onError: (error) => {
      sayMediaModelNotSaved(kind, error);
    },
  });
  // Signing in to Instrument from here makes its first pick the model. Any
  // other provider added asks for the model where it is added.
  const pickInstrument = () => {
    const isOurs = ({ type }: { type: AIProviderType }) =>
      type === OUR_MODELS.providerType;
    const hadInstrument = list?.connections.some(isOurs);
    return () => {
      if (hadInstrument) {
        return;
      }
      void readMediaModels(kind)
        .then(async ({ connections }) => {
          const first = connections.find(isOurs)?.firstModelURI;
          if (first) {
            await saveMediaModel(kind, first);
          }
        })
        .catch((error: unknown) => {
          sayMediaModelNotSaved(kind, error);
        });
    };
  };
  const offer = readMediaModelOffer({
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
    /** What `MediaModelPicker` and the composer's Images tab take. */
    picker: {
      connections: list?.connections ?? [],
      errors: list?.errors ?? [],
      isError,
      isLoading,
      isRetrying: !isError && retriedOver === dataUpdatedAt,
      kind,
      models: list?.models ?? [],
      modelURI,
      onAddProvider: () => {
        openLogin({ makes: kind }, pickInstrument());
      },
      onRetry: () => {
        setRetriedOver(dataUpdatedAt);
        void refetch();
      },
      onValueChange: (uri: AIGatewayModelURI.Type) => {
        setModel.mutate(uri);
      },
      trial: trial && {
        ...trial,
        onStart: () => {
          openLogin({ instrumentOnly: true }, pickInstrument());
        },
      },
    },
  };
}
