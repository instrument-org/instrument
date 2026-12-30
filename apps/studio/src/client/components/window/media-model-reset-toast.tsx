import { ProviderLead } from "@/client/components/toast-brand-leads";
import { readModelURI } from "@instrument-org/ai-gateway/client";
import { openSettings } from "@/client/atoms/settings-modal";
import { keepListening } from "@/client/lib/keep-listening";
import { type MediaKind } from "@/client/lib/media-kind";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { type MediaModelReset } from "@instrument-org/workspace/client";
import { useEffect } from "react";

const WORDS: Record<MediaKind, { changed: string; reset: string }> = {
  image: { changed: "Image model changed", reset: "Image model reset" },
  video: { changed: "Video model changed", reset: "Video model reset" },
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
        const provider = fallback && readModelURI(fallback.uri)?.provider;
        toast(fallback ? WORDS[kind].changed : WORDS[kind].reset, {
          ...((kind === "image" || fallback) && {
            action: {
              label: "Change",
              onClick: () => {
                openSettings({ setting: `${kind}-model` });
              },
            },
          }),
          ...(fallback && {
            line: `${fallback.model} on ${fallback.connection}`,
          }),
          ...(provider && {
            lead: <ProviderLead type={provider} />,
          }),
        });
      },
      signal: controller.signal,
      start: (signal) =>
        rpcClient.workspace[`${kind}Models`].live.reset.call(undefined, {
          signal,
        }),
    });
    return () => {
      controller.abort();
    };
  }, [kind]);
  return null;
}
