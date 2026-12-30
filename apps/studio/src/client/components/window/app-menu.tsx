import { type AppListItem as App } from "@instrument-org/workspace/client";
import {
  CancelButton,
  DefaultButton,
} from "@/client/components/ui/answer-buttons";
import { AccountDialog } from "@/client/components/window/account-dialog";
import { AppLead } from "@/client/components/toast-leads";
import {
  connectionsToCheck,
  isSetUp,
  removalLine,
  savedKeys,
} from "@/client/components/window/app-connection-words";
import { useAppTest } from "@/client/components/window/use-app-test";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/client/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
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
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { Input } from "@/client/components/ui/input";
import {
  contextMenuComponents,
  dropdownMenuComponents,
  type MenuComponents,
} from "@/client/components/ui/menu-components";
import { type OpenDestination } from "@/client/hooks/use-open-target";
import { WindowContext } from "@/client/components/window/context";
import { useAppsBySlug } from "@/client/components/window/apps-by-slug";
import { useRowMenuOpen } from "@/client/components/window/app-page-parts";
import { useConnectOnPage } from "@/client/components/window/use-connect-from-directory";
import { rpcClient } from "@/client/rpc/client";
import { removeApp } from "@/client/lib/remove-app";
import { toast } from "@/client/lib/toast";
import { DotsThreeIcon } from "@phosphor-icons/react/DotsThree";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Fragment,
  type ReactElement,
  useContext,
  useRef,
  useEffect,
  useState,
} from "react";

type AppMenuProps = {
  app: App;
  name: string;
  /** Opens the account's connections, for a row whose account has some to show. */
  onConnections?: (() => void) | undefined;
  onRemoved?: () => void;
  /** Opens the app's site, first in the menu, where no button beside it does. */
  opens?: { label: string; run: () => void } | undefined;
};

/**
 * Which items the menu has: `account` on one account's row (editing and
 * disconnecting it), `page` by the name of a page whose accounts have rows
 * of their own, `all` where the app has no rows, `service` on a tile that
 * stands for several accounts, which has nothing that acts on one of them.
 */
type MenuScope = "account" | "all" | "page" | "service";

/**
 * The dots by an app's name on its front, opening the app's own menu; at the
 * end of an account's row, a right-click on the row opens it too.
 */
export function AppMenuButton({
  scope = "page",
  ...props
}: AppMenuProps & { scope?: MenuScope }) {
  const { dialog, items, onCloseAutoFocus } = useAppMenu({ ...props, scope });
  const row = useRowMenuOpen();
  return (
    <>
      <DropdownMenu onOpenChange={row?.setOpen} open={row?.open}>
        <DropdownMenuTrigger asChild>
          <button
            aria-label={`More for ${props.name}`}
            data-row-menu
            className="grid size-8 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent data-[state=open]:text-foreground"
            type="button"
          >
            <DotsThreeIcon className="size-4" weight="bold" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" onCloseAutoFocus={onCloseAutoFocus}>
          {items(dropdownMenuComponents)}
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog}
    </>
  );
}

/**
 * The same menu on a right click over whatever stands for the app, with the
 * ways to open it first, as a right click over any openable thing has them.
 */
export function AppContextMenu({
  children,
  onManage,
  opens,
  scope,
  ...props
}: Omit<AppMenuProps, "opens"> & {
  children: ReactElement;
  /** Its page in Instrument, where a press on it goes to its site instead. */
  onManage?: (() => void) | undefined;
  opens: OpenDestination[];
  scope?: "all" | "service";
}) {
  const { dialog, items, onCloseAutoFocus } = useAppMenu({ ...props, scope });
  const ownItems = items(contextMenuComponents);
  return (
    <>
      {/* Not modal, so a click elsewhere while it is up lands where it was aimed. */}
      <ContextMenu modal={false}>
        <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
        <ContextMenuContent onCloseAutoFocus={onCloseAutoFocus}>
          {/* The places it opens, then the clipboard, as the OS menu groups them. */}
          {opens.map((destination, index) => (
            <Fragment key={destination.id}>
              {destination.id === "copy" && index > 0 ? (
                <ContextMenuSeparator />
              ) : null}
              <ContextMenuItem onSelect={destination.run}>
                {destination.label}
              </ContextMenuItem>
            </Fragment>
          ))}
          {onManage ? (
            <>
              {opens.length > 0 ? <ContextMenuSeparator /> : null}
              <ContextMenuItem onSelect={onManage}>Manage</ContextMenuItem>
            </>
          ) : null}
          {ownItems.length > 0 && (opens.length > 0 || onManage) ? (
            <ContextMenuSeparator />
          ) : null}
          {ownItems}
        </ContextMenuContent>
      </ContextMenu>
      {dialog}
    </>
  );
}

