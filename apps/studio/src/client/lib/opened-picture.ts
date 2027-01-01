import { rpcClient } from "@/client/rpc/client";
import { type QueryClient, skipToken, useQuery } from "@tanstack/react-query";

const keptKey = (hostPath: string) => ["opened-picture-kept", hostPath];

/**
 * Has main keep a small picture of a picture file a viewer has just shown,
 * and tells the marks that name the file once there is one. Main shows a tab
 * or a list only kept pictures of files in a folder macOS guards
 * (`listed-thumbnail.ts`), so those marks asked too early and have none.
 */
export function keepOpenedPicture(queryClient: QueryClient, hostPath: string) {
  rpcClient.files.keepOpenedPicture
    .call({ path: hostPath })
    .then((isKept) => {
      if (isKept) {
        queryClient.setQueryData(keptKey(hostPath), Date.now());
      }
    })
    .catch(() => {
      // The marks keep the file's type icon, and the viewer shows the picture.
    });
}

/**
 * `version` for a mark's picture of a file, made new each time a viewer had
 * a picture of it kept, so the mark asks for it again.
 */
export function useKeptVersion(hostPath: string, version: number | string) {
  const { data: keptAt } = useQuery<number>({
    queryFn: skipToken,
    queryKey: keptKey(hostPath),
  });
  return keptAt === undefined ? version : `${version}-kept-${keptAt}`;
}
