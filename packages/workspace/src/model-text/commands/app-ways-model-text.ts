import { APP_NAME } from "@instrument-org/shared";
import { TOOL_NAMES } from "../../tools/name";
import { splitWay } from "../../lib/apps/app-ways";
import { APP_COMMAND } from "./app-command";

/**
 * One app, several ways in: what the agent reads of the ways an app has
 * beside the one it is using, and of one it does not have yet.
 */

/**
 * Where each connection of an app with several stands, as the end of its row
 * in a list: `tools, connected; API, not connected`.
 */
export function severalStandings(
  connections: readonly { reach: string; said: readonly string[] }[],
): string {
  return connections
    .map(({ reach, said }) => [reach, ...said].join(", "))
    .join("; ");
}

/** The mark on an app whose connections are signed in here under different names. */
export const DIFFERENT_ACCOUNTS = "different accounts";

/** What an app is reached by, as a call names it: requests, or a server's tools. */
export type Reached = "api" | "tools";

const REACH_WORD = { api: "API", tools: "tools" } as const;

/** The command that uses a connection, as it is printed to be run. */
function useOf(slug: string, reach: Reached): string {
  return reach === "api"
    ? `\`${APP_COMMAND.name} request ${slug} GET /path\``
    : `\`${APP_COMMAND.name} tools ${slug}\``;
}

/** A connection of an app that works here. */
export type WorkingConnection =
  | { command: string; reach: "command" }
  | { reach: Reached; slug: string }
  | { reach: "site"; url: string };

function workingAs(connection: WorkingConnection): string {
  switch (connection.reach) {
    case "command": {
      return `its command, run in bash as \`${connection.command}\``;
    }
    case "site": {
      return `its site, worked in a tab at ${connection.url}`;
    }
    case "api":
    case "tools": {
      const { reach, slug } = connection;
      return `${slug.includes(".") ? slug : `its ${REACH_WORD[reach]}`} (${useOf(slug, reach)})`;
    }
  }
}

/** What the user does on the card for a connection. */
export type UserGives =
  | { again?: boolean; keyName: string | undefined; kind: "key" }
  | { kind: "allow" }
  | { kind: "sign-in" }
  | { kind: "steps" };

function userDoes(gives: UserGives): string {
  switch (gives.kind) {
    case "allow": {
      return "the user allows its server to run on this computer";
    }
    case "key": {
      const key = gives.keyName ?? "key";
      const named = `${/^[aeiou]/i.test(key) ? "an" : "a"} ${key}`;
      return gives.again || gives.keyName === undefined
        ? `the user pastes ${named} for it`
        : `the user makes ${named} and pastes it`;
    }
    case "sign-in": {
      return "the user signs in";
    }
    case "steps": {
      return "its card has the steps the user takes on this computer";
    }
  }
}

/** A card that connects what an app lacks. */
export interface AskStep {
  gives: UserGives;
  /** Whether nothing of it is set up yet. */
  isNew?: boolean;
  kind: "ask";
  /**
   * An API the directory has, whose endpoints are read before it is asked
   * for. `adds` is a few things it does that the app's other connections do
   * not, so it is never said as all of them.
   */
  listed?: { adds: string | undefined };
  slug: string;
}

/** The one thing that would connect what an app lacks. */
export type NextStep =
  /** Nothing the directory has: set up by hand. */
  | {
      auth: string;
      endpoint: string | undefined;
      kind: "add";
      slug: string;
    }
  | AskStep
  | { kind: "barred"; service: string; slug: string }
  | { kind: "declined" }
  /** Its guide first, without which no card goes up. */
  | { app: string; kind: "guide"; slug: string }
  /** Its service refuses the sign-in, which any browser meets again. */
  | { kind: "site"; slug: string; url: string }
  | { kind: "test"; slug: string };

/** How a task hands the step on, which only the chat can take. */
export function inNeeds(slug: string): string {
  return `Name "${slug}" in the needs fence that ends your last message.`;
}

