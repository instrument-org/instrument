import { Button } from "@/client/components/ui/button";
import { AppIcon } from "@/client/components/window/app-icon";
import { useAppsBySlug } from "@/client/components/window/apps-by-slug";
import { ConnectControls } from "@/client/components/window/connect-controls";
import { WindowContext } from "@/client/components/window/context";
import { useOptionalPlanSignIns } from "@/client/components/window/plan-sign-in";
import {
  EnableGrokAccount,
  GROK_ACCOUNT_DISABLED,
  useGrokPlan,
} from "@/client/components/window/x-app-accounts";
import {
  FixWithInstrumentButton,
  useFixConnection,
} from "@/client/components/window/fix-connection";
import {
  SignInButton,
  SignInWaitingLine,
  WaitingLine,
} from "@/client/components/window/sign-in-button";
import {
  useSiteSignIn,
  useSiteSignIns,
} from "@/client/components/window/site-sign-in";
import { signInsWaitingAtom } from "@/client/components/window/use-sign-in-landing";
import { connectLine } from "@/client/lib/connect-copy";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import {
  type ChatId,
  type ConnectAppResult,
  type SignInAsk,
} from "@instrument-org/workspace/client";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import {
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useState,
} from "react";

import { ToolCard } from "./tool-card";

type Row = Extract<ConnectAppResult, { state: "asked" }>;

type ListedApp = RPCOutput["apps"]["list"]["apps"][number];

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

const LIST = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * The card for a call that asked the user for apps, however many: a row for
 * each, and one way to pass on whatever is left, beside the title. One row is
 * up at a time and only it has anything to press: the first that needs the
 * user, or the one they pressed. Each row's
 * state is its app's connection record, live, so it says what happened wherever
 * it is seen and long after the call returned. Once no row is left to answer,
 * or the chat was written past it, the card folds to a line naming what was
 * connected, with a row for each app the user skipped or left, its sign-in
 * still offered.
 */
