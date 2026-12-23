import { fileLine } from "@/client/components/toast-leads";
import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { safe } from "@orpc/client";

/** Prints a PDF or picture on disk through the system's print dialog. */
export async function printFile(hostPath: string) {
  const [error] = await safe(
    rpcClient.utils.printFile.call({ filepath: hostPath }),
  );
  if (error) {
    toast.error("Couldn’t print the file", {
      cause: error,
      line: fileLine({ path: hostPath }),
    });
  }
}
