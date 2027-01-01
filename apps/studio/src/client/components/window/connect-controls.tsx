import { Button } from "@/client/components/ui/button";
import { ButtonGroup } from "@/client/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import { macosNameOf } from "@/client/lib/privacy-pane";
import { cn, osConventions } from "@/client/lib/utils";
import {
  findApp,
  firstSignInDestination,
} from "@/client/components/window/apps-by-slug";
import { withArticle } from "@/client/components/window/app-connection-words";
import { KeyForm } from "@/client/components/window/key-form";
import { WindowContext } from "@/client/components/window/context";
import { useGroupTab } from "@/client/components/window/group-tab";
import {
  type SignInDestination,
  type SignInDestinationOrLink,
  signInsWaitingAtom,
} from "@/client/components/window/use-sign-in-landing";
import { FixWithInstrumentButton } from "@/client/components/window/fix-connection";
import {
  copySignInLink,
  SignInButton,
} from "@/client/components/window/sign-in-button";
import { useSiteSignIn } from "@/client/components/window/site-sign-in";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { useRelativeTime } from "@/client/hooks/use-relative-time";
import { rpcClient } from "@/client/rpc/client";
import { unlistedAddressLine } from "@instrument-org/shared/key-address-copy";
import {
  type ChatId,
  FAILED_SIGN_IN_LABELS,
  FAILED_SIGN_IN_OFFERS,
  type FailedSignIn,
  SITE_SIGN_IN_WORDS,
} from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { useAtom, useSetAtom } from "jotai";
import {
  signInsDueAtom,
  toastOtherFolder,
} from "@/client/components/window/use-connect-from-directory";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { toast } from "@/client/lib/toast";

/**
 * How long after the site is opened or shown the row's Done takes no press:
 * it can come up under the pointer, where a double-click would press it.
 */
const DONE_WAITS_MS = 1000;

/**
 * A web app's row buttons. In a narrow chat they go under the name at the
 * row's width, the last first, so the button that shows the site stays
 * where the one that opened it was pressed.
 */
const SITE_ROW_BUTTONS =
  "flex shrink-0 items-center gap-1.5 @max-md/transcript:w-full @max-md/transcript:flex-col-reverse @max-md/transcript:items-stretch";

/** The same in a chat's box, where the last button keeps its place at the right edge and the other goes under it. */
const SITE_BOX_BUTTONS =
  "flex shrink-0 items-center gap-1.5 @max-md/transcript:flex-col-reverse @max-md/transcript:items-end";

/**
 * What Connect does on a Mac app whose folder macOS still keeps closed: it
 * opens the Mac's own panel at the folder.
 */
export const CHOOSE_FOLDER_COPY =
  // oxlint-disable-next-line studio/no-os-words -- only a Mac app asks for a folder
  "Your Mac will ask you to confirm the folder.";

/**
 * What allowing an app's server on this computer does, as the card asking
 * for the go-ahead says it: `runs` names the server, and one inside the
 * app itself or inside Instrument (`inApp`) has nothing to install.
 */
export function localServerLine({
  inApp,
  runs,
}: {
  inApp: boolean;
  runs: string;
}): string {
  return `Instrument will ${inApp ? "run" : "install and run"} ${runs} on ${osConventions().thisComputer}.`;
}

/** What Connect does on one of the Mac's own apps, which macOS guards. */
function macAppAccessLine(name: string): string {
  // copy: jeremy
  return `You’ll be asked to allow access to ${name} when you connect.`;
}

/**
 * What Connect does on a bundled app: a PC's settings, or one macOS asks
 * about. Undefined for one with nothing to say first.
 */
export function bundledAppLine(
  name: string,
  asksMacos: boolean,
): string | undefined {
  return name === "Windows Settings"
    ? `Change settings on ${osConventions().thisComputer} from your chats.`
    : asksMacos
      ? macAppAccessLine(macosNameOf(name))
      : undefined;
}

/**
 * What the go-ahead says after {@link localServerLine} for a server the app
 * directory does not name: that it isn't there, and when a package was first
 * published once its registry has said, or whose signature a download has to
 * have. Undefined for one the directory names.
 */
