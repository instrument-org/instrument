import { MediaModelPicker } from "@/client/components/media-model-picker";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { SettingsRow } from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import { useImageModel, useVideoModel } from "@/client/hooks/use-media-model";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/ArrowCircleUp";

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
 * makes them: Instrument's own plans don't, so most people have none.
 */
export function VideoModelRow() {
  const model = useVideoModel();
  return model.picker.connections.length === 0 ? null : (
    <MediaModelRow
      anchor={settingAnchor("video-model")}
      description="Chats make videos with this model."
      model={model}
      title="Video model"
    />
  );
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
      <MediaModelPicker {...picker} />
    </SettingsRow>
  );
}
