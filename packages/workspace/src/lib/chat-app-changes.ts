import { type WorkspaceAppsConfig } from "../types";
import { ok, safeTry } from "neverthrow";

import { type SessionHistory } from "./records/fold";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { type ToldApps, type ToldWay } from "../schemas/told";
import { accountHere } from "./apps/account";
import { splitWay } from "./apps/app-ways";
import { type AppConnection, isConnected } from "./apps/connection";
import { connectionsAsMacosSays } from "./apps/mac-app";
import { signsInDirectly } from "./apps/site";
import {
  type AppInfo,
  appFingerprint,
  listApps,
  waysByApp,
  withWays,
} from "./apps/store";
import { ChatReads } from "./chat-reads";
import { baselineRecorded, partsAfter } from "./last-told";
import { workspacePlaces } from "./workspace-places";

type ToldApp = ToldApps[string];
type AppEventLine = SessionMessageDataPart.AppEventDataPart["events"][number];

/** The workspace's apps as a chat's agent is told about them: each one's name and whether it is connected on this computer, its further ways with it. */
export async function currentChatApps(
  apps: Pick<WorkspaceAppsConfig, "connections">,
): Promise<ToldApps> {
  const { deviceId } = workspacePlaces();
  const { apps: present } = await listApps();
  const everyWay = await withWays(present);
  const waysOf = waysByApp(everyWay);
  const connections = await connectionsAsMacosSays(
    everyWay,
    await apps.connections.list(),
  );
  return Object.fromEntries(
    await Promise.all(
      present.map(
        async (app): Promise<[string, ToldApps[string]]> => [
          app.slug,
          {
            ...accountOf(app, connections[app.slug]),
            connected: isConnected(connections[app.slug], app.manifestHash),
            device: deviceId,
            fingerprint: await appFingerprint(app.slug),
            name: app.name,
            ...signedInFromOf(app, connections[app.slug]),
            ...toldWays(waysOf.get(app.slug) ?? [], connections),
            ...(app.manifest.type === "web" ? { web: app.manifest.url } : {}),
          },
        ],
      ),
    ),
  );
}

function toldWays(
  ways: readonly AppInfo[],
  connections: Record<string, AppConnection>,
): Pick<ToldApp, "ways"> {
  return ways.length === 0
    ? {}
    : {
        ways: Object.fromEntries(
          ways.map((way): [string, ToldWay] => [
            splitWay(way.slug).way ?? way.slug,
            {
              ...accountOf(way, connections[way.slug]),
              ...(way.manifest.type === "api" ? { api: true } : {}),
              connected: isConnected(connections[way.slug], way.manifestHash),
            },
          ]),
        ),
      };
}

function accountOf(app: AppInfo, connection: AppConnection | undefined) {
  const account = accountHere(app, connection);
  return account === undefined ? {} : { account };
}

function signedInFromOf(app: AppInfo, connection: AppConnection | undefined) {
  return signsInDirectly(app.manifest) && connection?.signedInFrom
    ? { signedInFrom: connection.signedInFrom }
    : {};
}

/**
 * The apps the chat's agent was last told of: what its baseline listed, then
 * for each app note since the apps as that note left them, and what the
 * session's own turns did to apps laid over that. Undefined where the
 * session has no baseline that recorded them.
 */
export function lastToldApps(history: SessionHistory): ToldApps | undefined {
  const recorded = baselineRecorded(history, "apps");
  if (recorded === undefined) {
    return undefined;
  }
  return partsAfter(
    history.messages,
    ["data-appEvent", "data-setupChanges"],
    recorded.writtenAt,
  ).reduce<ToldApps>((told, part) => {
    if (part.type === "data-appEvent") {
      return part.data.apps;
    }
    const own = part.data.told?.apps;
    if (own === undefined) {
      return told;
    }
    const next = { ...told };
    for (const [slug, app] of Object.entries(own)) {
      if (app === null) {
        delete next[slug];
      } else {
        next[slug] = app;
      }
    }
    return next;
  }, recorded.value);
}

