import { APP_NAME } from "@instrument-org/shared";
import { TOOL_NAMES } from "../../tools/name";
import { INSTRUMENT_COMMAND } from "./instrument-command";

/**
 * The name and one-line description of the `instrument app` command, kept apart from the
 * command itself so prompt text and model notes can name it without importing
 * the workspace machinery the command runs against.
 */
export const APP_COMMAND = {
  description:
    "Reach the services connected to this workspace: look one up in the directory, set it up, test it until it connects, then list and call its tools or make requests. `instrument app help` prints the full surface.",
  name: `${INSTRUMENT_COMMAND.name} app`,
  summary: "Connect services and call their tools.",
  word: "app",
} as const;

/** How a task hands on an app that needs setting up, connecting or changing. */
const NAME_IT_IN_YOUR_NEEDS =
  "End your last message with a needs fence naming the app and what it needs (set up, connected, or changed); the chat does it and sends you on.";

/**
 * What a task is told about an app it cannot use until it is set up or the
 * user connects it: every chat uses the workspace's apps, so only the chat
 * the person talks to changes them and asks for a sign-in or a key.
 */
export const APPS_ARE_THE_CHATS = `Setting up and connecting apps is the chat's. ${NAME_IT_IN_YOUR_NEEDS}`;

/** Why a task's setup word changes nothing. */
export const APP_SETUP_IS_THE_CHATS = `only the chat sets up and changes apps, since every chat uses them. ${NAME_IT_IN_YOUR_NEEDS}`;

/**
 * A web app with no sign-in recorded on this computer, as its row in the list
 * every chat starts with says it: what that may mean is said once under the
 * list (`WEB_APPS_UNCHECKED`), however many rows it marks.
 */
export const WEB_APP_UNCHECKED = "not checked on this computer yet";

/** What a web app marked not checked may mean, said once under the list every chat starts with. */
export const WEB_APPS_UNCHECKED = `For a web app marked ${WEB_APP_UNCHECKED}, the user may already be signed in on its site in ${APP_NAME}'s browser.`;

/**
 * A web app with no sign-in recorded on this computer, to a chat about to use
 * it: nothing sees a session in the browser, so the page the site loads says
 * whether the user is signed in, and a card is for a site that loads signed
 * out.
 */
export const WEB_APP_NOT_SIGNED_IN = `not checked on this computer yet. Open its site in a tab and look: if it loads signed in, call ${TOOL_NAMES.connectApp} with it in \`signedIn\`, which records that and shows no card, and carry on there; if it loads signed out, ask with ${TOOL_NAMES.connectApp}`;

/**
 * A web app whose sites the in-app browser keeps nothing for
 * (`webSignInStanding`), so no sign-in can be there and looking at the
 * site would only show it signed out: the card is asked for at once.
 */
export function noSignInInBrowser(url: string): string {
  const host = URL.parse(url)?.host ?? url;
  return `${APP_NAME}'s browser has no cookies or site data for ${host} yet, so the user is not signed in there: ask with ${TOOL_NAMES.connectApp} now, without opening the site to check`;
}

/**
 * An app whose own sign-in lapsed while its site may still be signed in, in
 * the list every chat starts with and when a call is refused: where it
 * stands, and with `nextSteps` what to do. The site is the way in until a
 * chat needs what only the sign-in gives, so the card waits for that.
 * `seen` is what was last recorded of the site on this computer.
 */
export function lapsedSignInOnSite({
  nextSteps,
  seen,
  site,
  slug,
}: {
  nextSteps: boolean;
  seen: "signed-in" | "signed-out" | undefined;
  site: string;
  slug: string;
}): string {
  const record = `\`${APP_COMMAND.name} site ${slug} signed-in\` or \`signed-out\``;
  if (seen === "signed-in") {
    return nextSteps
      ? `its sign-in needs the user again, but ${site} loaded signed in in ${APP_NAME}'s browser: work there, and ask with ${TOOL_NAMES.connectApp} only for what the site can't do`
      : `its sign-in needs the user again; ${site} loaded signed in in ${APP_NAME}'s browser`;
  }
  return nextSteps
    ? `its sign-in needs the user again, and ${site} may still be signed in in ${APP_NAME}'s browser. Open it in a tab; once it loads, before anything else there, record what you saw with ${record}. Signed in, work there, and ask with ${TOOL_NAMES.connectApp} only for what the site can't do; signed out, ask with ${TOOL_NAMES.connectApp}`
    : `its sign-in needs the user again; ${site} may still be signed in in ${APP_NAME}'s browser`;
}

