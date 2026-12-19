import { Button } from "@/client/components/ui/button";
import { rpcClient } from "@/client/rpc/client";
import { COMPUTER_ROOT } from "@/shared/computer-href";
import { FileDashedIcon } from "@phosphor-icons/react/FileDashed";
import { FolderDashedIcon } from "@phosphor-icons/react/FolderDashed";

import { parentFolderOf, segmentsOf } from "@/shared/window/host-path";

/**
 * A file or folder a tab shows that is not where the tab says, drawn where it
 * would be. The tab keeps its place and its name, as a browser tab keeps a
 * page that failed to load, so a move or a delete outside the app never
 * closes or walks a tab on its own.
 */
export function NotFound({
  hostPath,
  kind,
  onShowFolder,
  onTryAgain,
}: {
  hostPath: string;
  kind: "file" | "folder";
  /** Opens the nearest folder above it that is still there. */
  onShowFolder: () => void;
  onTryAgain: () => void;
}) {
  const name = segmentsOf(hostPath).at(-1) ?? hostPath;
  const Glyph = kind === "file" ? FileDashedIcon : FolderDashedIcon;
  return (
    <div className="flex size-full items-center justify-center p-8">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <Glyph className="size-10 text-muted-foreground opacity-60" />
        <div>
          <p className="text-sm font-medium break-all">{`Can’t find “${name}”`}</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            It may have been moved, deleted, or saved on another computer.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={onShowFolder} size="sm">
            Show Folder
          </Button>
          <Button onClick={onTryAgain} size="sm" variant="outline">
            Try Again
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * The nearest folder that is still there, from `hostPath` itself up to the
 * top of the computer.
 */
export async function nearestFolderThere(hostPath: string): Promise<string> {
  const chain: string[] = [];
  for (let at: null | string = hostPath; at !== null; at = parentFolderOf(at)) {
    chain.push(at);
  }
  const { missing } = await rpcClient.files.missing.call({ paths: chain });
  return chain.find((at) => !missing.includes(at)) ?? COMPUTER_ROOT;
}
