import { openSettings } from "@/client/atoms/settings-modal";
import { keepListening } from "@/client/lib/keep-listening";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type ImageModelReset } from "@/shared/image-model";
import { useEffect } from "react";

/**
 * A toast when removing a connection cleared the image model, naming the
 * model and connection the next image takes, with Change, which opens Settings at the Image
 * model row.
 */
export function ImageModelResetToast() {
  useEffect(() => {
    const controller = new AbortController();
    void keepListening<ImageModelReset>({
      onEach: (reset) => {
        toast("Image model reset", {
          action: {
            label: "Change",
            onClick: () => {
              openSettings({ setting: "image-model" });
            },
          },
          ...(reset.fallback && {
            description: `Images use ${reset.fallback.model} on ${reset.fallback.connection} now.`,
          }),
        });
      },
      signal: controller.signal,
      start: (signal) =>
        rpcClient.preferences.live.imageModelReset.call(undefined, { signal }),
    });
    return () => {
      controller.abort();
    };
  }, []);
  return null;
}