/** The same where nothing says yet that the work needs it. */
function inNeedsIfNeeded(slug: string): string {
  return `Where the work needs it: ${lowerFirst(inNeeds(slug))}`;
}

/**
 * What was reached for: the kind, a connection by a name of its own, a name
 * the app has nothing under, or a connection of the other kind.
 */
export type Missing =
  | { kind: "none"; reach: Reached }
  | { kind: "not-connected"; slug: string }
  | { kind: "unknown"; slug: string }
  | { is: Reached; kind: "other-kind"; slug: string };

function whatIsMissing(app: string, missing: Missing): string {
  switch (missing.kind) {
    case "none": {
      return `"${app}" has no ${REACH_WORD[missing.reach]} connected`;
    }
    case "not-connected": {
      return `"${missing.slug}" is not connected`;
    }
    case "other-kind": {
      return `"${missing.slug}" is ${missing.is === "api" ? "an API, which has no tools" : "a server with tools, which takes no requests"}`;
    }
    case "unknown": {
      return `"${app}" has no connection "${missing.slug}"`;
    }
  }
}

/** What a request or a tool call is told where the app has no such connection working. */
export function reachRefusal({
  app,
  connected,
  missing,
  role,
  site,
  steps,
  why,
}: {
  app: string;
  connected: readonly WorkingConnection[];
  missing: Missing;
  role: "chat" | "task";
  site: SiteToTry | undefined;
  /** What connects what is missing or, where nothing does and nothing of the app works, the app as it is set up. */
  steps: readonly { next: NextStep; to: string }[];
  /** Why one that is set up does not work. */
  why: string | undefined;
}): string {
  return [
    `${whatIsMissing(app, missing)}${why === undefined ? "" : `: ${why.replace(/\.$/, "")}`}.`,
    ...(connected.length === 0
      ? []
      : [`Connected: ${connected.map(workingAs).join("; ")}.`]),
    ...(site === undefined ? [] : [`Also: ${siteInTab(app, site)}`]),
    ...steps.map(({ next, to }) =>
      site !== undefined && site.seen !== "signed-out" && isSignInAgain(next)
        ? siteFirst(next, role)
        : toConnect(to, next, role),
    ),
  ].join("\n");
}

/** Whether a step is the user signing in to what they had set up, which its site may do without. */
function isSignInAgain(next: NextStep): next is AskStep {
  return next.kind === "ask" && next.gives.kind === "sign-in" && !next.isNew;
}

/** Signing in again, after the site that may be signed in already. */
function siteFirst(next: AskStep, role: "chat" | "task"): string {
  return `Signed in there, do the work there. Only where the site is signed out or can't do the job: ${role === "task" ? lowerFirst(inNeeds(next.slug)) : asking(next)}`;
}

/** How `it` comes to be connected: the exact step, for the chat to take or a task to hand on. */
function toConnect(it: string, next: NextStep, role: "chat" | "task"): string {
  if (next.kind === "declined") {
    return `The user turned down ${it}. Ask again only if they bring it up.`;
  }
  if (next.kind === "barred") {
    return apiBarred(next, role);
  }
  const { listed } = next.kind === "ask" ? next : {};
  const first =
    listed === undefined
      ? ""
      : `${listed.adds === undefined ? "" : `${upperFirst(it)} can also ${someOf(listed.adds)}. `}Read ${endpointsOf(next.slug)}, which lists its main endpoints, before you ask for it. `;
  if (role === "task") {
    return next.kind === "add"
      ? `Where the service has an API the work needs: ${lowerFirst(inNeeds(next.slug))}`
      : `${first}${inNeeds(next.slug)}`;
  }
  switch (next.kind) {
    case "add": {
      return `Where the service has an API the work needs: ${addByHand(next)}`;
    }
    case "ask": {
      return `${first}To ${next.isNew ? "add" : "connect"} ${first === "" ? it : "it"}: ${asking(next)}`;
    }
    case "guide": {
      return `To connect ${it}: write its guide first, \`${APP_COMMAND.name} guide ${next.app} <<'EOF'\` with the whole guide on stdin, then ${TOOL_NAMES.connectApp} with "${next.slug}".`;
    }
    case "site": {
      return `The service refuses to let ${APP_NAME} connect to ${it}, but ${siteInstead(next.slug, next.url)}.`;
    }
    case "test": {
      return `To connect ${it} again: \`${APP_COMMAND.name} test ${next.slug}\`.`;
    }
  }
}