export function useUnlistedPackageLine(
  slug: string,
  asksToRun: boolean,
): string | undefined {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const app = findApp(apps.data, slug);
  const isUnlisted = asksToRun && app?.type === "mcp-local" && !app.inDirectory;
  const { data: published } = useQuery(
    rpcClient.workspace.apps.packagePublished.queryOptions({
      input: isUnlisted ? { slug } : skipToken,
    }),
  );
  const { data: signer } = useQuery(
    rpcClient.workspace.apps.serverSigner.queryOptions({
      input: isUnlisted ? { slug } : skipToken,
    }),
  );
  const when = useRelativeTime(new Date(published ?? 0));
  if (!isUnlisted) {
    return undefined;
  }
  if (signer) {
    return `Not in the app directory. It runs only if it’s signed by the developer of ${signer.app}${signer.developer === undefined ? "" : ` (${signer.developer})`}.`;
  }
  return typeof published === "number"
    ? `Not in the app directory. First published ${when}.`
    : "Not in the app directory.";
}

/**
 * The one thing only the user can give an app, wherever it is asked for: a
 * sign-in, or a key. The card in the conversation, the directory row, and the
 * app's page all draw these same controls, so an app the agent set up gets
 * finished by a click on whichever of them is in front of the user, with no
 * second trip through the agent. Plain buttons, not the mark: nothing here
 * sends the agent a word.
 *
 * A sign-in is one button, whose menu has the user's own browser and the
 * window's, the likelier to be signed in already leading
 * (`firstSignInDestination`). Either one connects the app, since the answer comes back to the same callback. A key
 * goes straight to the encrypted store and is tested on arrival. A web app
 * signs in on its own site in the window's browser, and the user's word that
 * they did is what connects it: Done on the bar over the site
 * (`SiteSignInBar`), or here. With the site out of sight, the button that
 * shows it again stands where the one that opened it stood.
 */
