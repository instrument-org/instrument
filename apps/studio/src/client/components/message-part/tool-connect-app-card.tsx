import { type AppListItem as ListedApp } from "@instrument-org/workspace/client";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxBody,
  ChatBoxHead,
  ChatBoxIcon,
  ChatBoxLine,
} from "@/client/components/chat-box";
import { ChatLine } from "@/client/components/chat-line";
import { Button } from "@/client/components/ui/button";
import { AccountIcon } from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  findApp,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import {
  ConnectControls,
  CHOOSE_FOLDER_COPY,
  localServerLine,
  bundledAppLine,
  SignInOnSite,
  useUnlistedPackageLine,
} from "@/client/components/window/connect-controls";
import { WindowContext } from "@/client/components/window/context";
import { useOptionalPlanSignIns } from "@/client/components/window/plan-sign-in";
import {
  GROK_ACCOUNT_DISABLED,
  GrokPlanSignIn,
  useGrokPlan,
} from "@/client/components/window/x-app-accounts";
import {
  FixWithInstrumentButton,
  useFixConnection,
} from "@/client/components/window/fix-connection";
import {
  SignInWaitingLine,
  WaitingLine,
} from "@/client/components/window/sign-in-button";
import {
  useSiteSignIn,
  useSiteSignIns,
} from "@/client/components/window/site-sign-in";
import { signInsWaitingAtom } from "@/client/components/window/use-sign-in-landing";
import { connectLine } from "@/client/lib/connect-copy";
import { macAppPermission } from "@/client/lib/privacy-pane";
import { toast } from "@/client/lib/toast";
import { cn, osConventions } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  keyMayGoLine,
  SEND_KEYS_TITLE,
} from "@instrument-org/shared/key-address-copy";
import {
  askedAppNames,
  askedAppRow,
  type ChatId,
  type ConnectAppResult,
  connectAppsTitle,
  isSameRow,
  rowAsk,
  type SignInAsk,
  splitWay,
} from "@instrument-org/workspace/client";
import {
  addressStatus,
  isAddressRow,
  KeyAddressRow,
  keyToSend,
} from "./key-address-row";
import { useAskedApps } from "./asked-apps";
import { furtherWords } from "./further-connection";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PlugsConnectedIcon } from "@phosphor-icons/react/PlugsConnected";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { unique } from "radashi";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

type Row = Extract<ConnectAppResult, { state: "asked" }>;

/** Where a row stands, from its app's connection record. */
type RowStatus =
  | "connected"
  | "declined"
  | "failed"
  | "open"
  | "refused"
  | "removed"
  | "stale"
  | "waiting";

/**
 * The card for a call that asked the user for apps, however many. One app is
 * the box itself: its logo, what it asks for, and its button after Not now.
 * Several are a row each, in the call's order, over one way to pass on
 * whatever is left. Every row shows what it asks for from the start, with a
 * Skip of its own; the first that needs the user has its button lit. Each row's state
 * is its app's connection record, live, so it says what happened wherever it
 * is seen and long after the call returned, and it changes where it stands.
 * Once every app is answered, the card gives way to a line for each connected
 * one. Written past, a box of one app only loses its Not now; one of several
 * says what was connected, and the rest still offer their sign-in.
 */
