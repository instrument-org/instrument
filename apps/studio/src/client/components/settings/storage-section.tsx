import { CopyIcon } from "@phosphor-icons/react/Copy";
import { copyFolderPath, FolderRow } from "@/client/components/folder-row";
import { ShowInFolderIcon } from "@/client/components/icons/reveal-in-folder";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { StorageWorkspaces } from "@/client/components/settings/storage-workspaces";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { folderOf } from "@/client/components/window/host-path";
import { folderLabel } from "@/client/lib/path-utils";
import { showInFolder, showInFolderLabel } from "@/client/lib/show-in-files";
import { osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { formatBytes } from "@instrument-org/workspace/client";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { DotsThreeOutlineVerticalIcon } from "@phosphor-icons/react/DotsThreeOutlineVertical";
import { FolderIcon } from "@phosphor-icons/react/Folder";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "@/client/lib/toast";
import {
  cloudWorkspaceSentence,
  folderRefusalSentence,
} from "@/shared/workspace-folder-refusal";
import {
  DestinationRow,
  showRefusal,
  useFolderPick,
} from "@/client/components/instrument-folder";
import {
  type Destination,
  destinationStep,
} from "@/client/components/instrument-folder-steps";
import { ProhibitIcon } from "@phosphor-icons/react/Prohibit";

type InvalidFolder =
  RPCOutput["workspace"]["storage"]["invalidFolders"]["list"][number];

export function StorageSection() {
  return (
    <div className="space-y-8">
      <h3 className="text-base font-semibold">Storage</h3>
      <InstrumentFolder />
      <StorageWorkspaces />
      <OfficeDownload />
      <UnrecognizedFolders />
    </div>
  );
}

/**
 * The LibreOffice the app downloaded for Word, PowerPoint and Excel files,
 * with its size and a way to remove it. Shown only once it is there.
 */
function OfficeDownload() {
  const queryClient = useQueryClient();
  const { data: office } = useQuery(
    rpcClient.workspace.storage.office.get.queryOptions(),
  );
  const removal = useMutation(
    rpcClient.workspace.storage.office.remove.mutationOptions(),
  );

  if (!office) {
    return null;
  }

  const remove = async () => {
    try {
      const { removed } = await removal.mutateAsync(undefined);
      await queryClient.invalidateQueries({
        queryKey: rpcClient.workspace.storage.office.get.key(),
      });
      if (removed) {
        toast.success("Removed LibreOffice");
      } else {
        toast.info(
          "LibreOffice is still downloading. Try again when it’s done.",
        );
      }
    } catch (error) {
      toast.error("Couldn’t remove LibreOffice", { cause: error });
    }
  };

  return (
    <section className="space-y-2" {...settingAnchor("libreoffice")}>
      <h4 className="text-sm font-medium text-muted-foreground">LibreOffice</h4>
      <p className="text-sm text-muted-foreground">
        {APP_NAME} downloaded LibreOffice to check, convert and recalculate
        Word, PowerPoint and Excel files. If you remove it, {APP_NAME} downloads
        it again the next time it’s needed.
      </p>
      <div className="overflow-hidden rounded-lg border">
        <FolderRow
          end={
            <Button
              disabled={removal.isPending}
              onClick={() => {
                void remove();
              }}
              size="sm"
              variant="outline"
            >
              Remove
            </Button>
          }
          name={`LibreOffice ${office.version}`}
          note={formatBytes(office.bytes)}
          path={office.path}
        />
      </div>
    </section>
  );
}

function FolderGroup({
  folders,
  onReveal,
  onTrash,
}: {
  folders: InvalidFolder[];
  onReveal: (folder: InvalidFolder) => void;
  onTrash: (folder: InvalidFolder) => void;
}) {
  return (
    <div className="divide-y overflow-hidden rounded-lg border">
      {folders.map((folder) => (
        <FolderRow
          end={
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon-sm" variant="ghost">
                  <DotsThreeOutlineVerticalIcon
                    className="size-4"
                    weight="fill"
                  />
                  <span className="sr-only">{`Actions for ${folder.name}`}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={() => {
                    onReveal(folder);
                  }}
                >
                  <ShowInFolderIcon
                    className="size-4 text-muted-foreground"
                    kind="folder"
                  />
                  <span>{showInFolderLabel()}</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    void copyFolderPath(folder.path);
                  }}
                >
                  <CopyIcon className="size-4 text-muted-foreground" />
                  <span>Copy Path</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() => {
                    onTrash(folder);
                  }}
                  variant="destructive"
                >
                  <TrashIcon className="size-4" />
                  <span>Move to {osConventions().trash}</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          }
          key={folder.path}
          menu={[
            {
              destructive: true,
              icon: <TrashIcon className="size-4" />,
              label: `Move to ${osConventions().trash}`,
              onSelect: () => {
                onTrash(folder);
              },
            },
          ]}
          name={folder.name}
          note={folder.reason}
          path={folder.path}
        />
      ))}
    </div>
  );
}