/**
 * Diffs the workspace's apps against what the chat's agent last heard
 * (`lastToldApps`). Returns a `data-appEvent` part, marked as carried on a
 * message about something else, for the apps connected, disconnected, or removed since,
 * holding the apps as they now stand; undefined where there is no baseline
 * yet or nothing changed.
 *
 * The standing list is in the session context, written once. A change the
 * user makes outside the conversation (a disconnect or a removal on the
 * app's page) must not wake the chat and start work nobody asked for, so it
 * waits here for the next thing the user writes, or the chat's next
 * scheduled run.
 */
export async function detectChatAppChanges({
  apps,
  history,
  messageId,
  sessionId,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  /** The session's history the note is worked out from; see `newMessage`. */
  history: SessionHistory;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  const told = lastToldApps(history);
  // Missing before the session's first baseline, which lists the apps as
  // they stand.
  if (told === undefined) {
    return undefined;
  }
  const current = await currentChatApps(apps);
  const events = appEventsBetween(told, current);
  const otherComputer = toldOnOtherComputer(told, current);
  if (events.length === 0 && !otherComputer) {
    return undefined;
  }
  return {
    data: {
      apps: current,
      carried: true,
      events,
      ...(otherComputer && { otherComputer }),
    },
    metadata: {
      createdAt: new Date(),
      id: StoreId.newPartId(),
      messageId,
      sessionId,
    },
    type: "data-appEvent",
  };
}

/**
 * The note that wakes a chat with the user's answer to an app it asked for:
 * the answer, then every other change since the chat's session was last told
 * of its apps, so the apps the note saves as told are the apps it told.
 */
export function appWakeNote({
  apps,
  chatId,
  events,
  notOnCard,
  sessionId,
  signIns,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  chatId: ChatId;
  events: SessionMessageDataPart.AppEventDataPart["events"];
  sessionId: StoreId.Session;
  signIns?: SessionMessageDataPart.SignInProgress;
  notOnCard?: SessionMessageDataPart.NotOnCard;
}) {
  return safeTry<SessionMessageDataPart.AppEventDataPart, Error>(
    async function* () {
      const told = lastToldApps(
        yield* ChatReads.history({ chatId, sessionId }),
      );
      const current = await currentChatApps(apps);
      // An answer about an app's key at a further address says nothing of
      // the app itself.
      const answered = new Set(
        events.flatMap(({ hosts, slug }) => (hosts ? [] : [slug])),
      );
      const since =
        told === undefined
          ? []
          : appEventsBetween(told, current).filter(
              (event) => !answered.has(event.slug),
            );
      const otherComputer =
        told !== undefined && toldOnOtherComputer(told, current);
      return ok({
        apps: current,
        events: [...events, ...since],
        ...(otherComputer && { otherComputer }),
        ...(signIns === undefined ? {} : { signIns }),
        ...(notOnCard === undefined ? {} : { notOnCard }),
      });
    },
  );
}

/**
 * Whether an app the session was told of had its connection read on another
 * computer than the one `current` was read on, which says nothing of this
 * computer's: the note then tells this computer's whole (`otherComputer`).
 */
function toldOnOtherComputer(told: ToldApps, current: ToldApps): boolean {
  return Object.entries(current).some(
    ([slug, now]) =>
      told[slug] !== undefined && told[slug].device !== now.device,
  );
}

/**
 * What changed between two readings of the apps, as the events a chat is
 * told: an app gone is removed, one that lost its connection is
 * disconnected, one that gained it, or is not signed in as whom it was
 * (disconnected and signed in again between messages), is connected, a new
 * one not connected yet is added, and one whose folder holds something else
 * is changed. A further way of an app that is there on either side is told
 * as an app is, under its own name (`asana.api`). What the conversation's
 * own turn did is told already (`appsToldByTurn`).
 *
 * A connection is compared only between two readings on one computer: one
 * computer's against another's is no change at all (`toldOnOtherComputer`).
 */
export function appEventsBetween(
  before: ToldApps,
  after: ToldApps,
): AppEventLine[] {
  const events: AppEventLine[] = [];
  for (const [slug, was] of Object.entries(before)) {
    const now = after[slug];
    const sameComputer = now?.device === was.device;
    if (now === undefined) {
      events.push({ event: "removed", name: was.name, slug });
    } else if (sameComputer && was.connected && !now.connected) {
      events.push({
        event: "disconnected",
        name: now.name,
        slug,
        ...(now.web ? { web: now.web } : {}),
      });
    } else if (
      was.fingerprint !== now.fingerprint &&
      (!sameComputer || was.connected === now.connected) &&
      !signedInAnew(was, now)
    ) {
      events.push({ event: "changed", name: now.name, slug });
    }
  }
  for (const [slug, now] of Object.entries(after)) {
    const was = before[slug];
    if (!now.connected && was === undefined) {
      events.push({ event: "added", name: now.name, slug });
    } else if (
      now.connected &&
      (was === undefined ||
        (was.device === now.device && !was.connected) ||
        signedInAnew(was, now))
    ) {
      events.push({
        ...(now.account ? { account: now.account } : {}),
        event: "connected",
        name: now.name,
        ...(now.signedInFrom ? { signedInFrom: now.signedInFrom } : {}),
        slug,
        ...(now.web ? { web: now.web } : {}),
      });
    }
    events.push(...wayEventsBetween(slug, was, now));
  }
  return events;
}

/** What changed between two readings of one app's further ways (`appEventsBetween`). */
function wayEventsBetween(
  app: string,
  was: ToldApp | undefined,
  now: ToldApp,
): AppEventLine[] {
  const sameComputer = was === undefined || was.device === now.device;
  const before = was?.ways ?? {};
  const after = now.ways ?? {};
  const ids = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...ids].flatMap((id): AppEventLine[] => {
    const then = before[id];
    const current = after[id];
    const named = {
      ...((current ?? then)?.api && { api: true as const }),
      name: now.name,
      slug: `${app}.${id}`,
    };
    if (current === undefined) {
      // One waiting to connect is its computer's alone, so another computer
      // not having it says nothing.
      return sameComputer || then?.connected === true
        ? [{ ...named, event: "removed" }]
        : [];
    }
    if (then === undefined) {
      return [connectedOrAdded(named, current)];
    }
    if (!sameComputer) {
      return [];
    }
    if (then.connected && !current.connected) {
      return [{ ...named, event: "disconnected" }];
    }
    return current.connected &&
      (!then.connected || isAnotherAccount(then, current))
      ? [connectedOrAdded(named, current)]
      : [];
  });
}