/**
 * An app's own menu, authored once for both menu packages: `items` renders
 * the rows under either, and `dialog` is the dialogs they open (renaming the
 * app, editing the account, and the questions before Remove and before a
 * Disconnect that deletes a key), mounted beside the menu so they outlive the menu closing.
 */
function useAppMenu({
  app,
  name,
  onConnections,
  onRemoved,
  opens,
  scope = "all",
}: AppMenuProps & { scope?: MenuScope | undefined }) {
  const { slug } = app;
  // Every app row mounts a menu, so it reads the directory's marks, which
  // the window's shell keeps open anyway, rather than the whole directory.
  const catalog = useQuery(
    rpcClient.apps.live.catalogMarks.experimental_liveOptions(),
  );
  const entry = catalog.data?.find(
    (candidate) => candidate.slug === (app.service ?? slug),
  );
  const connectOnPage = useConnectOnPage();
  const appWindow = useContext(WindowContext);
  const [isEditing, setIsEditing] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [isConfirmingRemove, setConfirmingRemove] = useState(false);
  const [isConfirmingDisconnect, setConfirmingDisconnect] = useState(false);
  // Asked for in the menu, opened once the menu has let go of the
  // keyboard: a closing menu keeps it while it fades out, so the dialog's
  // field opened any sooner lost it at once.
  const wantsDialog = useRef<
    "connections" | "disconnect" | "edit" | "remove" | "rename" | null
  >(null);
  const onCloseAutoFocus = (event: Event) => {
    const wanted = wantsDialog.current;
    if (wanted !== null) {
      wantsDialog.current = null;
      event.preventDefault();
      if (wanted === "edit") {
        setIsEditing(true);
      } else if (wanted === "connections") {
        onConnections?.();
      } else if (wanted === "rename") {
        setIsRenaming(true);
      } else if (wanted === "disconnect") {
        setConfirmingDisconnect(true);
      } else {
        setConfirmingRemove(true);
      }
    }
  };

  const connections = connectionsToCheck(app);
  const hasKeys = savedKeys(app) > 0;
  // One of the Mac's own apps, of which a Mac has one, reaching every
  // account added to it: there is no account of its own to name or add.
  const isMacApp = app.type === "mcp-local" && app.bundled;
  // An app the directory names (Gmail) keeps the directory's name; one the
  // person or the agent added and named can take another.
  const canRename = app.service === undefined;

  const rename = useMutation(
    rpcClient.workspace.apps.rename.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t rename ${name}`, { cause: error });
      },
    }),
  );
  const face = useAppsBySlug().get(slug)?.face;
  const picture = (
    <AppLead
      face={face}
      icon={app.icon ?? entry?.icon}
      name={name}
      site={app.site ?? (entry && `https://${entry.domain}`)}
    />
  );
  const test = useAppTest(name, {
    connections,
    onPassed: () => {
      toast.success(`${name} is connected`, { lead: picture });
    },
  });
  const disconnect = useMutation(
    rpcClient.workspace.apps.disconnect.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t disconnect ${name}`, { cause: error });
      },
    }),
  );
  const remove = useMutation({
    mutationFn: removeApp,
    onError: (error) => {
      toast.error(`Couldn’t remove ${name}`, { cause: error });
    },
    onSuccess: () => {
      onRemoved?.();
    },
  });

  const items = ({ Item, Separator }: MenuComponents) => {
    const check = [
      opens === undefined ? null : (
        <Item key="open" onSelect={opens.run}>
          {opens.label}
        </Item>
      ),
      scope === "account" || scope === "service" ? null : (
        <Item
          disabled={test.isPending}
          key="check"
          onSelect={() => {
            test.mutate({ slug: connections[0]?.slug ?? slug });
          }}
        >
          Check Connection
        </Item>
      ),
    ];
    const names = [
      scope === "account" || !canRename ? null : (
        <Item
          key="rename"
          onSelect={() => {
            wantsDialog.current = "rename";
          }}
        >
          Rename App…
        </Item>
      ),
      scope === "page" || scope === "service" || isMacApp ? null : (
        <Item
          key="edit"
          onSelect={() => {
            wantsDialog.current = "edit";
          }}
        >
          Edit Account…
        </Item>
      ),
      onConnections === undefined ? null : (
        <Item
          key="connections"
          onSelect={() => {
            wantsDialog.current = "connections";
          }}
        >
          Connections…
        </Item>
      ),
      entry?.offersAnotherAccount === true &&
      (scope === "all" || scope === "service") &&
      !isMacApp ? (
        <Item
          key="another"
          onSelect={() => {
            connectOnPage(entry, { another: true });
            appWindow?.openScreen(`/apps/${entry.slug}`);
          }}
        >
          Connect Another Account
        </Item>
      ) : null,
    ];
    const leave = [
      scope !== "page" &&
      scope !== "service" &&
      [app, ...app.ways].some(isSetUp) ? (
        <Item
          disabled={disconnect.isPending}
          key="disconnect"
          onSelect={() => {
            if (hasKeys) {
              wantsDialog.current = "disconnect";
            } else {
              disconnect.mutate({ slug });
            }
          }}
        >
          {hasKeys ? "Disconnect…" : "Disconnect"}
        </Item>
      ) : null,
      scope === "service" ? null : (
        <Item
          disabled={remove.isPending}
          key="remove"
          onSelect={() => {
            wantsDialog.current = "remove";
          }}
          variant="destructive"
        >
          {scope === "all" ? `Remove ${name}…` : "Remove…"}
        </Item>
      ),
    ];
    // A line goes only between groups that show something, so a menu with
    // nothing above Disconnect opens on it.
    return [check, names, leave]
      .map((group) => group.filter((item) => item !== null))
      .filter((group) => group.length > 0)
      .map((group, index) => (
        <Fragment key={index}>
          {index > 0 ? <Separator /> : null}
          {group}
        </Fragment>
      ));
  };

  const dialog = (
    <>
      <AccountDialog
        app={app}
        onOpenChange={setIsEditing}
        open={isEditing}
        serviceIcon={app.icon ?? entry?.icon}
        serviceSite={app.site ?? (entry && `https://${entry.domain}`)}
      />
      <AppNameDialog
        initial={app.name}
        onOpenChange={setIsRenaming}
        onSave={(renamed) => {
          setIsRenaming(false);
          if (renamed !== "" && renamed !== app.name) {
            rename.mutate({ name: renamed, slug });
          }
        }}
        open={isRenaming}
      />
      <AlertDialog
        onOpenChange={setConfirmingDisconnect}
        open={isConfirmingDisconnect}
      >
        <AlertDialogContent>
          <AlertDialogHeader lead={picture}>
            <AlertDialogTitle>{`Disconnect ${name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {removalLine(app, name, "connect")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                disconnect.mutate({ slug });
              }}
              variant="destructive"
            >
              Disconnect
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog onOpenChange={setConfirmingRemove} open={isConfirmingRemove}>
        <AlertDialogContent>
          <AlertDialogHeader lead={picture}>
            <AlertDialogTitle>{`Remove ${name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {removalLine(app, name)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                remove.mutate({ slug });
              }}
              variant="destructive"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );

  return { dialog, items, onCloseAutoFocus };
}

/** Gives an app the person added another name. */
function AppNameDialog({
  initial,
  onOpenChange,
  onSave,
  open,
}: {
  initial: string;
  onOpenChange: (open: boolean) => void;
  onSave: (name: string) => void;
  open: boolean;
}) {
  const [isEdited, setIsEdited] = useState(false);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent edits={isEdited ? "unsaved" : undefined} maxWidth="26rem">
        {/* Mounted only while open, so the field starts from the saved name each time. */}
        {open ? (
          <AppNameForm
            initial={initial}
            onCancel={() => {
              onOpenChange(false);
            }}
            onEdited={setIsEdited}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function AppNameForm({
  initial,
  onCancel,
  onEdited,
  onSave,
}: {
  initial: string;
  onCancel: () => void;
  /** Says whether the field differs from the saved name, from the form opening on. */
  onEdited: (isEdited: boolean) => void;
  onSave: (name: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const isEdited = value !== initial;
  useEffect(() => {
    onEdited(isEdited);
  }, [isEdited, onEdited]);
  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(value.trim());
      }}
    >
      <DialogHeader>
        <DialogTitle>Rename app</DialogTitle>
      </DialogHeader>
      <Input
        aria-label="App name"
        autoFocus
        maxLength={120}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        onFocus={(event) => {
          event.currentTarget.select();
        }}
        value={value}
      />
      <DialogFooter>
        <CancelButton onClick={onCancel} variant="ghost">
          Cancel
        </CancelButton>
        <DefaultButton
          variant="default"
          disabled={value.trim() === ""}
          type="submit"
        >
          Save
        </DefaultButton>
      </DialogFooter>
    </form>
  );
}