function asking({ gives, slug }: AskStep): string {
  return `${TOOL_NAMES.connectApp} with "${slug}"; ${userDoes(gives)}.`;
}

/** Where a listed API's endpoints are read, connected or not. */
function endpointsOf(slug: string): string {
  return `\`${APP_COMMAND.name} guide ${slug}\``;
}

/** What the directory says an API adds, as the examples it is. */
function someOf(adds: string): string {
  return `${lowerFirst(adds)}, among other things`;
}

function addByHand({
  auth,
  endpoint,
  slug,
}: Pick<
  Extract<NextStep, { kind: "add" }>,
  "auth" | "endpoint" | "slug"
>): string {
  return `\`${APP_COMMAND.name} new ${slug} --api ${endpoint ?? "<base-url>"} --auth ${auth} --test <path>\`, then ${TOOL_NAMES.connectApp} with "${slug}".`;
}

/** A service's own site, and what was last seen of a sign-in there. */
export interface SiteToTry {
  seen: "signed-in" | "signed-out" | undefined;
  url: string;
}

/** A service's site beside an app's connections, where the user may be signed in already. */
function siteInTab(app: string, { seen, url }: SiteToTry): string {
  const record = `Once it loads, before anything else there, a sign-in included, record what you saw with \`${APP_COMMAND.name} site ${app} signed-in\` or \`signed-out\`.`;
  switch (seen) {
    case "signed-in": {
      return `${url} in a tab, which last loaded signed in.`;
    }
    case "signed-out": {
      return `${url} in a tab, which last loaded signed out.`;
    }
    case undefined: {
      return `${url} in a tab, where the user may be signed in. ${record}`;
    }
  }
}

/** The way on from a sign-in that will not take: the service's own site, by the name the app itself goes by. */
export function siteInstead(name: string, url: string): string {
  return `its site can be used instead: open ${url} in a tab, then ${TOOL_NAMES.connectApp} with "${splitWay(name).app}.site"`;
}

/** What an app whose own sign-in is gone needs, and what is left where that fails too. */
export function signInAgain(name: string, site: string | undefined): string {
  return `The user has to sign in again: ${TOOL_NAMES.connectApp} with "${name}".${site === undefined ? "" : ` If that sign-in fails or is refused, ${siteInstead(name, site)}.`}`;
}

/** What a sign-in client the server turns away leaves, which signing in again meets too. */
export function clientRefusedNext(
  name: string,
  site: string | undefined,
): string {
  return `The server refuses ${APP_NAME}'s sign-in client, so signing in again meets the same refusal.${site === undefined ? "" : ` For this, ${siteInstead(name, site)}.`}`;
}

/** After a key's test was refused, for one that may do less than the test asks. */
export function narrowerKey(name: string): string {
  return `If the key works for something narrower, point the test at a path it may read: \`${APP_COMMAND.name} setup ${name}\`.`;
}

/** What `connect_app` answers for the site of an app that is set up another way. */
export function siteIsBeside({
  name,
  notConnected = false,
  seen = false,
  slug,
  url,
}: {
  name: string;
  /** Whether the app itself is not connected on this computer. */
  notConnected?: boolean | undefined;
  /** Whether the site was just recorded as signed in. */
  seen?: boolean | undefined;
  slug: string;
  url: string;
}): string {
  const app = notConnected
    ? `${name} itself is not connected on this computer and is left as it is. Its site is ${url} in a tab.`
    : `${name} stays connected as it is, and its site is beside it: ${url} in a tab.`;
  return `${app} ${
    seen
      ? "The site is recorded as signed in: carry on there."
      : `Once it loads, record what you saw with \`${APP_COMMAND.name} site ${slug} signed-in\` or \`signed-out\`; signed out, ask the user to sign in on the page.`
  }`;
}

/** How an app that has connected nowhere goes to a site only the agent knows. */
export function moveToOwnSite(slug: string): string {
  return `\`${APP_COMMAND.name} new ${slug} --web <the service's site> --force\`, then ${TOOL_NAMES.connectApp} with "${slug}"`;
}