function UnrecognizedFolders() {
  const queryClient = useQueryClient();
  const { data: folders } = useQuery(
    rpcClient.workspace.storage.invalidFolders.list.queryOptions(),
  );
  const trashMutation = useMutation(
    rpcClient.workspace.storage.invalidFolders.trash.mutationOptions(),
  );
  const [folderToTrash, setFolderToTrash] = useState<InvalidFolder | null>(
    null,
  );

  const confirmTrash = async () => {
    if (!folderToTrash) {
      return;
    }
    const folder = folderToTrash;
    setFolderToTrash(null);
    try {
      await trashMutation.mutateAsync({ name: folder.name });
      await queryClient.invalidateQueries({
        queryKey: rpcClient.workspace.storage.invalidFolders.list.key(),
      });
      toast.success(`Moved “${folder.name}” to the ${osConventions().trash}`);
    } catch (error) {
      toast.error(
        `Couldn’t move “${folder.name}” to the ${osConventions().trash}`,
        {
          cause: error,
        },
      );
    }
  };

  if (!folders || folders.length === 0) {
    return null;
  }

  return (
    <section className="space-y-4" {...settingAnchor("broken-folders")}>
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <FolderIcon className="size-4" />
          <h4 className="text-sm font-medium">Chats that can’t be opened</h4>
        </div>
        <p className="text-sm text-muted-foreground">
          {APP_NAME} can’t open these chats because something in their folders
          is missing or damaged. You can find them on your computer or move them
          to the {osConventions().trash}.
        </p>
      </div>
      <FolderGroup
        folders={folders}
        onReveal={(folder) => {
          void showInFolder(folder.path, { kind: "folder" });
        }}
        onTrash={setFolderToTrash}
      />
      <AlertDialog
        onOpenChange={(open) => {
          if (!open) {
            setFolderToTrash(null);
          }
        }}
        open={folderToTrash !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {folderToTrash
                ? `Move “${folderToTrash.name}” to the ${osConventions().trash}?`
                : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              The folder goes to the {osConventions().trash}, so you can still
              get it back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void confirmTrash();
              }}
              variant="destructive"
            >
              Move to {osConventions().trash}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/**
 * Where the person's Instrument folder is, and moving it: a folder picked
 * in the system's own panel puts it in a folder named for it inside the
 * pick (`useFolderPick`), then a confirmation from where to where, with
 * Change to pick again, that the app restarts to move it there. A pick that
 * is already an Instrument folder can't take this one, which the
 * confirmation says with the move turned off; Open another folder… is how
 * one is opened instead.
 */
function InstrumentFolder() {
  const { data: folder } = useQuery(rpcClient.workspaces.folder.queryOptions());
  const [to, setTo] = useState<Destination | null>(null);
  const [opening, setOpening] = useState<null | string>(null);
  // Held from the confirmation until the app quits: the restart begins only
  // after the running-agent prompt and the quit teardown, a few seconds in
  // which a closed dialog would read as nothing happening.
  const [restarting, setRestarting] = useState(false);
  const pick = useFolderPick((destination) => {
    const step = destinationStep(destination, { opens: false });
    if (step.type === "refused") {
      showRefusal(step.reason, {
        current: folder?.path,
        path: destination.path,
      });
      return;
    }
    setTo(destination);
  });

  if (!folder) {
    return null;
  }

  /**
   * Another Instrument folder to switch to, which a confirmation opens with
   * one restart. Both folders stay as they are.
   */
  const chooseAnother = async () => {
    const choice = await rpcClient.utils.showFolderPicker.call({
      buttonLabel: "Open",
      message: "Choose an Instrument folder to open.",
      startingAt: folder.suggested,
    });
    if (!choice) {
      return;
    }
    const verdict = await rpcClient.workspaces.checkFolder.call({
      path: choice.path,
    });
    if (verdict.kind === "workspace") {
      setOpening(choice.path);
    } else if (verdict.kind === "refused" && verdict.reason !== "missing") {
      showRefusal(verdict.reason, { current: folder.path, path: choice.path });
    } else {
      toast.error(`“${folderLabel(choice.path)}” isn’t an Instrument folder`, {
        description: "Choose the folder that has your chats in it.",
      });
    }
  };

  const moveThere = async (destination: Destination) => {
    const step = destinationStep(destination, { opens: false });
    if (step.type !== "move") {
      return;
    }
    setRestarting(true);
    try {
      const moved = await rpcClient.workspaces.move.call({
        create: step.create,
        path: destination.path,
      });
      if (moved.kind === "refused") {
        showRefusal(moved.reason, {
          current: folder.path,
          path: destination.path,
        });
      } else if (moved.kind === "on-next-launch") {
        toast.info(`Quit ${APP_NAME} and open it again to move your folder.`);
      }
      if (moved.kind !== "relaunching") {
        setTo(null);
        setRestarting(false);
      }
    } catch (error) {
      toast.error(`${APP_NAME} couldn’t move your folder`, { cause: error });
      setTo(null);
      setRestarting(false);
    }
  };

  const openThere = async (path: string) => {
    setRestarting(true);
    try {
      const opened = await rpcClient.workspaces.open.call({ path });
      if (opened.outcome === "refused") {
        toast.error(`${APP_NAME} can’t open that folder`, {
          description: folderRefusalSentence(opened.reason),
        });
      } else if (opened.outcome === "unsupported") {
        toast.info(
          `Quit ${APP_NAME} and open it again to switch to that folder.`,
        );
      }
      if (opened.outcome !== "relaunching") {
        setOpening(null);
        setRestarting(false);
      }
    } catch (error) {
      toast.error(`${APP_NAME} couldn’t open that folder`, { cause: error });
      setOpening(null);
      setRestarting(false);
    }
  };

  const isOtherWorkspace =
    to !== null &&
    destinationStep(to, { opens: false }).type === "other-workspace";
  const choose = () => {
    void pick.choose(to ? folderOf(to.path) : folder.suggested);
  };
  /** The move to the Instrument folder in the home folder, kept on this computer. */
  const moveToHome = () => {
    rpcClient.workspaces.checkPick
      .call({ path: folder.suggested })
      .then((checked) => {
        pick.settle(checked, folder.suggested);
      })
      .catch((error: unknown) => {
        toast.error(`${APP_NAME} couldn’t move your folder`, { cause: error });
      });
  };

  return (
    <section className="space-y-2" {...settingAnchor("instrument-folder")}>
      <h4 className="text-sm font-medium text-muted-foreground">
        Instrument folder
      </h4>
      <p className="text-sm text-muted-foreground">
        {folder.inAppData
          ? `Your chats, projects, and memories are stored in your Instrument folder, along with ${APP_NAME}’s data. You can move the folder location.`
          : `Your chats, projects, and memories are stored in your Instrument folder.`}
      </p>
      <div className="overflow-hidden rounded-lg border">
        <FolderRow
          end={
            folder.pinned ? null : (
              <Button onClick={choose} size="sm" variant="outline">
                Move…
              </Button>
            )
          }
          menu={
            folder.pinned
              ? []
              : [
                  {
                    icon: <ArrowRightIcon className="size-4" />,
                    label: "Move…",
                    onSelect: choose,
                  },
                ]
          }
          path={folder.path}
        />
      </div>
      {folder.cloud !== undefined && !folder.pinned && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 text-sm text-warning-700 dark:text-warning-300">
            {cloudWorkspaceSentence(folder.cloud)}
          </p>
          <Button onClick={moveToHome} size="sm" variant="outline">
            Move to home folder
          </Button>
        </div>
      )}
      {!folder.pinned && (
        <Button
          className="h-auto px-0 text-muted-foreground"
          onClick={() => {
            void chooseAnother();
          }}
          size="sm"
          variant="link"
        >
          Open another folder…
        </Button>
      )}
      {pick.dialog}
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !restarting) {
            setTo(null);
          }
        }}
        open={to !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move your Instrument folder?</AlertDialogTitle>
            <AlertDialogDescription>
              {to?.contents === "new"
                ? `${APP_NAME} will make this folder, then restart to move your chats there.`
                : `${APP_NAME} will restart to move your chats there.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogBody className="flex flex-col gap-4">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">From</p>
              <div className="overflow-hidden rounded-lg border">
                <FolderRow actions={false} path={folder.path} />
              </div>
              <p className="pt-1 text-xs font-medium text-muted-foreground">
                To
              </p>
              {to === null ? null : (
                <div className="overflow-hidden rounded-lg border">
                  <DestinationRow
                    destination={to}
                    end={
                      <Button
                        disabled={restarting}
                        onClick={choose}
                        size="sm"
                        variant="ghost"
                      >
                        Change
                      </Button>
                    }
                    path={to.path}
                  />
                </div>
              )}
            </div>
            {isOtherWorkspace ? (
              <p className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm">
                <ProhibitIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
                You can’t move one Instrument folder into another. Choose a
                different place for yours.
              </p>
            ) : null}
          </AlertDialogBody>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restarting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={restarting || isOtherWorkspace}
              onClick={(event) => {
                event.preventDefault();
                if (to) {
                  void moveThere(to);
                }
              }}
            >
              {restarting ? "Restarting…" : "Restart and move"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        onOpenChange={(open) => {
          if (!open && !restarting) {
            setOpening(null);
          }
        }}
        open={opening !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Open “{opening ? folderLabel(opening) : ""}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It has its own chats and memories. {APP_NAME} will restart and
              open it, and the folder you’re using now stays where it is.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {opening === null ? null : (
            <div className="overflow-hidden rounded-lg border">
              <FolderRow actions={false} path={opening} />
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={restarting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={restarting}
              onClick={(event) => {
                event.preventDefault();
                if (opening) {
                  void openThere(opening);
                }
              }}
            >
              {restarting ? "Restarting…" : "Restart and open"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
