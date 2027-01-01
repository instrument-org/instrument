import { fileLine } from "@/client/components/toast-leads";
import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { unsavedCopyOf } from "@/client/lib/unsaved-copies";
import { safe } from "@orpc/client";

/**
 * Prints a PDF or picture through the system's print dialog, as it is on
 * screen where it is open with edits not saved. One that printed answers any
 * chat's print card for the same file.
 */
export async function printFile(hostPath: string) {
  const [error, result] = await safe(
    (async () => {
      const edited = await unsavedCopyOf(hostPath);
      return rpcClient.utils.printFile.call({
        ...(edited && { edited: new Blob([edited]) }),
        filepath: hostPath,
      });
    })(),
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
