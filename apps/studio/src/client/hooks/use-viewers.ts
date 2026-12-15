import { featuresAtom } from "@/client/atoms/features";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { extensionOf } from "@/shared/rendered-kinds";
import { shownViewer } from "@/shared/viewers";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";

const VIEWERS_POLL_MS = 3000;

/**
 * The workspace's viewers and what each type is shown with, as one query
 * every reader shares. It is read again every few seconds, so a viewer an
 * agent is writing shows its new version and one just made shows the files
 * of its type, and not at all while the Developer flag Viewers is off.
 */
export function useViewerList() {
  const isOn = useAtomValue(featuresAtom).viewers;
  const { data } = useQuery({
    ...rpcClient.viewers.list.queryOptions(),
    enabled: isOn,
    refetchInterval: VIEWERS_POLL_MS,
  });
  return isOn ? data : undefined;
}

/**
 * The viewers that open a file's type, the one it is shown with (`shown`,
 * none where the person picked the app's own view), and a way to pick,
 * which every file of the type follows.
 */
export function useViewersFor(
  filename: string,
  { skip = false }: { skip?: boolean } = {},
) {
  const list = useViewerList();
  const queryClient = useQueryClient();
  const extension = extensionOf(filename);
  const on =
    skip || extension === ""
      ? []
      : (list?.viewers ?? []).filter((viewer) =>
          viewer.extensions.includes(extension),
        );
  return {
    choose: (view: string) => {
      const key = rpcClient.viewers.list.queryKey();
      queryClient.setQueryData(
        key,
        (current) =>
          current && {
            ...current,
            choices: { ...current.choices, [extension]: view },
          },
      );
      rpcClient.viewers.choose
        .call({ extension, view })
        .catch((error: unknown) => {
          toast.error("Couldn’t switch the viewer", { cause: error });
        })
        .finally(() => {
          void queryClient.invalidateQueries({ queryKey: key });
        });
    },
    on,
    shown: shownViewer(on, extension, list?.choices[extension]),
  };
}

/**
 * The extensions a viewer shows, each with that viewer's version, for the
 * listings that ask for a file's picture only where there is one.
 */
export function useViewerVersions(): Partial<Record<string, number>> {
  const list = useViewerList();
  if (!list) {
    return {};
  }
  const extensions = new Set(list.viewers.flatMap((each) => each.extensions));
  return Object.fromEntries(
    [...extensions].flatMap((extension) => {
      const viewer = shownViewer(
        list.viewers,
        extension,
        list.choices[extension],
      );
      return viewer ? [[extension, viewer.version]] : [];
    }),
  );
}
