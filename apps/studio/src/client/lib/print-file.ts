import { fileLine } from "@/client/components/toast-leads";
import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { safe } from "@orpc/client";

/**
 * Prints a PDF or picture on disk through the system's print dialog. One that
 * printed answers any chat's print card for the same file.
 */
export async function printFile(hostPath: string) {
  const [error, result] = await safe(
    rpcClient.utils.printFile.call({ filepath: hostPath }),
  );
  if (error) {
    toast.error("Couldn’t print the file", {
      cause: error,
      line: fileLine({ path: hostPath }),
    });
    return;
  }
  if (result === "printed") {
    await safe(
      rpcClient.workspace.printing.printedFile.call({ file: hostPath }),
    );
  }
}
