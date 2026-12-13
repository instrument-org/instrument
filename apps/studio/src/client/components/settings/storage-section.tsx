import { CopyIcon } from "@phosphor-icons/react/Copy";
import {
  copyFolderPath,
  type FolderMenuItem,
  FolderRow,
} from "@/client/components/folder-row";
import { FolderTrail } from "@/client/components/folder-trail";
import {
  RevealInFolderIcon,
  ShowInFolderIcon,
} from "@/client/components/icons/reveal-in-folder";
import { settingAnchor } from "@/client/components/settings/settings-index";
import {
  SettingsCard,
  SettingsPageBody,
  SettingsPageHead,
  SettingsRow,
  SettingsRowIcon,
  SettingsRowLogo,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { FolderSync } from "@/client/components/settings/storage-sync";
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
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useICloudFolderName } from "@/client/components/window/computer-volumes";
import { FolderMark } from "@/client/components/window/folder-mark";
import { folderOf } from "@/client/components/window/host-path";
import { folderLabel } from "@/client/lib/path-utils";
import {
  hasFilesView,
  openFolderLabel,
  revealInFileManager,
  showInFolder,
  showInFolderLabel,
} from "@/client/lib/show-in-files";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { ArrowRightIcon } from "@phosphor-icons/react/ArrowRight";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { PackageIcon } from "@phosphor-icons/react/Package";
import { TrashIcon } from "@phosphor-icons/react/Trash";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, useState } from "react";
import { toast } from "@/client/lib/toast";
import { folderRefusalSentence } from "@/shared/workspace-folder-refusal";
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
  const { data: folder } = useQuery(rpcClient.workspaces.folder.queryOptions());
  return (
    <SettingsPageBody>
      <SettingsPageHead title="Storage">
        {folder?.inAppData
          ? `Your chats, projects and memories are stored in your ${APP_NAME} folder, along with ${APP_NAME}’s data. You can move the folder location.`
          : `Your chats, projects and memories are stored in your ${APP_NAME} folder.`}
      </SettingsPageHead>
      <InstrumentFolder />
      <StorageWorkspaces />
      <OfficeDownload />
      <UnrecognizedFolders />
    </SettingsPageBody>
  );
}

/**
 * A folder as a row of a card, with the menu a folder has wherever a list
 * names one (`FolderRow`): open it in Files, show it in the file manager and
 * copy its path, then what the list adds. Its mark is the folder's own
 * unless the row gives a `lead`.
 */
function StorageFolderRow({
  className,
  lead,
  menu = [],
  path,
  ...row
}: ComponentProps<typeof SettingsRow> & {
  menu?: FolderMenuItem[];
  path: string;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <SettingsRow
          className={cn("group/folder-row", className)}
          lead={
            lead ?? (
              <SettingsRowLogo>
                <FolderMark path={path} size="row" />
              </SettingsRowLogo>
            )
          }
          {...row}
        />
      </ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem
          onClick={() => {
            void showInFolder(path, { kind: "folder" });
          }}
        >
          <ShowInFolderIcon className="size-4" kind="folder" />
          <span>{openFolderLabel()}</span>
        </ContextMenuItem>
        {hasFilesView() ? (
          <ContextMenuItem onClick={() => void revealInFileManager(path)}>
            <RevealInFolderIcon className="size-4" />
            <span>{osConventions().showInFileManager}</span>
          </ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onClick={() => void copyFolderPath(path)}>
          <CopyIcon className="size-4" />
          <span>Copy Path</span>
        </ContextMenuItem>
        {menu.length > 0 ? <ContextMenuSeparator /> : null}
        {menu.map((item) => (
          <ContextMenuItem
            key={item.label}
            onClick={item.onSelect}
            variant={item.destructive ? "destructive" : "default"}
          >
            {item.icon}
            <span>{item.label}</span>
          </ContextMenuItem>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** Opens a row's folder in Files, shown while the pointer is on the row. */
function ShowInFilesButton({ name, path }: { name: string; path: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={`${showInFolderLabel()}: ${name}`}
          className="opacity-0 group-hover/folder-row:opacity-100 focus-visible:opacity-100"
          onClick={() => {
            void showInFolder(path, { kind: "folder" });
          }}
          size="icon-sm"
          variant="ghost-muted"
        >
          <ShowInFolderIcon className="size-4" kind="folder" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{showInFolderLabel()}</TooltipContent>
    </Tooltip>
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

  const name = `LibreOffice ${office.version}`;
  return (
    <SettingsSection title="Downloaded tools">
      <SettingsCard>
        <StorageFolderRow
          description={`${formatByteSize(office.bytes)} · Checks and converts Word, PowerPoint and Excel files. Downloads again when it’s needed.`}
          lead={
            <SettingsRowIcon>
              <PackageIcon />
            </SettingsRowIcon>
          }
          path={office.path}
          title={name}
          {...settingAnchor("libreoffice")}
        >
          <ShowInFilesButton name={name} path={office.path} />
          <Button
            disabled={removal.isPending}
            onClick={() => {
              void remove();
            }}
            size="sm"
          >
            Remove
          </Button>
        </StorageFolderRow>
      </SettingsCard>
    </SettingsSection>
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
    <SettingsCard>
      {folders.map((folder) => (
        <StorageFolderRow
          description={folder.reason}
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
          path={folder.path}
          title={folder.name}
        >
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost-muted">
                <DotsThreeIcon className="size-4" weight="bold" />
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
        </StorageFolderRow>
      ))}
    </SettingsCard>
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
    <div {...settingAnchor("broken-folders")}>
      <SettingsSection
        count={folders.length}
        description={`Something in their folders is missing or damaged. You can find them on your computer or move them to the ${osConventions().trash}.`}
        title="Chats that can’t be opened"
      >
        <FolderGroup
          folders={folders}
          onReveal={(folder) => {
            void showInFolder(folder.path, { kind: "folder" });
          }}
          onTrash={setFolderToTrash}
        />
      </SettingsSection>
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
    </div>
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
  const iCloudName = useICloudFolderName(folder?.path ?? "");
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
  const name = iCloudName ?? folderLabel(folder.path);
  return (
    <>
      <SettingsSection title={`${APP_NAME} folder`}>
        <SettingsCard>
          <StorageFolderRow
            description={
              // The row's own menu is the last folder's.
              <FolderTrail lastHasMenu={false} path={folder.path} />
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
            title={name}
            {...settingAnchor("instrument-folder")}
          >
            <ShowInFilesButton name={name} path={folder.path} />
            {folder.pinned ? null : (
              <Button onClick={choose} size="sm">
                Move…
              </Button>
            )}
          </StorageFolderRow>
          {folder.cloudService && <FolderSync service={folder.cloudService} />}
        </SettingsCard>
        {!folder.pinned && (
          <Button
            className="-ml-3 self-start"
            onClick={() => {
              void chooseAnother();
            }}
            size="sm"
            variant="ghost-muted"
          >
            Open another folder…
          </Button>
        )}
      </SettingsSection>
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
    </>
  );
}
