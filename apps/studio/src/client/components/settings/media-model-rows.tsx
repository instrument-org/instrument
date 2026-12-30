import { MediaModelPicker } from "@/client/components/media-model-picker";
import {
  type SettingsAsk,
  useSettingsAsk,
} from "@/client/components/settings/settings-ask";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { SettingsRow } from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { useIsWorkspaceUp } from "@/client/hooks/use-is-workspace-up";
import { useImageModel, useVideoModel } from "@/client/hooks/use-media-model";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/ArrowCircleUp";
import { useEffect, useEffectEvent } from "react";

/** The model every chat makes images with. */
export function ImageModelRow() {
  return (
    <MediaModelRow
      anchor={settingAnchor("image-model")}
      description="Chats make images with this model."
      model={useImageModel()}
      title="Image model"
    />
  );
}

/**
 * The model every chat makes videos with, shown once something connected
 * makes them: Instrument's own plans don't, so most people have none. A link
 * to it with nothing connected opens Add a video provider in its place.
 */
export function VideoModelRow() {
  const model = useVideoModel();
  useVideoProviderAsk(model.picker);
  return model.picker.connections.length === 0 ? null : (
    <MediaModelRow
      anchor={settingAnchor("video-model")}
      description="Chats make videos with this model."
      model={model}
      title="Video model"
    />
  );
}

/** The asks for the video model answered already, so each opens the sheet once. */
const answeredAsks = new WeakSet<SettingsAsk>();

function useVideoProviderAsk({
  connections,
  isError,
  isLoading,
  onAddProvider,
}: ReturnType<typeof useVideoModel>["picker"]) {
  const ask = useSettingsAsk();
  const isActive = useIsActiveTab();
  const isRead = !isError && !isLoading;
  const answer = useEffectEvent((asked: SettingsAsk) => {
    answeredAsks.add(asked);
    if (connections.length === 0) {
      onAddProvider();
    }
  });
  useEffect(() => {
    if (
      ask?.setting === "video-model" &&
      isActive &&
      isRead &&
      !answeredAsks.has(ask)
    ) {
      answer(ask);
    }
  }, [ask, isActive, isRead]);
}

/**
 * A model chosen in the chat model picker's panel over the connections that
 * make its kind of media. A provider added from it comes back as the model. A
 * newer release of the chosen model is offered in a line under the
 * description, until it is taken or dismissed.
 */
function MediaModelRow({
  anchor,
  description,
  model: { offer, picker },
  title,
}: {
  anchor: ReturnType<typeof settingAnchor>;
  description: string;
  model: ReturnType<typeof useImageModel> | ReturnType<typeof useVideoModel>;
  title: string;
}) {
  const isWorkspaceUp = useIsWorkspaceUp();
  return (
    <SettingsRow
      description={
        <>
          {description}
          {offer && (
            <span className="mt-1.5 flex items-center gap-1.5">
              <ArrowCircleUpIcon
                aria-hidden
                className="size-3.5 shrink-0 text-brand-700 dark:text-brand-300"
              />
              <span className="min-w-0 truncate">
                {offer.newer.name.trim()} is available
              </span>
              <Button
                disabled={!isWorkspaceUp}
                onClick={() => {
                  picker.onValueChange(offer.newer.uri);
                }}
                variant="inline-link"
              >
                Switch
              </Button>
            </span>
          )}
        </>
      }
      title={title}
      {...anchor}
    >
      <MediaModelPicker {...picker} disabled={!isWorkspaceUp} />
    </SettingsRow>
  );
}
