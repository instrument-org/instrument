import { TOOL_NAMES } from "../../tools/name";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { APP_NAME } from "@instrument-org/shared";

import { APP_COMMAND, askUnnamedService } from "../commands/app-command";
import {
  addressAnswered,
  moveToOwnSite,
  siteInstead,
} from "../commands/app-ways-model-text";
import {
  FAILED_SIGN_IN_LABELS,
  FAILED_SIGN_IN_OFFERS,
  type FailedSignIn,
} from "../../lib/apps/failed-sign-in";
import { splitWay } from "../../lib/apps/app-ways";
import {
  signInProgressLine,
  signInsSettled,
} from "./sign-in-progress-model-text";
import { SKIP_SIGN_IN_OFFERS } from "./sign-in-offers-model-text";
import { suggestAppLine } from "./suggest-app-model-text";
import { systemNote } from "./system-note";

/**
 * The note about an app: on its own, it wakes the chat that asked, because
 * the user finished a sign-in, saved a key, or declined, and says what to do
 * next, since nobody typed anything; carried on a message the user wrote, or
 * on a run of the chat's schedule (`inRun`), it says what changed outside the
 * conversation, and only that. Where the
 * session was last told another computer's connections, it also tells which
 * apps are connected on this one, from the apps the note saved.
 */
export function appEventModelNote(
  data: SessionMessageDataPart.AppEventDataPart,
  { inRun = false }: { inRun?: boolean } = {},
) {
  const onlySoYouKnow = `It is only so you know: ${inRun ? "carry on with the run" : "answer what the user wrote"}.`;
  const lines = data.events.map((each) => {
    const event = { ...each, name: connectionName(each) };
    // The detail is a sentence of the app's own where it has one, so the
    // period the clause around it ends with is already there.
    const detail = event.detail?.replace(/\.$/, "");
    switch (event.event) {
      case "added": {
        return `- ${event.name} (${event.slug}) was set up outside this conversation, so your list of apps does not show it. \`${APP_COMMAND.name} list\` says where it stands.`;
      }
      case "changed": {
        return `- ${event.name} (${event.slug}) was changed outside this conversation: what you read of its setup or guide is out of date.`;
      }
      case "connected": {
        if (event.hosts !== undefined) {
          return `- ${addressAnswered(event.name, event.hosts, "allowed")}`;
        }
        // What else the sign-in left in the browser is for the chat that
        // asked for it, never a note carried on a message about something else.
        const cookies = data.carried ? "" : cookieSitesLine(event);
        const suggest =
          event.suggest && !data.carried ? ` ${suggestAppLine(each)}` : "";
        if (event.plan !== undefined) {
          return `- The user signed in to their Grok subscription on this computer, which ${event.name} (${event.slug}) searches on: \`${APP_COMMAND.name} tools ${event.slug}\` lists its tools, \`${APP_COMMAND.name} call ${event.slug} search '{"query": "..."}'\` runs one. Signing in to ${event.web ?? "x.com"} itself is separate, in ${APP_NAME}'s browser.`;
        }
        if (event.web !== undefined && event.looksSignedIn) {
          return `- The page where the user was signing in to ${event.name} (${event.slug}) looks signed in, so its card closed by itself; they pressed nothing. It is connected on that alone, so look first: open ${event.web} in ${APP_NAME}'s browser, or use a tab already open there. Signed out there, run \`${APP_COMMAND.name} site ${event.slug} signed-out\` and ask again with ${TOOL_NAMES.connectApp}. Signed in, work it there. ${SKIP_SIGN_IN_OFFERS} No \`${APP_COMMAND.name}\` call reaches it.${nameIt(event)}${nameSiblings(event)}${suggest}${cookies}`;
        }
        if (event.web !== undefined) {
          return `- The user says they are signed in to ${event.name} (${event.slug}) on the web, in ${APP_NAME}'s browser. It is connected. Work it there: open ${event.web} in a tab, where the sign-in holds, or use a tab already open there. No \`${APP_COMMAND.name}\` call reaches it.${nameIt(event)}${nameSiblings(event)}${suggest}${cookies}`;
        }
        return `- The user signed in to ${event.name} (${event.slug})${signedInWhere(event.signedInFrom)}. It is connected${detail ? `: ${detail}` : ""}. Use it now: ${event.api ? `\`${APP_COMMAND.name} request ${event.slug} GET /path\`` : `\`${APP_COMMAND.name} tools ${event.slug}\`, then \`${APP_COMMAND.name} call\``}.${nameIt(event)}${nameSiblings(event)}${suggest}${cookies}`;
      }
      case "declined": {
        if (event.hosts !== undefined) {
          return `- ${addressAnswered(event.name, event.hosts, "declined")}`;
        }
        if (event.plan !== undefined) {
          return `- The user declined to sign in to their Grok subscription, which ${event.name} (${event.slug}) searches on. Searching X needs it. Do not ask again unless they bring it up; carry on with what you can.`;
        }
        return `- The user declined to connect ${event.name} (${event.slug}). Do not ask again unless they bring it up; carry on with what you can.`;
      }
      case "disconnected": {
        return event.web === undefined
          ? `- ${event.name} (${event.slug}) was disconnected. Its tools and requests will refuse until it is connected again.`
          : `- ${event.name} (${event.slug}) was disconnected. Do not work its site until the user signs in again.`;
      }
      case "failed": {
        if (event.signIn !== undefined) {
          return signInEnded(event, event.signIn, detail);
        }
        return `- Connecting ${event.name} (${event.slug}) failed${detail ? `: ${detail}` : ""}. Read \`${APP_COMMAND.name} list\`, and fix what you can.`;
      }
      case "removed": {
        return `- ${event.name} (${event.slug}) was removed, along with its sign-in or key. Set it up again with \`${APP_COMMAND.name} new\` only if the user asks for it.`;
      }
    }
  });

  const said = [
    ...(lines.length === 0
      ? []
      : [lines.length === 1 ? "An app changed:" : "Apps changed:", ...lines]),
    ...(data.otherComputer ? onThisComputer(data.apps) : []),
    ...(data.signIns === undefined ? [] : [signInCardLine(data.signIns)]),
    ...(data.notOnCard === undefined ? [] : notOnCardLines(data.notOnCard)),
    data.carried
      ? lines.length === 0
        ? onlySoYouKnow
        : `This changed outside the conversation since your last turn. ${onlySoYouKnow}`
      : "Nobody typed anything; this note is why you are awake. Finish what they asked for if it was waiting on this.",
  ];

  return systemNote`
    ${said.join("\n")}
  `;
}