/**
 * Why a command is not set up as an app: it is the server the service's own
 * app ships inside itself, so a card asking for the command would never be
 * done.
 */
export function appServerNotCommand(
  service: { name: string; slug: string },
  command: string,
): string {
  return `${command} is the MCP server inside the ${service.name} app, which ${APP_NAME} starts itself, not a command run in bash. Set it up with the line \`${APP_COMMAND.name} catalog ${service.slug}\` gives.`;
}

/**
 * Said once under the list every chat starts with: the guides are not in
 * the context, so each is read where it is before its app is first used,
 * a web app's before its site is opened.
 */
export const READ_THE_GUIDE_FIRST = `Before first using an app, read its guide: \`${APP_COMMAND.name} guide <app>\`, printed whole. It says how the app is worked and what earlier chats found out. A web app's guide comes before opening its site.`;

/**
 * The folders on this computer that the apps in the list keep in step, which
 * the user allowed, said once under the list every chat starts with.
 */
export function cloudFoldersHere(
  folders: { app: string; path: string }[],
): string {
  return `On this computer, allowed for every chat: ${folders.map(({ app, path }) => `${app}'s files at \`${path}\``).join(", ")}. Find, read and change those files there with the shell and file tools, with no sign-in and no guide to read. Use the app itself only for what the folder can't do, such as a sharing link or a file that isn't in it. A Google Docs, Sheets or Slides file in a folder is only a link to the document.`;
}

/**
 * What the list every chat starts with asks of the connected web apps it
 * marks as not named, said once under it: named only from a page that
 * already shows the account, since naming one can move it to that
 * account's address.
 */
export const WEB_ACCOUNT_NOT_NAMED = `A web app marked account not named: name it only once a page of it you are on shows the account plainly (a name or email in the header or account menu), before you reply, with \`${APP_COMMAND.name} account <app> '<account>'\`, which may move it to that account's own address, as it should. Never go looking for it.`;

/**
 * What the list every chat starts with asks of a Google web app it marks as
 * any Google account here, said once under it after the accounts: which account a
 * change goes to is the user's to say, and a site whose address picks no
 * account writes as whichever its account menu last picked, the page and a
 * script's requests alike.
 */
export const GOOGLE_ACCOUNTS_HERE = `A Google web app marked any Google account here may be signed in as any of them. Before a change in one whose account is not named, ask the user which, and name it with \`${APP_COMMAND.name} account <app> '<account>'\`. One whose address picks no account opens as whichever its account menu last picked: before a change, check the menu shows the named account and switch there if not (that switches it for the user too, so say so), and send a script's requests as that account, never a fixed one (on YouTube, \`x-goog-authuser\` is the page's \`ytcfg.get('SESSION_INDEX')\`).`;

/** What a listing says of the name the user gave an app's account, which is how they mean it. */
export function accountCalled(name: string): string {
  return `the user calls this account "${name}"`;
}

/**
 * What an app's guide says where the service has more accounts here, each an
 * app of its own: a request naming only the service may mean any of them.
 */
export function serviceAccounts(
  service: string,
  accounts: { called?: string; label?: string; slug: string }[],
): string {
  const listed = accounts.map(({ called, label, slug }) => {
    const said = [
      label ?? "account not named",
      ...(called === undefined ? [] : [accountCalled(called)]),
    ];
    return `${slug} (${said.join(", ")})`;
  });
  return `The user has ${accounts.length} ${service} accounts here, each an app of its own: ${listed.join(", ")}. Unless the user's words or the chat say which account is meant, a request about ${service} is about all of them, and so is a link in a message that says only "${service}", whichever app it goes to: to look something up, ask each connected one and say which account each answer is from. Make a change only in the account it belongs in, looking in each to find out.`;
}

/** The user's Google accounts here, named once under the list every chat starts with, and what a row marked with them asks. */
export function googleAccountsHere(accounts: string[]): string {
  return `The user's Google accounts here: ${accounts.join(", ")}. ${GOOGLE_ACCOUNTS_HERE}`;
}

/**
 * How a chat names the account of an app reached through its service, or of
 * `count` of them: the service says who it is signed in as.
 */
export function askUnnamedService(count: number): string {
  return `ask ${count === 1 ? "its service" : "each one's service"} who it is signed in as (most have a call for the current user or workspace) and name ${count === 1 ? "it" : "each"} after the workspace, else the email or login`;
}