export function ConnectAppCard({
  asked,
  isLive = false,
  isMovedPast = false,
  reason,
  rows,
}: {
  /**
   * The rows as this computer last wrote them on the chat's sign-in, which
   * keep a Grok plan row's decline: the plan is not the app's connection.
   */
  asked?: SignInAsk["apps"];
  /** Whether the chat still waits on this card: not once it was answered or written past. */
  isLive?: boolean;
  /** Whether the chat stopped waiting on it with apps left, written past or stopped. */
  isMovedPast?: boolean;
  reason: string;
  rows: Row[];
}) {
  const apps = useQuery(rpcClient.apps.live.list.experimental_liveOptions());
  const drawn = useAppsBySlug();
  const signInsWaiting = useAtomValue(signInsWaitingAtom);
  const siteSignIns = useSiteSignIns();
  const plan = useGrokPlanRow(rows.some((row) => row.plan !== undefined));
  const planDeclined = (slug: string) =>
    asked?.some(
      (app) =>
        app.slug === slug &&
        app.plan !== undefined &&
        app.standing === "declined",
    ) ?? false;
  // The row the user pressed, up for as long as it has anything to press.
  const [picked, setPicked] = useState<string>();
  const dismiss = useMutation(rpcClient.apps.dismiss.mutationOptions());
  const appWindow = useContext(WindowContext);

  const appOf = (slug: string) =>
    apps.data?.apps.find((entry) => entry.slug === slug);
  const statuses = rows.map((row): RowStatus => {
    if (apps.data === undefined) {
      return "open";
    }
    const app = appOf(row.slug);
    if (app === undefined) {
      return "removed";
    }
    if (row.plan !== undefined) {
      return plan.status(planDeclined(row.slug));
    }
    // Another try at a failed sign-in waits like any other.
    if (signInsWaiting.has(row.slug) && app.status !== "connected") {
      return "waiting";
    }
    switch (app.status) {
      case "connected":
      case "declined":
      case "stale": {
        return app.status;
      }
      case "failed": {
        return app.connection?.ended === "refused" ? "refused" : "failed";
      }
      default: {
        return "open";
      }
    }
  });
  const answered = (status: RowStatus) =>
    status === "connected" ||
    status === "declined" ||
    status === "removed" ||
    status === "stale";
  const connected = rows.filter(
    (_, index) =>
      statuses[index] === "connected" || statuses[index] === "stale",
  );
  const skipped = rows.filter((_, index) => statuses[index] === "declined");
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
  // The row that is up: the one pressed, else one off signing in in a
  // browser, else the first with anything to press.
  const up =
    rows.find((row) => row.slug === picked && asks(row)) ??
    rows.find((row) => statuses[rows.indexOf(row)] === "waiting") ??
    rows.find(asks);

  const skipTheRest = () => {
    Promise.all(
      left.map((row) =>
        dismiss.mutateAsync({
          slug: row.slug,
          ...(row.plan && { plan: row.plan }),
        }),
      ),
    ).catch((error: unknown) => {
      toast.error("Couldn’t skip the rest", { cause: error });
    });
  };

  if (apps.data !== undefined && (left.length === 0 || isMovedPast)) {
    // What the folded card still offers a sign-in for, in the card's order.
    const offered = rows.flatMap((row, index) => {
      const status = statuses[index];
      return status === "declined" ||
        (status !== undefined && !answered(status))
        ? [{ row, status }]
        : [];
    });
    const [only] = rows;
    const onlyAlone = rows.length === 1 ? only : undefined;
    const removed = onlyAlone !== undefined && statuses[0] === "removed";
    const note =
      !removed && skipped.length > 0
        ? `You skipped ${LIST.format(skipped.map((row) => (row.plan === undefined ? row.name : "the Grok plan")))}.`
        : undefined;
    const nameOf = (row: Row) =>
      row.plan === undefined ? row.name : "Grok plan";
    // How each app connected: the account it signed in as, or the key it
    // was given.
    const connectedLine = (row: Row) => {
      if (statuses[rows.indexOf(row)] === "stale") {
        return rowLine("stale", row, appOf);
      }
      const account = appOf(row.slug)?.connection?.account;
      return account !== undefined
        ? `Signed in as ${account}`
        : kindOf(row) === "key"
          ? "Using your API key"
          : undefined;
    };
    const openApp = (slug: string) => {
      appWindow?.openScreen(`/apps/${slug}`, {
        gesture: "split",
        ...(appWindow.chatId !== undefined && {
          from: { chat: appWindow.chatId, kind: "chat" },
        }),
      });
    };
    const connectedRow = (row: Row, title: string) => (
      <ConnectedRow
        icon={
          <AppIcon
            icon={drawn.get(row.slug)?.icon}
            name={row.name}
            site={drawn.get(row.slug)?.site ?? row.site}
            size="md"
          />
        }
        key={row.slug}
        line={connectedLine(row)}
        onOpen={() => {
          openApp(row.slug);
        }}
        title={title}
      />
    );
    // One app and nothing else to say: the card is that app's row.
    if (onlyAlone && connected.length === 1 && offered.length === 0) {
      return (
        <ToolCard>
          {connectedRow(onlyAlone, `${nameOf(onlyAlone)} connected`)}
        </ToolCard>
      );
    }
    return (
      <ToolCard>
        <div className="px-4 pt-3 pb-1">
          <p className="text-sm font-medium">
            {removed
              ? `${onlyAlone.name} was removed`
              : connected.length === 0
                ? "No apps connected"
                : connected.length > 1
                  ? `${connected.length} apps connected`
                  : `${connected.map(nameOf).join("")} connected`}
          </p>
          {note ? (
            <p className="text-xs leading-5 text-muted-foreground">{note}</p>
          ) : null}
        </div>
        {connected.map((row) => connectedRow(row, nameOf(row)))}
        {offered.length > 0 ? (
          <div className="flex flex-col gap-1.5 px-3 pt-1.5 pb-3">
            {offered.map(({ row, status }) => (
              <ConnectRow
                key={row.slug}
                line={siteSignIns.has(row.slug) ? "Waiting for you" : undefined}
                row={row}
                signInAgain
                status={status}
                up
              />
            ))}
          </div>
        ) : (
          <div className="h-1.5" />
        )}
      </ToolCard>
    );
  }

  return (
    <ToolCard>
      <div className="flex items-start gap-3 px-4 pt-3.5 pb-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {rows.length <= 2
              ? `Connect ${LIST.format(rows.map((row) => row.name))}`
              : `Connect ${rows.length} apps`}
          </p>
          <p className="text-xs leading-5 text-muted-foreground">{reason}</p>
        </div>
        {/* A column of its own beside the title and the reason, so its
          hover never meets the reason's words; its words end where the
          rows' buttons do. */}
        <Button
          className="-mt-1 -mr-1.5 shrink-0 text-muted-foreground"
          // Only once each app's status is read, so nothing connected is skipped.
          disabled={apps.data === undefined || dismiss.isPending}
          onClick={skipTheRest}
          size="sm"
          variant="ghost"
        >
          {left.length === rows.length ? "Not now" : "Skip the rest"}
        </Button>
      </div>
      <div className="flex flex-col gap-1.5 px-3 pb-3">
        {rows.map((row, index) => {
          const status = statuses[index] ?? "open";
          return (
            <ConnectRow
              key={row.slug}
              line={
                row.plan !== undefined ? (
                  plan.line(status, row.name)
                ) : status === "waiting" ? (
                  <SignInWaitingLine
                    where={signInsWaiting.get(row.slug)?.where ?? "external"}
                  />
                ) : siteSignIns.has(row.slug) && !answered(status) ? (
                  row === up ? (
                    "Waiting for you"
                  ) : (
                    "Still waiting for you to sign in"
                  )
                ) : (
                  rowLine(status, row, appOf)
                )
              }
              {...(asks(row) && row !== up
                ? {
                    onPick: () => {
                      setPicked(row.slug);
                    },
                  }
                : {})}
              adoptsTab={isLive && status === "open" && kindOf(row) === "web"}
              primary
              row={row}
              status={status}
              up={row === up}
            />
          );
        })}
      </div>
    </ToolCard>
  );
}

