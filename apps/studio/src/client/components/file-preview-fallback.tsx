import { versionOfComputerFileUrl } from "@/client/lib/computer-file-url";
import { type ViewerFile } from "@/client/atoms/viewer-file";
import { folderOf } from "@/shared/window/host-path";
import { useICloudApp } from "@/client/components/window/computer-volumes";
import { locationCrumbs } from "@/client/components/window/tab-location";
import { useFileActionVisibility } from "@/client/hooks/use-file-action-visibility";
import { useFileOpenControl } from "@/client/hooks/use-file-open-control";
import { showInFolderLabel, useOpenInFiles } from "@/client/lib/show-in-files";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { WINDOW_ID } from "@instrument-org/workspace/client";
import { FolderSimpleIcon } from "@phosphor-icons/react/FolderSimple";
import { skipToken, useQuery } from "@tanstack/react-query";
import {
  createContext,
  type ReactNode,
  useContext,
  useId,
  useState,
} from "react";

import {
  describeViewerError,
  ViewerErrorContext,
  ViewerPasswordContext,
} from "./document-viewers/viewer-error";
import { FileTypeIcon } from "./extend/file-system-icons";
import { formatByteSize, formatTimestamp } from "./extend/file-system-format";
import { itemKindLabel } from "./extend/file-system-kinds";
import { ShownFileMenuItems } from "./file-actions-menu";
import { OpenFileButton } from "./open-file-button";
import { SystemPicture } from "./system-picture";
import { Button } from "./ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "./ui/context-menu";
import { Input } from "./ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip";
import { VersionTag } from "./version-tag";

/**
 * The version of a file a card stands for, where a chat's pane has one up
 * in place of the file: its number, its line in the versions list, its size,
 * and the name of the file it is a version of.
 */
export const ShownVersionContext = createContext<
  { line: string; name: string; number: number; size: number } | undefined
>(undefined);

/**
 * A file nothing in the app can draw, shown as Quick Look shows one it has
 * no preview of: the system's picture of it, or a blank page with its
 * extension, beside its name and facts, and under them the one way out,
 * opening it in the app the system would use. A file no app opens says so
 * rather than offering an Open that leads nowhere. Save a Copy and Show in
 * Files are on the file's menu. Narrower than 480px, as beside a chat, the picture
 * stands over the facts and the button runs across.
 */
