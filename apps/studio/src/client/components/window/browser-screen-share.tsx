import { pressDefaultOnReturn } from "@/client/components/ui/press-default";
import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import { dialogSurface } from "@/client/components/ui/dialog-surface";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type GuestScreenShare } from "@/shared/browser";
import { type BrowserTargetId } from "@instrument-org/workspace/client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";

/** The oldest screen or window pick a tab's page is waiting on, or null. */
export function useGuestScreenShare(
  targetId: BrowserTargetId | null,
): GuestScreenShare | null {
  const { data } = useQuery(
    rpcClient.browser.live.screenShares.experimental_liveOptions(),
  );
  return data?.find((share) => share.targetId === targetId) ?? null;
}

/**
 * What a page asking to share a screen or window puts over its tab, the way
 * a browser's own picker does: the screens, then the windows, each with a
 * picture. Cancel shares nothing.
 */
export function ScreenShareSheet({ share }: { share: GuestScreenShare }) {
  const [picked, setPicked] = useState<string | null>(null);
  const { isPending, mutate } = useMutation(
    rpcClient.browser.answerScreenShare.mutationOptions(),
  );
  const cancel = () => {
    mutate({ id: share.id, sourceId: null });
  };
  const groups = [
    {
      label: "Entire screen",
      sources: share.sources.filter((source) => source.kind === "screen"),
    },
    {
      label: "Window",
      sources: share.sources.filter((source) => source.kind === "window"),
    },
  ].filter((group) => group.sources.length > 0);
  return (
    <div className="absolute inset-0 bg-card">
      <div className="flex h-full items-start justify-center overflow-y-auto scroll-fade-y p-6 pt-[6%]">
        <form
          className={cn(
            dialogSurface,
            "w-full max-w-2xl space-y-4 rounded-xl bg-popover p-5",
          )}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              cancel();
            }
            pressDefaultOnReturn(event);
          }}
          onSubmit={(event) => {
            event.preventDefault();
            if (picked) {
              mutate({ id: share.id, sourceId: picked });
            }
          }}
        >
          <p className="font-medium break-words">
            Choose what to share with {share.site}
          </p>
          {groups.map((group) => (
            <fieldset className="space-y-2" key={group.label}>
              <legend className="mb-2 text-sm text-muted-foreground">
                {group.label}
              </legend>
              <div className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
                {group.sources.map((source) => (
                  <button
                    aria-pressed={picked === source.id}
                    autoFocus={source.id === groups[0]?.sources[0]?.id}
                    className={cn(
                      "space-y-1.5 rounded-lg border-2 border-transparent p-1.5 text-left hover:bg-foreground/5",
                      picked === source.id && "border-primary",
                    )}
                    key={source.id}
                    onClick={() => {
                      setPicked(source.id);
                    }}
                    onDoubleClick={() => {
                      mutate({ id: share.id, sourceId: source.id });
                    }}
                    type="button"
                  >
                    <span className="flex aspect-video items-center justify-center overflow-hidden rounded-md bg-muted">
                      {source.thumbnail && (
                        <img
                          alt=""
                          className="max-h-full max-w-full object-contain"
                          src={source.thumbnail}
                        />
                      )}
                    </span>
                    <span className="block truncate text-xs">
                      {source.name}
                    </span>
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          <div className="flex justify-end gap-2">
            <CancelButton disabled={isPending} onClick={cancel} size="sm">
              Cancel
            </CancelButton>
            <DefaultButton
              variant="default"
              disabled={isPending || !picked}
              size="sm"
              type="submit"
            >
              Share
            </DefaultButton>
          </div>
        </form>
      </div>
    </div>
  );
}
