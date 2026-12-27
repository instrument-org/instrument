import { type AppListItem as App } from "@instrument-org/workspace/client";
import { Button } from "@/client/components/ui/button";
import { hasSeveral } from "@/client/components/window/app-connection-words";
import { AppConnections } from "@/client/components/window/app-connections";
import { WayRow } from "@/client/components/window/app-page-parts";
import { waitingLine } from "@/client/components/window/apps-home";
import { ConnectControls } from "@/client/components/window/connect-controls";
import { SignInWaitingLine } from "@/client/components/window/sign-in-button";
import {
  type SignInDestinationOrLink,
  signInsWaitingAtom,
} from "@/client/components/window/use-sign-in-landing";
import { formatRelativeTime } from "@/client/lib/relative-time";
import { osConventions } from "@/client/lib/utils";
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

/**
 * Whether an account has more than one way in to show: several connections,
 * or one to add, or its service's own sign-in and its site, worked in a tab.
 * One of the Mac's own apps, or a service with no site, has only the one.
 */
export function hasWaysIn(app: App): boolean {
  return hasSeveral(app) || hasSiteBeside(app);
}

/** Whether an app that connects directly has a site chats can work on too. */
function hasSiteBeside(app: App): boolean {
  return (
    app.type !== "web" && app.type !== "mcp-local" && app.home !== undefined
  );
}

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
 * An account's ways in, each under it with what is believed of it on this
 * computer: its direct connection and its site, and where it has several
 * connections or one to add, a row for each (`AppConnections`).
 */
export function AppWaysIn({
  app,
  isSignedOut,
  name,
  waitingIn,
}: {
  app: App;
  isSignedOut: boolean;
  name: string;
  waitingIn: SignInDestinationOrLink | undefined;
}) {
  return (
    <div className="pb-2">
      {hasSeveral(app) ? (
        <AppConnections app={app} name={name} />
      ) : (
        <DirectConnection
          app={app}
          isSignedOut={isSignedOut}
          name={name}
          waitingIn={waitingIn}
        />
      )}
      {app.type === "web" || hasSiteBeside(app) ? (
        <Website
          app={app}
          isSignedOut={isSignedOut}
          name={name}
          waitingIn={waitingIn}
        />
      ) : null}
    </div>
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
  isSignedOut,
  name,
  waitingIn,
}: {
  app: App;
  isSignedOut: boolean;
  name: string;
  waitingIn: SignInDestinationOrLink | undefined;
}) {
  const isConnected = app.status === "connected";
  const tools = app.connection?.toolCount;
  return (
    <WayRow
      end={
        isSignedOut ? (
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
        ) : isSignedOut ? (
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
  isSignedOut,
  name,
  waitingIn,
}: {
  app: App;
  isSignedOut: boolean;
  name: string;
  waitingIn: SignInDestinationOrLink | undefined;
}) {
  const { thisComputer } = osConventions();
  const site = app.connection?.site;
  const when = site ? formatRelativeTime(new Date(site.at), Date.now()) : "";
  const signedIn = `Signed in on ${thisComputer}${
    site?.state === "signed-in"
      ? ` · ${site.by === "chat" ? `checked ${when}` : when}`
      : ""
  }`;
  const signedOut =
    site?.state === "signed-out"
      ? `Signed out when a chat opened it ${when}`
      : "Signed out";
  if (app.type === "web") {
    const isConnected = app.status === "connected";
    return (
      <WayRow
        end={
          isConnected ? undefined : (
            <ConnectControls
              kind="web"
              {...(isSignedOut && { label: "Sign in again" })}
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
          ) : isSignedOut ? (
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
