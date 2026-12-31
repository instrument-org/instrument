import { type AppListItem as App } from "@instrument-org/workspace/client";
import { Button } from "@/client/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import {
  hasSeveral,
  hasSiteBeside,
} from "@/client/components/window/app-connection-words";
import {
  type AddingConnections,
  AppConnections,
} from "@/client/components/window/app-connections";
import {
  WAY_ROWS_IN_DIALOG,
  WayRow,
} from "@/client/components/window/app-page-parts";
import { isSignedOut } from "@/client/components/window/app-standing";
import { waitingLine } from "@/client/components/window/apps-home";
import { ConnectControls } from "@/client/components/window/connect-controls";
import { SignInWaitingLine } from "@/client/components/window/sign-in-button";
import {
  type SignInDestinationOrLink,
  signInsWaitingAtom,
} from "@/client/components/window/use-sign-in-landing";
import { useRelativeTime } from "@/client/hooks/use-relative-time";
import { useModalBack } from "@/client/hooks/use-modal-back";
import { cn, osConventions } from "@/client/lib/utils";
import { toast } from "@/client/lib/toast";
import {
  type CloudFolder,
  useCloudFolderLevel,
} from "@/client/components/window/use-cloud-folders";
import { rpcClient } from "@/client/rpc/client";
import { GlobeIcon } from "@phosphor-icons/react/Globe";
import { FolderIcon } from "@phosphor-icons/react/Folder";
import { PlugIcon } from "@phosphor-icons/react/Plug";
import { TerminalWindowIcon } from "@phosphor-icons/react/TerminalWindow";
import { useMutation } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { type ReactNode } from "react";

/**
 * The site a server app's Website row offers to sign in on: its home, unless
 * the site is known to be signed in on this computer. A web app's site is its
 * connection, which its row signs in to through its own controls.
 */
export function siteSignInHome(app: App): string | undefined {
  if (app.type === "web" || app.connection?.site?.state === "signed-in") {
    return undefined;
  }
  return app.home;
}

/**
 * Whether an account that connects directly has a site beside it with no
 * sign-in recorded on this computer.
 */
export function hasSiteToSignInTo(app: App): boolean {
  return hasSiteBeside(app) && siteSignInHome(app) !== undefined;
}

/**
 * An account's connections, each with what is believed of it on this
 * computer: its direct connection and its site, and where it has several or
 * one to add, a row for each (`AppConnections`). It closes for whatever a
 * press in it goes on with outside: a sign-in page, or a key's field, which
 * opens under the account's row.
 */
