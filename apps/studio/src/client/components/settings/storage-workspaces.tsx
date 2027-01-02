import { DefaultButton } from "@/client/components/ui/answer-buttons";
import { displayLocale } from "@/client/lib/display-locale";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Spinner } from "@/client/components/ui/spinner";
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from "@/client/components/settings/settings-layout";
import { settingAnchor } from "@/client/components/settings/settings-index";
import { useDeveloperMode } from "@/client/hooks/use-developer-mode";
import { WORKSPACE_COLOR_HEX } from "@/client/components/window/workspace-colors";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { formatByteSize } from "@/client/components/extend/file-system-format";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { toast } from "@/client/lib/toast";

/**
 * Storage's workspaces, in developer mode: switch between them, make a new
 * one, and clear out old ones. A tool for testing sign-in scenarios side by
 * side.
 */

type WorkspaceColor = RPCOutput["workspaces"]["current"]["color"];
type WorkspaceRow = RPCOutput["workspaces"]["list"]["workspaces"][number];

const COLORS = Object.keys(WORKSPACE_COLOR_HEX) as WorkspaceColor[];

export function StorageWorkspaces() {
  const isDeveloperMode = useDeveloperMode();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<null | SwitchTarget>(null);
  const { data } = useQuery({
    ...rpcClient.workspaces.list.queryOptions(),
    enabled: isDeveloperMode,
  });
  const { data: sizes } = useQuery({
    ...rpcClient.workspaces.sizes.queryOptions(),
    enabled: isDeveloperMode,
  });
  const { data: environment } = useQuery({
    ...rpcClient.debug.getAppEnvironment.queryOptions(),
    enabled: isDeveloperMode,
  });
  const { mutate: openFolder } = useMutation(
    rpcClient.utils.openFolder.mutationOptions(),
  );
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: rpcClient.workspaces.key() });

  const { mutate: remove } = useMutation(
    rpcClient.workspaces.remove.mutationOptions({
      onError: (error) => {
        toast.dev(
          `Couldn’t move the workspace to the ${osConventions().trash}`,
          {
            description: error.message,
          },
        );
      },
      onSuccess: () => {
        toast.dev(`Moved the workspace to the ${osConventions().trash}`);
        void refresh();
      },
    }),
  );
  const { mutate: register } = useMutation(
    rpcClient.workspaces.register.mutationOptions({
      onError: (error) => {
        toast.dev("Couldn’t add the workspace", { description: error.message });
      },
      onSuccess: () => {
        void refresh();
      },
    }),
  );

  if (!isDeveloperMode) {
    return null;
  }

  const showInFileManager = (folderPath: string) => (
    <Button
      onClick={() => {
        openFolder({ folderPath });
      }}
      size="sm"
      variant="ghost-muted"
    >
      {osConventions().showInFileManager}
    </Button>
  );

  return (
    <div {...settingAnchor("workspaces")}>
      <SettingsSection
        actions={
          <Button
            onClick={() => {
              setCreating(true);
            }}
            size="sm"
          >
            New workspace
          </Button>
        }
        description={
          <>
            Delete moves a workspace’s .instrument folder to the{" "}
            {osConventions().trash} and leaves the rest of its folder.
            {data?.pinned === true &&
              " This launch is pinned to this one, so switching is off."}
          </>
        }
        developerOnly
        title="Workspaces"
      >
        {(data || environment) && (
          <SettingsCard>
            {data?.workspaces.map((row) => (
              <SettingsRow
                description={
                  <>
                    <span className="block truncate">
                      {[row.id, formatSize(sizes?.[row.path]), lastOpened(row)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    <span
                      className="block truncate font-mono text-xs"
                      title={row.path}
                    >
                      {row.path}
                    </span>
                  </>
                }
                key={row.path}
                title={
                  <>
                    <span className="truncate">{row.identity.name}</span>
                    {row.isResolved && <WorkspaceNote>open</WorkspaceNote>}
                    {!row.isReachable && (
                      <WorkspaceNote>folder not found</WorkspaceNote>
                    )}
                    {row.identity.createdBy.kind === "agent" && (
                      <WorkspaceNote className="min-w-0 shrink truncate">
                        agent: {row.identity.createdBy.purpose}
                      </WorkspaceNote>
                    )}
                  </>
                }
              >
                {row.isReachable && showInFileManager(row.path)}
                {row.isRegistered && !row.isResolved && (
                  <Button
                    disabled={data.pinned || !row.isReachable}
                    onClick={() => {
                      setSwitchTarget({ id: row.id, name: row.identity.name });
                    }}
                    size="sm"
                  >
                    Switch
                  </Button>
                )}
                {!row.isRegistered && (
                  <Button
                    onClick={() => {
                      register({ path: row.path });
                    }}
                    size="sm"
                  >
                    Add back
                  </Button>
                )}
                {!row.isDefault && (
                  <Button
                    disabled={row.deleteBlockedBy !== null}
                    onClick={() => {
                      remove({ path: row.path });
                    }}
                    size="sm"
                    title={row.deleteBlockedBy ?? undefined}
                    variant="ghost-destructive"
                  >
                    Delete
                  </Button>
                )}
              </SettingsRow>
            ))}
            {environment && (
              <SettingsRow
                description={
                  <span
                    className="block truncate font-mono text-xs"
                    title={environment.userDataPath}
                  >
                    {environment.userDataPath}
                  </span>
                }
                title="User data"
              >
                {showInFileManager(environment.userDataPath)}
              </SettingsRow>
            )}
          </SettingsCard>
        )}
      </SettingsSection>
      <NewWorkspaceDialog onOpenChange={setCreating} open={creating} />
      <SwitchWorkspaceDialog
        onOpenChange={(open) => {
          if (!open) {
            setSwitchTarget(null);
          }
        }}
        target={switchTarget}
      />
    </div>
  );
}

/** A word about a workspace, beside its name. */
function WorkspaceNote({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "shrink-0 text-[13px] font-normal text-muted-foreground",
        className,
      )}
    >
      {children}
    </span>
  );
}

