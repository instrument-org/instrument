import { fileLine } from "@/client/components/toast-leads";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { rpcClient } from "@/client/rpc/client";
import { useMutation } from "@tanstack/react-query";
import { toast } from "@/client/lib/toast";

// Opens a file with the application the computer would use for it.
export function useOpenFile() {
  const openPathMutation = useMutation(
    rpcClient.utils.openPath.mutationOptions({
      onError: (error, { filepath }) => {
        toast.error("Couldn’t open the file", {
          cause: error,
          line: fileLine({ path: filepath }),
        });
      },
    }),
  );

  return (file: Pick<ViewerFile, "hostPath">) => {
    openPathMutation.mutate({ filepath: file.hostPath });
  };
}

// Opens a file with a specific chosen application ("Open With").
export function useOpenFileWith() {
  const openFileWithMutation = useMutation(
    rpcClient.utils.openFileWith.mutationOptions({
      onError: (error, { filePath }) => {
        toast.error("Couldn’t open the file", {
          cause: error,
          line: fileLine({ path: filePath }),
        });
      },
    }),
  );

  return (file: Pick<ViewerFile, "hostPath">, appPath: string) => {
    openFileWithMutation.mutate({ appPath, filePath: file.hostPath });
  };
}
