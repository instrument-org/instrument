import { openSettings } from "@/client/atoms/settings-modal";
import { keepListening } from "@/client/lib/keep-listening";
import { type MediaKind } from "@/client/lib/media-kind";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type MediaModelReset } from "@/shared/media-model";
import { useEffect } from "react";

const WORDS: Record<MediaKind, { plural: string; title: string }> = {
  image: { plural: "Images", title: "Image model reset" },
  video: { plural: "Videos", title: "Video model reset" },
};

/**
 * A toast when removing a connection cleared the image or the video model,
 * naming the model and connection the next one takes, with Change, which
 * opens Settings at its row. A video model nothing takes the place of has no
 * row to change it in.
 */
export function MediaModelResetToast({ kind }: { kind: MediaKind }) {
  useEffect(() => {
    const controller = new AbortController();
    void keepListening<MediaModelReset>({
      onEach: ({ fallback }) => {
        toast(WORDS[kind].title, {
          ...((kind === "image" || fallback) && {
            action: {
              label: "Change",
              onClick: () => {
                openSettings({ setting: `${kind}-model` });
              },
            },
          }),
          ...(fallback && {
            description: `${WORDS[kind].plural} use ${fallback.model} on ${fallback.connection} now.`,
          }),
        });
      },
      signal: controller.signal,
      start: (signal) =>
        rpcClient.preferences.live[`${kind}ModelReset`].call(undefined, {
          signal,
        }),
    });
    return () => {
      controller.abort();
    };
  }, [kind]);
  return null;
}