export function ConnectAppCard({
  asked,
  isLive = false,
  isMovedPast = false,
  reason,
  rows: written,
}: {
  /**
   * The rows as this computer last wrote them on the chat's sign-in, which
   * keep the decline of a Grok plan's row and of an address's: neither is how
   * the app's connection stands.
   */
  asked?: SignInAsk["apps"];
  /** Whether the chat still waits on this card: not once it was answered or written past. */
  isLive?: boolean;
  /** Whether the chat stopped waiting on it with apps left, written past or stopped. */
  isMovedPast?: boolean;
  /** The call's line under the title, left out where it may name apps the card has no row for. */
  reason?: string | undefined;
  rows: Row[];
}) {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const drawn = useAppsBySlug();
  const names = useAskedApps();
  const rows = written.map((row) => ({ ...row, name: names.nameOf(row) }));
  const signInsWaiting = useAtomValue(signInsWaitingAtom);
  const siteSignIns = useSiteSignIns();
  const plan = useGrokPlanRow(rows.some((row) => row.plan !== undefined));
  const stopWebSignIn = useMutation(
    rpcClient.apps.stopWebSignIn.mutationOptions(),
  );
  const dismiss = useMutation(
    rpcClient.workspace.apps.dismiss.mutationOptions({
      onSuccess: (_said, turnedDown) => {
        if (turnedDown.hosts === undefined && turnedDown.plan === undefined) {
          stopWebSignIn.mutate({ slug: turnedDown.slug });
        }
      },
    }),
  );
  const appWindow = useContext(WindowContext);

  const appOf = (slug: string) => findApp(apps.data, slug);
  const wasDeclined = (row: Row) => {
    const onCard = asked?.find((app) => isSameRow(app, row));
    if (onCard !== undefined) {
      return onCard.standing === "declined";
    }
    // Answering a row once the chat has moved on puts up a card of that row
    // alone, so an address it leaves off is read from the app's connection.
    const declined = appOf(row.slug)?.connection?.declinedHosts;
    return (
      isAddressRow(row) && row.hosts.every((host) => declined?.includes(host))
    );
  };
  const statuses = rows.map((row): RowStatus => {
    if (apps.data === undefined) {
      return "open";
    }
    const app = appOf(row.slug);
    if (app === undefined) {
      return "removed";
    }
    if (row.plan !== undefined) {
      return plan.status(wasDeclined(row));
    }
    if (isAddressRow(row)) {
      return addressStatus(row, app, { declined: wasDeclined(row) });
    }
    // Another try at a failed sign-in waits like any other.
    if (signInsWaiting.has(row.slug) && app.status !== "connected") {
      return "waiting";
    }
    switch (app.status) {
      case "connected": {
        return "connected";
      }
      case "declined":
      case "stale": {
        return app.status;
      }
      case "failed": {
        return app.connection?.ended === "refused" ? "refused" : "failed";
      }
      case "needs-approval":
      case "needs-key":
      case "needs-sign-in":
      case "needs-steps":
      case "untested": {
        return "open";
      }
    }
  });
  const answered = (status: RowStatus) =>
    status === "connected" ||
    status === "declined" ||
    status === "removed" ||
    status === "stale";
  // What the card is named for: the apps it connects, and only where it
  // connects none, the keys it asks to send further.
  const connects = rows.filter((row) => !isAddressRow(row));
  const connected = connects.filter((row) => {
    const status = statuses[rows.indexOf(row)];
    return status === "connected" || status === "stale";
  });
  const left = rows.filter((_, index) => {
    const status = statuses[index];
    return status !== undefined && !answered(status);
  });
  const kindOf = (row: Row) => kindNow(row, appOf(row.slug));
  // Whether a row has anything to press: not until each app's status is
  // read, not once it is answered, and not an app that wants no sign-in while
  // its connection is being tested.
  const asks = (row: Row) => {
    const status = statuses[rows.indexOf(row)];
    return (
      apps.data !== undefined &&
      status !== undefined &&
      !answered(status) &&
      !(kindOf(row) === "none" && status === "open")
    );
  };
  // The row whose button is lit: one off signing in in a browser, else the
  // first with anything to press.
  const lit =
    rows.find((row) => statuses[rows.indexOf(row)] === "waiting") ??
    rows.find(asks);

  const skip = (skipping: Row[]) => {
    Promise.all(skipping.map((row) => dismiss.mutateAsync(rowAsk(row)))).catch(
      (error: unknown) => {
        toast.error(
          skipping.length > 1 ? "Couldn’t skip the rest" : "Couldn’t skip",
          { cause: error },
        );
      },
    );
  };
  const openApp = (slug: string) => {
    appWindow?.openScreen(`/apps/${splitWay(slug).app}`, {
      gesture: "split",
      ...(appWindow.chatId !== undefined && {
        from: { chat: appWindow.chatId, kind: "chat" },
      }),
    });
  };
  const wordsOf = (row: Row) => furtherWords(row, appOf(row.slug));
  // Each app the card connects, as its title and rows name it.
  const askedOf = (row: Row) =>
    names.asked({
      ...asked?.find((app) => isSameRow(app, row)),
      name: row.name,
      slug: row.slug,
    });
  const connectedApps = connected.map((row) =>
    row.plan === undefined
      ? { ...askedOf(row), another: undefined }
      : { name: "Grok subscription", slug: `${row.slug} plan` },
  );
  const connectedNames = askedAppNames(connectedApps);
  // How a connected app connected: the account it signed in as, or the key
  // it was given.
  const connectedLine = (row: Row) => {
    if (statuses[rows.indexOf(row)] === "stale") {
      return rowLine("stale", row, appOf);
    }
    const account = appOf(row.slug)?.connection?.account;
    return account !== undefined
      ? `Signed in as ${account}`
      : kindOf(row) === "key" && wordsOf(row) === undefined
        ? "Using your API key"
        : undefined;
  };
  const askedApps = connects.map(askedOf);
  const labelOf = (row: Row) => askedAppRow(askedOf(row), askedApps);
  const [only] = rows;
  const onlyAlone = rows.length === 1 ? only : undefined;

  // Every app answered: a line for each connected one, and nothing for one
  // the person skipped.
  if (apps.data !== undefined && left.length === 0) {
    return rows.map((row, index) => {
      const status = statuses[index];
      const icon = (
        <AccountIcon face={drawn.get(row.slug)?.face}>
          <AppIcon
            icon={drawn.get(row.slug)?.icon}
            name={row.name}
            site={drawn.get(row.slug)?.site ?? row.site}
            size="sm"
          />
        </AccountIcon>
      );
      return status === "connected" || status === "stale" ? (
        <ConnectedLine
          icon={icon}
          key={rowKey(row)}
          line={
            isAddressRow(row)
              ? keyMayGoLine(keyToSend(row, appOf(row.slug)))
              : (wordsOf(row)?.added ??
                `Connected ${row.plan === undefined ? names.said(row) : "your Grok subscription"}`)
          }
          onOpen={() => {
            openApp(row.slug);
          }}
        />
      ) : status === "removed" ? (
        <ChatLine icon={icon} key={rowKey(row)}>
          {wordsOf(row)?.row ?? names.said(row)} was removed
        </ChatLine>
      ) : null;
    });
  }

  // Several, written past with some left: what connected, and the others
  // still offering their sign-in.
  if (apps.data !== undefined && isMovedPast && onlyAlone === undefined) {
    return (
      <ChatBox>
        <ChatBoxHead
          icon={<PlugsConnectedIcon />}
          title={
            connects.length === 0
              ? SEND_KEYS_TITLE
              : connectedNames.length === 0
                ? "No apps connected"
                : connectedNames.length > 1
                  ? `${unique(connectedApps.map(({ slug }) => splitWay(slug).app)).length} apps connected`
                  : `${connectedNames.join("")} connected`
          }
        />
        {/* The last row's own room stands in for the box's. */}
        <div className={cn(ROWS, "-mb-2.5")}>
          {rows.map((row, index) => {
            const status = statuses[index] ?? "open";
            return isAddressRow(row) ? (
              <KeyAddressRow
                isLit={false}
                key={rowKey(row)}
                row={row}
                status={addressRowStatus(status)}
              />
            ) : status === "connected" || status === "stale" ? (
              <ConnectRow
                key={rowKey(row)}
                label={labelOf(row)}
                line={connectedLine(row)}
                onOpen={() => {
                  openApp(row.slug);
                }}
                row={row}
                status={status}
              />
            ) : (
              <ConnectRow
                key={rowKey(row)}
                label={labelOf(row)}
                line={
                  status === "declined" || status === "removed"
                    ? rowLine(status, row, appOf)
                    : siteSignInLine(row, siteSignIns)
                }
                row={row}
                status={status}
              />
            );
          })}
        </div>
      </ChatBox>
    );
  }

  const title =
    (onlyAlone && wordsOf(onlyAlone)?.ask) ??
    (connects.length === 0 ? SEND_KEYS_TITLE : connectAppsTitle(askedApps));
  const skipLeft = (
    <Button
      // Level with the button that opened a site, where Done comes up under it.
      className="self-start"
      // Only once each app's status is read, so nothing connected is skipped.
      disabled={apps.data === undefined || dismiss.isPending}
      onClick={() => {
        skip(left);
      }}
      size="compact"
      variant="ghost-muted"
    >
      {left.length === rows.length ? "Not now" : "Skip the rest"}
    </Button>
  );
  const drawnRows = rows.map((row, index) => {
    const status = statuses[index] ?? "open";
    if (isAddressRow(row)) {
      return (
        <KeyAddressRow
          box={onlyAlone && { notNow: isMovedPast ? null : skipLeft, reason }}
          isLit={row === lit && !isMovedPast}
          key={rowKey(row)}
          {...(rows.length > 1 && {
            onSkip: () => {
              skip([row]);
            },
          })}
          row={row}
          status={addressRowStatus(status)}
        />
      );
    }
    return (
      <ConnectRow
        key={rowKey(row)}
        label={labelOf(row)}
        line={
          row.plan !== undefined && status !== "removed" ? (
            plan.line(status, row.name)
          ) : status === "connected" || status === "stale" ? (
            connectedLine(row)
          ) : status === "waiting" ? (
            <SignInWaitingLine
              where={signInsWaiting.get(row.slug)?.where ?? "external"}
            />
          ) : (
            ((answered(status)
              ? undefined
              : siteSignInLine(row, siteSignIns)) ??
            rowLine(status, row, appOf))
          )
        }
        {...(status === "connected" || status === "stale"
          ? {
              onOpen: () => {
                openApp(row.slug);
              },
            }
          : {})}
        // Not now says it for a card of one.
        {...(rows.length > 1 && asks(row) && status !== "waiting"
          ? {
              onSkip: () => {
                skip([row]);
              },
            }
          : {})}
        adoptsTab={isLive && status === "open" && kindOf(row) === "web"}
        {...(onlyAlone && {
          box: { notNow: isMovedPast ? null : skipLeft, reason, title },
        })}
        isLit={row === lit && !isMovedPast}
        row={row}
        status={status}
      />
    );
  });
  return onlyAlone ? (
    <ChatBox>{drawnRows}</ChatBox>
  ) : (
    <ChatBox>
      <ChatBoxHead icon={<PlugsConnectedIcon />} title={title}>
        {reason === undefined ? null : <ChatBoxLine>{reason}</ChatBoxLine>}
      </ChatBoxHead>
      <div className={ROWS}>{drawnRows}</div>
      <ChatBoxActions className="mt-1.5">{skipLeft}</ChatBoxActions>
    </ChatBox>
  );
}

