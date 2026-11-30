import { openBuiltInPage } from "@/client/atoms/page-requests";
import { FeatureLinkButton } from "@/client/components/help/feature-card";
import { Markdown } from "@/client/components/markdown";
import { Prose } from "@/client/components/prose";
import { updateCardOf } from "@/client/lib/release-notes";
import { rpcClient } from "@/client/rpc/client";
import { SCREENS } from "@/shared/instrument-screens";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery } from "@tanstack/react-query";

/**
 * The update this computer launched into, at the sidebar's foot until it's
 * opened or closed: the release's lead feature with its picture or video,
 * else its features or its opening line. A release whose media is on its way
 * shows nothing until the media lands or the wait runs out.
 */
export function WhatsNewCard() {
  const { data: update } = useQuery(
    rpcClient.notices.live.updateCard.experimental_liveOptions(),
  );
  const releases = useQuery({
    ...rpcClient.releases.list.queryOptions(),
    enabled: !!update,
  });
  const dismiss = useMutation(rpcClient.notices.dismiss.mutationOptions());
  if (!update || releases.isPending) {
    return null;
  }
  const content = updateCardOf({
    from: update.from,
    now: releases.dataUpdatedAt,
    releases: releases.data?.releases,
    restarted: update.restarted,
    to: update.to,
  });
  if (!content) {
    return null;
  }
  const close = () => {
    dismiss.mutate({ id: update.id });
  };
  const media = content.media;
  const frame = "h-28 w-full rounded-lg bg-foreground/4 object-cover";
  return (
    <div className="px-2 pt-2">
      <div className="relative rounded-xl bg-popover p-2.5 shadow-float-sm ring-1 ring-foreground/6">
        <button
          aria-label="Close"
          className={
            media
              ? "absolute top-3.5 right-3.5 z-10 grid size-5 place-items-center rounded-md bg-white/80 text-foreground/60 hover:text-foreground"
              : "absolute top-2.5 right-2.5 grid size-5 place-items-center rounded-md text-foreground/60 hover:bg-foreground/5 hover:text-foreground"
          }
          onClick={close}
          type="button"
        >
          <XIcon className="size-3" />
        </button>
        {media?.video ? (
          <video
            autoPlay
            className={frame}
            loop
            muted
            playsInline
            poster={media.poster}
            src={media.video}
          />
        ) : (
          media && <img alt="" className={frame} src={media.poster} />
        )}
        <div
          className={
            media
              ? "mt-2 px-0.5 text-[13px] font-semibold"
              : "px-0.5 pr-6 text-[13px] font-semibold"
          }
        >
          {content.title}
        </div>
        <Prose
          className="mt-0.5 line-clamp-3 px-0.5 leading-4 text-foreground/70 prose-p:my-0"
          headings="card"
          size="xs"
        >
          <Markdown markdown={content.line} />
        </Prose>
        <div className="mt-2 flex flex-wrap gap-x-3 px-0.5">
          {content.link && (
            <FeatureLinkButton
              className="text-[12.5px]"
              link={content.link}
              onOpen={close}
            />
          )}
          <button
            className="text-[12.5px] font-medium text-brand-text hover:underline"
            onClick={() => {
              openBuiltInPage(
                `${SCREENS["release-notes"].href}?since=${encodeURIComponent(update.from)}`,
              );
              close();
            }}
            type="button"
          >
            See what’s new
          </button>
        </div>
      </div>
    </div>
  );
}