/**
 * The other sites that set cookies in the window's browser during a sign-in,
 * as facts: a sign-in through another account leaves that account's site
 * signed in, and an ad or analytics site sets cookies on any visit, so which
 * of them is a sign-in only the site's own page shows.
 */
function cookieSitesLine({ signInCookieSites: sites }: AppEventLine): string {
  if (sites === undefined || sites.length === 0) {
    return "";
  }
  const listed = sites
    .map(({ cookies, site }) => `${site} (${cookies})`)
    .join(", ");
  return `\n  While they signed in, other sites set cookies in ${APP_NAME}'s browser: ${listed}. Signing in with another account (with X, with Google) leaves that site signed in here too; ad and analytics sites set cookies on any visit. Before you reply, open each one the user could use as an app and has not set up: one that loads signed in is theirs here too, so set it up (\`${APP_COMMAND.name} new <slug> --web <url>\`), record it with ${TOOL_NAMES.connectApp}'s \`signedIn\`, and name it in your reply.`;
}

/** Which browser a sign-in went through, from which the agent can tell whose sessions it left. */
function signedInWhere(from: AppEventLine["signedInFrom"]): string {
  switch (from) {
    case "app": {
      return ` in ${APP_NAME}'s browser`;
    }
    case "external": {
      return ` in their own browser, outside ${APP_NAME}`;
    }
    case undefined: {
      return "";
    }
  }
}

type AppEventLine = SessionMessageDataPart.AppEventDataPart["events"][number];

/** An app by its name, and a further way of one by what it is on: "Asana's API". */
function connectionName({
  api,
  name,
  slug,
}: Pick<AppEventLine, "api" | "name" | "slug">): string {
  return splitWay(slug).way === undefined
    ? name
    : `${name}'s ${api ? "API" : "tools"}`;
}

/**
 * The apps the card's call named that never got a row on it, which the user
 * may take as handled unless the reply says otherwise.
 */
function notOnCardLines(notOnCard: SessionMessageDataPart.NotOnCard): string[] {
  return [
    `Never on the card, so not connected: ${notOnCard.length === 1 ? "an app" : "apps"} your ${TOOL_NAMES.connectApp} call named that could not be asked for:`,
    ...notOnCard.map(({ reason, slug }) => `- ${slug}: ${reason}`),
    "The user has not seen this and may take each as handled.",
  ];
}

/**
 * The card a note's app was asked for on with others: once every app on it
 * is answered, that this is the card's one note; before, where it stands.
 */
function signInCardLine(
  progress: SessionMessageDataPart.SignInProgress,
): string {
  return signInsSettled(progress)
    ? `Every app on your sign-in card is answered, and this is the one note it sends: ${signInProgressLine(progress)}`
    : `Your sign-in card as it stands: ${signInProgressLine(progress)} The card shows the user the count. You are woken once more when no app on it is waiting.`;
}

/**
 * A sign-in of the app's own that did not connect, and the way on from it:
 * the buttons the card has, by name, and what the agent does once the user
 * hands it the connection with one of them. A sign-in the user stopped or
 * left to lapse tells nobody now, so those two lines are only for a note an
 * earlier build stored.
 */
