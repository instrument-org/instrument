import { AppLead } from "@/client/components/toast-leads";
import {
  connectionsToCheck,
  isSetUp,
  savedWithApp,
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
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { useRowMenuOpen } from "@/client/components/window/app-page-parts";
import { useConnectOnPage } from "@/client/components/window/use-connect-from-directory";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { APP_NAME } from "@instrument-org/shared";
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

type App = RPCOutput["apps"]["list"]["apps"][number];

type AppMenuProps = {
  app: App;
  name: string;
  onRemoved?: () => void;
};

/**
 * Which items the menu has: `account` on one account's row (naming and
 * disconnecting it), `page` by the name of a page whose accounts have rows
 * of their own, `all` where the app has no rows (one account, or a tile).
 */
type MenuScope = "account" | "all" | "page";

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
  ...props
}: AppMenuProps & {
  children: ReactElement;
  /** Its page in Instrument, where a press on it goes to its site instead. */
  onManage?: (() => void) | undefined;
  opens: OpenDestination[];
}) {
  const { dialog, items, onCloseAutoFocus } = useAppMenu(props);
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
          {opens.length > 0 || onManage ? <ContextMenuSeparator /> : null}
          {items(contextMenuComponents)}
        </ContextMenuContent>
      </ContextMenu>
      {dialog}
    </>
  );
}

/**
 * An app's own menu, authored once for both menu packages: `items` renders
 * the rows under either, and `dialog` is the dialogs they open (renaming the
 * app, naming the account, and the question before Remove, which takes the app's sign-in
 * for good), mounted beside the menu so they outlive the menu closing.
 */
function useAppMenu({
  app,
  name,
  onRemoved,
  scope = "all",
}: AppMenuProps & { scope?: MenuScope }) {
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
  const [isNaming, setIsNaming] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [isConfirmingRemove, setConfirmingRemove] = useState(false);
  // Asked for in the menu, opened once the menu has let go of the
  // keyboard: a closing menu keeps it while it fades out, so the dialog's
  // field opened any sooner lost it at once.
  const wantsDialog = useRef<"name" | "remove" | "rename" | null>(null);
  const onCloseAutoFocus = (event: Event) => {
    const wanted = wantsDialog.current;
    if (wanted !== null) {
      wantsDialog.current = null;
      event.preventDefault();
      if (wanted === "name") {
        setIsNaming(true);
      } else if (wanted === "rename") {
        setIsRenaming(true);
      } else {
        setConfirmingRemove(true);
      }
    }
  };

  const saved = savedWithApp(app);
  const connections = connectionsToCheck(app);
  // One of the Mac's own apps, of which a Mac has one, reaching every
  // account added to it: there is no account of its own to name or add.
  const isMacApp = app.type === "mcp-local" && app.bundled;
  // An app the directory names (Gmail) keeps the directory's name; one the
  // person or the agent added and named can take another.
  const canRename = app.service === undefined;

  const setAccount = useMutation(
    rpcClient.apps.setAccount.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t name the account", { cause: error, line: name });
      },
    }),
  );
  const rename = useMutation(
    rpcClient.apps.rename.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t rename ${name}`, { cause: error });
      },
    }),
  );
  const picture = (
    <AppLead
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
    rpcClient.apps.disconnect.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t disconnect ${name}`, { cause: error });
      },
    }),
  );
  const remove = useMutation(
    rpcClient.apps.remove.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t remove ${name}`, { cause: error });
      },
      onSuccess: () => {
        onRemoved?.();
      },
    }),
  );

  const items = ({ Item, Separator }: MenuComponents) => {
    const check = [
      scope === "account" ? null : (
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
      scope === "page" || isMacApp ? null : (
        <Item
          key="name"
          onSelect={() => {
            wantsDialog.current = "name";
          }}
        >
          {app.account ? "Rename Account…" : "Name Account…"}
        </Item>
      ),
      entry?.offersAnotherAccount === true && scope === "all" && !isMacApp ? (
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
      scope !== "page" && [app, ...app.ways].some(isSetUp) ? (
        <Item
          disabled={disconnect.isPending}
          key="disconnect"
          onSelect={() => {
            disconnect.mutate({ slug });
          }}
        >
          Disconnect
        </Item>
      ) : null,
      <Item
        disabled={remove.isPending}
        key="remove"
        onSelect={() => {
          wantsDialog.current = "remove";
        }}
        variant="destructive"
      >
        {scope === "all" ? `Remove ${name}…` : "Remove…"}
      </Item>,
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
        initial={app.account ?? ""}
        name={name}
        onOpenChange={setIsNaming}
        onSave={(account) => {
          setIsNaming(false);
          if (account !== (app.account ?? "")) {
            setAccount.mutate({ account, slug });
          }
        }}
        open={isNaming}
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
      <AlertDialog onOpenChange={setConfirmingRemove} open={isConfirmingRemove}>
        <AlertDialogContent>
          <AlertDialogHeader lead={picture}>
            <AlertDialogTitle>{`Remove ${name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {saved === undefined
                ? "You can add it again any time."
                : `${APP_NAME} forgets ${saved}. You can add it again any time.`}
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

/**
 * Names the account an app is signed in as. Saving an empty field clears
 * the name.
 */
function AccountDialog({
  initial,
  name,
  onOpenChange,
  onSave,
  open,
}: {
  initial: string;
  name: string;
  onOpenChange: (open: boolean) => void;
  onSave: (account: string) => void;
  open: boolean;
}) {
  const [isEdited, setIsEdited] = useState(false);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent edits={isEdited ? "unsaved" : undefined} maxWidth="26rem">
        {/* Mounted only while open, so the field starts from the saved name each time. */}
        {open ? (
          <AccountForm
            initial={initial}
            name={name}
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

function AccountForm({
  initial,
  name,
  onCancel,
  onEdited,
  onSave,
}: {
  initial: string;
  name: string;
  onCancel: () => void;
  /** Says whether the field differs from the saved name, from the form opening on. */
  onEdited: (isEdited: boolean) => void;
  onSave: (account: string) => void;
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
        <DialogTitle>
          {initial ? "Rename account" : "Name this account"}
        </DialogTitle>
        <DialogDescription>
          A name like your email helps you tell your {name} accounts apart.
        </DialogDescription>
      </DialogHeader>
      <Input
        aria-label="Account name"
        autoFocus
        maxLength={120}
        onChange={(event) => {
          setValue(event.target.value);
        }}
        onFocus={(event) => {
          event.currentTarget.select();
        }}
        placeholder="name@example.com"
        value={value}
      />
      <DialogFooter>
        <Button onClick={onCancel} type="button" variant="ghost">
          Cancel
        </Button>
        <Button type="submit">Save</Button>
      </DialogFooter>
    </form>
  );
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
        <Button onClick={onCancel} type="button" variant="ghost">
          Cancel
        </Button>
        <Button disabled={value.trim() === ""} type="submit">
          Save
        </Button>
      </DialogFooter>
    </form>
  );
}