/**
 * What a row asks for as its app stands. An app moved to its site since the
 * card asked signs in there, an app waiting on steps shows them, and a
 * local server asks to be allowed once its steps are done and for the key
 * it reads once it is allowed.
 */
function kindNow(row: Row, app: ListedApp | undefined): Row["kind"] {
  return app?.type === "web"
    ? "web"
    : app?.type === "cli" || app?.status === "needs-steps"
      ? "steps"
      : app?.type === "mcp-local" && app.status === "needs-key"
        ? "key"
        : app?.type === "mcp-local" && app.status === "needs-approval"
          ? "run"
          : row.kind;
}

/**
 * An app the card connected, as one press that opens its page beside the
 * chat: its mark, `title`, how it connected, and Open at the end.
 */
function ConnectedRow({
  icon,
  line,
  onOpen,
  title,
}: {
  icon: ReactNode;
  line: string | undefined;
  onOpen: () => void;
  title: string;
}) {
  return (
    <button
      className="group/open flex w-full items-center gap-3 px-4 py-3 text-left outline-none hover:bg-foreground/[0.04] focus-visible:bg-foreground/[0.04]"
      onClick={onOpen}
      type="button"
    >
      <span className="flex shrink-0">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{title}</span>
        {line ? (
          <span className="truncate text-xs leading-5 text-muted-foreground">
            {line}
          </span>
        ) : null}
      </span>
      <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground group-hover/open:text-foreground">
        Open
        <CaretRightIcon className="size-3" />
      </span>
    </button>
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
      return connection?.keyRefused
        ? `${row.name} didn’t accept ${(appOf(row.slug)?.keys.length ?? 0) > 1 ? "these keys" : "this key"}.`
        : `${row.name} didn’t connect.`;
    }
    case "refused": {
      return `Direct connections aren’t available for ${row.name}.`;
    }
    case "removed": {
      return "This app was removed.";
    }
    case "stale": {
      return "It changed since it connected, so Instrument will test it again.";
    }
    case "open": {
      if (connection?.ended === "expired") {
        return "That sign-in timed out.";
      }
      return row.kind === "none"
        ? "This app doesn’t need a sign-in. Instrument is testing the connection."
        : undefined;
    }
    case "waiting": {
      return undefined;
    }
  }
}

/**
 * One app's row, in a soft well: its mark, its name and where it stands. The
 * row that is up has what is left to press: a sign-in's button at the row's end,
 * and a key or a server to allow
 * open under it. A row waiting its turn is one button, which brings it up.
 */
