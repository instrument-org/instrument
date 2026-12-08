import { getRemoteImageUrl } from "@/client/lib/computer-file-url";
import {
  classifyImageSource,
  fileImageKinds,
  type ImageSourceKind,
  isFetchedImageKind,
  isImageKindAllowed,
} from "@/client/lib/image-policy";
import { rpcClient } from "@/client/rpc/client";
import { skipToken, useQuery } from "@tanstack/react-query";

/**
 * Where images in a file on this computer may point (`fileImageKinds`), by
 * the download mark main reads for it, asked once per file. Undefined until
 * main answers, for a surface that waits rather than drawing the file twice;
 * an answer that never comes is taken as marked.
 */
export function useFileImageKinds(
  hostPath: string | undefined,
  { relative }: { relative: boolean },
): readonly ImageSourceKind[] | undefined {
  const mark = useQuery({
    ...rpcClient.files.downloadMark.queryOptions({
      input: hostPath === undefined ? skipToken : { path: hostPath },
    }),
    refetchOnWindowFocus: false,
    retry: false,
  });
  if (hostPath === undefined) {
    return fileImageKinds(undefined, { relative });
  }
  if (mark.isPending) {
    return undefined;
  }
  return fileImageKinds(mark.data?.mark, { relative });
}

/**
 * The URL a web image in a file is drawn from, through main's fetch on the
 * file's own channel URL, when the file's kinds take it; undefined for any
 * other source, which the surface handles as it does today.
 */
export function fetchedImageSrc(
  src: string | undefined,
  { hostPath, kinds }: { hostPath: string; kinds: readonly ImageSourceKind[] },
): string | undefined {
  const kind = classifyImageSource(src);
  if (!src || !isFetchedImageKind(kind) || !isImageKindAllowed(kind, kinds)) {
    return undefined;
  }
  return getRemoteImageUrl({ hostPath, src: src.trim() }) || undefined;
}
