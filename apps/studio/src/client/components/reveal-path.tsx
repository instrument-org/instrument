import { fileLine } from "@/client/components/toast-leads";
import { FolderTrail } from "@/client/components/folder-trail";
import { hasFilesView, useOpenInFiles } from "@/client/lib/show-in-files";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { safe } from "@orpc/client";
import { FolderOpenIcon } from "@phosphor-icons/react/FolderOpen";
import { toast } from "@/client/lib/toast";

/**
 * A path read from the home folder's own name, that shows its folder: in Files
 * where the window has it, in the Finder elsewhere.
 *
 * Shortened because everything above the home folder is noise to the person
 * whose folder it is.
 */
export function RevealPath({
  allowWrap = false,
  className,
  hideIcon = false,
  path,
}: {
  allowWrap?: boolean;
  className?: string;
  hideIcon?: boolean;
  path: string;
}) {
  const openInFiles = useOpenInFiles();
  return (
    <button
      className={cn(
        "flex min-w-0 gap-2 text-xs text-muted-foreground hover:text-foreground",
        allowWrap ? "items-start" : "items-center",
        className,
      )}
      onClick={async () => {
        if (hasFilesView()) {
          openInFiles(path, { kind: "folder" });
          return;
        }
        const [error] = await safe(
          rpcClient.utils.showFileInFolder.call({ filepath: path }),
        );
        if (error) {
          toast.error("Couldn’t show the folder", {
            cause: error,
            description: "It may have been moved or deleted.",
            line: fileLine({ isFolder: true, path }),
          });
        }
      }}
      type="button"
    >
      {hideIcon ? null : <FolderOpenIcon className="size-4 shrink-0" />}
      <FolderTrail className="text-left" path={path} />
    </button>
  );
}
