import { shownName } from "@instrument-org/shared";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { Button } from "@/client/components/ui/button";
import { Progress } from "@/client/components/ui/progress";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { Spinner } from "@/client/components/ui/spinner";
import { rpcClient } from "@/client/rpc/client";
import { COMPUTER_ROOT } from "@/shared/computer-href";
import { type NamedCloudService, signInNameOf } from "@/shared/icloud-file";
import { CLOUD_SERVICE_NAMES } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CloudArrowDownIcon } from "@phosphor-icons/react/CloudArrowDown";
import { CloudSlashIcon } from "@phosphor-icons/react/CloudSlash";
import { FileDashedIcon } from "@phosphor-icons/react/FileDashed";
import { FolderDashedIcon } from "@phosphor-icons/react/FolderDashed";

import { osConventions } from "@/client/lib/utils";
import { parentFolderOf } from "@/shared/window/host-path";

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
  const name = shownName(hostPath);
  const Glyph = kind === "file" ? FileDashedIcon : FolderDashedIcon;
  return (
    <div className="flex size-full items-center justify-center p-8">
      <div className="flex max-w-sm flex-col items-center gap-4 text-center">
        <Glyph className="size-10 text-muted-foreground opacity-60" />
        <div>
          <p className="text-sm font-medium break-all">{`Can’t find “${name}”`}</p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            It may have been moved, deleted or saved on another computer.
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
 * A file or folder a tab shows that is in iCloud Drive and not on this
 * computer yet,
 * drawn where it would be: `waiting` while nothing is at its path,
 * `downloading` while it is there by name only, and `not-synced` once it has
 * been waited for long enough (`useSyncWait`). The tab goes on watching
 * under each, and draws the file the moment it is here.
 */
export function ICloudFileWait({
  hostPath,
  kind = "file",
  onShowFolder,
  onTryAgain,
  percent,
  service,
  size,
  stage,
}: {
  hostPath: string;
  kind?: "file" | "folder";
  /** Opens the nearest folder above it that is still there, where a surface has one to open. */
  onShowFolder?: () => void;
  onTryAgain: () => void;
  /** How much of it is here while it downloads, 0 to 100, where the service says. */
  percent?: number;
  /** The service it is on its way from. */
  service: NamedCloudService;
  /** Its whole size in bytes, where known. */
  size?: number;
  stage: "downloading" | "not-synced" | "waiting";
}) {
  const name = shownName(hostPath);
  // Nothing says how far a download is once its last byte is here, so the
  // bar stays where it last was until the file is drawn.
  const [progress, setProgress] = useState<{
    percent: number;
    size: number | undefined;
  }>();
  if (
    percent !== undefined &&
    (percent !== progress?.percent || size !== progress.size)
  ) {
    setProgress({ percent, size });
  }
  if (stage === "not-synced") {
    return (
      <div className="flex size-full items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <CloudSlashIcon className="size-10 text-muted-foreground" />
          <div>
            <p className="text-sm font-medium wrap-anywhere">{`“${name}” hasn’t synced yet`}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {`Check that this ${osConventions().computerKind} is online and signed in to ${signInNameOf(service)}.`}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onShowFolder ? (
              <Button onClick={onShowFolder} size="sm">
                Show Folder
              </Button>
            ) : null}
            <Button
              onClick={onTryAgain}
              size="sm"
              variant={onShowFolder ? "outline" : "default"}
            >
              Try Again
            </Button>
          </div>
        </div>
      </div>
    );
  }
  const serviceName = CLOUD_SERVICE_NAMES[service];
  return (
    <div className="flex size-full items-center justify-center p-8">
      <div className="flex w-88 max-w-full flex-col items-center gap-3 text-center">
        <CloudArrowDownIcon className="size-10 text-muted-foreground" />
        <p className="text-sm font-medium">
          {stage === "waiting"
            ? `Waiting for ${serviceName}`
            : `Downloading from ${serviceName}`}
        </p>
        <p className="w-full text-xs text-muted-foreground" title={name}>
          <MiddleTruncate
            className="justify-center"
            extension={kind === "file"}
            text={name}
          />
        </p>
        {/* As tall with a spinner as with the bar and its size, so the words
            above stay put as one takes the other's place. */}
        <div className="flex h-8 w-full flex-col items-center justify-center gap-1.5">
          {stage === "downloading" && progress ? (
            <>
              <Progress className="h-1.5" value={progress.percent} />
              {progress.size === undefined ? null : (
                <p className="text-xs text-muted-foreground tabular-nums">
                  {`${formatByteSize(Math.round((progress.size * progress.percent) / 100))} of ${formatByteSize(progress.size)}`}
                </p>
              )}
            </>
          ) : (
            <Spinner className="size-5" />
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A chat a tab shows that has no record here: `waiting` while it is on its
 * way from the cloud service syncing the workspace (`useChatSyncWait`),
 * `not-synced` once it has been waited for long enough, and `gone` for one
 * nothing says is coming.
 */
export function ChatAbsence({
  onClose,
  stage,
}: {
  onClose: () => void;
  stage: "gone" | "not-synced" | "waiting";
}) {
  const { data: folder } = useQuery({
    ...rpcClient.workspaces.folder.queryOptions(),
    enabled: stage !== "gone",
  });
  const service =
    folder?.cloudService === undefined || folder.cloudService === "other"
      ? "icloud-drive"
      : folder.cloudService;
  if (stage === "waiting") {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Spinner className="size-5" />
        <p className="select-text">{`Syncing this chat from ${CLOUD_SERVICE_NAMES[service]}`}</p>
      </div>
    );
  }
  if (stage === "not-synced") {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-3 text-center">
          <p className="text-sm font-medium select-text">
            This chat hasn’t synced yet
          </p>
          <p className="text-xs leading-5 text-muted-foreground select-text">
            {`Check that this ${osConventions().computerKind} is online and signed in to ${signInNameOf(service)}.`}
          </p>
          <Button onClick={onClose} size="sm" variant="outline">
            Close
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
      <p className="select-text">This chat no longer exists.</p>
      <Button onClick={onClose} size="sm" variant="outline">
        Close
      </Button>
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