function NewWorkspaceDialog({
  onOpenChange,
  open,
}: {
  onOpenChange: (open: boolean) => void;
  open: boolean;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [color, setColor] = useState<WorkspaceColor>("blue");
  const [copySignIns, setCopySignIns] = useState(true);
  // Held from Create and open until the app quits: the restart begins only
  // after the running-agent prompt and the quit teardown, a few seconds in
  // which a dismissed dialog would read as nothing happening.
  const [opening, setOpening] = useState(false);
  const { mutate: switchTo } = useSwitchWorkspace();

  const { isPending, mutate: create } = useMutation(
    rpcClient.workspaces.create.mutationOptions({
      onError: (error) => {
        toast.dev("Couldn’t make the workspace", {
          description: error.message,
        });
      },
    }),
  );

  const submit = (thenOpen: boolean) => {
    create(
      { color, copySignIns, name },
      {
        onSuccess: ({ id }) => {
          void queryClient.invalidateQueries({
            queryKey: rpcClient.workspaces.key(),
          });
          if (!thenOpen) {
            onOpenChange(false);
            setName("");
            return;
          }
          setOpening(true);
          switchTo(
            { id, name },
            {
              onSettled: (result) => {
                // Still here means the app is not restarting: the prompt was
                // declined or this run cannot restart itself.
                if (result?.outcome !== "relaunching") {
                  setOpening(false);
                  onOpenChange(false);
                }
              },
            },
          );
        },
      },
    );
  };

  const busy = isPending || opening;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!opening) {
          onOpenChange(next);
        }
      }}
      open={open}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New workspace</DialogTitle>
          <DialogDescription>
            Its own chats, sign-ins, flags and browser profile.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <form
            className="grid gap-4 py-2"
            id="new-workspace"
            onSubmit={(event) => {
              event.preventDefault();
              submit(true);
            }}
          >
            <div className="grid gap-2">
              <Label htmlFor="workspace-name">Name</Label>
              <Input
                autoFocus
                disabled={busy}
                id="workspace-name"
                onChange={(event) => {
                  setName(event.target.value);
                }}
                placeholder="BYOK only"
                value={name}
              />
            </div>
            <div className="grid gap-2">
              <Label>Color</Label>
              <div className="flex flex-wrap items-center gap-1.5">
                {COLORS.map((option) => (
                  <button
                    aria-label={option}
                    aria-pressed={option === color}
                    className={cn(
                      "size-5 rounded-full ring-offset-2 ring-offset-background",
                      option === color && "ring-2 ring-ring",
                    )}
                    disabled={busy}
                    key={option}
                    onClick={() => {
                      setColor(option);
                    }}
                    // A click leaves the caret in the name.
                    onMouseDown={(event) => {
                      event.preventDefault();
                    }}
                    style={{ backgroundColor: WORKSPACE_COLOR_HEX[option] }}
                    type="button"
                  />
                ))}
              </div>
            </div>
            <Label className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={copySignIns}
                disabled={busy}
                onCheckedChange={(checked) => {
                  setCopySignIns(checked === true);
                }}
              />
              Copy account and API keys
            </Label>
          </form>
        </DialogBody>
        <DialogFooter>
          <Button
            disabled={busy || name.trim() === ""}
            onClick={() => {
              submit(false);
            }}
            variant="outline"
          >
            Create
          </Button>
          <DefaultButton
            variant="default"
            disabled={busy || name.trim() === ""}
            form="new-workspace"
            type="submit"
          >
            {opening && <Spinner />}
            {opening ? "Restarting" : "Create and open"}
          </DefaultButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface SwitchTarget {
  id: string;
  name: string;
}