/** One row of a card apart from the others, an app's own from one about its key. */
const rowKey = (row: Row) => [row.slug, ...(row.hosts ?? [])].join(" ");

/** Where a row about an app's key stands, of what a row can (`addressStatus`). */
function addressRowStatus(status: RowStatus) {
  return status === "connected" || status === "declined" || status === "removed"
    ? status
    : "open";
}

/** The rows of a box's several apps, from the edge its title starts at, with a hairline between them. */
const ROWS = "mt-1.5 ml-7.5 flex flex-col divide-y divide-border empty:hidden";

/** "Waiting for you" under a row whose site was opened from a press for its sign-in. */
function siteSignInLine(
  row: Row,
  siteSignIns: ReturnType<typeof useSiteSignIns>,
): string | undefined {
  const signIn = siteSignIns.get(row.slug);
  return signIn !== undefined && signIn.adopted !== true
    ? "Waiting for you"
    : undefined;
}

/**
 * What a row asks for as its app stands, which may be set up another way
 * since the card asked: on its site it signs in there, and at an address it
 * takes a sign-in, a key or nothing, by its setup. An app waiting on steps
 * shows them, and a local server asks to be allowed once its steps are done
 * and for the key it reads once it is allowed.
 */
function kindNow(row: Row, app: ListedApp | undefined): Row["kind"] {
  if (app === undefined) {
    return row.kind;
  }
  if (app.type === "web") {
    return "web";
  }
  if (app.type === "cli") {
    return app.givesSignIn ? "run" : "steps";
  }
  if (app.status === "needs-steps") {
    return "steps";
  }
  if (app.type === "mcp-local") {
    return app.status === "needs-key"
      ? "key"
      : app.status === "needs-approval"
        ? "run"
        : row.kind;
  }
  return app.authKind === "oauth"
    ? "sign-in"
    : app.authKind === "none"
      ? "none"
      : "key";
}

