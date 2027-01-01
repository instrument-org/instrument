import { type AppListItem as App } from "@instrument-org/workspace/client";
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
  needOf,
  notWorkingLine,
} from "@/client/components/window/app-standing";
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
import { removeApp } from "@/client/lib/remove-app";
import { toast } from "@/client/lib/toast";
import { rpcClient } from "@/client/rpc/client";
import { hostsInWords } from "@instrument-org/shared/key-address-copy";
import { ownWayId } from "@instrument-org/workspace/client";
import { KeyIcon } from "@phosphor-icons/react/Key";
import { PlugIcon } from "@phosphor-icons/react/Plug";
import { useMutation } from "@tanstack/react-query";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useEffect, useEffectEvent, useState } from "react";

type Offer = App["offers"][number];

/** A key asked for: the first, or one the service refused, tested as it is saved; or one in place of a key that works. */
type Giving = "first" | "replacement";

/**
 * An app's connections besides its website, a row each. In its account's
 * dialog these are its own setup too, unless it is worked on its site, and
 * the ones that can be added: its service's sign-in, then its keys. A page
 * that draws the app's own setup another way has only the further ones, whose
 * keys are given in place.
 */
export function AppConnections({
  app,
  dialog,
  name,
}: {
  app: App;
  /** For the account's dialog: how it adds and gives a key, and closes for what goes on outside it. */
  dialog?: { adding: AddingConnections; onLeave: () => void };
  name: string;
}) {
  const own = dialog === undefined || ownWayId(app) === undefined ? [] : [app];
  const connections = [...own, ...furtherConnections(app)];
  const offers = dialog === undefined ? [] : offersLeft(app);
  const direct = connections.filter((each) => !isKeyed(each));
  const isOnlySetUp = (each: App) =>
    ![app, ...app.ways].some((other) => other !== each && isSetUp(other));
  const row = (each: App) => (
    <ConnectionRow
      app={app}
      connection={each}
      isOnlyDirect={direct.length < 2}
      isOnlySetUp={isOnlySetUp(each)}
      key={each.slug}
      name={name}
      {...(dialog && {
        onGiveKey: (giving: Giving) => {
          dialog.adding.giveKey(each.slug, giving);
          dialog.onLeave();
        },
      })}
    />
  );
  return (
    <>
      {direct.map(row)}
      {dialog
        ? offers
            .filter(({ kind }) => kind === "sign-in")
            .map((offer) => (
              <OfferedSignIn
                adding={dialog.adding}
                app={app}
                key={offer.id}
                name={name}
                offer={offer}
                onLeave={dialog.onLeave}
              />
            ))
        : null}
      {connections.filter(isKeyed).map(row)}
      {dialog
        ? offers
            .filter(({ kind }) => kind === "key")
            .map((offer) => (
              <OfferedKey
                adding={{
                  ...dialog.adding,
                  addKey: (...added) => {
                    dialog.adding.addKey(...added);
                    dialog.onLeave();
                  },
                }}
                app={app}
                key={offer.id}
                offer={offer}
              />
            ))
        : null}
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
  onGiveKey,
  onKeyDone,
  startsGiving,
}: {
  app: App;
  connection: App;
  /** Whether no other row reads "Direct connection", so its host needn't tell it apart. */
  isOnlyDirect: boolean;
  /** Whether nothing else of the app is set up, so ending this ends the app, as its own menu does. */
  isOnlySetUp: boolean;
  name: string;
  /** Asks for its key somewhere else, for a row in a dialog, which the page its key is made on would open behind. */
  onGiveKey?: (giving: Giving) => void;
  /** Called once the field it started with (`startsGiving`) is done with. */
  onKeyDone?: () => void;
  startsGiving?: Giving;
}) {
  const [giving, setGiving] = useState(startsGiving);
  const isKeyDone = startsGiving !== undefined && giving === undefined;
  const keyDone = useEffectEvent(() => {
    onKeyDone?.();
  });
  useEffect(() => {
    if (isKeyDone) {
      keyDone();
    }
  }, [isKeyDone]);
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
    ) : (
      notWorkingLine(connection, name)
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
            (onGiveKey ?? setGiving)(need === "key" ? "first" : "replacement");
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

/** What an account's page or its Connections dialog asks for, and the key field open on the page. */
export interface AddingConnections {
  /** Adds an offered key's connection and opens its field under the account's row. */
  addKey: (app: App, offer: Offer) => void;
  /** Adds an offered direct connection, whose sign-in the account's row starts. */
  addSignIn: (app: App, offer: Offer, where: SignInDestinationOrLink) => void;
  /** Closes the key field. */
  endKey: () => void;
  /** Opens the field for a connection's key, by its slug. */
  giveKey: (slug: string, giving: Giving) => void;
  isAdding: boolean;
  /** The connection whose key's field is open, there yet or not. */
  keyEntry: { giving: Giving; slug: string } | undefined;
}

/** Adds what the page offers, for whichever account it is pressed on. */
export function useAddingConnections(name: string): AddingConnections {
  const [keyEntry, setKeyEntry] = useState<AddingConnections["keyEntry"]>();
  const setSignInsDue = useSetAtom(signInsDueAtom);
  const add = useMutation(
    rpcClient.workspace.apps.addConnection.mutationOptions(),
  );
  const start = (app: App, offer: Offer, onAdded?: (slug: string) => void) => {
    add.mutate(
      { id: offer.id, slug: app.slug },
      {
        onError: (error) => {
          toast.error(
            offer.kind === "key"
              ? "Couldn’t add the key"
              : "Couldn’t add the direct connection",
            { cause: error, line: name },
          );
        },
        onSuccess: ({ slug }) => {
          onAdded?.(slug);
        },
      },
    );
  };
  return {
    addKey: (app, offer) => {
      setKeyEntry({ giving: "first", slug: offeredSlug(app, offer) });
      if (addedOf(app, offer) === undefined) {
        start(app, offer);
      }
    },
    addSignIn: (app, offer, where) => {
      start(app, offer, (slug) => {
        setSignInsDue((current) => new Map(current).set(slug, where));
      });
    },
    endKey: () => {
      setKeyEntry(undefined);
    },
    giveKey: (slug, giving) => {
      setKeyEntry({ giving, slug });
    },
    isAdding: add.isPending,
    keyEntry,
  };
}

function offeredSlug(app: App, { id }: Offer): string {
  return `${app.slug}.${id}`;
}

/** The connection an offer already set up, its key not given or its sign-in not finished. */
function addedOf(app: App, offer: Offer): App | undefined {
  return app.ways.find(({ slug }) => slug === offeredSlug(app, offer));
}

/** What the page can still add to an app: the offers it has no finished connection for. */
export function offersLeft(app: App): Offer[] {
  const further = furtherConnections(app);
  return app.offers.filter(
    (offer) => !further.some(({ slug }) => slug === offeredSlug(app, offer)),
  );
}

/** The field for a key of an account's, under its row: one it has, or one being added. */
export function KeyEntry({
  adding,
  app,
  name,
}: {
  adding: AddingConnections;
  app: App;
  name: string;
}) {
  const { endKey, keyEntry } = adding;
  if (keyEntry === undefined) {
    return null;
  }
  const { giving, slug } = keyEntry;
  const connection = [app, ...furtherConnections(app)].find(
    (each) => each.slug === slug,
  );
  if (connection !== undefined) {
    return (
      <ConnectionRow
        app={app}
        connection={connection}
        isOnlyDirect
        isOnlySetUp
        key={slug}
        name={name}
        onKeyDone={endKey}
        startsGiving={giving}
      />
    );
  }
  const offer = app.offers.find((each) => offeredSlug(app, each) === slug);
  const added = offer && addedOf(app, offer);
  return offer === undefined ? null : (
    <WayRow
      end={<CancelButton onClick={endKey} />}
      icon={KeyIcon}
      line={offer.adds}
      title={keyTitle(offer)}
    >
      {added === undefined ? null : (
        <ConnectControls kind="key" name={name} slug={slug} />
      )}
    </WayRow>
  );
}

/** A key the app can be given beside the connection it has, and what it adds. */
function OfferedKey({
  adding,
  app,
  offer,
}: {
  adding: AddingConnections;
  app: App;
  offer: Offer;
}) {
  return (
    <WayRow
      end={
        <Button
          className="text-foreground"
          disabled={adding.isAdding}
          onClick={() => {
            adding.addKey(app, offer);
          }}
          size="sm"
          variant="outline"
        >
          Add key
        </Button>
      }
      icon={KeyIcon}
      line={offer.adds}
      title={keyTitle(offer)}
    />
  );
}

/**
 * How far adding an account's direct connection has got. `controls` start its
 * sign-in once it is due and stay while it waits; the account's row has them,
 * since the dialog it can be asked for in closes as it starts.
 */
export function useAddedSignIn(app: App, name: string) {
  const offer = offersLeft(app).find(({ kind }) => kind === "sign-in");
  const added = offer && addedOf(app, offer);
  const [signInsDue, setSignInsDue] = useAtom(signInsDueAtom);
  const due = signInsDue.get(added?.slug ?? "");
  const waitingIn = useAtomValue(signInsWaitingAtom).get(
    added?.slug ?? "",
  )?.where;
  // The connection's record as its sign-in started here. Until that says how
  // it went, the controls that started it stay, to open its page.
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const isStarting =
    startedAt !== null && startedAt === (added?.connection?.updatedAt ?? 0);
  const isWaiting =
    added !== undefined &&
    (waitingIn !== undefined || due !== undefined || isStarting);
  return {
    controls: isWaiting ? (
      <ConnectControls
        kind="sign-in"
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
    ) : undefined,
    isFailed: !isWaiting && added?.status === "failed",
    waitingIn,
  };
}

/**
 * The direct connection an account worked on its site can have as well, for a
 * service Instrument can sign in to directly. The account works either way.
 * One that failed or was refused can be tried again beside the fix, since a
 * service's rule, or an admin's word, can change.
 */
function OfferedSignIn({
  adding,
  app,
  name,
  offer,
  onLeave,
}: {
  adding: AddingConnections;
  app: App;
  name: string;
  offer: Offer;
  onLeave: () => void;
}) {
  const { browser } = useWindow();
  const added = addedOf(app, offer);
  const slug = offeredSlug(app, offer);
  const waitingIn = useAtomValue(signInsWaitingAtom).get(slug)?.where;
  const error = added?.connection?.error;
  const { fix } = useFixConnection({
    ask: (mention) =>
      `Adding a direct connection to ${mention} didn’t work${error ? ` (${error})` : ""}. It still works in a tab. Look for another way to add it.`,
    name,
    slug: app.slug,
    updatedAt: added?.connection?.updatedAt,
  });
  const isFailed = waitingIn === undefined && added?.status === "failed";
  const isRefused = isFailed && added.connection?.ended === "refused";
  const start = (where: SignInDestinationOrLink) => {
    adding.addSignIn(app, offer, where);
    onLeave();
  };
  return (
    <WayRow
      end={
        waitingIn !== undefined ? (
          <ConnectControls
            kind="sign-in"
            name={name}
            primary={false}
            slug={slug}
          />
        ) : (
          <>
            {isFailed ? (
              <FixWithInstrumentButton
                onClick={() => {
                  onLeave();
                  fix();
                }}
              />
            ) : null}
            <SignInButton
              busy={adding.isAdding}
              canSignInHere={Boolean(browser)}
              first={firstSignInDestination(app)}
              label={isFailed ? "Try again" : "Add"}
              // Nothing waits while this button is up.
              onCancel={() => undefined}
              onCopyLink={() => {
                start("link");
              }}
              onStart={start}
              waiting={false}
            />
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
          "Couldn’t add direct connection"
        ) : (
          `Works in ${name} without opening a tab`
        )
      }
      title="Direct connection"
    />
  );
}