export function ConnectionsDialog({
  adding,
  app,
  lead,
  name,
  onOpenChange,
  open,
  title,
}: {
  adding: AddingConnections;
  app: App;
  /** The account's mark. */
  lead: ReactNode;
  name: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** What the account goes by. */
  title: string;
}) {
  const close = () => {
    onOpenChange(false);
  };
  useModalBack(close, open);
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent
        aria-describedby={undefined}
        closesForLink
        maxWidth="30rem"
      >
        <DialogHeader className="flex-row items-center gap-3 pr-8">
          {lead}
          <DialogTitle className="min-w-0 truncate">
            {title} connections
          </DialogTitle>
        </DialogHeader>
        <DialogBody>
          <div
            className={cn("divide-y divide-border *:py-1", WAY_ROWS_IN_DIALOG)}
          >
            <AccountConnections
              app={app}
              dialog={{ adding, onLeave: close }}
              name={name}
            />
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function AccountConnections({
  app,
  dialog,
  name,
}: {
  app: App;
  dialog: { adding: AddingConnections; onLeave: () => void };
  name: string;
}) {
  const waitingIn = useAtomValue(signInsWaitingAtom).get(app.slug)?.where;
  return (
    <>
      {hasSeveral(app) ? (
        <AppConnections app={app} dialog={dialog} name={name} />
      ) : (
        <DirectConnection
          app={app}
          needsSignInAgain={isSignedOut(app)}
          name={name}
          waitingIn={waitingIn}
        />
      )}
      {app.type === "web" || hasSiteBeside(app) ? (
        <Website
          app={app}
          needsSignInAgain={isSignedOut(app)}
          name={name}
          waitingIn={waitingIn}
        />
      ) : null}
    </>
  );
}

/** A service's command line on this computer, which chats use with the sign-in it has. */
export function CommandLineRow({
  app: { command, connection, slug },
}: {
  app: Extract<App, { type: "cli" }>;
}) {
  const disconnect = useMutation(
    rpcClient.workspace.apps.disconnect.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t disconnect ${command}`, { cause: error });
      },
    }),
  );
  return (
    <div className="py-2">
      <WayRow
        end={
          <Button
            className="text-foreground"
            disabled={disconnect.isPending}
            onClick={() => {
              disconnect.mutate({ slug });
            }}
            size="sm"
            variant="outline"
          >
            Disconnect
          </Button>
        }
        icon={TerminalWindowIcon}
        line={`${command} · ${
          connection?.account === undefined
            ? "Connected"
            : `Signed in as ${connection.account}`
        } on ${osConventions().thisComputer}`}
        title="Command line"
      />
    </div>
  );
}

/** The site of a service whose folder here is what chats use, to sign in to as well. */
export function WebsiteRow({ name, slug }: { name: string; slug: string }) {
  const waitingIn = useAtomValue(signInsWaitingAtom).get(slug)?.where;
  return (
    <div className="py-2">
      <WayRow
        end={
          <ConnectControls kind="web" name={name} primary={false} slug={slug} />
        }
        icon={GlobeIcon}
        line={
          waitingIn === undefined ? (
            "Sign in so chats can use the site"
          ) : (
            <SignInWaitingLine where={waitingIn} />
          )
        }
        title="Website"
      />
    </div>
  );
}

/** A folder the service keeps in step on this computer, and whether every chat may use it. */
export function CloudFolderRow({ folder }: { folder: CloudFolder }) {
  const { isPending, setLevel } = useCloudFolderLevel();
  const { thisComputer } = osConventions();
  const isAllowed = folder.level === "allow";
  return (
    <div className="py-2">
      <WayRow
        end={
          <Button
            className="text-foreground"
            disabled={isPending}
            onClick={() => {
              setLevel([folder], isAllowed ? "ask" : "allow");
            }}
            size="sm"
            variant="outline"
          >
            {isAllowed ? "Turn off" : "Allow"}
          </Button>
        }
        icon={FolderIcon}
        line={
          {
            allow: `Allowed on ${thisComputer}`,
            ask: `Asks first on ${thisComputer}`,
            never: `Not allowed on ${thisComputer}`,
          }[folder.level]
        }
        title={`${folder.name} folder`}
      />
    </div>
  );
}

function DirectConnection({
  app,
  needsSignInAgain,
  name,
  waitingIn,
}: {
  app: App;
  needsSignInAgain: boolean;
  name: string;
  waitingIn: SignInDestinationOrLink | undefined;
}) {
  const isConnected = app.status === "connected";
  const tools = app.connection?.toolCount;
  return (
    <WayRow
      end={
        needsSignInAgain ? (
          <ConnectControls
            kind="sign-in"
            label="Sign in again"
            name={name}
            primary={false}
            slug={app.slug}
          />
        ) : undefined
      }
      isWarning={!isConnected && waitingIn === undefined}
      line={
        waitingIn !== undefined && !isConnected ? (
          <SignInWaitingLine where={waitingIn} />
        ) : isConnected ? (
          `Connected${tools === undefined ? "" : ` · ${tools} tools`}`
        ) : needsSignInAgain ? (
          "Signed out"
        ) : (
          waitingLine(app)
        )
      }
      icon={PlugIcon}
      title="Direct connection"
    />
  );
}

function Website({
  app,
  needsSignInAgain,
  name,
  waitingIn,
}: {
  app: App;
  needsSignInAgain: boolean;
  name: string;
  waitingIn: SignInDestinationOrLink | undefined;
}) {
  const { thisComputer } = osConventions();
  const site = app.connection?.site;
  const when = useRelativeTime(new Date(site?.at ?? 0));
  const signedIn = `Signed in on ${thisComputer}${
    site?.state === "signed-in"
      ? ` · ${site.by === "chat" ? `checked ${when}` : when}`
      : ""
  }`;
  const signedOut =
    site?.state === "signed-out"
      ? `Signed out on ${thisComputer} · checked ${when}`
      : "Signed out";
  if (app.type === "web") {
    const isConnected = app.status === "connected";
    return (
      <WayRow
        end={
          isConnected ? undefined : (
            <ConnectControls
              kind="web"
              {...(needsSignInAgain && { label: "Sign in again" })}
              name={name}
              primary={false}
              slug={app.slug}
            />
          )
        }
        isWarning={
          !isConnected && app.status !== "untested" && waitingIn === undefined
        }
        line={
          waitingIn !== undefined && !isConnected ? (
            <SignInWaitingLine where={waitingIn} />
          ) : isConnected ? (
            signedIn
          ) : needsSignInAgain ? (
            signedOut
          ) : (
            `Not checked on ${thisComputer} yet`
          )
        }
        icon={GlobeIcon}
        title="Website"
      />
    );
  }
  return (
    <WayRow
      end={
        siteSignInHome(app) === undefined ? undefined : (
          <ConnectControls
            kind="web"
            name={name}
            primary={false}
            slug={app.slug}
          />
        )
      }
      icon={GlobeIcon}
      line={
        site === undefined
          ? "Sign in so chats can use the site"
          : site.state === "signed-in"
            ? signedIn
            : signedOut
      }
      title="Website"
    />
  );
}