export function ConnectControls({
  alongside,
  askedIn,
  failure,
  fix,
  kind,
  label,
  name,
  onOtherWays,
  page,
  primary = true,
  onStarted,
  runs,
  size = "sm",
  slug,
  startsIn,
}: {
  /** One more control at the end of a key's or a server's row. */
  alongside?: ReactNode;
  /** For a card in a chat, the chat, which hears what the user does here even after the card stopped waiting. */
  askedIn?: ChatId;
  /** How the app's last sign-in ended. A refusal leaves only `fix`, since the same sign-in meets the same refusal. */
  failure?: FailedSignIn | undefined;
  /** Asks Instrument for another way, offered beside another try once a sign-in failed. */
  fix?: () => void;
  kind: "key" | "run" | "sign-in" | "web";
  /** The button's words, where they differ from what it does by default. */
  label?: string;
  name: string;
  /** Shows the other ways to connect, from a sign-in's or a server's menu. */
  onOtherWays?: (() => void) | undefined;
  /** For a site signed in to in place of giving a key, its address (`SignInOnSite`). */
  page?: string;
  /** Whether a sign-in's or a server's button, or a `compact` key form's Save, is lit as the one to press next. */
  primary?: boolean;
  /** Called once `startsIn` has been acted on. */
  onStarted?: () => void;
  /** Where to start the sign-in as soon as the app is here to be signed in to, for a press that set the app up first. */
  startsIn?: SignInDestinationOrLink | undefined;
  /** For a local app, what would run on this machine, in words. */
  runs?: string;
  /** `compact` in a chat's box (`ChatBoxActions`), whose lit button is filled and the rest outlined. */
  size?: "compact" | "sm";
  slug: string;
}) {
  const isCompact = size === "compact";
  const unlit = isCompact
    ? ({ variant: "secondary" } as const)
    : ({ className: "text-foreground", variant: "outline" } as const);
  const appWindow = useContext(WindowContext);
  const groupTabId = useGroupTab()?.id;
  const inChat = askedIn === undefined ? {} : { chatId: askedIn };
  const openExternalLink = useOpenExternalLink();
  const site = useSiteSignIn({ askedIn, name, page, slug });
  // When the site was last opened or shown from here, on the events' clock.
  const siteOpenedAt = useRef(-Infinity);
  // Whether a sign-in started here is still waiting, kept by the window
  // so it outlives these controls (see `useSignInLanding`).
  const [signInsWaiting, setSignInsWaiting] = useAtom(signInsWaitingAtom);
  const setSignInsDue = useSetAtom(signInsDueAtom);
  const waitingIn = signInsWaiting.get(slug)?.where;
  const setWaiting = (
    started:
      | { from: number | undefined; where: SignInDestinationOrLink }
      | false,
  ) => {
    setSignInsWaiting((current) => {
      const next = new Map(current);
      if (started) {
        next.set(slug, { ...started, inChat: appWindow?.chatId !== undefined });
      } else {
        next.delete(slug);
      }
      return next;
    });
  };
  const fixRef = useRef<HTMLButtonElement>(null);
  const [fixInMenu, setFixInMenu] = useState(false);
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const listed = findApp(apps.data, slug);
  const unlistedLine = useUnlistedPackageLine(slug, kind === "run");
  // Where a key or sign-in given here goes. It is shown, and sent back with
  // the key or the sign-in, so main refuses if the app was pointed elsewhere
  // after the user read it.
  const origin = listed?.credentialOrigin;
  const openAuthorization = (url: string, where: SignInDestination) => {
    if (where === "app" && appWindow?.browser) {
      appWindow.openPage(url);
    } else {
      openExternalLink(url);
    }
  };

  const startOAuth = useMutation(
    rpcClient.workspace.apps.startOAuth.mutationOptions({
      onError: (error) => {
        toast.error("Couldn’t start signing in", { cause: error, line: name });
      },
    }),
  );
  const signIn = (where: SignInDestinationOrLink) => {
    if (origin === undefined) {
      return;
    }
    // A copied link is opened in a browser the person picks.
    const opensIn = where === "app" && appWindow?.browser ? "app" : "external";
    startOAuth.mutate(
      {
        ...inChat,
        opensIn,
        origin,
        slug,
      },
      {
        onSuccess: (result) => {
          if (result.status === "started") {
            if (where === "link") {
              setWaiting({ from: listed?.connection?.updatedAt, where });
              copySignInLink(result.url);
            } else {
              setWaiting({
                from: listed?.connection?.updatedAt,
                where: opensIn,
              });
              openAuthorization(result.url, where);
            }
          } else if (result.status === "set-up-again") {
            // The app now signs in on its site; its page starts that sign-in.
            setSignInsDue((current) => new Map(current).set(slug, where));
          }
        },
      },
    );
  };
  const cancelOAuth = useMutation(
    rpcClient.workspace.apps.cancelOAuth.mutationOptions(),
  );
  const allow = useMutation(
    rpcClient.workspace.apps.allow.mutationOptions({
      onError: (error) => {
        toast.error(`Couldn’t start ${name}`, { cause: error });
      },
      onSuccess: (report) => {
        if (report.otherFolder) {
          toastOtherFolder(name);
        }
        const failed = report.checks.find((check) => check.status === "fail");
        // A missing key is asked for next, in the same place.
        if (failed && failed.name !== "credential") {
          toast.error(`Couldn’t connect ${name}`, {
            cause: failed.detail.split("\n")[0],
          });
        }
      },
    }),
  );
  const busy =
    origin === undefined ||
    allow.isPending ||
    startOAuth.isPending ||
    cancelOAuth.isPending ||
    site.isDonePending;

  const canStart = kind === "web" ? site.canOpen : origin !== undefined;
  const startDue =
    startsIn !== undefined &&
    canStart &&
    (kind === "web" || kind === "sign-in");
  const startNow = useEffectEvent(() => {
    if (startsIn === undefined) {
      return;
    }
    if (kind === "web") {
      site.open();
    } else {
      signIn(startsIn);
    }
    onStarted?.();
  });
  useEffect(() => {
    if (startDue) {
      startNow();
    }
  }, [startDue]);

  // A server that runs here is the one thing the user is agreeing to rather
  // than supplying, so the words say what will run before the button does it.
  if (kind === "run") {
    return (
      <div className="flex flex-col gap-2">
        {runs ? (
          <p className="text-xs text-muted-foreground">
            {localServerLine({
              inApp: listed?.type === "mcp-local" && listed.inApp,
              runs,
            })}
            {unlistedLine === undefined ? null : ` ${unlistedLine}`}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <ButtonGroup className={cn(isCompact && "rounded-[7px]")}>
            <Button
              disabled={busy}
              onClick={() => {
                allow.mutate({
                  ...inChat,
                  ...(listed?.type === "mcp-local" &&
                    !listed.bundled && { allowedToRun: listed.runs }),
                  slug,
                });
              }}
              size={size}
              {...(!primary
                ? unlit
                : isCompact && ({ variant: "brand" } as const))}
            >
              {allow.isPending
                ? "Setting it up…"
                : (label ?? "Allow and connect")}
            </Button>
            {onOtherWays ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    aria-label="Other ways to connect"
                    className={cn(
                      "w-auto rounded-l-none px-2 has-[>svg]:px-2",
                      !primary && unlit.className,
                    )}
                    disabled={busy}
                    size={size}
                    variant={
                      !primary ? unlit.variant : isCompact ? "brand" : "default"
                    }
                  >
                    <CaretDownIcon className="size-3" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={onOtherWays}>
                    Other Ways to Connect
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </ButtonGroup>
          {alongside}
        </div>
      </div>
    );
  }

  // A site's own sign-in, in the window's browser where the work happens:
  // nothing here can see the session, so once the site is open the user says
  // when they are done there.
  if (kind === "web") {
    return (
      <div className={isCompact ? SITE_BOX_BUTTONS : SITE_ROW_BUTTONS}>
        {site.isWaiting ? (
          <Button
            disabled={busy}
            onClick={(event) => {
              if (event.timeStamp - siteOpenedAt.current >= DONE_WAITS_MS) {
                site.done();
              }
            }}
            size={size}
            {...unlit}
          >
            Done
          </Button>
        ) : null}
        {site.isWaiting && site.isOnScreen ? null : (
          <Button
            className={cn(
              isCompact ? "min-w-21" : "min-w-24",
              (site.isWaiting || !primary) && unlit.className,
            )}
            disabled={!site.canOpen}
            onClick={(event) => {
              siteOpenedAt.current = event.timeStamp;
              site.open();
            }}
            size={size}
            variant={!site.isWaiting && primary ? "brand" : unlit.variant}
          >
            {site.isWaiting
              ? "Show page"
              : (label ?? SITE_SIGN_IN_WORDS.signIn)}
          </Button>
        )}
      </div>
    );
  }

  const cancelSignIn = () => {
    setWaiting(false);
    cancelOAuth.mutate({ slug });
  };
  if (kind === "sign-in") {
    const offers =
      failure === undefined ? undefined : FAILED_SIGN_IN_OFFERS[failure];
    if (offers && !offers.includes("retry")) {
      return fix ? <FixWithInstrumentButton onClick={fix} size={size} /> : null;
    }
    const offersFix = offers?.includes("fix") && waitingIn === undefined;
    return (
      <div className="flex shrink-0 items-center gap-1.5">
        {fix && offersFix ? (
          <FixWithInstrumentButton
            className="@max-md/transcript:hidden"
            onClick={fix}
            ref={fixRef}
            size={size}
          />
        ) : null}
        <SignInButton
          busy={busy}
          canSignInHere={Boolean(appWindow?.browser)}
          first={firstSignInDestination(listed)}
          {...(offersFix && fixInMenu ? { fix } : {})}
          label={
            failure === undefined
              ? (label ?? SITE_SIGN_IN_WORDS.signIn)
              : FAILED_SIGN_IN_LABELS.retry
          }
          onCancel={cancelSignIn}
          onCopyLink={() => {
            signIn("link");
          }}
          onMenuOpen={() => {
            // Hidden where the row has no room for it.
            setFixInMenu(
              fixRef.current !== null &&
                fixRef.current.getClientRects().length === 0,
            );
          }}
          onOtherWays={onOtherWays}
          onStart={signIn}
          size={size}
          variant={primary ? "brand" : unlit.variant}
          waiting={waitingIn !== undefined}
        />
      </div>
    );
  }

  // Where the directory says the key is made, so the card says where to go
  // rather than asking for something the user has never seen.
  const keyHelp =
    listed?.type === "web" || listed?.type === "cli"
      ? undefined
      : listed?.keyHelp;
  const keyName = keyHelp?.keyName ?? "key";
  const form = (
    <KeyForm
      alongside={alongside}
      askedIn={askedIn}
      hosts={listed?.credentialHosts}
      keyName={keyName}
      keys={listed?.keys ?? []}
      name={name}
      origin={origin}
      primary={primary}
      size={size}
      slug={slug}
    />
  );
  // A key the app itself shows is made on no page: the field alone asks
  // for it, by its name.
  const keyPage = keyHelp?.page;
  if (keyHelp === undefined || keyPage === undefined) {
    // One that goes where the directory doesn't list says so, with no page
    // of the service's vouching for it.
    return listed?.unlisted === true && origin !== undefined ? (
      <div className="flex flex-col gap-2">
        <p className="text-xs wrap-anywhere text-muted-foreground">
          {unlistedAddressLine({
            app: name,
            hosts: [origin, ...(listed.credentialHosts ?? [])],
            unlisted: [origin],
          })}
        </p>
        {form}
      </div>
    ) : (
      form
    );
  }
  return (
    <ol className="flex flex-col gap-3">
      <KeyStep isCompact={isCompact} number={1}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <div className="min-w-52 flex-1">
            <p className="text-[13px] leading-6">
              Create {withArticle(keyName)} on {name}.
            </p>
            {keyHelp.steps ? (
              <p className="text-xs text-muted-foreground">{keyHelp.steps}</p>
            ) : null}
          </div>
          <Button
            onClick={() => {
              if (appWindow?.browser) {
                // Beside the card, so the key can be pasted here as it is made there.
                appWindow.openPage(
                  keyPage,
                  groupTabId === undefined
                    ? {}
                    : { from: { kind: "besideTab", tab: groupTabId } },
                );
              } else {
                openExternalLink(keyPage);
              }
            }}
            size={size}
            variant={isCompact ? "secondary" : "outline"}
          >
            Create {keyName}
          </Button>
        </div>
      </KeyStep>
      <KeyStep isCompact={isCompact} number={2}>
        <p className="text-[13px] leading-6">Copy it and paste it here.</p>
        {form}
      </KeyStep>
    </ol>
  );
}

/**
 * The way in beside the key an app asks for, for a person who has none: its
 * own site, where there is one to sign in to (`siteInsteadOfKey`). The app
 * waits on its key until Done, so the key's field works until then.
 */
export function SignInOnSite({
  askedIn,
  name,
  size,
  slug,
}: {
  /** For a card in a chat, the chat, which hears what the user does here. */
  askedIn?: ChatId | undefined;
  name: string;
  size?: "compact" | "sm";
  slug: string;
}) {
  const appWindow = useContext(WindowContext);
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const type = findApp(apps.data, slug)?.type;
  const { data: page } = useQuery(
    rpcClient.workspace.apps.siteInsteadOfKey.queryOptions({
      input: type === "api" || type === "mcp" ? { slug } : skipToken,
    }),
  );
  return page && appWindow?.browser ? (
    <ConnectControls
      {...(askedIn !== undefined && { askedIn })}
      kind="web"
      label="Sign in on its site"
      name={name}
      page={page}
      primary={false}
      {...(size !== undefined && { size })}
      slug={slug}
    />
  ) : null;
}

/** One numbered step of making a key and pasting it. */
function KeyStep({
  children,
  isCompact,
  number,
}: {
  children: ReactNode;
  /** In a chat's box, whose icon column is 20px. */
  isCompact: boolean;
  number: number;
}) {
  return (
    <li className={cn("flex", isCompact ? "gap-2.5" : "gap-3")}>
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium tabular-nums",
          isCompact ? "mt-0.5 size-5" : "size-6",
        )}
      >
        {number}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
  );
}
