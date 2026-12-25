import { TOOL_NAMES } from "../../tools/name";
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

/** How the API beside an app's tools is used, connected. */
export function apiConnected(app: string): string {
  return `Its API, connected too: \`${APP_COMMAND.name} request ${app} GET /path\`, whose guide comes with the first request.`;
}

/** The API beside an app's tools, set up and not connected, or listed and not set up. */
export function apiToAsk(app: string, key: string | undefined): string {
  return `Its API, not connected. Where the tools can't do the work, call ${TOOL_NAMES.connectApp} with "${app}.api": that sets it up and shows the user where to make ${key === undefined ? "the key" : `the ${key}`} and paste it, with nothing for you to do first. It stays the same app.`;
}

/** The API beside an app's tools, where nothing here knows whether there is one. */
export function apiToAdd(app: string): string {
  return `Its API, where the service has one: \`${APP_COMMAND.name} new ${app}.api --api <base-url> --auth bearer --test /me\` adds it to this app, then ${TOOL_NAMES.connectApp} asks for its key.`;
}

/** The API of a service that bars asking people for its key. */
export function apiBarred(service: string): string {
  return `${service}'s terms bar asking people for a key to its API, so its API is not a way to do this. Never ask the user for one.`;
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

/** Why a way is not added: the app reaches that address already, under the name given. */
export function reachedAlready(name: string, at: string): string {
  return `"${name}" is already set up at ${at}, so there is nothing to add: use it, or change it with \`${APP_COMMAND.name} setup ${name}\`.`;
}

/** What opens the list of an app's other ways, after its tools. */
export const OTHER_WAYS =
  "What these tools do not cover is done another way, before saying it cannot be done:";

/** A service's own site beside its tools, where the user may be signed in already. */
export function siteBeside(app: string, site: string): string {
  return `Its site, ${site}, in a tab, where the user may be signed in. Once it loads, before anything else there, a sign-in included, record what you saw with \`${APP_COMMAND.name} site ${app} signed-in\` or \`signed-out\`.`;
}

/** Why a call reached for a way the app has not got, with how to get it. */
export function wayMissing({
  app,
  has,
  offer,
}: {
  app: string;
  has: string;
  offer: string;
}): string {
  return `"${app}" is reached by its ${has} so far. ${offer}`;
}

/** The server's tools beside an app reached another way, listed and not set up. */
export function toolsToAsk(app: string): string {
  return `Its service has a server with tools: ask for it with ${TOOL_NAMES.connectApp} naming "${app}.tools"; it stays the same app.`;
}

/** The same where the directory lists no server. */
export function toolsToAdd(app: string): string {
  return `The directory lists no server with tools for it. Where the service has one, \`${APP_COMMAND.name} new ${app}.tools --mcp <url>\` adds it to this app.`;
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
