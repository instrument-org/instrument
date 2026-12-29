import { type AppListItem as App } from "@instrument-org/workspace/client";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { Button } from "@/client/components/ui/button";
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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { DropdownMenuItem } from "@/client/components/ui/dropdown-menu";
import { AppLead } from "@/client/components/toast-leads";
import { ReplaceKey, SavedLine } from "@/client/components/window/app-keys";
import {
  FailureDetails,
  RowMenu,
  WayRow,
} from "@/client/components/window/app-page-parts";
import {
  connectionTitle,
  furtherConnections,
  isKeyed,
  isSetUp,
  keyTitle,
  removalWords,
} from "@/client/components/window/app-connection-words";
import {
  firstConnectNeed,
  waitingLine,
} from "@/client/components/window/apps-home";
import {
  firstSignInDestination,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { ConnectControls } from "@/client/components/window/connect-controls";
import { useWindow } from "@/client/components/window/context";
import {
  FixWithInstrumentButton,
  useFixConnection,
} from "@/client/components/window/fix-connection";
import {
  SignInButton,
  SignInWaitingLine,
} from "@/client/components/window/sign-in-button";
import { useAppTest } from "@/client/components/window/use-app-test";
import { signInsDueAtom } from "@/client/components/window/use-connect-from-directory";
import {
  type SignInDestinationOrLink,
  signInsWaitingAtom,
} from "@/client/components/window/use-sign-in-landing";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { removeApp } from "@/client/lib/remove-app";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { hostsInWords } from "@instrument-org/shared/key-address-copy";
import { ownWayId } from "@instrument-org/workspace/client";
import { KeyIcon } from "@phosphor-icons/react/Key";
import { PlugIcon } from "@phosphor-icons/react/Plug";
import { useMutation } from "@tanstack/react-query";
import { useAtom, useAtomValue } from "jotai";
import { useState } from "react";

type Offer = App["offers"][number];

/**
 * An app's connections besides its website, a row each, and the ones its
 * page can add: its service's sign-in, then its keys. Its own setup is one
 * of them unless it is worked on its site, and is left out for a page that
 * draws it another way (`onlyFurther`).
 */
export function AppConnections({
  app,
  name,
  onlyFurther = false,
}: {
  app: App;
  name: string;
  onlyFurther?: boolean;
}) {
  const own = onlyFurther || ownWayId(app) === undefined ? [] : [app];
  const connections = [...own, ...furtherConnections(app)];
  const offers = onlyFurther
    ? []
    : app.offers.filter(
        ({ id }) =>
          !connections.some(({ slug }) => slug === `${app.slug}.${id}`),
      );
  const direct = connections.filter((each) => !isKeyed(each));
  const isOnlySetUp = (each: App) =>
    ![app, ...app.ways].some((other) => other !== each && isSetUp(other));
  const added = (offer: Offer) =>
    app.ways.find(({ slug }) => slug === `${app.slug}.${offer.id}`);
  const row = (each: App) => (
    <ConnectionRow
      app={app}
      connection={each}
      isOnlyDirect={direct.length < 2}
      isOnlySetUp={isOnlySetUp(each)}
      key={each.slug}
      name={name}
    />
  );
  return (
    <>
      {direct.map(row)}
      {offers
        .filter(({ kind }) => kind === "sign-in")
        .map((offer) => (
          <OfferedSignIn
            added={added(offer)}
            app={app}
            key={offer.id}
            name={name}
            offer={offer}
          />
        ))}
      {connections.filter(isKeyed).map(row)}
      {offers
        .filter(({ kind }) => kind === "key")
        .map((offer) => (
          <OfferedKey
            added={added(offer)}
            app={app}
            key={offer.id}
            name={name}
            offer={offer}
          />
        ))}
    </>
  );
}

/** One connection the app has: where it stands here, and what mends or ends it. */
function ConnectionRow({
  app,
  connection,
  isOnlyDirect,
  isOnlySetUp,
  name,
}: {
  app: App;
  connection: App;
  /** Whether no other row reads "Direct connection", so its host needn't tell it apart. */
  isOnlyDirect: boolean;
  /** Whether nothing else of the app is set up, so ending this ends the app, as its own menu does. */
  isOnlySetUp: boolean;
  name: string;
}) {
  // A key asked for: the first, or one the service refused, tested as it is
  // saved; or one in place of a key that works.
  const [giving, setGiving] = useState<"first" | "replacement">();
  const { slug } = connection;
  const waitingIn = useAtomValue(signInsWaitingAtom).get(slug)?.where;
  const test = useAppTest(name);
  const title = connectionTitle(connection);
  const isConnected = connection.status === "connected";
  const isFailed = connection.status === "failed";
  const isFurther = connection !== app;
  const [key] = connection.keys;
  const isKey = isKeyed(connection);
  const isRefused = connection.connection?.keyRefused === true;
  const keyName = keyTitle(connection, { isInSentence: true });
  const isNew = connection.neverConnected === true;
  const need = needOf(connection);
  if (giving === "first" && need !== "key") {
    setGiving(undefined);
  }
  // The key being replaced went, or stopped working, with its field open.
  if (giving === "replacement" && !isConnected) {
    setGiving(need === "key" ? "first" : undefined);
  }
  const sentTo = [connection.credentialOrigin, ...(connection.keyHosts ?? [])];
  const line =
    waitingIn !== undefined && !isConnected ? (
      <SignInWaitingLine where={waitingIn} />
    ) : isKey && isRefused ? (
      `${name} didn’t accept the ${keyName}`
    ) : isConnected ? (
      isKey && key !== undefined ? (
        <>
          {connection.keys.length > 1 ? (
            "Connected"
          ) : (
            <SavedLine appKey={key} />
          )}
          {/* The field for another says where it goes, and a server on this
          computer is sent its key nowhere. */}
          {giving === undefined && connection.type !== "mcp-local" ? (
            <p className="wrap-anywhere">Sent to {hostsInWords(sentTo)}</p>
          ) : null}
        </>
      ) : (
        [
          "Connected",
          isOnlyDirect || connection.type === "mcp-local"
            ? undefined
            : hostsInWords([connection.credentialOrigin]),
          connection.connection?.toolCount === undefined
            ? undefined
            : `${connection.connection.toolCount} tools`,
        ]
          .filter((part) => part !== undefined)
          .join(" · ")
      )
    ) : connection.elsewhere !== undefined ? (
      // "Connected on Mac Studio".
      `${connection.elsewhere.charAt(0).toUpperCase()}${connection.elsewhere.slice(1)}`
    ) : need === "sign-in" && !isNew && connection.status !== "failed" ? (
      "Signed out"
    ) : (
      waitingLine(connection)
    );
  const tryAgain = (
    <Button
      className="text-foreground"
      disabled={test.isPending}
      onClick={() => {
        test.mutate({ slug });
      }}
      size="sm"
      variant="outline"
    >
      {test.isPending ? "Trying…" : "Try again"}
    </Button>
  );
  const control =
    need === "sign-in" ? (
      <ConnectControls
        kind="sign-in"
        label={
          connection.elsewhere === undefined && !isNew
            ? "Sign in again"
            : "Sign in"
        }
        name={name}
        primary={false}
        slug={slug}
      />
    ) : need === "test" ? (
      tryAgain
    ) : isKey &&
      giving === undefined &&
      (need === "key" || connection.keys.length === 1) ? (
      <>
        {/* It may be the service that failed and not the key. */}
        {isFailed && !isRefused ? tryAgain : null}
        <Button
          className="text-foreground"
          onClick={() => {
            setGiving(need === "key" ? "first" : "replacement");
          }}
          size="sm"
          variant="outline"
        >
          {connection.keys.some(({ isSaved }) => !isSaved)
            ? "Add key"
            : "Replace"}
        </Button>
      </>
    ) : null;
  const cancel = () => {
    setGiving(undefined);
  };
  return (
    <WayRow
      end={
        <>
          {giving === "first" ? <CancelButton onClick={cancel} /> : control}
          {isFurther || (isSetUp(connection) && !isOnlySetUp) ? (
            <ConnectionMenu
              app={app}
              connection={connection}
              isFurther={isFurther}
              name={name}
              title={title}
            />
          ) : null}
        </>
      }
      icon={isKey ? KeyIcon : PlugIcon}
      isWarning={
        !isConnected &&
        !isNew &&
        waitingIn === undefined &&
        connection.elsewhere === undefined
      }
      line={line}
      title={title}
    >
      {need === "go-ahead" ? (
        <ConnectControls
          kind="run"
          name={name}
          primary={false}
          {...(connection.type === "mcp-local" &&
            !connection.bundled && { runs: connection.runs })}
          slug={slug}
        />
      ) : giving === "first" && need === "key" ? (
        <ConnectControls kind="key" name={name} slug={slug} />
      ) : giving === "replacement" && isConnected && key !== undefined ? (
        <ReplaceKey
          appKey={key}
          hosts={connection.credentialHosts ?? []}
          label={title}
          name={name}
          onDone={cancel}
          origin={connection.credentialOrigin}
          slug={slug}
        />
      ) : isFailed && !isRefused && connection.connection?.error ? (
        <FailureDetails error={connection.connection.error} />
      ) : null}
    </WayRow>
  );
}

/** What a connection that does not work here takes from the person to mend it. */
function needOf(
  connection: App,
): "go-ahead" | "key" | "sign-in" | "test" | undefined {
  const { status } = connection;
  if (status === "connected" || status === "needs-steps") {
    return undefined;
  }
  // A saved key is asked for again where it can't be sent to the address the
  // app is at, was refused, or never worked. A server on this computer that
  // never started is allowed again first.
  if (
    isKeyed(connection) &&
    (!connection.hasCredential ||
      status === "needs-key" ||
      connection.connection?.keyRefused === true ||
      (status === "failed" &&
        connection.type !== "mcp-local" &&
        connection.connection?.connectedAt === undefined))
  ) {
    return "key";
  }
  if (status === "needs-approval") {
    return "go-ahead";
  }
  if (status === "needs-sign-in") {
    return "sign-in";
  }
  // One that worked and then failed its test is tried again before anything
  // is given again.
  return connection.connection?.connectedAt !== undefined &&
    status !== "declined"
    ? "test"
    : firstConnectNeed(connection);
}

function CancelButton({ onClick }: { onClick: () => void }) {
  return (
    <Button
      className="text-foreground"
      onClick={onClick}
      size="sm"
      variant="outline"
    >
      Cancel
    </Button>
  );
}

/**
 * One connection's own menu, beside another's: Disconnect ends it alone, and
 * a further one can be taken off the app. The account's menu ends them all.
 */
function ConnectionMenu({
  app,
  connection,
  isFurther,
  name,
  title,
}: {
  app: App;
  connection: App;
  isFurther: boolean;
  name: string;
  title: string;
}) {
  const [isConfirmingRemove, setIsConfirmingRemove] = useState(false);
  const [isConfirmingDisconnect, setIsConfirmingDisconnect] = useState(false);
  // The app's own connection goes by its id here, since the app's slug alone
  // means every connection it has.
  const slug = isFurther
    ? connection.slug
    : `${app.slug}.${ownWayId(connection) ?? ""}`;
  const disconnect = useMutation(
    rpcClient.workspace.apps.disconnect.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t disconnect ${name}`, {
          cause: error,
          line: title,
        });
      },
    }),
  );
  const remove = useMutation({
    mutationFn: removeApp,
    onError: (error) => {
      toast.error(`Couldn’t remove ${name}`, { cause: error, line: title });
    },
  });
  const face = useAppsBySlug().get(app.slug)?.face;
  const picture = (
    <AppLead face={face} icon={app.icon} name={name} site={app.site} />
  );
  const isKey = isKeyed(connection);
  const keys = connection.hasCredential
    ? Math.max(connection.keys.length, 1)
    : 0;
  return (
    <>
      <span className="text-muted-foreground">
        <RowMenu label={`More for ${title}`}>
          {isSetUp(connection) ? (
            <DropdownMenuItem
              disabled={disconnect.isPending}
              onSelect={() => {
                if (keys > 0) {
                  setIsConfirmingDisconnect(true);
                } else {
                  disconnect.mutate({ slug });
                }
              }}
            >
              {keys > 0 ? "Disconnect…" : "Disconnect"}
            </DropdownMenuItem>
          ) : null}
          {isFurther ? (
            <DropdownMenuItem
              disabled={remove.isPending}
              onSelect={() => {
                setIsConfirmingRemove(true);
              }}
              variant="destructive"
            >
              Remove…
            </DropdownMenuItem>
          ) : null}
        </RowMenu>
      </span>
      <AlertDialog
        onOpenChange={setIsConfirmingDisconnect}
        open={isConfirmingDisconnect}
      >
        <AlertDialogContent>
          <AlertDialogHeader lead={picture}>
            <AlertDialogTitle>
              {`Disconnect the ${name} ${keyTitle(connection, { isInSentence: true })}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removalWords({ hasSignIn: false, keys })}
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
      <AlertDialog
        onOpenChange={setIsConfirmingRemove}
        open={isConfirmingRemove}
      >
        <AlertDialogContent>
          <AlertDialogHeader lead={picture}>
            <AlertDialogTitle>
              {isKey
                ? `Remove the ${name} ${keyTitle(connection, { isInSentence: true })}?`
                : `Remove the direct connection to ${name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {removalWords({
                hasSignIn:
                  !connection.hasCredential &&
                  connection.status === "connected",
                keys,
              })}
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
}

/** Adds a connection the page offers, which its key or sign-in is then given under. */
function useAddConnection({
  app,
  name,
  offer,
}: {
  app: App;
  name: string;
  offer: Offer;
}) {
  const add = useMutation(
    rpcClient.workspace.apps.addConnection.mutationOptions({
      onError: (error) => {
        toast.error(
          offer.kind === "key"
            ? "Couldn’t add the key"
            : "Couldn’t add the direct connection",
          { cause: error, line: name },
        );
      },
    }),
  );
  return {
    add: (onAdded?: (slug: string) => void) => {
      add.mutate(
        { id: offer.id, slug: app.slug },
        {
          onSuccess: (result) => {
            onAdded?.(result.slug);
          },
        },
      );
    },
    isAdding: add.isPending,
  };
}

/** A key the app can be given beside the connection it has: what it adds, and its field once asked for. */
function OfferedKey({
  added,
  app,
  name,
  offer,
}: {
  /** The connection a press on Add key set up, its key not given yet. */
  added: App | undefined;
  app: App;
  name: string;
  offer: Offer;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { add, isAdding } = useAddConnection({ app, name, offer });
  const isAsking = isOpen && added !== undefined;
  return (
    <WayRow
      end={
        isAsking ? (
          <CancelButton
            onClick={() => {
              setIsOpen(false);
            }}
          />
        ) : (
          <Button
            className="text-foreground"
            disabled={isAdding}
            onClick={() => {
              setIsOpen(true);
              if (added === undefined) {
                add();
              }
            }}
            size="sm"
            variant="outline"
          >
            Add key
          </Button>
        )
      }
      icon={KeyIcon}
      line={offer.adds}
      title={keyTitle(offer)}
    >
      {isAsking ? (
        <ConnectControls kind="key" name={name} slug={added.slug} />
      ) : null}
    </WayRow>
  );
}

/**
 * Add, for the direct connection of an account Instrument works by opening
 * its site in a tab, for a service it can sign in to directly. The account
 * works either way, so its row never asks for a sign-in: the button opens a
 * dialog that says what the direct connection does, and the sign-in is
 * there. One that failed or was refused can be tried again beside the fix,
 * since a service's rule, or an admin's word, can change.
 */
function OfferedSignIn({
  added,
  app,
  name,
  offer,
}: {
  /** The connection a press on Add set up, its sign-in not finished. */
  added: App | undefined;
  app: App;
  name: string;
  offer: Offer;
}) {
  const { browser } = useWindow();
  const [isOpen, setIsOpen] = useState(false);
  useModalBack(() => {
    setIsOpen(false);
  }, isOpen);
  const { add, isAdding } = useAddConnection({ app, name, offer });
  const [signInsDue, setSignInsDue] = useAtom(signInsDueAtom);
  const due = added === undefined ? undefined : signInsDue.get(added.slug);
  const waitingIn = useAtomValue(signInsWaitingAtom).get(
    added?.slug ?? "",
  )?.where;
  const error = added?.connection?.error;
  const { fix } = useFixConnection({
    ask: (mention) =>
      `Adding a direct connection to ${mention} didn’t work${error ? ` (${error})` : ""}. It still works in a tab. Look for another way to add it.`,
    name,
    slug: app.slug,
    updatedAt: added?.connection?.updatedAt,
  });
  // The connection's record as its sign-in started here. Until that says how
  // it went, the controls that started it stay, to open its page.
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const isStarting =
    startedAt !== null && startedAt === (added?.connection?.updatedAt ?? 0);
  const isWaiting = waitingIn !== undefined || due !== undefined || isStarting;
  const isFailed = !isWaiting && added?.status === "failed";
  const isRefused = isFailed && added.connection?.ended === "refused";
  const start = (where: SignInDestinationOrLink) => {
    add((slug) => {
      setSignInsDue((current) => new Map(current).set(slug, where));
      setIsOpen(false);
    });
  };
  return (
    <>
      <WayRow
        end={
          isWaiting && added !== undefined ? (
            <ConnectControls
              kind="sign-in"
              label="Add"
              name={name}
              onStarted={() => {
                setStartedAt(added.connection?.updatedAt ?? 0);
                setSignInsDue((current) => {
                  const next = new Map(current);
                  next.delete(added.slug);
                  return next;
                });
              }}
              primary={false}
              slug={added.slug}
              startsIn={due}
            />
          ) : (
            <>
              {isFailed ? <FixWithInstrumentButton onClick={fix} /> : null}
              <Button
                className="text-foreground"
                onClick={() => {
                  setIsOpen(true);
                }}
                size="sm"
                variant="outline"
              >
                {isFailed ? "Try again" : "Add"}
              </Button>
            </>
          )
        }
        icon={PlugIcon}
        line={
          waitingIn !== undefined ? (
            <SignInWaitingLine where={waitingIn} />
          ) : isRefused ? (
            `${name} didn’t allow it`
          ) : isFailed ? (
            "Adding it didn’t finish"
          ) : (
            `Works in ${name} without opening a tab`
          )
        }
        title="Direct connection"
      />
      <Dialog onOpenChange={setIsOpen} open={isOpen}>
        <DialogContent maxWidth="28rem" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>Add a direct connection</DialogTitle>
            <DialogDescription>
              Instrument will work in {name} without opening it in a tab. You’ll
              sign in to {name} once more.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              className="text-foreground"
              onClick={() => {
                setIsOpen(false);
              }}
              size="sm"
              variant="outline"
            >
              Not now
              <ShortcutKeys accelerator="Escape" aria-hidden />
            </Button>
            <SignInButton
              busy={isAdding}
              canSignInHere={Boolean(browser)}
              first={firstSignInDestination(app)}
              isDefault
              onCancel={() => {
                setIsOpen(false);
              }}
              onCopyLink={() => {
                start("link");
              }}
              onStart={start}
              variant="brand"
              waiting={false}
            />
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
