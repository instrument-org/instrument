import { openLogin } from "@/client/atoms/login-modal";
import { useOfferCopy } from "@/client/hooks/use-offer-copy";
import { dismissalKey } from "@/client/lib/dismissal-keys";
import { useDismissals } from "@/client/lib/dismissals";
import { type MediaKind } from "@/client/lib/media-kind";
import {
  dismissedOffersIn,
  readMediaModelOffer,
  type ReplaceableModel,
} from "@/client/lib/model-status";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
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
  const input = enabled ? undefined : skipToken;
  const { data: modelURI } = useQuery(
    rpcClient.preferences.live.imageModelURI.experimental_liveOptions({
      input,
    }),
  );
  const list = useQuery(
    rpcClient.gateway.imageModels.live.list.experimental_liveOptions({ input }),
  );
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions({ input }),
  );
  const offerCopy = useOfferCopy({ enabled: enabled && hasToken === false });
  return useMediaModel({
    kind: "image",
    list,
    modelURI,
    readList: () => rpcClient.gateway.imageModels.list.call(),
    save: (uri) =>
      rpcClient.preferences.setImageModelURI.call({ modelURI: uri }),
    trial:
      hasToken === false
        ? {
            label: offerCopy.action,
            line: offerCopy.isTrial
              ? "Start a free trial, or add a provider that makes images."
              : `Sign in to ${APP_NAME}, or add a provider that makes images.`,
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
    rpcClient.preferences.live.videoModelURI.experimental_liveOptions(),
  );
  const list = useQuery(
    rpcClient.gateway.videoModels.live.list.experimental_liveOptions(),
  );
  return useMediaModel({
    kind: "video",
    list,
    modelURI,
    readList: () => rpcClient.gateway.videoModels.list.call(),
    save: (uri) =>
      rpcClient.preferences.setVideoModelURI.call({ modelURI: uri }),
  });
}

type Connections = RPCOutput["gateway"]["imageModels"]["list"]["connections"];

/** What `gateway.imageModels` and `gateway.videoModels` both answer. */
interface MediaList<Model> {
  connections: Connections;
  errors: RPCOutput["gateway"]["imageModels"]["list"]["errors"];
  models: Model[];
}

function useMediaModel<Model extends ReplaceableModel>({
  kind,
  list: { data: list, isError, isLoading, refetch },
  modelURI,
  readList,
  save,
  trial,
}: {
  kind: MediaKind;
  list: {
    data: MediaList<Model> | undefined;
    isError: boolean;
    isLoading: boolean;
    refetch: () => Promise<unknown>;
  };
  modelURI: AIGatewayModelURI.Type | undefined;
  readList: () => Promise<{ connections: Connections }>;
  save: (uri: AIGatewayModelURI.Type) => Promise<unknown>;
  trial?: { label: string; line: string };
}) {
  const { dismiss, dismissals } = useDismissals();
  const setModel = useMutation({
    mutationFn: save,
    onError: (error) => {
      toast.error(`Couldn’t change the ${kind} model`, { cause: error });
    },
  });
  // The connections listed when a provider is added, so the one it adds is
  // the new one, and its first pick becomes the model.
  const pickAdded = () => {
    const known = new Set(list?.connections.map((connection) => connection.id));
    return () => {
      void readList()
        .then(async ({ connections }) => {
          const added = connections.find(
            (connection) => !known.has(connection.id),
          )?.firstModelURI;
          if (added) {
            await save(added);
          }
        })
        .catch((error: unknown) => {
          toast.error(`Couldn’t change the ${kind} model`, { cause: error });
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
      kind,
      models: list?.models ?? [],
      modelURI,
      onAddProvider: () => {
        openLogin({ makes: kind }, pickAdded());
      },
      onRetry: () => {
        void refetch();
      },
      onValueChange: (uri: AIGatewayModelURI.Type) => {
        setModel.mutate(uri);
      },
      trial: trial && {
        ...trial,
        onStart: () => {
          openLogin({ instrumentOnly: true }, pickAdded());
        },
      },
    },
  };
}