/** What the person connected or allowed, once its card is answered. A press opens its page beside the chat. */
export function ConnectedLine({
  icon,
  line,
  onOpen,
}: {
  icon: ReactNode;
  line: string;
  onOpen?: () => void;
}) {
  return (
    <ChatLine icon={icon}>
      {onOpen ? (
        <button
          className="text-left wrap-anywhere hover:text-foreground focus-visible:text-foreground"
          onClick={onOpen}
          type="button"
        >
          {line}
        </button>
      ) : (
        <span className="wrap-anywhere">{line}</span>
      )}
    </ChatLine>
  );
}

/** The line under a row's name, saying where it stands. */
function rowLine(
  status: RowStatus,
  row: Row,
  appOf: (slug: string) => ListedApp | undefined,
): string | undefined {
  const connection = appOf(row.slug)?.connection;
  switch (status) {
    case "connected": {
      return connection?.account === undefined
        ? "Connected"
        : `Connected as ${connection.account}`;
    }
    case "declined": {
      return "Skipped";
    }
    case "failed": {
      const app = appOf(row.slug);
      return connection?.keyRefused
        ? `${row.name} didn’t accept ${(app?.keys.length ?? 0) > 1 ? "these keys" : "this key"}.`
        : app?.type === "mcp-local" && app.asksMacos
          ? `${macAppPermission(row.name).turnOn}, then connect again.`
          : `${row.name} didn’t connect.`;
    }
    case "refused": {
      return `Direct connections aren’t available for ${row.name}.`;
    }
    case "removed": {
      return furtherWords(row, undefined) === undefined
        ? "This app was removed."
        : "Removed";
    }
    case "stale": {
      return `The setup for ${row.name} has changed.`;
    }
    case "open": {
      if (connection?.ended === "expired") {
        return "That sign-in timed out.";
      }
      return kindNow(row, appOf(row.slug)) === "none"
        ? "This app doesn’t need a sign-in. Instrument is testing the connection."
        : undefined;
    }
    case "waiting": {
      return undefined;
    }
  }
}

