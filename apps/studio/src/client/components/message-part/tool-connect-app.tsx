import { stripInlineMarkdown } from "@instrument-org/shared/strip-markdown";
import {
  ChatBox,
  ChatBoxActions,
  ChatBoxHead,
  ChatBoxIcon,
  ChatBoxLine,
} from "@/client/components/chat-box";
import { Button } from "@/client/components/ui/button";
import { AccountIcon } from "@/client/components/window/account-mark";
import { AppIcon } from "@/client/components/window/app-icon";
import {
  findApp,
  useAppsBySlug,
} from "@/client/components/window/apps-by-slug";
import { WindowContext } from "@/client/components/window/context";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import {
  keyMayGoLine,
  SEND_KEYS_TITLE,
  sendKeyRow,
  sendKeyTitle,
} from "@instrument-org/shared/key-address-copy";
import {
  askedAppNames,
  askedAppRow,
  askedOnCard,
  type CardRow,
  type CardRowAsk,
  type ConnectAppResult,
  connectAppResults,
  type ChatId,
  isSameRow,
  type SessionMessagePart,
  type SignInAsk,
  splitWay,
} from "@instrument-org/workspace/client";
import { PlugsConnectedIcon } from "@phosphor-icons/react/PlugsConnected";
import { skipToken, useMutation, useQuery } from "@tanstack/react-query";
import { unique } from "radashi";
import { useContext } from "react";

import { ToolCardSection } from "./tool-card";
import { useAskedApps } from "./asked-apps";
import { furtherWords } from "./further-connection";
import { keyToSend } from "./key-address-row";
import { ConnectAppCard, ConnectedLine } from "./tool-connect-app-card";

type ConnectAppPart = Extract<
  SessionMessagePart.ToolPart,
  { type: "tool-connect_app" }
>;

/**
 * The card that asks the user for the one thing only they can give an app: a
 * sign-in (on the service's own site, for a web app), or a key. Drawn from the call that asked, but its state is the
 * app's connection record, so it says what happened wherever it is seen and
 * long after the call returned. The agent hears the outcome as a note, never
 * the credential.
 */
export function ToolConnectApp({ part }: { part: ConnectAppPart }) {
  const names = useAskedApps();
  const chatId = useContext(WindowContext)?.chatId;
  // The sign-in this call put up, still up or not, which says the computer
  // that asked: signing in happens there alone, where its sign-ins and keys
  // are, so another computer's call never offers this one's controls.
  const signIn = useQuery(
    chatId === undefined
      ? { queryFn: skipToken, queryKey: ["no-chat-sign-in"] }
      : rpcClient.workspace.chats.live.signIn.experimental_liveOptions({
          input: { id: chatId, partId: part.metadata.id },
        }),
  );
  // Nothing until the call returns: a placeholder while it streams in would
  // show for a moment and go before the card comes up.
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- a part read back from older records may have no input
  if (part.state !== "output-available" || !part.input) {
    return null;
  }
  const results = connectAppResults(part.output);
  const askedAgain = signIn.data?.askedAgain ?? [];
  // A row a later card asks for is shown there alone.
  const isHere = (row: CardRowAsk) =>
    !askedAgain.some((again) => isSameRow(again, row));
  const onCard = askedOnCard(part.output);
  const rows = onCard.filter(isHere);
  const written = stripInlineMarkdown(part.input.reason);
  // The model wrote the reason for every app it named, so it is shown only
  // when each of them has a row: one the call could not ask for, or found
  // connected, is not on the card for the line to speak of.
  const reason = results.every(({ slug }) =>
    rows.some((row) => row.slug === slug),
  )
    ? written
    : undefined;
  if (chatId !== undefined) {
    // Which computer asked is not known yet: neither card, rather than
    // controls that might be the wrong computer's.
    if (signIn.data === undefined) {
      return null;
    }
    if (rows.length === 0 && onCard.length > 0) {
      return null;
    }
    if (signIn.data !== null && !signIn.data.here) {
      return (
        <RemoteSignInCard
          ask={{ ...signIn.data, apps: signIn.data.apps.filter(isHere) }}
          chatId={chatId}
          rows={rows}
          reason={reason}
        />
      );
    }
  }

  // One card for every app that needs the user, however many. An app that
  // wanted no sign-in has no row beside others, but on its own it says so.
  const asked = results.find((result) => result.state === "asked");
  if (rows.length > 0 || asked !== undefined) {
    return (
      <ConnectAppCard
        {...(signIn.data && { asked: signIn.data.apps })}
        isLive={signIn.data?.live === true}
        isMovedPast={signIn.data ? !signIn.data.live : false}
        reason={reason ?? (rows.length === 0 ? written : undefined)}
        rows={rows.length > 0 || asked === undefined ? rows : [asked]}
      />
    );
  }
  // An app's site worked beside it asks nothing of the person and says
  // nothing of whether the app itself is connected.
  const told = results.filter(
    (result) => result.state !== "connected" || result.url === undefined,
  );
  if (told.length === 0) {
    return null;
  }
  return (
    <ChatBox className="overflow-hidden p-0">
      <ToolCardSection collapsedHeight={256}>
        {told.map((result) => (
          <p
            className="text-[13px] leading-5 text-muted-foreground"
            key={result.slug}
          >
            {result.state === "failure"
              ? result.message
              : `${names.said(result)} is already connected.`}
          </p>
        ))}
      </ToolCardSection>
    </ChatBox>
  );
}

