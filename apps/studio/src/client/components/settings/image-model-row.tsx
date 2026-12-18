import { openLogin } from "@/client/atoms/login-modal";
import { ImageModelPicker } from "@/client/components/image-model-picker";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { SettingsRow } from "@/client/components/settings/settings-layout";
import { useOfferCopy } from "@/client/hooks/use-offer-copy";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { useMutation, useQuery } from "@tanstack/react-query";

/**
 * The model every chat makes images with, chosen in the chat model picker's
 * panel over the connections that make images. A provider added from it
 * comes back as the image model.
 */
export function ImageModelRow() {
  const { data: modelURI } = useQuery(
    rpcClient.preferences.live.imageModelURI.experimental_liveOptions(),
  );
  const {
    data: list,
    isError,
    isLoading,
    refetch,
  } = useQuery(
    rpcClient.gateway.imageModels.live.list.experimental_liveOptions(),
  );
  const { data: hasToken } = useQuery(
    rpcClient.auth.live.hasToken.experimental_liveOptions(),
  );
  const offer = useOfferCopy({ enabled: hasToken === false });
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

  return (
    <SettingsRow
      description="Chats make images with this model."
      title="Image model"
      {...settingAnchor("image-model")}
    >
      <ImageModelPicker
        connections={list?.connections ?? []}
        errors={list?.errors ?? []}
        isError={isError}
        isLoading={isLoading}
        models={list?.models ?? []}
        modelURI={modelURI}
        onAddProvider={() => {
          openLogin({ imagesOnly: true }, pickAdded());
        }}
        onRetry={() => {
          void refetch();
        }}
        onValueChange={(uri) => {
          setImageModel.mutate({ modelURI: uri });
        }}
        trial={
          hasToken === false
            ? {
                label: offer.action,
                line: offer.isTrial
                  ? "Start a free trial, or add a provider that makes images."
                  : `Sign in to ${APP_NAME}, or add a provider that makes images.`,
                onStart: () => {
                  openLogin({ instrumentOnly: true }, pickAdded());
                },
              }
            : undefined
        }
      />
    </SettingsRow>
  );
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