/** Why an app's site is not asked for, and what stands in for it. */
export function noSiteKnown(
  { name, slug }: { name: string; slug: string },
  { unconnected }: { unconnected: boolean },
): string {
  return `No site is known for ${name}. ${
    unconnected
      ? `Where the service has one: ${moveToOwnSite(slug)}.`
      : "Where the service has one, open it in a tab: that needs no connecting."
  }`;
}

/** How a service nothing here knows is set up before it is asked for. */
export function setUpFirst(slug: string): string {
  return `Look up how it is reached, set it up (\`${APP_COMMAND.name} new ${slug} --name '<Name>' --mcp <url>\`, or \`--api <base-url> --auth bearer --test <path>\`, or \`--web <url>\`), then ask.`;
}

/** Why a way of an app is not set up by asking for it, and the line that does. */
export function wayNotListed(
  { name, slug }: { name: string; slug: string },
  way: string,
): string {
  const named = `${slug}.${way}`;
  const line = (flags: string) =>
    `\`${APP_COMMAND.name} new ${named} ${flags}\``;
  const api = line("--api <base-url> --auth bearer --test <path>");
  const server = line("--mcp <url>");
  return `The directory has no ${way === "api" ? "API" : way === "tools" ? "server with tools" : `"${way}"`} for ${name}. Where the service has one, ${way === "api" ? api : way === "tools" ? server : `${api} or ${server}`} sets it up; then ask for "${named}".`;
}

/** An app that has two or more connections of a kind and none it goes by. */
export function nameOne(
  app: string,
  reach: Reached,
  slugs: readonly string[],
): string {
  return `"${app}" has more than one ${reach === "api" ? "API" : "server"}, so name the one you mean: ${slugs.map((slug) => useOf(slug, reach)).join(", ")}.`;
}

/** What a task does about an app nothing here is set up as. */
export function missingInTask(message: string, slug: string): string {
  return `${message} ${inNeedsIfNeeded(slug)}`;
}

/** A service the directory has and nobody set up. */
export function notSetUp(slug: string, name: string, role: "chat" | "task") {
  return `${name} is not set up. ${
    role === "chat"
      ? `${TOOL_NAMES.connectApp} with "${slug}" sets it up and asks the user for what it needs.`
      : inNeeds(slug)
  }`;
}

/** The same for one that asking for it by name does not set up. */
export function notSetUpByName(slug: string, name: string): string {
  return `${name} is not set up: \`${APP_COMMAND.name} catalog ${slug}\` says how it is.`;
}

/** What else reaches an app's service, beside the connection in use. */
export function otherWaysText({
  api,
  app,
  connected,
  name,
  reach,
  role,
  site,
}: {
  /** The service's API, not connected. */
  api: NextStep | undefined;
  app: string;
  connected: readonly WorkingConnection[];
  name: string;
  /** What is in use. */
  reach: Reached;
  role: "chat" | "task";
  site: SiteToTry | undefined;
}): string | undefined {
  const lines = [
    ...connected.map((connection) =>
      connection.reach === "api" || connection.reach === "tools"
        ? `${connection.slug.includes(".") ? connection.slug : `${name}'s ${REACH_WORD[connection.reach]}`}, connected: ${useOf(connection.slug, connection.reach)}.`
        : `${name}: ${workingAs(connection)}.`,
    ),
    ...(api === undefined ? [] : [apiBeside(name, api, role)]),
    ...(site === undefined ? [] : [siteInTab(app, site)]),
  ];
  return lines.length === 0
    ? undefined
    : `${reach === "tools" ? "What these tools do not cover:" : "What this API does not cover:"}\n${lines.map((line) => `- ${line}`).join("\n")}\n`;
}