function ConnectRow({
  adoptsTab = false,
  line,
  onPick,
  primary = false,
  row,
  signInAgain = false,
  status,
  up,
}: {
  /** Takes a tab already on the app's site as its sign-in page, for a web app the chat waits on. */
  adoptsTab?: boolean;
  line: ReactNode;
  /** Brings the row up, for one with something to press that is waiting its turn. */
  onPick?: () => void;
  primary?: boolean;
  row: Row;
  /** For a skipped app on the folded card: the sign-in, offered again. */
  signInAgain?: boolean;
  status: RowStatus;
  /** Whether this is the row with its controls out. */
  up: boolean;
}) {
  const apps = useQuery(rpcClient.apps.live.list.experimental_liveOptions());
  const drawn = useAppsBySlug().get(row.slug);
  const appWindow = useContext(WindowContext);
  const askedIn = appWindow?.chatId;
  const live =
    status === "open" ||
    status === "waiting" ||
    status === "failed" ||
    status === "refused";
  const failure =
    status === "failed" || status === "refused" ? status : undefined;
  const app = apps.data?.apps.find((entry) => entry.slug === row.slug);
  const kind = kindNow(row, app);
  const { fix, isFixing } = useFixConnection({
    name: row.name,
    slug: row.slug,
    updatedAt: app?.connection?.updatedAt,
  });
  const looksForAnother = failure !== undefined && isFixing;
  const actionable = up && (live || signInAgain) && !looksForAnother;
  const opens = kind === "key" || kind === "run";
  // The button at a row's end, for the row that is up or, on hover, for a
  // row waiting its turn.
  const trailing = (lit: boolean) =>
    row.plan !== undefined ? (
      <GrokPlanSignIn askedIn={askedIn} slug={row.slug} />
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
            appWindow?.openScreen(`/apps/${row.slug}`, {
              gesture: "split",
              ...(askedIn !== undefined && {
                from: { chat: askedIn, kind: "chat" },
              }),
            });
          },
        })}
        primary={lit}
        slug={row.slug}
      />
    ) : kind === "steps" ? (
      <StepsContinue askedIn={askedIn} primary={lit} slug={row.slug} />
    ) : null;
  const adopts = adoptsTab ? (
    <AdoptTabOnSite askedIn={askedIn} name={row.name} slug={row.slug} />
  ) : null;
  const isQuiet =
    status === "declined" || status === "removed" || onPick !== undefined;

  const head = (
    <>
      {/* A little taller than the name and the line beside it. */}
      <AppIcon
        className="size-10"
        icon={drawn?.icon}
        name={row.name}
        plate
        site={drawn?.site ?? row.site}
        size="md"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn("truncate text-sm", isQuiet && "text-muted-foreground")}
        >
          {row.name}
        </span>
        {looksForAnother || line !== undefined ? (
          <span className="text-xs leading-4 text-muted-foreground">
            {looksForAnother ? (
              <WaitingLine>Looking for another way to connect</WaitingLine>
            ) : (
              line
            )}
          </span>
        ) : kind === "steps" && live ? (
          <StepsLine slug={row.slug} />
        ) : null}
      </div>
    </>
  );
  if (onPick !== undefined) {
    // A row waiting its turn: pressing it brings it up, and its sign-in
    // shows on hover, where the row is wide enough to have one beside it.
    const hovered = opens || looksForAnother ? null : trailing(false);
    return (
      <div className="group/row flex items-center gap-3 rounded-xl bg-foreground/[0.04] px-2.5 hover:bg-foreground/[0.07]">
        {adopts}
        <button
          aria-label={row.name}
          className="flex min-h-13 min-w-0 flex-1 items-center gap-3 rounded-lg py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={onPick}
          type="button"
        >
          {head}
        </button>
        {hovered ? (
          <div className="opacity-0 group-hover/row:opacity-100 focus-within:opacity-100 @max-md/transcript:hidden">
            {hovered}
          </div>
        ) : null}
      </div>
    );
  }
  return (
    <div
      className={cn(
        "rounded-xl px-2.5",
        actionable && !signInAgain
          ? "bg-foreground/[0.06] ring-1 ring-foreground/10"
          : "bg-foreground/[0.04]",
      )}
    >
      {adopts}
      <div className="flex min-h-13 items-center gap-3 py-2 @max-md/transcript:flex-wrap">
        {head}
        {status === "connected" || status === "stale" ? (
          <CheckIcon
            className="size-4 shrink-0 text-brand-600 dark:text-brand-400"
            weight="bold"
          />
        ) : actionable ? (
          trailing(primary)
        ) : null}
      </div>
      {actionable && opens ? (
        <div className="pb-2.5">
          <ConnectControls
            {...(failure && {
              alongside: <FixWithInstrumentButton onClick={fix} />,
            })}
            askedIn={askedIn}
            kind={kind}
            {...(app?.type === "mcp-local" &&
              app.bundled && { label: "Connect" })}
            name={row.name}
            runs={row.runs}
            slug={row.slug}
          />
        </div>
      ) : null}
    </div>
  );
}