/**
 * One app's row: its mark, its name, where it stands, and at its end what it
 * asks for, always shown: a sign-in's button, Allow, Set up, or Add key, which
 * opens the key's field under the row. A row still to answer has a quiet Skip
 * before it; a connected one has Open. Alone in its card (`box`), it is the
 * box: the card's title and reason over where it stands, a key's field open
 * from the start, and what it asks for at the foot. Beside a key it may offer
 * the app's own site (`SignInOnSite`).
 */
function ConnectRow({
  adoptsTab = false,
  box,
  isLit = false,
  label,
  line,
  onOpen,
  onSkip,
  row,
  status,
}: {
  /** Takes a tab already on the app's site as its sign-in page, for a web app the chat waits on. */
  adoptsTab?: boolean;
  /** The head and the way out of a card of one, which this row draws. */
  box?: { notNow: ReactNode; reason: string | undefined; title: string };
  /** Whether its button is the one lit as the next to press. */
  isLit?: boolean;
  /** What the row calls its app, apart from the card's others (`askedAppRow`). */
  label: string;
  line: ReactNode;
  /** Opens a connected app's page beside the chat. */
  onOpen?: () => void;
  /** Declines this app alone. */
  onSkip?: () => void;
  row: Row;
  status: RowStatus;
}) {
  const apps = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  );
  const drawn = useAppsBySlug().get(row.slug);
  const appWindow = useContext(WindowContext);
  const askedIn = appWindow?.chatId;
  const [isKeyOpen, setKeyOpen] = useState(box !== undefined);
  const live =
    status === "open" ||
    status === "waiting" ||
    status === "failed" ||
    status === "refused";
  const failure =
    status === "failed" || status === "refused" ? status : undefined;
  const app = findApp(apps.data, row.slug);
  const kind = kindNow(row, app);
  const command = app?.type === "cli" && app.givesSignIn ? app : undefined;
  const service = command?.service;
  const { fix, isFixing } = useFixConnection({
    name: row.name,
    slug: row.slug,
    updatedAt: app?.connection?.updatedAt,
  });
  const looksForAnother = failure !== undefined && isFixing;
  const actionable =
    apps.data !== undefined &&
    (live || status === "declined") &&
    !looksForAnother;
  const isConnected = status === "connected" || status === "stale";
  // A key's field, under the row, once Add key opens it or a failed key
  // asks for another.
  const showsKey =
    actionable && kind === "key" && (isKeyOpen || failure !== undefined);
  const action =
    row.plan !== undefined ? (
      <GrokPlanSignIn
        {...(askedIn !== undefined && { askedIn })}
        forApp={row.slug}
        size="compact"
        variant={isLit ? "brand" : "secondary"}
      />
    ) : kind === "sign-in" ||
      kind === "web" ||
      (kind === "none" && failure !== undefined) ? (
      <ConnectControls
        askedIn={askedIn}
        failure={failure}
        fix={fix}
        kind={kind === "none" ? "sign-in" : kind}
        name={row.name}
        {...(app?.hasOtherWays && {
          onOtherWays: () => {
            appWindow?.openScreen(`/apps/${splitWay(row.slug).app}`, {
              gesture: "split",
              ...(askedIn !== undefined && {
                from: { chat: askedIn, kind: "chat" },
              }),
            });
          },
        })}
        primary={isLit}
        size="compact"
        slug={row.slug}
      />
    ) : kind === "steps" ? (
      <StepsContinue askedIn={askedIn} primary={isLit} slug={row.slug} />
    ) : kind === "run" ? (
      <ConnectControls
        {...(failure && {
          alongside: <FixWithInstrumentButton onClick={fix} size="compact" />,
        })}
        askedIn={askedIn}
        kind="run"
        label={
          command !== undefined || (app?.type === "mcp-local" && app.bundled)
            ? "Connect"
            : "Allow"
        }
        name={row.name}
        {...(service !== undefined && {
          onOtherWays: () => {
            appWindow?.openScreen(`/apps/${service}`, {
              gesture: "split",
              ...(askedIn !== undefined && {
                from: { chat: askedIn, kind: "chat" },
              }),
            });
          },
        })}
        primary={isLit}
        size="compact"
        slug={row.slug}
      />
    ) : kind === "key" && !(box && showsKey) ? (
      // Stays where it was, off, once its field is open, so Skip never
      // moves under the pointer that pressed it.
      <Button
        disabled={showsKey}
        onClick={() => {
          setKeyOpen(true);
        }}
        size="compact"
        // Save is the one lit once the field is open.
        variant={isLit && !showsKey ? "brand" : "secondary"}
      >
        Add key
      </Button>
    ) : null;
  const signInOnSite =
    actionable && kind === "key" ? (
      <SignInOnSite
        askedIn={askedIn}
        name={row.name}
        size="compact"
        slug={row.slug}
      />
    ) : null;
  const adopts = adoptsTab ? (
    <AdoptTabOnSite askedIn={askedIn} name={row.name} slug={row.slug} />
  ) : null;
  const isQuiet = status === "declined" || status === "removed";
  // What a local server would run, said before Allow runs it.
  const unlistedLine = useUnlistedPackageLine(
    row.slug,
    actionable && kind === "run",
  );
  // What it runs at this moment, which is what Allow agrees to: the setup can
  // have been written over since the card was asked.
  const server = app?.type === "mcp-local" ? app : undefined;
  const runs = server?.runs ?? row.runs;
  const runsLine =
    actionable && kind === "run" && runs !== undefined
      ? server?.asksForFolder
        ? CHOOSE_FOLDER_COPY
        : server?.bundled
          ? // macOS asks once, so a failed row's own line says where to turn it on.
            status === "failed"
            ? undefined
            : bundledAppLine(row.name, server.asksMacos)
          : [
              ...(row.runs === undefined || runs === row.runs
                ? []
                : [`The setup for ${row.name} has changed.`]),
              localServerLine({
                inApp: server?.inApp === true,
                runs,
              }),
              ...(unlistedLine === undefined ? [] : [unlistedLine]),
            ].join(" ")
      : undefined;
  // Whose sign-in a command would give chats, said before Connect gives it.
  const commandLine =
    actionable && command !== undefined
      ? `Signed in${
          command.connection?.account === undefined
            ? ""
            : ` as ${command.connection.account}`
        } with ${command.command} on ${osConventions().thisComputer}`
      : undefined;
  // Said whenever the action is on screen, a skipped or failed row's
  // included, beside the line saying where the row stands.
  const consentLine = commandLine ?? runsLine;

  const isInBox = box !== undefined;
  const lines = looksForAnother ? (
    <RowLine isInBox={isInBox}>
      <WaitingLine>Looking for another way to connect</WaitingLine>
    </RowLine>
  ) : line !== undefined || consentLine !== undefined ? (
    <>
      {line === undefined ? null : <RowLine isInBox={isInBox}>{line}</RowLine>}
      {consentLine === undefined ? null : (
        <RowLine isInBox={isInBox}>{consentLine}</RowLine>
      )}
    </>
  ) : kind === "steps" && live ? (
    <StepsLine isInBox={isInBox} slug={row.slug} />
  ) : null;
  const mark = (
    <AccountIcon face={drawn?.face}>
      <AppIcon
        className="size-4.5"
        icon={drawn?.icon}
        name={row.name}
        site={drawn?.site ?? row.site}
        size="sm"
      />
    </AccountIcon>
  );
  const keyForm = showsKey ? (
    // Numbered steps start at the card's own edge, each number under the app's
    // icon; a field alone starts where the words do.
    <ChatBoxBody className={cn("has-[>ol]:ml-0", !isInBox && "mt-0 pb-2.5")}>
      <ConnectControls
        {...(failure && {
          alongside: <FixWithInstrumentButton onClick={fix} size="compact" />,
        })}
        askedIn={askedIn}
        kind="key"
        name={row.name}
        primary={isLit}
        size="compact"
        slug={row.slug}
      />
    </ChatBoxBody>
  ) : null;

  if (box) {
    return (
      <>
        {adopts}
        <ChatBoxHead icon={mark} title={box.title}>
          {box.reason === undefined ? null : (
            <ChatBoxLine>{box.reason}</ChatBoxLine>
          )}
          {lines}
        </ChatBoxHead>
        {keyForm}
        <ChatBoxActions>
          {box.notNow}
          {signInOnSite}
          {actionable ? action : null}
        </ChatBoxActions>
      </>
    );
  }
  return (
    <div>
      {adopts}
      <div className="flex items-center gap-2.5 py-2.5 @max-md/transcript:flex-wrap">
        <ChatBoxIcon>{mark}</ChatBoxIcon>
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col",
            // Its site's buttons beside Add key go under the name.
            app?.unlisted && "@max-md/transcript:min-w-26",
          )}
        >
          <span
            className={cn(
              "truncate text-[13px] leading-5 font-medium",
              isQuiet && "text-muted-foreground",
            )}
          >
            {furtherWords(row, app)?.row ?? label}
          </span>
          {lines}
        </div>
        {isConnected ? (
          onOpen === undefined ? (
            <CheckIcon
              className="size-4 shrink-0 text-brand-600 dark:text-brand-400"
              weight="bold"
            />
          ) : (
            <Button onClick={onOpen} size="compact" variant="ghost-muted">
              Open
              <CaretRightIcon className="size-3" />
            </Button>
          )
        ) : actionable && (action !== null || onSkip !== undefined) ? (
          <div className="flex shrink-0 items-center gap-1.5 @max-md/transcript:ml-auto">
            {onSkip === undefined ? null : (
              <Button onClick={onSkip} size="compact" variant="ghost-muted">
                Skip
              </Button>
            )}
            {signInOnSite}
            {action}
          </div>
        ) : null}
      </div>
      {keyForm}
    </div>
  );
}