function apiBeside(
  name: string,
  next: NextStep,
  role: "chat" | "task",
): string {
  if (next.kind === "declined") {
    return `${name}'s API: the user turned it down. Ask again only if they bring it up.`;
  }
  const { listed } = next.kind === "ask" ? next : {};
  const adds = listed?.adds === undefined ? "" : `: ${someOf(listed.adds)}`;
  const read =
    listed === undefined
      ? ""
      : ` If these tools can't do the job, see ${endpointsOf(next.slug)} for its main endpoints.`;
  const step =
    role === "task"
      ? inNeedsIfNeeded(next.slug)
      : next.kind === "ask"
        ? toConnectIt(next)
        : toConnect("its API", next, role);
  return `${name}'s API, not connected${adds}.${read} ${step}`;
}

function toConnectIt(next: AskStep): string {
  return `To connect it: ${asking(next)}`;
}

/** What ends the endpoints of an API nobody has added, read before it is asked for. */
export function apiNotAdded(
  name: string,
  next: AskStep,
  role: "chat" | "task",
): string {
  return `${name}'s API is not connected. ${role === "chat" ? toConnectIt(next) : inNeedsIfNeeded(next.slug)}`;
}

function lowerFirst(text: string): string {
  return `${text.slice(0, 1).toLowerCase()}${text.slice(1)}`;
}

function upperFirst(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
}

/**
 * The API of a service that bars asking people for its key. A key the user
 * brings up is theirs to use, so how one is set up is said beside it.
 */
export function apiBarred(
  { service, slug }: { service: string; slug: string },
  role: "chat" | "task" = "chat",
): string {
  return `${barsKeys(service)}, so never ask the user for one.${
    role === "chat"
      ? ` Only where they say they have a key and want it used: ${addByHand({ auth: "bearer", endpoint: undefined, slug })}`
      : ""
  }`;
}

function barsKeys(service: string): string {
  return `${service}'s terms bar asking people for a key to its API`;
}

/** What setting one up by hand says all the same. */
export function onlyTheirOwnKey(service: string): string {
  return `${barsKeys(service)}: go on only where the user said they have one and want it used.`;
}

/** The API a service has beside what it is set up on, in its directory entry. */
export function apiInEntry(next: AskStep, role: "chat" | "task"): string {
  const adds = next.listed?.adds;
  return `${adds === undefined ? "" : `${someOf(adds)}. `}${endpointsOf(next.slug)} lists its main endpoints. ${role === "chat" ? asking(next) : inNeedsIfNeeded(next.slug)}`;
}

/** How a service is set up from its directory entry alone. */
export function connectByName(slug: string): string {
  return `${TOOL_NAMES.connectApp} with "${slug}", with nothing to set up first`;
}

/** What a request by an app's further API takes, which comes before the first: where it is, and what the directory says of it. */
export function apiReference({
  app,
  conventions,
  endpoints,
  url,
}: {
  app: string;
  conventions: string | undefined;
  endpoints: string | undefined;
  url: string;
}): string {
  const section = (title: string, text: string | undefined) =>
    text === undefined ? "" : `\n## ${title}\n\n${text}\n`;
  return `Its API is at ${url}: \`${APP_COMMAND.name} request ${app} GET /path\`, a body after the path: \`POST /path '<json>'\`.\n${section("Endpoints", endpoints)}${section("Conventions", conventions)}`;
}

/** Where what an app's further API takes is read, beside the app's guide. */
export function guideOfWay(slug: string): string {
  return `What a request to ${slug} takes: \`${APP_COMMAND.name} guide ${slug}\`.`;
}

/** Where what a further API the directory does not have takes is kept. */
export function writeInGuide(app: string): string {
  return `What its requests take belongs in the app's guide: \`${APP_COMMAND.name} guide ${app}\` prints it, and the same with the whole guide on stdin writes it.`;
}