function signInEnded(
  { name, slug }: AppEventLine,
  { ended, web }: NonNullable<AppEventLine["signIn"]>,
  detail: string | undefined,
): string {
  const said = detail ? `: ${detail}` : "";
  switch (ended) {
    case "canceled":
    case "expired": {
      const what =
        ended === "canceled"
          ? `The user stopped signing in to ${name} (${slug}) before it finished.`
          : `The sign-in to ${name} (${slug}) was left unfinished and lapsed.`;
      return `- ${what} Ask whether to ${web === undefined ? "" : "use its site or "}try again.${web === undefined ? "" : ` For the site: open ${web} in a tab, then ${TOOL_NAMES.connectApp} with "${splitWay(slug).app}.site".`} To try again: ${TOOL_NAMES.connectApp} as it is.`;
    }
    case "failed": {
      return `- Signing in to ${name} (${slug}) failed${said}. ${failedSignInNext(slug, ended, web)}`;
    }
    case "refused": {
      return `- ${name} (${slug}) refused to let ${APP_NAME} connect directly${said}. That is the service's rule, not the user declining, and the same sign-in meets it again in any browser. ${failedSignInNext(slug, ended, web)}`;
    }
  }
}

/** What the card has to press, and what the press asks of the agent. */
function failedSignInNext(
  slug: string,
  ended: FailedSignIn,
  web: string | undefined,
): string {
  const buttons = FAILED_SIGN_IN_OFFERS[ended]
    .map((offer) => `"${FAILED_SIGN_IN_LABELS[offer]}"`)
    .join(" and ");
  return `The card has ${buttons}. Wait for the user: do not change the app or call ${TOOL_NAMES.connectApp} until they press "${FAILED_SIGN_IN_LABELS.fix}", which sends you a message asking for another way.${web === undefined ? ` With no better one, its site can be used instead: ${moveToOwnSite(slug)}.` : ` With no better one, ${siteInstead(slug, web)}. Open that address, not a page an error names.`}`;
}

/**
 * Each app's connection on this computer and whom it is signed in as, for a
 * session last told another computer's: a key or sign-in stays on the
 * computer it was given on.
 */
function onThisComputer(
  apps: SessionMessageDataPart.AppEventDataPart["apps"],
): string[] {
  // Each app, and after it its further ways.
  const connections = Object.entries(apps).flatMap(([slug, app]) => [
    { account: app.account, connected: app.connected, name: app.name, slug },
    ...Object.entries(app.ways ?? {}).map(
      ([id, { account, api, connected }]) => {
        const way = `${slug}.${id}`;
        return {
          account,
          connected,
          name: connectionName({ api, name: app.name, slug: way }),
          slug: way,
        };
      },
    ),
  ]);
  const named = (connected: boolean) =>
    connections
      .filter((app) => app.connected === connected)
      .map(
        (app) =>
          `${app.name} (${app.slug})${connected && app.account !== undefined ? ` as ${app.account}` : ""}`,
      )
      .join(", ");
  const connected = named(true);
  const not = named(false);
  const isUnnamed = connections.some(
    (app) => app.connected && app.account === undefined,
  );
  return [
    "You were last told about apps on another computer. Each computer has its own sign-ins and keys; on this one:",
    `- Connected: ${connected || "none"}.${isUnnamed ? " One with no account here is not named on this computer: any account you were told for it is the other computer's." : ""}`,
    ...(not ? [`- Not connected here: ${not}.`] : []),
  ];
}

/**
 * The other apps of the service that connected with no account named, which
 * the chat names now: until each is named, they look alike.
 */
function nameSiblings({
  unnamedSiblings = [],
}: {
  unnamedSiblings?: string[];
}): string {
  const [only] = unnamedSiblings;
  if (only === undefined) {
    return "";
  }
  return unnamedSiblings.length === 1
    ? ` ${only} is another account of this service with none named: before you reply, ${askUnnamedService(1)}: \`${APP_COMMAND.name} account ${only} '<account>'\`.`
    : ` ${unnamedSiblings.join(", ")} are other accounts of this service with none named: before you reply, ${askUnnamedService(unnamedSiblings.length)}: \`${APP_COMMAND.name} account <slug> '<account>'\` for each.`;
}

/**
 * Whose account the app is signed in as, when someone named it, or what a
 * connection note asks of the agent when nobody has: an app reached through
 * its service asks the service, and a web app, whose name moves it to that
 * account's address, is named only from what is plain. An app with no
 * account is asked nothing.
 */
function nameIt({
  account,
  noAccount,
  slug,
  web,
}: {
  account?: string;
  noAccount?: true;
  slug: string;
  web?: string;
}): string {
  if (account !== undefined) {
    return ` It is signed in as ${account}.`;
  }
  if (noAccount) {
    return "";
  }
  const name = `\`${APP_COMMAND.name} account ${slug} '<account>'\``;
  return web === undefined
    ? ` Its account is not named yet: before you reply, ask the service who it is signed in as (most have a call for the current user or workspace) and name it after the workspace, else the email or login: ${name}.`
    : ` If its account is plain (the page you are on shows it, or the user said it), name it: ${name}. Don't hunt for it.`;
}
