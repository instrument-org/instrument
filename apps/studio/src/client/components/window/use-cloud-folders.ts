import {
  refreshPermissions,
  useRefreshPermissionsOnChange,
} from "@/client/hooks/use-refresh-permissions-on-change";
import { toast } from "@/client/lib/toast";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

export type CloudFolder =
  RPCOutput["workspace"]["permissions"]["cloudFolders"][number];

/** The folders a service keeps in step on this computer; undefined until they are read. */
export function useCloudFolders(service: string): CloudFolder[] | undefined {
  useRefreshPermissionsOnChange();
  const folders = useQuery(
    rpcClient.workspace.permissions.cloudFolders.queryOptions(),
  );
  if (folders.isError) {
    return [];
  }
  return folders.data?.filter((folder) => folder.service === service);
}

/** Sets what every chat may do in cloud folders, the same rules Settings › Permissions lists. */
export function useCloudFolderLevel() {
  const queryClient = useQueryClient();
  const { isPending, mutate, mutateAsync } = useMutation({
    mutationFn: async ({
      folders,
      level,
    }: {
      folders: readonly CloudFolder[];
      level: CloudFolder["level"];
    }) => {
      for (const { path } of folders) {
        await rpcClient.workspace.permissions.setFolder.call({ level, path });
      }
    },
    onSettled: () => refreshPermissions(queryClient),
  });
  return {
    allow: (folders: readonly CloudFolder[]) =>
      mutateAsync({ folders, level: "allow" }),
    isPending,
    setLevel: (
      folders: readonly CloudFolder[],
      level: CloudFolder["level"],
    ) => {
      mutate(
        { folders, level },
        {
          onError: (error) => {
            toast.error("Couldn’t save the permission", { cause: error });
          },
        },
      );
    },
  };
}