/**
 * A sign-in card another computer put up: its rows as that computer last
 * wrote them, since signing in happens there, where its sign-ins and keys
 * are. This device may say Not now to the whole card. Once every app on it is
 * answered, only a line for each connected one is left.
 */
function RemoteSignInCard({
  ask: written,
  chatId,
  reason,
  rows,
}: {
  ask: SignInAsk & { live: boolean };
  chatId: ChatId;
  reason: string | undefined;
  /** The call's rows, which say what it asked of each app, for the title the asking computer shows. */
  rows: CardRow[];
}) {
  const drawn = useAppsBySlug();
  const names = useAskedApps();
  const ask = {
    ...written,
    apps: written.apps.map((app) => ({ ...app, name: names.nameOf(app) })),
  };
  const [only] = ask.apps;
  const row = rows.find((each) => only !== undefined && isSameRow(each, only));
  // An app moved to the web signs in there, as the asking computer reads it
  // from the app's folder, which syncs.
  const listed = useQuery(
    rpcClient.workspace.apps.live.list.experimental_liveOptions(),
  ).data;
  const onWeb =
    listed?.apps.find((entry) => entry.slug === only?.slug)?.type === "web";
  const kind = onWeb ? "web" : (row?.kind ?? "sign-in");
  const askedApps = ask.apps
    .filter((app) => app.hosts === undefined)
    .map(names.asked);
  const appNames = askedAppNames(askedApps);
  const wordsOf = (app: (typeof ask.apps)[number]) => {
    const asked = rows.find((each) => isSameRow(each, app));
    return app.hosts === undefined && asked !== undefined
      ? furtherWords({ ...asked, name: app.name }, findApp(listed, app.slug))
      : undefined;
  };
  const keyOf = (app: (typeof ask.apps)[number]) =>
    app.hosts &&
    keyToSend({ ...app, hosts: app.hosts }, findApp(listed, app.slug));
  const onlyKey = ask.apps.length === 1 && only ? keyOf(only) : undefined;
  const decline = useMutation(
    rpcClient.workspace.chats.declineSignIn.mutationOptions({
      onError: (error: Error) => {
        toast.error("Couldn’t send your answer", { cause: error });
      },
    }),
  );
  // One app is the box itself, its name in the title; a plan's title names
  // the plan, so its app keeps a row.
  const alone =
    ask.apps.length === 1 && only?.plan === undefined ? only : undefined;
  const markOf = (slug: string) => (
    <AccountIcon face={drawn.get(slug)?.face}>
      <AppIcon
        className="size-4.5"
        icon={drawn.get(slug)?.icon}
        name={ask.apps.find((app) => app.slug === slug)?.name}
        site={
          drawn.get(slug)?.site ?? rows.find((each) => each.slug === slug)?.site
        }
        size="sm"
      />
    </AccountIcon>
  );
  if (
    !ask.live &&
    ask.apps.every(
      ({ standing }) => standing === "connected" || standing === "declined",
    )
  ) {
    return ask.apps
      .filter(({ standing }) => standing === "connected")
      .map((app) => {
        const key = keyOf(app);
        return (
          <ConnectedLine
            icon={
              <AccountIcon face={drawn.get(app.slug)?.face}>
                <AppIcon
                  icon={drawn.get(app.slug)?.icon}
                  name={app.name}
                  site={
                    drawn.get(app.slug)?.site ??
                    rows.find((each) => each.slug === app.slug)?.site
                  }
                  size="sm"
                />
              </AccountIcon>
            }
            key={[app.slug, ...(app.hosts ?? [])].join(" ")}
            line={
              key
                ? keyMayGoLine(key)
                : (wordsOf(app)?.added ??
                  `Connected ${app.plan === undefined ? names.said(app) : "your Grok subscription"}`)
            }
          />
        );
      });
  }
  return (
    <ChatBox>
      <ChatBoxHead
        icon={alone === undefined ? <PlugsConnectedIcon /> : markOf(alone.slug)}
        title={
          onlyKey ? (
            <span className="wrap-anywhere">{sendKeyTitle(onlyKey)}</span>
          ) : appNames.length === 0 ? (
            SEND_KEYS_TITLE
          ) : ask.apps.length > 1 ? (
            `Connect ${appNames.length === 1 ? (appNames[0] ?? "the app") : `${unique(askedApps.map(({ slug }) => splitWay(slug).app)).length} apps`}`
          ) : only?.plan === undefined ? (
            ((only && wordsOf(only)?.ask) ??
            connectTitle(kind, appNames[0] ?? "the app", ask.computer))
          ) : (
            "Connect your Grok subscription"
          )
        }
      >
        {reason === undefined ? null : <ChatBoxLine>{reason}</ChatBoxLine>}
        {alone === undefined ? null : (
          <ChatBoxLine>{remoteRowLine(alone)}</ChatBoxLine>
        )}
      </ChatBoxHead>
      {alone === undefined ? (
        <div className="mt-1.5 ml-7.5 flex flex-col divide-y divide-border">
          {ask.apps.map((app) => {
            const key = keyOf(app);
            return (
              <div
                className="flex items-center gap-2.5 py-2.5"
                key={[app.slug, ...(app.hosts ?? [])].join(" ")}
              >
                <ChatBoxIcon>{markOf(app.slug)}</ChatBoxIcon>
                <span
                  className={cn(
                    "min-w-0 flex-1 text-[13px] leading-5 font-medium",
                    key ? "wrap-anywhere" : "truncate",
                  )}
                >
                  {key
                    ? sendKeyRow(key)
                    : (wordsOf(app)?.row ??
                      askedAppRow(names.asked(app), askedApps))}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {remoteRowLine(app)}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}
      {ask.live ? (
        <ChatBoxActions
          className={cn(alone === undefined && "mt-1.5")}
          start={
            <span className="text-xs text-muted-foreground">
              {ask.answered
                ? `You chose Not now on ${ask.answered.by}. Waiting for ${ask.computer} to come online.`
                : `You can ${appNames.length === 0 ? "allow it" : "sign in"} on ${ask.computer}.`}
            </span>
          }
        >
          {ask.answerable ? (
            <Button
              disabled={decline.isPending}
              onClick={() => {
                decline.mutate({ askId: ask.id, id: chatId });
              }}
              size="compact"
              variant="ghost-muted"
            >
              Not now
            </Button>
          ) : null}
        </ChatBoxActions>
      ) : null}
    </ChatBox>
  );
}

/** A phrase to open a title with: "Another Mercury account". An app's own name stays as it is. */
function capitalized(name: string): string {
  return name.replace(/^another /, "Another ");
}

/** A one-app card's title, the same on every computer: what the app needs. */
function connectTitle(
  kind: Extract<ConnectAppResult, { state: "asked" }>["kind"],
  name: string,
  computer: string,
): string {
  switch (kind) {
    case "sign-in": {
      return `Sign in to ${name}`;
    }
    case "web": {
      return `Sign in to ${name} on the web`;
    }
    case "key": {
      return `${capitalized(name)} needs a key`;
    }
    case "run": {
      return `${capitalized(name)} runs on ${computer}`;
    }
    case "none":
    case "steps":
    default: {
      return `Connect ${name}`;
    }
  }
}

/** Where a row of another computer's sign-in stands, as that computer last wrote it. */
function remoteRowLine(app: {
  account?: string;
  hosts?: string[];
  standing: string;
}): string {
  switch (app.standing) {
    case "connected": {
      if (app.hosts !== undefined) {
        return "Allowed";
      }
      return app.account === undefined
        ? "Connected"
        : `Connected as ${app.account}`;
    }
    case "declined": {
      return "Skipped";
    }
    case "failed": {
      return "The sign-in didn’t go through.";
    }
    default: {
      return app.hosts === undefined ? "Not signed in yet" : "Not allowed yet";
    }
  }
}