/** A line saying where an app stands, under its name or, alone in its card, under the reason. */
function RowLine({
  children,
  isInBox,
}: {
  children: ReactNode;
  isInBox: boolean;
}) {
  return isInBox ? (
    <ChatBoxLine className="mt-1.5">{children}</ChatBoxLine>
  ) : (
    <span className="text-xs leading-4 text-muted-foreground">{children}</span>
  );
}

/** The step an app's setup on this computer is waiting on, under its name. */
function StepsLine({ isInBox, slug }: { isInBox: boolean; slug: string }) {
  const step = useAppSteps(slug)?.find((each) => each.state === "next");
  return step ? <RowLine isInBox={isInBox}>{step.text}</RowLine> : null;
}

/**
 * An app's steps on this computer, asked for again whenever the window
 * comes back to the front, since the person takes them in another app.
 */
function useAppSteps(slug: string) {
  return useQuery(
    rpcClient.workspace.apps.steps.queryOptions({
      input: { slug },
      refetchOnWindowFocus: "always",
    }),
  ).data;
}

/**
 * Opens the page of an app set up in steps beside the chat that asked,
 * where the steps are.
 */
function StepsContinue({
  askedIn,
  primary,
  slug,
}: {
  askedIn: ChatId | undefined;
  primary: boolean;
  slug: string;
}) {
  const appWindow = useContext(WindowContext);
  const steps = useAppSteps(slug);
  const started = steps?.some((step) => step.state === "done") ?? false;
  return (
    <Button
      onClick={() => {
        appWindow?.openScreen(`/apps/${slug}`, {
          gesture: "split",
          ...(askedIn !== undefined && {
            from: { chat: askedIn, kind: "chat" },
          }),
        });
      }}
      size="compact"
      variant={primary ? "brand" : "secondary"}
    >
      {started ? "Continue" : "Set up"}
    </Button>
  );
}

