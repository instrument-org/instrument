import { useImageArrival } from "@/client/hooks/use-image-arrival";
import { useNearViewport } from "@/client/hooks/use-near-viewport";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { ImageBrokenIcon } from "@phosphor-icons/react/ImageBroken";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSetAtom } from "jotai";
import { useEffect, useState } from "react";

import { AbsentFileCard } from "./absent-file-card";
import { MISSING_SHAPE, usePictureShape, usePictureSlot } from "./picture-card";
import { PLACEHOLDER_RATIO } from "./picture-rows-layout";
import { lookAtAtom, lookTargetOf } from "./window/look-at";

/** The longest side of a photo in a reply and of one opened large, in pixels. */
const ROW_SIDE = 1024;
const LARGE_SIDE = 2560;

/** How long a photo no reply shows is remembered. */
const KEPT_MS = 60_000;

const ABSENT_LABELS = {
  // oxlint-disable-next-line studio/no-os-words -- only a Mac answers missing; the others say unsupported
  missing: "Not in Photos on this Mac",
  "not-allowed": "Photos access is turned off",
  undrawn: "Couldn’t load this photo",
  unsupported: "Only shown on a Mac",
};

const photoQuery = (input: {
  download: boolean;
  id: string;
  longest: number;
}) =>
  rpcClient.mac.photoPicture.queryOptions({
    gcTime: KEPT_MS,
    input,
    // One that isn't here is asked for again when its tab or the window comes
    // back, since access may have been turned on meanwhile.
    staleTime: ({ state }) =>
      state.data?.status === "here" ? Number.POSITIVE_INFINITY : 0,
  });

/** The address a picture held in memory is drawn from, for as long as it is drawn. */
function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (blob === undefined) {
      return;
    }
    const made = URL.createObjectURL(blob);
    // oxlint-disable-next-line react/set-state-in-effect -- the address is made here to be let go as the effect ends, which rendering can't
    setUrl(made);
    return () => {
      setUrl(undefined);
      URL.revokeObjectURL(made);
    };
  }, [blob]);
  return url;
}

/** The address of the photo last opened large, let go when the next one opens. */
let largeUrl: string | undefined;

/**
 * A photo in the person's library, named by its id in a reply
 * (`photo-address.ts` in `shared`). Main reads it from Photos when it comes near
 * the viewport and it stays in memory only, so a reply written about a photo
 * keeps no copy of it: one since deleted, or read on another computer, says
 * it isn't here. Pressing it opens it large, downloaded from iCloud where
 * only a small one is on the Mac.
 */
export function PhotoPicture({
  alt,
  id,
  isStreaming = false,
  layoutKey,
}: {
  alt?: string;
  id: string;
  /** The text naming it is still arriving, and half an id is no photo's. */
  isStreaming?: boolean;
  /** Its key in the rows it stands in. */
  layoutKey: string;
}) {
  const { isNear, ref } = useNearViewport<HTMLSpanElement>();
  const queryClient = useQueryClient();
  const setLookAt = useSetAtom(lookAtAtom);
  const { data, isError, refetch } = useQuery({
    ...photoQuery({ download: false, id, longest: ROW_SIDE }),
    enabled: isNear,
  });
  const url = useObjectUrl(data?.status === "here" ? data.jpeg : undefined);
  const { shape, onLoad, watch } = usePictureShape(`photo:${id}`);
  const arrival = useImageArrival(`photo:${id}`);
  const absence =
    data === undefined
      ? isError
        ? "undrawn"
        : undefined
      : data.status === "here"
        ? undefined
        : data.status;
  const isAbsent = absence !== undefined && !isStreaming;
  // The query's own read as a window comes back is for one that was hidden,
  // and this one stays in view behind System Settings.
  useEffect(() => {
    if (!isAbsent) {
      return;
    }
    const askAgain = () => {
      void refetch({ cancelRefetch: false });
    };
    window.addEventListener("focus", askAgain);
    return () => {
      window.removeEventListener("focus", askAgain);
    };
  }, [isAbsent, refetch]);
  const { inRows, slot } = usePictureSlot(
    layoutKey,
    isAbsent ? MISSING_SHAPE : shape,
  );
  const name = alt?.trim() || "Photo";
  const outer: React.CSSProperties = slot
    ? { marginInlineEnd: slot.end, width: slot.width }
    : inRows
      ? { width: 0 }
      : {
          maxWidth: isAbsent ? MISSING_SHAPE.width : shape?.width,
          width: "100%",
        };
  const box: React.CSSProperties = slot
    ? { height: slot.height }
    : {
        aspectRatio:
          shape && !isAbsent ? shape.width / shape.height : PLACEHOLDER_RATIO,
      };

  if (isAbsent) {
    return (
      <AbsentFileCard
        absence="missing"
        box={box}
        filename={name}
        label={ABSENT_LABELS[absence]}
        missingGlyph={ImageBrokenIcon}
        outer={outer}
        slot="picture-card"
      />
    );
  }

  const open = async (small: string) => {
    const lookAt = (shown: string) =>
      lookTargetOf({ filename: name, mimeType: "image/jpeg", url: shown });
    setLookAt(lookAt(small));
    const large = await queryClient
      .fetchQuery(photoQuery({ download: true, id, longest: LARGE_SIDE }))
      .catch(() => undefined);
    if (large?.status !== "here") {
      return;
    }
    if (largeUrl !== undefined) {
      URL.revokeObjectURL(largeUrl);
    }
    const shown = URL.createObjectURL(large.jpeg);
    largeUrl = shown;
    // Only while the small one is still what the panel shows.
    setLookAt((current) =>
      current?.kind === "picture" && current.picture.url === small
        ? lookAt(shown)
        : current,
    );
  };

  return (
    <span
      className="not-prose flex min-w-0 shrink-0 flex-col select-none"
      data-slot="picture-card"
      ref={ref}
      style={outer}
    >
      <span
        className={cn(
          "relative block overflow-hidden rounded-xl bg-muted/60 ring-1 ring-black/5 dark:ring-white/10",
          url === undefined && "animate-pulse",
        )}
        style={box}
      >
        {url !== undefined && (
          <>
            <img
              alt={name}
              className={cn("block size-full object-cover", arrival.className)}
              draggable={false}
              onLoad={(event) => {
                onLoad(event.currentTarget);
                arrival.onLoad();
              }}
              ref={(element) => {
                arrival.attach(element);
                watch(element);
              }}
              src={url}
            />
            <button
              aria-label={`Open ${name}`}
              className="absolute inset-0 size-full cursor-pointer rounded-xl outline-hidden focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:[outline-style:solid]"
              onClick={() => {
                void open(url);
              }}
              type="button"
            />
          </>
        )}
      </span>
      <span className="mt-1 flex h-6 min-w-0 items-center text-xs text-muted-foreground">
        <span className="min-w-0 truncate">{alt?.trim()}</span>
      </span>
    </span>
  );
}