export function FilePreviewFallback({
  fallbackExtension,
  file,
  filename,
}: {
  fallbackExtension?: string;
  file?: ViewerFile;
  filename: string;
}) {
  const openControl = useFileOpenControl(file);
  // Set when a document viewer threw and this card stands in for it.
  const problem = describeViewerError(useContext(ViewerErrorContext));
  // A version shows what tells it from the others: its number and line, and
  // its size, which the copy on disk would not say.
  const version = useContext(ShownVersionContext);
  const { data: facts, settled } = useFileFacts(version ? undefined : file);
  const name = version?.name ?? filename;
  const page = (
    <BlankPage fallbackExtension={fallbackExtension} filename={name} />
  );
  const kind = itemKindLabel({
    name,
    ...(facts?.mimeType ? { contentType: facts.mimeType } : {}),
  });
  const size = formatByteSize(version?.size ?? facts?.size);
  const modifiedAt = facts?.modifiedAt ?? file?.modifiedAt;
  const modified =
    modifiedAt === undefined
      ? null
      : formatTimestamp(new Date(modifiedAt).toISOString());

  const content = (
    <div className="@container/file-card flex w-full justify-center p-8">
      <div className="flex w-full max-w-xl flex-col items-center gap-5 text-center @[480px]/file-card:flex-row @[480px]/file-card:items-start @[480px]/file-card:gap-8 @[480px]/file-card:text-left">
        <div className="flex shrink-0 justify-center">
          {file ? (
            <SystemPicture
              // A shadow that follows the picture's own outline, since the
              // system's picture of a type it does not know is its icon.
              className="max-h-40 max-w-48 drop-shadow-md"
              fallback={page}
              hostPath={file.hostPath}
              version={versionOfComputerFileUrl(file.url)}
            />
          ) : (
            page
          )}
        </div>
        <div className="flex w-full min-w-0 flex-col items-center @[480px]/file-card:flex-1 @[480px]/file-card:items-start">
          <h2 className="text-lg/6 font-semibold break-words text-foreground">
            {name}
          </h2>
          {version && (
            <p className="mt-1.5 flex max-w-full items-center gap-1.5 text-sm text-muted-foreground">
              <VersionTag className="h-4 text-[11px]" number={version.number} />
              <span className="truncate">{version.line}</span>
            </p>
          )}
          {/* Laid out but unseen until the file's facts are in, so its kind
              and size appear once rather than a guess and then the answer. */}
          <p
            className={cn(
              "mt-1 text-sm text-muted-foreground",
              !settled && "invisible",
            )}
          >
            {[kind, size].filter(Boolean).join(" · ")}
          </p>
          {modified && !version && (
            <p
              className={cn(
                "mt-0.5 text-sm text-muted-foreground",
                !settled && "invisible",
              )}
            >
              Modified {modified}
            </p>
          )}
          {file && !version && <FolderChip hostPath={file.hostPath} />}
          {problem && (
            <p className="mt-2 text-sm text-muted-foreground">{problem}</p>
          )}
          <PasswordForm />
          {file && (
            <div className="mt-4 w-full border-t pt-4">
              {openControl.isPending ? (
                // Held at the button's height while the app is looked up, so
                // nothing moves when it arrives.
                <div className="h-8" />
              ) : openControl.showOpen ? (
                <OpenFileButton
                  className="flex-1 @[480px]/file-card:flex-none"
                  control={
                    version
                      ? {
                          ...openControl,
                          openLabel: openControl.appName
                            ? `Open v${String(version.number)} With ${openControl.appName}`
                            : `Open v${String(version.number)}`,
                        }
                      : openControl
                  }
                  file={file}
                  groupClassName="w-full @[480px]/file-card:w-fit"
                  iconClassName="size-5"
                  labeled
                  size="sm"
                />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No app on {osConventions().thisComputer} opens this kind of
                  file.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  if (!file) {
    return content;
  }

  return (
    <FilePreviewFallbackContextMenu file={file}>
      {content}
    </FilePreviewFallbackContextMenu>
  );
}

/** Takes the password of a locked file, where a viewer is there to try it. */
function PasswordForm() {
  const asks = useContext(ViewerPasswordContext);
  const [password, setPassword] = useState("");
  const errorId = useId();
  if (!asks) {
    return null;
  }
  return (
    <form
      className="mt-3 w-full max-w-72"
      onSubmit={(event) => {
        event.preventDefault();
        if (password !== "" && !asks.isChecking) {
          asks.onSubmit(password);
        }
      }}
    >
      <div className="flex gap-2">
        <Input
          aria-describedby={asks.isWrong ? errorId : undefined}
          aria-invalid={asks.isWrong}
          aria-label="Password"
          autoComplete="off"
          onChange={(event) => {
            setPassword(event.target.value);
          }}
          placeholder="Password"
          size="sm"
          type="password"
          value={password}
        />
        <Button
          disabled={password === "" || asks.isChecking}
          size="sm"
          type="submit"
        >
          Unlock
        </Button>
      </div>
      {asks.isWrong && (
        <p
          className="mt-1.5 text-left text-sm text-destructive"
          id={errorId}
          role="alert"
        >
          Incorrect password
        </p>
      )}
    </form>
  );
}

/** What the disk says of the file now: its size, when it was written, its type. */
function useFileFacts(file: ViewerFile | undefined) {
  const { data, isPending } = useQuery(
    rpcClient.workspace.computer.describe.queryOptions({
      input: file ? { id: WINDOW_ID, paths: [file.hostPath] } : skipToken,
    }),
  );
  // Settled once answered or failed, and at once when there is nothing to ask.
  return { data: data?.[0], settled: !file || !isPending };
}

/**
 * The file as the Finder draws a type it has no picture of: a page with a
 * turned corner and its extension at the foot. A name with none carries the
 * glyph for its type instead.
 */
function BlankPage({
  fallbackExtension,
  filename,
}: {
  fallbackExtension?: string;
  filename: string;
}) {
  const dot = filename.lastIndexOf(".");
  const extension = dot > 0 ? filename.slice(dot + 1).toUpperCase() : "";
  return (
    <div className="relative h-36 w-28 drop-shadow-sm">
      <svg
        aria-hidden
        className="absolute inset-0 size-full"
        preserveAspectRatio="none"
        viewBox="0 0 112 144"
      >
        <path
          className="fill-gray-100 stroke-gray-300"
          d="M6 0.5 H86 L111.5 26 V138 a5.5 5.5 0 0 1 -5.5 5.5 H6 A5.5 5.5 0 0 1 0.5 138 V6 A5.5 5.5 0 0 1 6 0.5 Z"
        />
        <path
          className="fill-gray-300"
          d="M86 0.5 V20 a6 6 0 0 0 6 6 H111.5 Z"
        />
      </svg>
      <div className="absolute inset-x-2 bottom-5 flex justify-center text-gray-500">
        {extension ? (
          <span className="truncate text-sm font-semibold tracking-wide">
            {extension}
          </span>
        ) : (
          <FileTypeIcon
            className="size-6"
            fallbackExtension={fallbackExtension}
            fileName={filename}
          />
        )}
      </div>
    </div>
  );
}

/** The folder the file is in, which shows the file there when pressed. */
function FolderChip({ hostPath }: { hostPath: string }) {
  const openInFiles = useOpenInFiles();
  const places = useQuery(rpcClient.workspace.computer.places.queryOptions());
  const iCloudApp = useICloudApp(folderOf(hostPath));
  const folder = locationCrumbs(
    { kind: "folder", path: folderOf(hostPath) },
    {
      home: window.api.homeDir,
      iCloudApp,
      ...(places.data ? { volumes: places.data.volumes } : {}),
    },
  ).at(-1)?.label;
  if (!folder) {
    return null;
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          aria-label={`${showInFolderLabel()}: ${folder}`}
          className="mt-2 inline-flex max-w-full cursor-default items-center gap-1.5 rounded-md bg-foreground/6 px-2 py-0.5 text-sm text-muted-foreground outline-none hover:bg-foreground/9 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          onClick={() => {
            openInFiles(hostPath, { kind: "file" });
          }}
          type="button"
        >
          <FolderSimpleIcon className="size-3.5 shrink-0" />
          <span className="truncate">{folder}</span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{showInFolderLabel()}</TooltipContent>
    </Tooltip>
  );
}

function FilePreviewFallbackContextMenu({
  children,
  file,
}: {
  children: ReactNode;
  file: ViewerFile;
}) {
  const fileActions = useFileActionVisibility(file);
  const hasFileActions = fileActions.showDownload || fileActions.showReveal;

  if (!hasFileActions) {
    return children;
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger className="contents">{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ShownFileMenuItems file={file} />
      </ContextMenuContent>
    </ContextMenu>
  );
}