/**
 * Takes the tab of the group on screen already on a web app's site, such as
 * the one the agent opened before it asked, as the app's sign-in page, so
 * the bar over it has Done even when the person signs in there without
 * pressing the row's Sign in. The row keeps its Sign in, which shows that
 * tab. Draws nothing.
 */
function AdoptTabOnSite({
  askedIn,
  name,
  slug,
}: {
  askedIn: ChatId | undefined;
  name: string;
  slug: string;
}) {
  const { hasPage, opened, tabToAdopt } = useSiteSignIn({
    askedIn,
    name,
    slug,
  });
  const adopt = useEffectEvent((tab: string) => {
    opened(tab, { adopted: true });
  });
  useEffect(() => {
    if (!hasPage && tabToAdopt !== undefined) {
      adopt(tabToAdopt);
    }
  }, [hasPage, tabToAdopt]);
  return null;
}

/**
 * A row asking for the Grok plan X's search runs on: it stands by the plan
 * on this computer, connected once an account signed in with a plan is not
 * disabled in Settings, or by the card, which keeps its decline; its button
 * is the plan's own sign-in, the one Settings and X's page start.
 */
function useGrokPlanRow(enabled: boolean) {
  const grokPlan = useGrokPlan({ enabled });
  const signIn = useOptionalPlanSignIns()?.grok;
  const isBusy = signIn !== undefined && signIn.phase !== "idle";
  return {
    line: (status: Exclude<RowStatus, "removed">, name: string): ReactNode => {
      switch (status) {
        case "connected": {
          return "Grok subscription connected";
        }
        case "waiting": {
          return <SignInWaitingLine where={signIn?.waitingIn ?? "app"} />;
        }
        case "declined": {
          return "Skipped";
        }
        case "failed":
        case "open":
        case "refused":
        case "stale": {
          if (grokPlan.disabled !== undefined) {
            return GROK_ACCOUNT_DISABLED;
          }
          const answer =
            signIn?.outcome === undefined
              ? undefined
              : connectLine(signIn.outcome, "grok");
          return answer ?? `Sign in with Grok to search ${name}.`;
        }
      }
    },
    status: (declined: boolean): RowStatus =>
      grokPlan.account !== undefined
        ? "connected"
        : declined
          ? "declined"
          : isBusy
            ? "waiting"
            : "open",
  };
}