/**
 * Confirms a switch, since it restarts the app, and holds through the restart
 * with a spinner: the running-agent prompt and the quit teardown come first,
 * seconds in which a closed dialog would read as nothing happening.
 */
function SwitchWorkspaceDialog({
  onOpenChange,
  target,
}: {
  onOpenChange: (open: boolean) => void;
  target: null | SwitchTarget;
}) {
  const [restarting, setRestarting] = useState(false);
  const { mutate: switchTo } = useSwitchWorkspace();

  return (
    <AlertDialog
      onOpenChange={(next) => {
        if (!restarting) {
          onOpenChange(next);
        }
      }}
      open={target !== null}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Switch to {target?.name}?</AlertDialogTitle>
          <AlertDialogDescription>
            The app restarts into it.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={restarting}>Cancel</AlertDialogCancel>
          <DefaultButton
            variant="default"
            disabled={restarting}
            onClick={() => {
              if (!target) {
                return;
              }
              setRestarting(true);
              switchTo(target, {
                onSettled: (result) => {
                  if (result?.outcome !== "relaunching") {
                    setRestarting(false);
                    onOpenChange(false);
                  }
                },
              });
            }}
          >
            {restarting && <Spinner />}
            {restarting ? "Restarting" : "Restart"}
          </DefaultButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Blank until `du` answers, and wherever it cannot (Windows). */
function formatSize(bytes: null | number | undefined) {
  return bytes == null ? null : formatByteSize(bytes);
}

function lastOpened(row: WorkspaceRow) {
  if (!row.isRegistered) {
    return "not in the list";
  }
  return row.lastOpenedAt === null
    ? "never opened"
    : new Date(row.lastOpenedAt).toLocaleString(displayLocale);
}

/**
 * Switch and restart. The callers show the wait; this says what happened
 * when the app did not restart after all.
 */
function useSwitchWorkspace() {
  const { mutate, ...rest } = useMutation(
    rpcClient.workspaces.switch.mutationOptions(),
  );
  const switchTo = (
    { id, name }: { id: string; name: string },
    options?: Parameters<typeof mutate>[1],
  ) => {
    mutate(
      { id },
      {
        ...options,
        onError: (error, ...more) => {
          toast.dev("Couldn’t switch workspaces", {
            description: error.message,
          });
          options?.onError?.(error, ...more);
        },
        onSuccess: (result, ...more) => {
          if (result.outcome === "canceled") {
            toast.dev("Switch canceled");
          } else if (result.outcome === "unsupported") {
            toast.dev(`${name} opens the next time the app starts`, {
              description: "This run can’t restart itself.",
            });
          }
          options?.onSuccess?.(result, ...more);
        },
      },
    );
  };
  return { ...rest, mutate: switchTo };
}