/** Why a connection is not set up beside an app there is none of. */
export function noAppBeside(slug: string, listed: boolean): string {
  const { app } = splitWay(slug);
  return `"${slug}" goes beside the app "${app}", and no app is "${app}". ${
    listed
      ? `${TOOL_NAMES.connectApp} with "${app}" sets it up`
      : `Give this line "${app}" and --name '<Name>', and it is the app`
  }.`;
}

/** Why a way is not added: the app reaches that address already, under the name given. */
export function reachedAlready(name: string, at: string): string {
  return `"${name}" is already set up at ${at}, so there is nothing to add: use it, or change it with \`${APP_COMMAND.name} setup ${name}\`.`;
}

/**
 * Why a request to an address the app's key does not go to was not sent, and
 * how the key comes to go there, which only the user allows. `address` is
 * the origin it named, where a key could go there at all.
 */
export function addressRefused({
  address,
  app,
  declined,
  name,
  origins,
  role,
  sends,
}: {
  address: string | undefined;
  app: string;
  /** The user turned the address down before. */
  declined: boolean;
  /** The service's own name. */
  name: string;
  origins: readonly string[];
  role: "chat" | "task";
  /** What the app's requests carry. */
  sends: "key" | "nothing" | "sign-in";
}): string {
  const goes =
    sends === "nothing"
      ? `Requests to ${app} go`
      : `The ${sends} for ${app} goes`;
  const ask =
    sends !== "key" || address === undefined
      ? ""
      : declined
        ? ` The user turned down sending it to ${address}; ask again only if they bring it up.`
        : ` If ${name}'s docs say its key is used at ${address}, ${
            role === "chat"
              ? `ask: ${TOOL_NAMES.connectApp} with addresses ${JSON.stringify([{ app, address }])}.`
              : `only the chat can ask the user: name ${app} and that address in the needs fence that ends your last message.`
          }`;
  return `${goes} only to ${origins.join(" and ")}.${ask} A link the service gave you that carries its own signature takes no key: use curl.`;
}

/** Why an app's key is not asked to go anywhere further: its requests send none that was pasted. */
export function noKeyToSend(app: string): string {
  return `"${app}" has no saved key to send there. Its sign-in goes only to the addresses the directory lists.`;
}

/** Addresses no key is sent to, whoever allows it. */
export function notAKeyAddress(addresses: readonly string[]): string {
  return `A key goes only to an https address with no username in it, and never to this computer, so ${addresses.map((address) => `"${address}"`).join(" and ")} can't take it. Give each as the service's docs have it, like https://uploads.example.com.`;
}

/** What `connect_app` answers for addresses the key goes to already. */
export function keyGoesThere(name: string, hosts: readonly string[]): string {
  return `${name}'s key already goes to ${hosts.join(" and ")}.`;
}

/** What `connect_app` answers once its card asks for a key. */
export function keyCardUp(name: string): string {
  return `A card asking the user for a key for ${name} is in the conversation. Your turn ended on it. The key is tested when they save it, and the note says whether it works. Do not poll.`;
}

/** What `connect_app` answers once its card asks to send a saved key further. */
export function addressCardUp(name: string, hosts: readonly string[]): string {
  return `A card asking the user to let ${name}'s key go to ${hosts.join(" and ")} is in the conversation. Your turn ended on it, and you are woken with a note when they answer. Do not poll.`;
}

/** What the user said of an app's saved key going to further addresses, in the note that wakes the chat. */
export function addressAnswered(
  name: string,
  hosts: readonly string[],
  answer: "allowed" | "declined",
): string {
  const where = hosts.join(" and ");
  return answer === "allowed"
    ? `The user allowed ${name}'s key at ${where}. Send the request again.`
    : `The user turned down sending ${name}'s key to ${where}. ${name} works as before; do not ask again unless they bring it up.`;
}

/** The service's other addresses the app's requests reach with its key. */
export function alsoAt(app: string, hosts: readonly string[]): string {
  return `Its key is sent at ${hosts.join(" and ")} too: give \`${APP_COMMAND.name} request ${app}\` the full URL there in place of a path.`;
}
