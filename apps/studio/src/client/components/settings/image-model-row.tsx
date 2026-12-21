import { ImageModelPicker } from "@/client/components/image-model-picker";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { SettingsRow } from "@/client/components/settings/settings-layout";
import { Button } from "@/client/components/ui/button";
import { useImageModel } from "@/client/hooks/use-image-model";
import { ArrowCircleUpIcon } from "@phosphor-icons/react/ArrowCircleUp";

/**
 * The model every chat makes images with, chosen in the chat model picker's
 * panel over the connections that make images. A provider added from it
 * comes back as the image model. A newer release of the chosen model is
 * offered in a line under the description, until it is taken or dismissed.
 */
export function ImageModelRow() {
  const { offer, picker } = useImageModel();

  return (
    <SettingsRow
      description={
        <>
          Chats make images with this model.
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
      title="Image model"
      {...settingAnchor("image-model")}
    >
      <ImageModelPicker {...picker} />
    </SettingsRow>
  );
}