/** The step an app's setup on this computer is waiting on, under its name. */
function StepsLine({ slug }: { slug: string }) {
  const step = useAppSteps(slug)?.find((each) => each.state === "next");
  return step ? (
    <span className="text-xs leading-4 text-muted-foreground">{step.text}</span>
  ) : null;
}

/**
 * An app's steps on this computer, asked for again whenever the window
 * comes back to the front, since the person takes them in another app.
 */
function useAppSteps(slug: string) {
  return useQuery(
    rpcClient.apps.steps.queryOptions({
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
      className={cn(!primary && "text-foreground")}
      onClick={() => {
        appWindow?.openScreen(`/apps/${slug}`, {
          gesture: "split",
          ...(askedIn !== undefined && {
            from: { chat: askedIn, kind: "chat" },
          }),
        });
      }}
      size="sm"
      variant={primary ? "brand" : "outline"}
    >
      {started ? "Continue" : "Set up"}
    </Button>
  );
}

/**
 * Takes the tab of the group on screen already on a web app's site, such as
 * the one the agent opened before it asked, as the app's sign-in page, so
 * the bar over it has Done and the row has Done signing in even when the
 * person signs in there without pressing the row's Sign in. Draws nothing.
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
  const { isWaiting, opened, tabOnSite } = useSiteSignIn({
    askedIn,
    name,
    slug,
  });
  const adopt = useEffectEvent((tab: string) => {
    opened(tab);
  });
  useEffect(() => {
    if (!isWaiting && tabOnSite !== undefined) {
      adopt(tabOnSite);
    }
  }, [isWaiting, tabOnSite]);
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
    line: (status: RowStatus, name: string): ReactNode => {
      switch (status) {
        case "connected": {
          return "Grok plan connected";
        }
        case "waiting": {
          return <SignInWaitingLine where={signIn?.waitingIn ?? "app"} />;
        }
        case "declined": {
          return "Skipped";
        }
        default: {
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

/**
 * The Grok plan's sign-in, from a row asking for it, which opens in a tab of
 * the window where it can. The chat it was asked in hears how it went, the
 * card folded or not. An account disabled in Settings is enabled instead.
 */
function GrokPlanSignIn({
  askedIn,
  slug,
}: {
  askedIn: ChatId | undefined;
  slug: string;
}) {
  const shell = useContext(WindowContext);
  const signIn = useOptionalPlanSignIns()?.grok;
  const { disabled } = useGrokPlan();
  if (disabled !== undefined) {
    return <EnableGrokAccount id={disabled.id} />;
  }
  if (shell === null || signIn === undefined) {
    return null;
  }
  const isBusy = signIn.phase !== "idle";
  return (
    <SignInButton
      busy={isBusy}
      canSignInHere={shell.browser !== null}
      first="app"
      onCancel={signIn.cancel}
      onCopyLink={() => {
        signIn.start({
          accountId: undefined,
          ...(askedIn === undefined ? {} : { askedIn }),
          forApp: slug,
          openPage: shell.openPage,
          where: "link",
        });
      }}
      onStart={(where) => {
        signIn.start({
          accountId: undefined,
          ...(askedIn === undefined ? {} : { askedIn }),
          forApp: slug,
          openPage: shell.openPage,
          where: shell.browser === null ? "external" : where,
        });
      }}
      waiting={isBusy}
    />
  );
}