function connectedOrAdded(
  named: Pick<AppEventLine, "api" | "name" | "slug">,
  { account, connected }: ToldWay,
): AppEventLine {
  return connected
    ? { ...named, ...(account && { account }), event: "connected" }
    : { ...named, event: "added" };
}

/** Whether an app the session was told an account of is connected here as another, or as one not named yet. */
function signedInAnew(was: ToldApp, now: ToldApp): boolean {
  return (
    was.device === now.device &&
    was.connected &&
    now.connected &&
    isAnotherAccount(was, now)
  );
}

function isAnotherAccount(was: ToldWay, now: ToldWay): boolean {
  return was.account !== undefined && was.account !== now.account;
}

/**
 * What the conversation's own turn did to apps (by their slugs), as
 * the agent now knows them, for the turn's `data-setupChanges` part to carry
 * so the next message does not tell the agent what it did itself: each such
 * app as it stands, and `null` for one told before that is gone. Only those
 * apps: a change made elsewhere meanwhile is still news.
 */
export async function appsToldByTurn({
  apps,
  slugs,
  told,
}: {
  apps: Pick<WorkspaceAppsConfig, "connections">;
  slugs: readonly string[];
  /** What the session was told before the turn (`lastToldApps`). */
  told: ToldApps | undefined;
}): Promise<Record<string, ToldApps[string] | null> | undefined> {
  if (slugs.length === 0 || told === undefined) {
    return undefined;
  }
  const current = await currentChatApps(apps);
  const changed: Record<string, ToldApps[string] | null> = {};
  // A further way of an app is told with it.
  for (const slug of new Set(slugs.map((each) => splitWay(each).app))) {
    const app = current[slug];
    if (app !== undefined) {
      changed[slug] = app;
    } else if (told[slug] !== undefined) {
      changed[slug] = null;
    }
  }
  return changed;
}
