import { folderNameFromPath } from "@instrument-org/shared";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { Button } from "@/client/components/ui/button";
import { Progress } from "@/client/components/ui/progress";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { Spinner } from "@/client/components/ui/spinner";
import { rpcClient } from "@/client/rpc/client";
import { COMPUTER_ROOT } from "@/shared/computer-href";
import { type NamedCloudService } from "@/shared/icloud-file";
import { CLOUD_SERVICE_NAMES } from "@instrument-org/workspace/client";
import { useQuery } from "@tanstack/react-query";
import { CloudArrowDownIcon } from "@phosphor-icons/react/CloudArrowDown";
import { CloudSlashIcon } from "@phosphor-icons/react/CloudSlash";
import { FileDashedIcon } from "@phosphor-icons/react/FileDashed";
import { FolderDashedIcon } from "@phosphor-icons/react/FolderDashed";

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
  const name = folderNameFromPath(hostPath);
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
  const name = folderNameFromPath(hostPath);
  if (stage === "not-synced") {
    return (
      <div className="flex size-full items-center justify-center p-8">
        <div className="flex max-w-sm flex-col items-center gap-4 text-center">
          <CloudSlashIcon className="size-10 text-muted-foreground" />
          <div>
            <p className="text-sm font-medium wrap-anywhere">{`“${name}” hasn’t synced yet`}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {/* oxlint-disable-next-line studio/no-os-words -- shown only for a file in iCloud Drive, on a Mac */}
              {`Check that this Mac is online and signed in to ${signInNameOf(service)}. The ${kind} opens here when it’s ready.`}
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
        {stage === "downloading" && percent !== undefined ? (
          <div className="mt-1 flex w-full flex-col gap-1.5">
            <Progress className="h-1.5" value={percent} />
            {size === undefined ? null : (
              <p className="text-xs text-muted-foreground tabular-nums">
                {`${formatByteSize((size * percent) / 100)} of ${formatByteSize(size)}`}
              </p>
            )}
          </div>
        ) : (
          <Spinner className="size-5" />
        )}
        {stage === "waiting" && (
          <p className="text-xs leading-5 text-muted-foreground">
            {`The ${kind} opens here when it’s ready.`}
          </p>
        )}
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
            {/* oxlint-disable-next-line studio/no-os-words -- shown only for a workspace a cloud service syncs, on a Mac */}
            {`Check that this Mac is online and signed in to ${signInNameOf(service)}. The chat opens here when it’s ready.`}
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

/** What a person signs in to for a service's files to sync: iCloud for iCloud Drive, else the service itself. */
function signInNameOf(service: NamedCloudService): string {
  return service === "icloud-drive" ? "iCloud" : CLOUD_SERVICE_NAMES[service];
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
