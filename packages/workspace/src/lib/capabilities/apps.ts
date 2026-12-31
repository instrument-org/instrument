import { type WorkspaceAppsConfig } from "../../types";
import { TOOL_NAMES } from "../../tools/name";
import { APP_NAME, withoutUnseen } from "@instrument-org/shared";
import ms from "ms";
import { AsyncResource } from "node:async_hooks";
import path from "node:path";
import { isPlainObject } from "radashi";
import { z } from "zod";

import { isConnected } from "../apps/connection";
import { accountHere } from "../apps/account";
import { isMcpManifest } from "../apps/manifest";
import { bundledMacApp } from "../apps/bundled-mac-app";
import {
  callNeedsAutomation,
  connectionsAsMacosSays,
  toolOnlyControlsApp,
  toolReachesApp,
  macosRefusalCard,
  withReadableFiles,
  withWritableFolders,
} from "../apps/mac-app";
import { cutText } from "../cut-note";
import {
  computerSettingChanges,
  settingChangedIn,
} from "../computer-settings/host";
import { macosRefusalIn } from "../mac-apps/refusal";
import { recordSettingChange, type SettingChange } from "../setting-changes";
import { appClosedInSettings, type MacApp } from "../permissions/apps";
import { macosAppGate } from "../permissions/macos";
import {
  keyAddress,
  keyOrigins,
  redactorFor,
  requireAppKeys,
} from "../apps/credential-origin";
import { KeyFileError } from "../model-access/key-store";
import {
  anyAppGuideHandedOver,
  appGuideHandedOver,
  recordAppGuideHandOff,
} from "../apps/guide-hand-off";
import {
  type FileAnswer,
  keepAppFile,
  recordAppBeside,
  recordAppGuideBeside,
  recordAppPage,
  recordFileAnswer,
  saveAppFile,
} from "../apps/kept-files";
import { type AnswerFile, wordsBesides } from "../apps/mcp/answer";
import {
  callMcpTool,
  callUnanswered,
  clientRefused,
  listMcpResources,
  listMcpTools,
  mcpArgumentProblem,
  mcpToolSpelledLike,
  type McpServerGuidance,
  readMcpResource,
  tooManyRequests,
} from "../apps/mcp/client";
import { withSlackPageCards } from "../apps/slack-page-cards";
import { noteServerGuidance, notedServerGuidance } from "../apps/mcp/guidance";
import { withAppMcpClient } from "../apps/mcp/run";
import { AppPausedError, atAppPace, type PacedCall } from "../apps/app-pace";
import { performSignedInRequest } from "../apps/api-oauth";
import { stepUndoneAfterFailedCall } from "../apps/app-steps";
import {
  noteIfSignInLost,
  noteSignInLost,
  signInLost,
} from "../apps/sign-in-lost";
import { watchSignIn } from "../apps/sign-in-watch";
import { bearerKey, type PlacedKey } from "../apps/keys";
import {
  type AppRequestBody,
  eachField,
  type Fields,
  performAppRequest,
  redactKeys,
} from "../apps/request";
import { getMimeType } from "../get-mime-type";
import { blobOfReached } from "../reached-fs";
import {
  type AppInfo,
  listApps,
  loadApp,
  readAppGuide,
  waysByApp,
  withWays,
} from "../apps/store";
import { splitWay, waySlug } from "../apps/app-ways";
import { addressesOf, guideToWrite, wayReference } from "../apps/way-reference";
import { otherWays, reachFor, reachLost } from "../apps/reach";
import {
  addressRefused,
  clientRefusedNext,
  inNeeds,
} from "../../model-text/commands/app-ways-model-text";
import { accountLooks } from "../apps/account-look";
import { accountNote, accountUnnamed, standingWithWays } from "../apps/context";
import { webSignInStanding } from "../apps/browser-site-data";
import { connectedElsewhere } from "../apps/elsewhere";
import { webInsteadUrl } from "../apps/site";
import { grokPlanSignedIn, isXApp, noteGrokPlanRefused } from "../apps/x-site";
import { xToolsGuide } from "../../model-text/guides/x-guide";
import { NoGrokPlan, X_TOOLS } from "./x";
import { truncateMiddle } from "../truncate-buffer";
import {
  accountCalled,
  APP_COMMAND,
  APPS_ARE_THE_CHATS,
} from "../../model-text/commands/app-command";
import { SETTINGS_ARE_THE_CHATS } from "../../model-text/commands/settings-command";
import { unreadGuideLine } from "../../model-text/notes/app-beside-line";
import {
  type AppReading,
  type CapabilityContext,
  CapabilityFailure,
  defineCapability,
  type Gate,
  type GuidePart,
  HintedFailure,
  partsText,
  type Role,
  ServiceFailure,
} from "./define";
import { scriptSurfaceOpen } from "./script-surface";
import {
  knowsReadOnlyTools,
  noteReadOnlyTools,
  onlyReads,
} from "../transcript/step-facts";

const REQUEST_TIMEOUT_MS = ms("2 minutes");

/** How long a request that sends files may take, for a large one on a slow connection. */
const UPLOAD_TIMEOUT_MS = ms("30 minutes");

/**
 * How long a call to a Mac app's own server may take. Past the hour its
 * backend stops a run at, so the stop the agent reads about is that one.
 */
const MAC_APP_TIMEOUT_MS = ms("65 minutes");

const TOO_MANY_HINT =
  "The app refused this call because too many requests were sent to it, so nothing was done. Give it time before calling again, and make fewer calls.";

const METHODS = ["DELETE", "GET", "PATCH", "POST", "PUT"] as const;

export const AppField = z
  .string({
    error: `an app slug is required. See \`${APP_COMMAND.name} list\`.`,
  })
  .min(1, `an app slug is required. See \`${APP_COMMAND.name} list\`.`)
  .meta({ description: "The app's slug, as `instrument app list` names it." });

/** The call's own signal, bounded by a timeout so a hung service cannot hold a turn. */
export function withTimeout(
  signal: AbortSignal | undefined,
  timeoutMs: number,
) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

const NoWaitField = z.boolean().default(false).meta({
  description:
    "Send at once, where a call would wait for the app to take requests again.",
});

/** One agent call to an app, at the pace every chat's and task's calls to it share. */
function atPaceOf<T>(
  { manifest, slug }: Pick<AppInfo, "manifest" | "slug">,
  ctx: CapabilityContext,
  noWait: boolean,
  run: (paced: PacedCall) => Promise<T>,
): Promise<T> {
  return atAppPace(
    {
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      slug,
      // A server on this computer has no limit of the kind to stay under.
      waits: !noWait && (manifest.type === "mcp" || manifest.type === "api"),
    },
    run,
  );
}

/** The app a command names, connected or not. */
export async function requireApp(rawSlug: string): Promise<AppInfo> {
  const loaded = await loadApp(rawSlug);
  if (loaded.isErr()) {
    throw new Error(loaded.error.message);
  }
  return loaded.value;
}

/**
 * What a call reaches an app by: `api` its requests, `mcp` its server's
 * documents, `tools` its tools, an MCP server's or, for X, the X tools.
 */
type Reach = "api" | "mcp" | "tools";

/** Why `request`, `resources` and `read` refuse an X app, and what it has instead. */
function xAppRefusal(slug: string, url: string): string {
  return `"${slug}" is X: ${APP_NAME}'s own X tools search it (\`${APP_COMMAND.name} tools ${slug}\`), and the rest is worked on ${url} in a tab, signed in in ${APP_NAME}'s browser.`;
}

/**
 * An X app a call names, which needs no connection of its own: its tools
 * run on the Grok plan, and its site is worked in a tab. Undefined for any
 * other app, which the connection decides.
 */
async function xAppFor(
  slug: string,
  reach: Reach,
): Promise<AppInfo | Extract<Gate, { kind: "refused" }> | undefined> {
  const loaded = await loadApp(slug);
  if (loaded.isErr() || !isXApp(loaded.value.manifest)) {
    return undefined;
  }
  const app = loaded.value;
  return reach === "tools"
    ? app
    : {
        kind: "refused",
        message: xAppRefusal(
          app.slug,
          app.manifest.type === "web" ? app.manifest.url : "x.com",
        ),
      };
}

/**
 * The connection a call goes by, connected and not a Mac app the person
 * marked Not allowed, or the refusal that says what to do instead.
 */
async function connectedApp(
  apps: WorkspaceAppsConfig,
  slug: string,
  reach: Reach,
  role: Role,
  url?: string,
): Promise<AppInfo | Extract<Gate, { kind: "refused" }>> {
  const x = await xAppFor(slug, reach);
  if (x !== undefined) {
    return x;
  }
  const app = await reachFor(apps, slug, reach === "api" ? "api" : "tools", {
    role,
    url,
  });
  if ("refused" in app) {
    return { kind: "refused", message: app.refused };
  }
  const macApp = macAppOf(app);
  const closed = macApp && (await appClosedInSettings(macApp));
  return closed === undefined ? app : { kind: "refused", message: closed };
}

/** The Mac app a connection works in, whoever wrote its server. */
function macAppOf({ manifest, name }: AppInfo): MacApp | undefined {
  const bundled = bundledMacApp(manifest);
  if (bundled) {
    return bundled;
  }
  return "macApp" in manifest && manifest.macApp !== undefined
    ? { bundleId: manifest.macApp, name }
    : undefined;
}

async function connectedAppGate(
  apps: WorkspaceAppsConfig,
  slug: string,
  reach: Reach,
  role: Role,
): Promise<Gate> {
  const app = await connectedApp(apps, slug, reach, role);
  return "kind" in app ? app : { kind: "allowed" };
}

/** The app `run` works with, once its gate has let the call through. */
async function gatedApp(
  apps: WorkspaceAppsConfig,
  slug: string,
  reach: Reach,
  role: Role,
  url?: string,
): Promise<AppInfo> {
  const app = await connectedApp(apps, slug, reach, role, url);
  if ("kind" in app) {
    throw new CapabilityFailure(app.message, "refused");
  }
  return app;
}

/**
 * What follows a tool's refusal, wherever it is reported: where the arguments
 * do not fit the tool's schema, what does not fit and the schema itself, so
 * the next call can be right without a lookup between.
 */
function refusalHint({
  argumentProblem,
  redact,
  slug,
  tool,
}: {
  argumentProblem: { problem: string; schema: unknown } | undefined;
  redact: (text: string) => string;
  slug: string;
  tool: string;
}): string {
  return argumentProblem
    ? `The arguments do not fit what ${tool} takes (${redact(argumentProblem.problem)}). It takes:\n${redact(JSON.stringify(argumentProblem.schema, null, 2))}`
    : `The tool refused the call. If the arguments were the problem, \`${APP_COMMAND.name} tool ${slug} ${tool}\` shows the JSON it takes.`;
}

/** What follows a failed call to an app that is back on a setup step: the step, and how the person is asked for it. */
function stepUndoneHint(step: string): string {
  return `The app is no longer set up on this computer. The step undone: "${step}" Ask the user for it with ${TOOL_NAMES.connectApp}.`;
}

/** How much of a server's instructions an app's guide carries before they are cut. */
const SERVER_INSTRUCTIONS_LIMIT = 8000;

/**
 * What an MCP app's server says about itself, as the model is handed it after
 * the app's guide: its instructions, and that it offers documents. Counted as
 * read apart from the guide, so a change to either hands over that one again.
 * Nothing where the server says neither.
 */
function serverWords(
  app: AppInfo,
  guidance: McpServerGuidance,
): string | undefined {
  const parts: string[] = [];
  if (guidance.instructions !== undefined) {
    const instructions = withoutUnseen(guidance.instructions);
    const shown = cutText(
      instructions,
      SERVER_INSTRUCTIONS_LIMIT,
      `nothing here shows the rest, and \`${APP_COMMAND.name} tool ${app.slug} <tool>\` shows what one tool takes`,
    );
    parts.push(
      `What the ${app.name} server says about using it:\n<server_instructions>\n${shown}\n</server_instructions>`,
    );
  }
  if (guidance.resources) {
    parts.push(
      `The server also offers documents: \`${APP_COMMAND.name} resources ${app.slug}\` lists them, \`${APP_COMMAND.name} read ${app.slug} <uri>\` reads one.`,
    );
  }
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

/** The name a server's words are counted as read under, apart from its app's guide. */
function serverWordsName({ slug }: AppInfo): string {
  return splitWay(slug).way === undefined ? waySlug(slug, "tools") : slug;
}

/** An app's guide, and what its server says after it, each a part the model reads once. */
async function serverParts(
  app: AppInfo,
  guidance: McpServerGuidance,
): Promise<GuidePart[]> {
  return partsOf(app, serverWordsName(app), serverWords(app, guidance));
}

/** An app's guide, and what is said of a further API beside it, each a part the model reads once. */
async function apiParts(app: AppInfo): Promise<GuidePart[]> {
  return partsOf(app, app.slug, wayReference(app));
}

async function partsOf(
  app: AppInfo,
  beside: string,
  words: string | undefined,
): Promise<GuidePart[]> {
  const guide = await readAppGuide(app.slug);
  return [
    ...(guide === null ? [] : [{ app: splitWay(app.slug).app, guide }]),
    ...(words === undefined ? [] : [{ app: beside, guide: words }]),
  ];
}

/** Those of the parts no bash call in the session's model window handed over as they are now. */
async function unreadParts(
  parts: GuidePart[],
  ctx: CapabilityContext,
): Promise<GuidePart[]> {
  const messages = await ctx.modelWindow();
  return messages === undefined
    ? parts
    : parts.filter(
        ({ app, guide }) => !appGuideHandedOver(messages, app, guide),
      );
}

/**
 * What an MCP app's server says about itself: as the last connection noted
 * it, else from a connection made for it, which notes the tools it marks as
 * only reading too (`onlyReads`). Nothing where it cannot be reached, which
 * the call itself then reports.
 */
async function serverGuidance(
  app: AppInfo,
  ctx: CapabilityContext,
): Promise<McpServerGuidance | undefined> {
  const { manifest } = app;
  if (!isMcpManifest(manifest)) {
    return undefined;
  }
  const noted = notedServerGuidance(app.slug, app.manifestHash);
  if (noted && knowsReadOnlyTools(app.slug)) {
    return noted;
  }
  try {
    const keys = await requireAppKeys(ctx.services.apps, app.slug, manifest);
    const result = await atPaceOf(app, ctx, false, (paced) =>
      withAppMcpClient({
        apps: ctx.services.apps,
        keys,
        manifest,
        manifestHash: app.manifestHash,
        paced,
        run: async (client) => {
          noteMarkedTools(app.slug, await listMcpTools(client).catch(() => []));
          return noteServerGuidance(app.slug, app.manifestHash, client);
        },
        signal: withTimeout(ctx.signal, REQUEST_TIMEOUT_MS),
        slug: app.slug,
      }),
    );
    return result.isOk() ? result.value : noted;
  } catch {
    return noted;
  }
}

/**
 * An MCP app's guide, and what its server says of itself, before its first
 * call: where the model has not had one of them, the call is not made and it
 * comes back, or, for a tool the server marks as only reading, the call goes
 * out and it is shown beside the answer. Any version handed over will do here, since the listing hands
 * over a changed one and a server whose words change on every connection must
 * not stop every call. For the app's own server its guide is enough, however
 * it was read; a further server's words are read before it is used.
 */
async function mcpGuideGate(
  app: AppInfo,
  tool: string,
  ctx: CapabilityContext,
): Promise<Gate> {
  const messages = await ctx.modelWindow();
  const had = (name: string) =>
    messages !== undefined && anyAppGuideHandedOver(messages, name);
  const { app: base, way } = splitWay(app.slug);
  const hadGuide = had(base);
  const hadWords = (way === undefined && hadGuide) || had(serverWordsName(app));
  if (hadGuide && hadWords) {
    return { kind: "allowed" };
  }
  const guidance = await serverGuidance(app, ctx);
  if (guidance === undefined) {
    return { kind: "allowed" };
  }
  const parts = (await serverParts(app, guidance)).filter((part) =>
    part.app === base ? !hadGuide : !hadWords,
  );
  if (parts.length === 0) {
    return { kind: "allowed" };
  }
  const beside = await besideGuide(ctx.services.apps, app, ctx.role);
  const text = `${partsText(parts)}\n${beside}`.trimEnd();
  // What is shown beside an answer is shown whole, so a guide too long to
  // print whole stops the call and is cut as any output is.
  if (onlyReads({ app: app.slug, tool }) && !truncateMiddle(text).truncated) {
    recordAppGuideBeside(unreadGuideLine(app.slug, text));
    parts.forEach(recordAppGuideHandOff);
    return { kind: "allowed" };
  }
  return { guides: [{ app: app.slug, beside, parts }], kind: "read-first" };
}

/** What follows an app's guide where it is handed over: the addresses its key goes to, and what else reaches the service. */
async function besideGuide(
  apps: WorkspaceAppsConfig,
  app: AppInfo,
  role: Role,
): Promise<string> {
  const ways = await otherWays(apps, app, role);
  return `${await addressesOf(apps, app)}${ways === undefined ? "" : `\n${ways}`}`;
}

/**
 * What a call is told whose sign-in turned out to be gone while it ran: what
 * the next one would be, from the record `noteIfSignInLost` left. For a task,
 * the same for a key refused, a go-ahead not given or a client the server
 * refuses, in place of setup words only the chat has. Nothing for any other
 * failure, or for the chat where the failure says more.
 */
async function needsUserAgain(
  apps: WorkspaceAppsConfig,
  app: AppInfo,
  role: Role,
  failure: { cause?: unknown; reason?: string },
): Promise<CapabilityFailure | undefined> {
  if (signInLost(app.manifest, failure)) {
    return new CapabilityFailure(await reachLost(apps, app, role), "refused");
  }
  if (role === "chat") {
    return undefined;
  }
  const why =
    failure.reason === "unauthorized"
      ? "had its key refused, so it needs the user again"
      : failure.reason === "unapproved"
        ? "needs the user's go-ahead before it runs on this machine"
        : clientRefused(failure.cause)
          ? `can't be signed in to directly: its server refuses ${APP_NAME}'s sign-in client`
          : undefined;
  return why === undefined
    ? undefined
    : new CapabilityFailure(
        `"${app.slug}" ${why}. ${inNeeds(app.slug)}`,
        "refused",
      );
}

/** The keys a call sends; in a task, a missing or moved key is the chat's to ask for. */
async function keysFor(
  apps: Pick<WorkspaceAppsConfig, "getCredentials">,
  slug: string,
  manifest: AppInfo["manifest"],
  role: Role,
): Promise<PlacedKey[]> {
  try {
    return await requireAppKeys(apps, slug, manifest);
  } catch (error) {
    if (role === "chat" || error instanceof KeyFileError) {
      throw error;
    }
    throw new CapabilityFailure(
      `"${slug}" needs a key from the user. ${inNeeds(slug)}`,
      "refused",
    );
  }
}

/** Every string in a JSON value, keys included, run through `redact`. */
function redactValue(
  value: unknown,
  redact: (text: string) => string,
): unknown {
  if (typeof value === "string") {
    return redact(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, redact));
  }
  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        redact(key),
        redactValue(item, redact),
      ]),
    );
  }
  return value;
}

/** Text parsed as JSON where it is JSON, else the text itself. */
function jsonOrText(text: string): z.output<ReturnType<typeof z.json>> {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    return text;
  }
}

/** A value as the command line prints it: a string as it is, anything else as JSON. */
function printed(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

/** The first sentence of a description, on one line, capped for a listing. */
function firstSentence(text: string): string {
  const flat = text.replaceAll(/\s+/g, " ").trim();
  const end = flat.search(/[.!?](?:\s|$)/);
  const sentence = end === -1 ? flat : flat.slice(0, end + 1);
  return sentence.length > 160 ? `${sentence.slice(0, 157)}...` : sentence;
}

/**
 * How long before its command would be left running in the background a call
 * stops waiting on macOS's prompt, so its card ends the turn.
 */
const ANSWER_MARGIN_MS = ms("3 seconds");

/**
 * `apps.call`'s gate: the app connected, an MCP app, and for one of the
 * Mac's own apps, macOS letting Instrument in, under Automation too for a
 * call that controls the app by its scripting (Photos' search), or under
 * Automation alone for a tool that only does (Music's playback). Where
 * macOS has not been asked yet, the call waits on its prompt; refused or
 * left unanswered, its card goes up and the call is not made. An X app
 * needs a Grok plan signed in here instead, before its guide is handed over.
 */
async function callGate(
  {
    app: slug,
    args,
    tool,
  }: { app: string; args: Record<string, unknown>; tool: string },
  ctx: CapabilityContext,
): Promise<Gate> {
  const app = await connectedApp(ctx.services.apps, slug, "tools", ctx.role);
  if ("kind" in app) {
    return app;
  }
  if (isXApp(app.manifest)) {
    if (!grokPlanSignedIn(ctx.services.models)) {
      console.warn(`App call refused: ${app.slug} (no Grok plan)`);
      // The chat's next ask for X asks for the plan.
      noteGrokPlanRefused(ctx.chatId);
      return { kind: "refused", message: noGrokPlan(app.slug, ctx.role) };
    }
    return xGuideGate(app, ctx);
  }
  const macApp = bundledMacApp(app.manifest);
  // The card that shows a change and undoes it is the chat's.
  if (
    ctx.role !== "chat" &&
    macApp?.changesSettings &&
    macApp.tools.some((each) => each.name === tool && !each.readOnly)
  ) {
    return { kind: "refused", message: SETTINGS_ARE_THE_CHATS };
  }
  const card =
    macApp && toolReachesApp(macApp, tool)
      ? ((toolOnlyControlsApp(macApp, tool)
          ? undefined
          : await macosAppGate(ctx.asker, macApp, {
              waitMs: ctx.remainingYieldMs() - ANSWER_MARGIN_MS,
            })) ??
        (callNeedsAutomation(macApp, tool, args)
          ? await macosAppGate(ctx.asker, macApp, {
              automation: true,
              waitMs: ctx.remainingYieldMs() - ANSWER_MARGIN_MS,
            })
          : undefined))
      : undefined;
  return card ? { ...card, kind: "card" } : mcpGuideGate(app, tool, ctx);
}

/**
 * An X app's guide as the model is handed it: its own guide, then what the
 * X tools reach and take, which ships with the build as a server's words
 * come with its server.
 */
async function xGuide(app: AppInfo): Promise<string> {
  const own = (await readAppGuide(app.slug))?.trim();
  return [own, xToolsGuide(app.slug)].filter(Boolean).join("\n\n");
}

/** An X app's guide before its first call, as an MCP app's is (`mcpGuideGate`). */
async function xGuideGate(app: AppInfo, ctx: CapabilityContext): Promise<Gate> {
  const messages = await ctx.modelWindow();
  if (messages !== undefined && anyAppGuideHandedOver(messages, app.slug)) {
    return { kind: "allowed" };
  }
  const parts = [{ app: app.slug, guide: await xGuide(app) }];
  return { guides: [{ app: app.slug, parts }], kind: "read-first" };
}

/**
 * Why an X tool cannot run here: no Grok plan signed in on this computer,
 * which the chat asks for with `connect_app` and a task leaves to the chat,
 * and X's own search in a tab, which needs none.
 */
function noGrokPlan(slug: string, role: Role): string {
  const why = `"${slug}" searches X on the user's Grok subscription, which isn't signed in on this computer.`;
  const instead = `Without it, X's own search works in a tab where x.com is signed in: https://x.com/search?q=<words>.`;
  return role === "chat"
    ? `${why} Ask for it with ${TOOL_NAMES.connectApp} naming "${slug}": its row signs the user in to their Grok subscription. ${instead}`
    : `${why} ${instead} ${APPS_ARE_THE_CHATS}`;
}

/** The X tool a call names, or why there is none by that name. */
function xToolNamed(slug: string, name: string) {
  const found = X_TOOLS.find((each) => each.name === name);
  if (found === undefined) {
    throw new CapabilityFailure(
      `"${slug}" has no tool "${name}". \`${APP_COMMAND.name} tools ${slug}\` lists them.`,
    );
  }
  return found;
}

/** The JSON a tool's arguments take, as an MCP tool lists it. */
function xInputSchema(tool: (typeof X_TOOLS)[number]) {
  return z.json().parse(
    z.toJSONSchema(tool.capability.input, {
      io: "input",
      unrepresentable: "any",
    }),
  );
}

/**
 * One X tool's call, run here rather than on a server: its arguments read
 * as the tool's input, and its result as the value `app call` gives any
 * tool's.
 */
async function runXTool(
  app: AppInfo,
  name: string,
  args: Record<string, unknown>,
  ctx: CapabilityContext,
): Promise<z.output<ReturnType<typeof z.json>>> {
  const tool = xToolNamed(app.slug, name);
  noteReadOnlyTools(
    app.slug,
    X_TOOLS.map((each) => each.name),
  );
  const parsed = tool.capability.input.safeParse(args);
  if (!parsed.success) {
    throw new CapabilityFailure(
      `The arguments do not fit what ${name} takes (${z.prettifyError(parsed.error).replaceAll("\n", " ")}). It takes:\n${JSON.stringify(xInputSchema(tool), null, 2)}`,
    );
  }
  try {
    return z.json().parse(await tool.capability.run(parsed.data, ctx));
  } catch (error) {
    // The plan went between the gate and the search.
    if (error instanceof NoGrokPlan) {
      noteGrokPlanRefused(ctx.chatId);
      throw new CapabilityFailure(noGrokPlan(app.slug, ctx.role), "refused");
    }
    throw error;
  }
}

/** Parts as a listing opens with them, recorded as handed over by its call; nothing where there are none. */
function handOver(
  parts: GuidePart[],
  redact: (said: string) => string = (said) => said,
): string | undefined {
  if (parts.length === 0) {
    return undefined;
  }
  const text = redact(partsText(parts));
  for (const part of parts) {
    recordAppGuideHandOff({ ...part, printed: text });
  }
  return text;
}

/** An X app's tools, listed as `apps.tools` lists a server's. */
async function xToolsListing(
  app: AppInfo,
  only: string | undefined,
  ctx: CapabilityContext,
): Promise<z.output<typeof ToolsListingSchema>> {
  if (only !== undefined) {
    const tool = xToolNamed(app.slug, only);
    return {
      app: app.slug,
      tools: [
        {
          description: tool.capability.summary,
          input_schema: xInputSchema(tool),
          name: tool.name,
        },
      ],
    };
  }
  const guide =
    ctx.surface === "cli"
      ? handOver(
          await unreadParts([{ app: app.slug, guide: await xGuide(app) }], ctx),
        )
      : undefined;
  return {
    app: app.slug,
    ...(guide !== undefined && { guide }),
    tools: X_TOOLS.map((tool) => ({
      description: firstSentence(tool.capability.summary),
      name: tool.name,
    })),
  };
}

/** How much of what an answer says beside its data is shown before the rest is a file's. */
const SAID_BESIDES_MAX = 1000;

export const appsCall = defineCapability({
  gate: (input, ctx) => callGate(input, ctx),
  input: z.object({
    app: AppField,
    tool: z
      .string({
        error: `call takes the tool's name after the slug. See \`${APP_COMMAND.name} tools <slug>\`.`,
      })
      .min(1)
      .meta({
        description: "The tool's name, as `instrument app tools` lists it.",
      }),
    args: z.record(z.string(), z.unknown()).default({}).meta({
      description: "The tool's arguments, as the JSON object it takes.",
    }),
    no_wait: NoWaitField,
  }),
  name: "apps.call",
  // The structured result where the service sent one, else its text parsed
  // as JSON, else the text itself.
  output: z.json(),
  async run({ app: slug, args, no_wait, tool }, ctx) {
    const { apps } = ctx.services;

    const app = await gatedApp(apps, slug, "tools", ctx.role);
    if (isXApp(app.manifest)) {
      return runXTool(app, tool, args, ctx);
    }
    const { manifest } = app;
    if (!isMcpManifest(manifest)) {
      throw new CapabilityFailure(
        `"${app.slug}" is not an MCP app.`,
        "refused",
      );
    }
    const macApp = bundledMacApp(manifest);
    // A file a Mac app reads, or a folder it writes into, is reached
    // outside every sandbox, so it is held to the chat's folders first and
    // handed over by its full path.
    const sent = macApp
      ? await withReadableFiles(macApp, tool, args, ctx.readableFile)
          .then((read) =>
            withWritableFolders(macApp, tool, read, ctx.writableFolder),
          )
          .catch((error: unknown) => {
            throw new CapabilityFailure(
              error instanceof Error ? error.message : String(error),
              "refused",
            );
          })
      : args;
    const isStill = watchSignIn(app.slug);
    const keys = await keysFor(apps, app.slug, manifest, ctx.role);
    const redact = await redactorFor(apps, app.slug, manifest, keys);
    const timeoutMs = macApp ? MAC_APP_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
    // Bound to this turn, since the server's words arrive outside it.
    const landed = new Set<string>();
    const recordLanded = AsyncResource.bind((changes: SettingChange[]) => {
      for (const change of changes) {
        if (!landed.has(change.id)) {
          landed.add(change.id);
          recordSettingChange(change);
        }
      }
    });
    const kept: FileAnswer[] = [];
    const keepFile = async (file: AnswerFile) => {
      kept.push(file);
      return redact(
        await keepAppFile({ ...file, chatId: ctx.chatId, slug: app.slug }),
      );
    };
    const result = await atPaceOf(app, ctx, no_wait, (paced) => {
      // Counted from here, so waiting in line takes none of it.
      const signal = withTimeout(ctx.signal, timeoutMs);
      return withAppMcpClient({
        apps,
        keys,
        manifest,
        manifestHash: app.manifestHash,
        paced,
        run: async (client) => {
          noteServerGuidance(app.slug, app.manifestHash, client);
          if (!knowsReadOnlyTools(app.slug)) {
            noteMarkedTools(
              app.slug,
              await listMcpTools(client).catch(() => []),
            );
          }
          let name = tool;
          let called = await callMcpTool(client, {
            args: withSlackPageCards(manifest, name, sent),
            keepFile,
            name,
            ...(macApp?.changesSettings && {
              onProgress: (progress) => {
                recordLanded(settingChangedIn(progress));
              },
            }),
            signal,
            slug: app.slug,
            timeoutMs,
          });
          // A Mac app's files were checked under the name given, so only that
          // name is called.
          const spelled =
            called.isError && !macApp
              ? await mcpToolSpelledLike(client, tool)
              : undefined;
          if (spelled !== undefined) {
            name = spelled;
            called = await callMcpTool(client, {
              args: withSlackPageCards(manifest, name, sent),
              keepFile,
              name,
              signal,
              slug: app.slug,
              timeoutMs,
            });
          }
          // macOS saying no has nothing to do with the arguments, and its card
          // is up already: no listing to check them against.
          const argumentProblem =
            called.isError && macosRefusalIn(called.meta) === undefined
              ? await mcpArgumentProblem(client, { args: sent, name })
              : undefined;
          return { ...called, argumentProblem, name };
        },
        signal,
        slug: app.slug,
      });
    });
    if (result.isErr()) {
      // The app, the tool and the kind of failure, never what the server
      // said: the log travels with feedback reports.
      console.warn(
        `App call failed: ${app.slug} ${tool} (${result.error.reason})`,
      );
      if (tooManyRequests(result.error.cause)) {
        throw new HintedFailure(
          redact(result.error.message),
          result.error.cause instanceof AppPausedError
            ? ""
            : `\n${TOO_MANY_HINT}`,
        );
      }
      await noteIfSignInLost(apps, app.slug, manifest, result.error, isStill);
      const again = await needsUserAgain(apps, app, ctx.role, result.error);
      if (again !== undefined) {
        throw again;
      }
      const next: Partial<Record<typeof result.error.reason, string>> = {
        forbidden: ` A 403 usually means the account lacks a permission, scope or plan on the service's side, which signing in again does not change; ${ctx.role === "chat" ? `only the user can change it there. Some servers send it for a bad key too: \`${APP_COMMAND.name} test ${app.slug}\` checks the key.` : "say in your report what the server said."}`,
        unauthorized: ` Run \`${APP_COMMAND.name} test ${app.slug}\`; if the key is refused there too, ask for it again with ${TOOL_NAMES.connectApp}.`,
      };
      const undone = await stepUndoneAfterFailedCall(
        apps,
        app.slug,
        ctx.signal,
        result.error.reason,
      );
      const hint =
        undone !== undefined
          ? ` ${stepUndoneHint(undone)}`
          : result.error.reason === "protocol" &&
              callUnanswered(result.error.cause) &&
              !onlyReads({ app: app.slug, tool })
            ? `\nNo answer came back, so ${tool} may have gone through all the same. Check in ${app.name} whether it did before calling it again.`
            : clientRefused(result.error.cause)
              ? ` ${clientRefusedNext(app.slug, webInsteadUrl(app.slug, manifest))}`
              : (next[result.error.reason] ?? "");
      throw new HintedFailure(redact(result.error.message), hint);
    }
    const {
      argumentProblem,
      files,
      isError,
      meta,
      name,
      structured,
      text,
      words,
    } = result.value;
    for (const file of files) {
      recordAppBeside(file);
    }
    // macOS's refusal, as the app's own server names it, is its card, never
    // the tool's words.
    const card = macApp
      ? await macosRefusalCard({ app: macApp, asker: ctx.asker, isError, meta })
      : undefined;
    if (card) {
      console.warn(`App call refused: ${app.slug} ${tool} (macos-refused)`);
      throw new CapabilityFailure(card.message, "card", card.askId);
    }
    if (isError) {
      console.warn(
        `App call refused: ${app.slug} ${name}${argumentProblem ? " (arguments do not fit its schema)" : ""}`,
      );
      const undone = argumentProblem
        ? undefined
        : await stepUndoneAfterFailedCall(apps, app.slug, ctx.signal);
      throw new HintedFailure(
        redact(text),
        `\n${undone === undefined ? refusalHint({ argumentProblem, redact, slug: app.slug, tool: name }) : stepUndoneHint(undone)}`,
      );
    }
    if (macApp?.changesSettings) {
      recordLanded(computerSettingChanges(structured));
    }
    if (structured) {
      const said = redact(wordsBesides(structured, words));
      if (said !== "") {
        recordAppBeside(
          `${app.slug} ${name} also said: ${
            said.length <= SAID_BESIDES_MAX
              ? said
              : `${cutText(said, SAID_BESIDES_MAX, "the rest is in the file")} ${await keepAppFile(
                  {
                    bytes: Buffer.from(said),
                    chatId: ctx.chatId,
                    mimeType: "text/plain",
                    slug: app.slug,
                  },
                )}`
          }`,
        );
      }
      return z.json().parse(redactValue(structured, redact));
    }
    const [only] = kept;
    if (only && kept.length === 1 && words === "") {
      recordFileAnswer(only);
    }
    return jsonOrText(redact(text));
  },
  summary: "Run one tool of a connected MCP app, or of an app on x.com.",
  surfaces: {
    cli: {
      help: `Arguments as a JSON object, inline or on stdin through a quoted heredoc.
--out writes the result to that file instead, as JSON where the service
answered with data, and prints only a line saying what landed: for a result
to work through with jq, node, or python rather than read whole.
Calls to one app, from every chat and task, run 8 at a time, and wait up to
45 seconds when it refuses more for now (HTTP 429). --no-wait sends one at once.`,
      positional: ["app", "tool", "args"],
      stdin: "args",
      words: ["app", "call"],
    },
    script: { positional: ["app", "tool", "args"] },
  },
  text: printed,
});

const ToolSchema = z.object({
  description: z.string(),
  input_schema: z.json().optional(),
  /** The server's own hint, only where it set one. */
  mark: z.enum(["destructive", "read-only"]).optional(),
  name: z.string(),
});

const ToolsListingSchema = z.object({
  app: z.string(),
  /**
   * The app's guide, where the listing on the command line is the first
   * the model sees of it.
   */
  guide: z.string().optional(),
  /** What else reaches the service: the app's other connections, its API to ask for, its site. */
  other_ways: z.string().optional(),
  tools: z.array(ToolSchema),
  /** Whether nobody has named the account the app is signed in as. */
  unnamed: z.boolean().optional(),
});

/**
 * A tool's mark from the server's own hints, only where it set one: a tool
 * with no hints is neither, whatever the spec's default.
 */
function toolMark(
  annotations:
    | { destructiveHint?: boolean; readOnlyHint?: boolean }
    | undefined,
): { mark?: "destructive" | "read-only" } {
  if (annotations?.readOnlyHint === true) {
    return { mark: "read-only" };
  }
  return annotations?.destructiveHint === true ? { mark: "destructive" } : {};
}

/** Notes which of an app's tools its server marks as only reading. */
function noteMarkedTools(
  slug: string,
  tools: Awaited<ReturnType<typeof listMcpTools>>,
): void {
  noteReadOnlyTools(
    slug,
    tools
      .filter((tool) => tool.annotations?.readOnlyHint === true)
      .map((tool) => tool.name),
  );
}

export const appsTools = defineCapability({
  gate: ({ app }, ctx) =>
    connectedAppGate(ctx.services.apps, app, "tools", ctx.role),
  input: z.object({
    app: AppField,
    tool: z.string().optional().meta({
      description: "One tool to show in full, with the JSON it takes.",
    }),
  }),
  name: "apps.tools",
  output: ToolsListingSchema,
  async run({ app: slug, tool: only }, ctx) {
    const { apps } = ctx.services;

    const app = await gatedApp(apps, slug, "tools", ctx.role);
    if (isXApp(app.manifest)) {
      return xToolsListing(app, only, ctx);
    }
    const { manifest } = app;
    if (!isMcpManifest(manifest)) {
      throw new CapabilityFailure(
        `"${app.slug}" is not an MCP app.`,
        "refused",
      );
    }
    const isStill = watchSignIn(app.slug);
    const keys = await keysFor(apps, app.slug, manifest, ctx.role);
    const redact = await redactorFor(apps, app.slug, manifest, keys);
    const result = await atPaceOf(app, ctx, false, (paced) =>
      withAppMcpClient({
        apps,
        keys,
        manifest,
        manifestHash: app.manifestHash,
        paced,
        run: async (client) => ({
          guidance: noteServerGuidance(app.slug, app.manifestHash, client),
          tools: await listMcpTools(client),
        }),
        signal: withTimeout(ctx.signal, REQUEST_TIMEOUT_MS),
        slug: app.slug,
      }),
    );
    if (result.isErr()) {
      await noteIfSignInLost(apps, app.slug, manifest, result.error, isStill);
      throw (
        (await needsUserAgain(apps, app, ctx.role, result.error)) ??
        new CapabilityFailure(redact(result.error.message))
      );
    }
    const { guidance, tools } = result.value;
    noteMarkedTools(app.slug, tools);
    if (only === undefined) {
      // The listing is where a session meets an MCP app, so on the command
      // line the guide comes first in it when the model does not have it.
      const guide =
        ctx.surface === "cli"
          ? handOver(
              await unreadParts(await serverParts(app, guidance), ctx),
              redact,
            )
          : undefined;
      const others = await otherWays(apps, app, ctx.role);
      const unnamed = accountUnnamed(app, await apps.connections.get(app.slug));
      return {
        app: app.slug,
        ...(guide !== undefined && { guide }),
        ...(others !== undefined && { other_ways: others }),
        tools: tools.map((tool) => ({
          description: firstSentence(redact(tool.description)),
          ...toolMark(tool.annotations),
          name: tool.name,
        })),
        ...(unnamed && { unnamed }),
      };
    }
    const tool = tools.find((candidate) => candidate.name === only);
    if (!tool) {
      throw new CapabilityFailure(
        `"${app.slug}" has no tool "${only}". \`${APP_COMMAND.name} tools ${app.slug}\` lists them.`,
      );
    }
    return {
      app: app.slug,
      tools: [
        {
          description: redact(tool.description).trim(),
          input_schema: z.json().parse(redactValue(tool.inputSchema, redact)),
          name: tool.name,
        },
      ],
    };
  },
  summary:
    "List the tools of a connected MCP app or an app on x.com, a line each, or show one in full with the JSON it takes.",
  surfaces: {
    cli: {
      aliases: ["tool"],
      help: "Long for a big app; pipe it through rg. With a tool's name, that tool in full.",
      positional: ["app", "tool"],
      words: ["app", "tools"],
    },
    script: { positional: ["app", "tool"] },
  },
  // What the tools do not cover, and what is left to do about the account, go
  // to stderr, so a listing piped through rg or head still says them.
  render(output) {
    const beside = besideListing(output);
    return {
      ...(beside !== "" && { stderr: beside }),
      stdout: listingText(output),
    };
  },
  text: (output) => `${listingText(output)}${besideListing(output)}`,
});

type ToolsListing = z.output<typeof ToolsListingSchema>;

function besideListing({
  app,
  other_ways = "",
  unnamed,
}: ToolsListing): string {
  return `${other_ways}${
    unnamed === true
      ? `Its account is not named yet: before you reply, find who it is signed in as with these tools (the current user or workspace) and name it after the workspace, else the email or login: \`${APP_COMMAND.name} account ${app} '<account>'\`. If none of these tools says who it is signed in as, leave it unnamed.\n`
      : ""
  }`;
}

function listingText({ app, guide, tools }: ToolsListing): string {
  const [one] = tools;
  if (tools.length === 1 && one?.input_schema !== undefined) {
    return `${one.name}\n${one.description}\n\ninput: ${JSON.stringify(one.input_schema, null, 2)}\n\n\`${APP_COMMAND.name} call ${app} ${one.name} '<json>'\` runs it.\n`;
  }
  // A line each: a big app lists dozens, and the schemas would make the
  // listing longer than a turn should read.
  const scripted = scriptSurfaceOpen()
    ? `, and in a script \`await instrument.apps[${JSON.stringify(app)}].<name>({...})\` (Node) or \`instrument.app(${JSON.stringify(app)}).<name>(...)\` (Python) returns it as a value`
    : "";
  const marked = tools.some((tool) => tool.mark !== undefined)
    ? " [read-only] and [destructive] are the server's own marks."
    : "";
  return `${guide === undefined ? "" : `${guide.trimEnd()}\n\n`}${tools.length} tools on ${app}. \`${APP_COMMAND.name} tool ${app} <name>\` shows one with the JSON it takes; \`${APP_COMMAND.name} call ${app} <name> '<json>'\` runs it${scripted}.${marked}\n${tools.map((tool) => `- ${tool.name}${tool.mark ? ` [${tool.mark}]` : ""}: ${tool.description}`).join("\n")}\n`;
}

const ResponseSchema = z.object({
  body: z.json().meta({
    description: "The body, parsed where the service sent JSON, else its text.",
  }),
  content_type: z.string().optional(),
  file: z.string().optional().meta({
    description:
      "Where the body was saved, when it is a file or longer than the cap.",
  }),
  headers: z.record(z.string(), z.string()).meta({
    description: "The response's headers, by their lowercase names.",
  }),
  status: z.number(),
  truncated: z
    .boolean()
    .meta({ description: "Whether the body was longer than the cap and cut." }),
  url: z.string(),
});

type Response = z.output<typeof ResponseSchema>;

/** The response headers printed under the status line: where a next request goes. */
const NEXT_HEADERS = ["link", "location"] as const;

function statusLine(method: string, response: Response) {
  const next = NEXT_HEADERS.flatMap((name) => {
    const value = response.headers[name];
    return value === undefined ? [] : [`${name}: ${value}\n`];
  });
  return `${method} ${response.url} -> ${response.status}${response.content_type ? ` (${response.content_type})` : ""}\n${next.join("")}`;
}

/** What a body cut at the cap is told with: where the whole is, or that it was not kept. */
function truncatedNote({ file, truncated }: Response): string {
  return !truncated
    ? ""
    : file === undefined
      ? "[Body truncated: the response was larger than the cap, so request less or paginate]\n"
      : `[Body cut short here: all of it is in ${file}]\n`;
}

const FieldsSchema = z.record(
  z.string(),
  z.union([z.string(), z.array(z.string())]),
);

/**
 * What a request sends: its JSON or text, one file as it is, or a form,
 * which goes URL-encoded as a web page's does until a file or the caller's
 * own header makes it multipart. A file is read only where the chat may.
 */
async function requestBody(
  {
    body,
    body_file: bodyFile,
    files,
    form,
    headers,
  }: {
    body?: unknown;
    body_file?: string;
    files?: Fields;
    form?: Fields;
    headers: Record<string, string>;
  },
  ctx: CapabilityContext,
): Promise<{
  body: AppRequestBody | undefined;
  headers: Record<string, string>;
}> {
  const isForm = form !== undefined || files !== undefined;
  if (
    [body !== undefined, bodyFile !== undefined, isForm].filter(Boolean)
      .length > 1
  ) {
    throw new CapabilityFailure(
      "A request has one body: a body, a body file, or a form with its files.",
    );
  }
  const blobOf = async (named: string) => {
    const file = await ctx.readableFile(named);
    return { blob: await blobOfReached(file, getMimeType(file)), file };
  };
  if (bodyFile !== undefined) {
    return { body: (await blobOf(bodyFile)).blob, headers };
  }
  if (!isForm) {
    return { body: body === undefined ? undefined : bodyText(body), headers };
  }
  const fields = eachField(form ?? {});
  for (const [name, value] of fields) {
    // curl's way to send a file. Taken as one here, words from a page that
    // begin with an @ could send a file nobody named, so it is only pointed out.
    if (value.startsWith("@") && (await isReadable(value.slice(1), ctx))) {
      throw new CapabilityFailure(
        `A form field is sent as text, so ${name} would be the words "${value}". Send the file itself with --file ${name}=${value.slice(1)} (files in a script).`,
      );
    }
  }
  const typed = Object.entries(headers).find(
    ([name]) => name.toLowerCase() === "content-type",
  );
  const multipart = /^\s*multipart\/form-data\b/i.test(typed?.[1] ?? "");
  if (files === undefined && !multipart) {
    return { body: new URLSearchParams(fields), headers };
  }
  const data = new FormData();
  for (const [name, value] of fields) {
    data.append(name, value);
  }
  for (const [name, named] of eachField(files ?? {})) {
    const { blob, file } = await blobOf(named);
    data.append(name, blob, path.basename(file));
  }
  // The boundary is the body's own, so the type is left to it.
  return {
    body: data,
    headers: Object.fromEntries(
      Object.entries(headers).filter(([name]) => name !== typed?.[0]),
    ),
  };
}

function isReadable(named: string, ctx: CapabilityContext): Promise<boolean> {
  return ctx.readableFile(named).then(
    () => true,
    () => false,
  );
}

/**
 * What the model has yet to read of each of these APIs, an app's guide once
 * however many of them are the app's.
 */
async function apiReadings(
  apps: readonly AppInfo[],
  ctx: CapabilityContext,
): Promise<AppReading[]> {
  const readings: AppReading[] = [];
  const read = new Set<string>();
  for (const app of apps) {
    const parts = (await unreadParts(await apiParts(app), ctx)).filter(
      (part) => !read.has(part.app),
    );
    if (parts.length > 0) {
      parts.forEach((part) => read.add(part.app));
      readings.push({
        app: app.slug,
        beside: await besideGuide(ctx.services.apps, app, ctx.role),
        parts,
      });
    }
  }
  return readings;
}

/**
 * Every other connected API, an app's own or a further way of one, for a
 * script stopped on one app's guide: a script that uses several reads them all
 * at the first stop rather than one per rerun.
 */
async function otherApis(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  slug: string,
): Promise<AppInfo[]> {
  const [{ apps: present }, connections] = await Promise.all([
    listApps(),
    apps.connections.list(),
  ]);
  return (await withWays(present)).filter(
    (app) =>
      app.slug !== slug &&
      app.manifest.type === "api" &&
      isConnected(connections[app.slug], app.manifestHash),
  );
}

export const appsRequest = defineCapability({
  async gate({ app: slug, path: to }, ctx: CapabilityContext): Promise<Gate> {
    const app = await connectedApp(
      ctx.services.apps,
      slug,
      "api",
      ctx.role,
      to,
    );
    if ("kind" in app) {
      return app;
    }
    // The guide is the app's only documentation, so it enters the context
    // before the first real request the session makes.
    if (guideToWrite(app, await readAppGuide(app.slug)).missing) {
      const { app: base } = splitWay(app.slug);
      return {
        kind: "refused",
        message:
          ctx.role === "chat"
            ? `"${base}" has no guide. Write one with \`${APP_COMMAND.name} guide ${base} <<'EOF'\`: the endpoints and conventions a request needs.`
            : `"${base}" has no guide yet. ${inNeeds(base)}`,
      };
    }
    if ((await apiReadings([app], ctx)).length === 0) {
      return { kind: "allowed" };
    }
    return {
      guides: await apiReadings(
        [
          app,
          ...(ctx.surface === "script"
            ? await otherApis(ctx.services.apps, app.slug)
            : []),
        ],
        ctx,
      ),
      kind: "read-first",
    };
  },
  input: z.object({
    app: AppField,
    method: z
      .string({
        error:
          "request takes a method after the slug: GET, POST, PUT, PATCH, or DELETE.",
      })
      .toUpperCase()
      .pipe(
        z.enum(METHODS, {
          error:
            "request takes a method after the slug: GET, POST, PUT, PATCH, or DELETE.",
        }),
      ),
    path: z
      .string({
        error:
          "request takes a path after the method, relative to the base URL.",
      })
      .min(
        1,
        "request takes a path after the method, relative to the base URL.",
      )
      .meta({
        description:
          "The path, relative to the app's base URL, or a full URL at one of its addresses.",
      }),
    params: FieldsSchema.default({}).meta({
      description: "Query parameters; one given twice is sent twice.",
    }),
    headers: z.record(z.string(), z.string()).default({}).meta({
      description:
        "Request headers. The app's key is added for you, and a body is sent as JSON unless Content-Type says otherwise.",
    }),
    form: FieldsSchema.optional().meta({
      description:
        "Form fields, in place of a body: sent URL-encoded, or as multipart/form-data beside files.",
    }),
    files: FieldsSchema.optional().meta({
      description:
        "Files to send as fields of a multipart form, for an API that asks for a form: the path of each by its field's name, a full one in a script.",
    }),
    body_file: z.string().optional().meta({
      description:
        "A file to send as the whole body, byte for byte, with its own type, for an API that takes the file itself.",
    }),
    body: z
      .json()
      .optional()
      .meta({ description: "The body: JSON, or text sent as it is." }),
    no_wait: NoWaitField,
  }),
  name: "apps.request",
  output: ResponseSchema,
  render(response, { method }) {
    // The body alone is stdout, whole, so it pipes into jq or rg; the status
    // line and any truncation note are ours and go to stderr. What the model
    // reads of a long one is the bash tool's to cut.
    return {
      stderr: `${statusLine(method, response)}${truncatedNote(response)}`,
      stdout: `${responseText(response)}\n`,
    };
  },
  async run({ app: slug, method, no_wait, params, path: to, ...sent }, ctx) {
    const { apps } = ctx.services;

    const app = await gatedApp(apps, slug, "api", ctx.role, to);
    if (app.manifest.type !== "api") {
      throw new CapabilityFailure(
        `"${app.slug}" is not an API app.`,
        "refused",
      );
    }
    const { manifest } = app;
    const { body, headers } = await requestBody(sent, ctx);
    const isStill = watchSignIn(app.slug);
    const origins = await keyOrigins(apps, app.slug, manifest);
    const { keys, refused, result } = await atPaceOf(
      app,
      ctx,
      no_wait,
      async (paced) => {
        const request = {
          body,
          headers,
          manifest,
          method,
          origins,
          paced,
          params,
          path: to,
          signal: withTimeout(
            ctx.signal,
            sent.files === undefined && sent.body_file === undefined
              ? REQUEST_TIMEOUT_MS
              : UPLOAD_TIMEOUT_MS,
          ),
        };
        if (manifest.auth.kind !== "oauth") {
          const stored = await keysFor(apps, app.slug, manifest, ctx.role);
          return {
            keys: stored,
            result: await performAppRequest({ ...request, keys: stored }),
            refused: false,
          };
        }
        // A signed-in API sends its access token, and the token it sent is
        // what is kept out of what the agent reads.
        const signed = await performSignedInRequest({
          apps,
          ...request,
          slug: app.slug,
        }).catch(async (error: unknown) => {
          await noteIfSignInLost(
            apps,
            app.slug,
            manifest,
            { cause: error },
            isStill,
          );
          throw (
            (await needsUserAgain(apps, app, ctx.role, { cause: error })) ??
            error
          );
        });
        // A 401 after the refresh is the service refusing the sign-in it was
        // just handed.
        const turnedAway =
          signed.result.isOk() && signed.result.value.status === 401;
        if (turnedAway) {
          await noteSignInLost(apps, app.slug, isStill);
        }
        return {
          keys: [bearerKey(signed.token)],
          result: signed.result,
          refused: turnedAway,
        };
      },
    );
    const redact = (value: string) => redactKeys(value, keys);
    if (result.isErr()) {
      const address = URL.parse(to)?.origin;
      if (
        result.error.reason !== "invalid-path" ||
        address === undefined ||
        origins.includes(address)
      ) {
        throw new CapabilityFailure(redact(result.error.message));
      }
      const asked = keyAddress(to);
      throw new CapabilityFailure(
        addressRefused({
          address: asked,
          app: app.slug,
          declined:
            asked !== undefined &&
            (await apps.connections.get(app.slug))?.declinedHosts?.includes(
              asked,
            ) === true,
          name: app.name,
          origins,
          role: ctx.role,
          sends:
            manifest.auth.kind === "oauth"
              ? "sign-in"
              : manifest.auth.kind === "none"
                ? "nothing"
                : "key",
        }),
      );
    }
    const response = result.value;
    // A text too long to hand over whole is kept as a file beside its start.
    const file =
      response.file ??
      (response.wholeText === undefined
        ? undefined
        : Buffer.from(redact(response.wholeText)));
    const saved =
      file &&
      (await saveAppFile({
        bytes: file,
        chatId: ctx.chatId,
        mimeType: response.contentType.split(";")[0]?.trim() || undefined,
        slug: app.slug,
        uri: redact(response.url),
      }));
    if (saved !== undefined) {
      recordAppBeside(redact(saved.line));
    }
    const text =
      response.file && saved ? redact(saved.line) : redact(response.bodyText);
    const output: Response = {
      body:
        response.contentType.includes("json") && !response.file
          ? z.json().parse(redactValue(jsonOrText(text), redact))
          : text,
      ...(response.contentType ? { content_type: response.contentType } : {}),
      ...(saved?.path === undefined ? {} : { file: saved.path }),
      headers: Object.fromEntries(
        Object.entries(response.headers).map(([name, value]) => [
          name,
          redact(value),
        ]),
      ),
      status: response.status,
      truncated: response.truncated,
      url: redact(response.url),
    };
    if (response.status >= 400) {
      const next = refused
        ? await reachLost(apps, app, ctx.role)
        : response.status === 429
          ? TOO_MANY_HINT
          : "";
      throw new ServiceFailure(
        `${statusLine(method, output)}${text}`,
        `\n${truncatedNote(output)}${next}`,
        { body: output.body, headers: output.headers, status: output.status },
      );
    }
    recordAppPage({ body: output.body, sent: sent.body, url: output.url });
    if (file) {
      recordFileAnswer({ bytes: file, mimeType: output.content_type });
    }
    return output;
  },
  summary:
    "Make any HTTP request to a connected API app, signed in for you: JSON, forms, file uploads and downloads.",
  surfaces: {
    cli: {
      colonPairs: ["headers"],
      flagNames: {
        files: "file",
        headers: "header",
        params: "param",
      },
      help: `The first request in a task sends nothing: it prints the app's guide on
stderr and exits 3; read it, then repeat. The response body alone is stdout,
whole, for jq; its status, and any link or location header, are on stderr, and
--json has every header. The body can come on stdin. A file it answers with, or
a text over 4 MB, is saved and its place named; --out writes it where you say.
Requests to one app, from every chat and task, run 8 at a time, and wait up to
45 seconds when it refuses more for now (HTTP 429). --no-wait sends one at once.`,
      positional: ["app", "method", "path", "body"],
      stdin: "body",
      words: ["app", "request"],
    },
    script: { positional: ["app", "method", "path"] },
  },
  text: responseText,
});

/** A body as the service would read it: text as it is, JSON as JSON. */
function bodyText(body: unknown): string {
  return typeof body === "string" ? body : JSON.stringify(body);
}

/** A response body as the service sent it, so a JSON string keeps its quotes for jq, and one cut off gets none. */
function responseText({ body, content_type, truncated }: Response): string {
  return typeof body === "string" &&
    content_type?.includes("json") &&
    !truncated
    ? JSON.stringify(body)
    : bodyText(body);
}

export const appsResources = defineCapability({
  gate: ({ app }, ctx) =>
    connectedAppGate(ctx.services.apps, app, "mcp", ctx.role),
  input: z.object({ app: AppField }),
  name: "apps.resources",
  output: z.object({
    app: z.string(),
    documents: z.array(
      z.object({
        description: z.string().optional(),
        mime_type: z.string().optional(),
        name: z.string(),
        uri: z.string(),
      }),
    ),
    /** Addresses the server fills in, each `{name}` with a value. */
    templates: z.array(
      z.object({
        description: z.string().optional(),
        name: z.string(),
        uri_template: z.string(),
      }),
    ),
    truncated: z.boolean(),
  }),
  async run({ app: slug }, ctx) {
    const { apps } = ctx.services;

    const app = await gatedApp(apps, slug, "mcp", ctx.role);
    const { manifest } = app;
    if (!isMcpManifest(manifest)) {
      throw new CapabilityFailure(
        `"${app.slug}" is not an MCP app.`,
        "refused",
      );
    }
    const isStill = watchSignIn(app.slug);
    const keys = await keysFor(apps, app.slug, manifest, ctx.role);
    const redact = await redactorFor(apps, app.slug, manifest, keys);
    const result = await atPaceOf(app, ctx, false, (paced) =>
      withAppMcpClient({
        apps,
        keys,
        manifest,
        manifestHash: app.manifestHash,
        paced,
        run: async (client) =>
          noteServerGuidance(app.slug, app.manifestHash, client).resources
            ? await listMcpResources(client)
            : undefined,
        signal: withTimeout(ctx.signal, REQUEST_TIMEOUT_MS),
        slug: app.slug,
      }),
    );
    if (result.isErr()) {
      await noteIfSignInLost(apps, app.slug, manifest, result.error, isStill);
      throw (
        (await needsUserAgain(apps, app, ctx.role, result.error)) ??
        new CapabilityFailure(redact(result.error.message))
      );
    }
    const listing = result.value;
    const text = (value: string | undefined) =>
      value === undefined ? {} : { description: firstSentence(redact(value)) };
    return {
      app: app.slug,
      documents: (listing?.resources ?? []).map((entry) => ({
        ...text(entry.description),
        ...(entry.mimeType && { mime_type: entry.mimeType }),
        name: redact(entry.name),
        uri: redact(entry.uri),
      })),
      templates: (listing?.templates ?? []).map((entry) => ({
        ...text(entry.description),
        name: redact(entry.name),
        uri_template: redact(entry.uriTemplate),
      })),
      truncated: listing?.truncated ?? false,
    };
  },
  summary: "List the documents a connected MCP app's server offers.",
  surfaces: {
    cli: {
      help: "A line each, then the addresses the server fills in.",
      positional: ["app"],
      words: ["app", "resources"],
    },
    script: { positional: ["app"] },
  },
  text({ app, documents, templates, truncated }) {
    if (documents.length === 0 && templates.length === 0) {
      return `${app}'s server offers no documents.\n`;
    }
    const line = (entry: {
      description?: string;
      mime_type?: string;
      name: string;
    }) =>
      `(${[entry.name, entry.mime_type].filter(Boolean).join(", ")})${entry.description ? `: ${entry.description}` : ""}`;
    return `${[
      `${documents.length} ${documents.length === 1 ? "document" : "documents"} on ${app}. \`${APP_COMMAND.name} read ${app} <uri>\` reads one.`,
      ...documents.map((entry) => `- ${entry.uri} ${line(entry)}`),
      ...(truncated ? ["[More pages than were listed]"] : []),
      ...(templates.length > 0
        ? [
            "\nAddresses to fill in (each {name} with a value), then read:",
            ...templates.map(
              (entry) => `- ${entry.uri_template} ${line(entry)}`,
            ),
          ]
        : []),
    ].join("\n")}\n`;
  },
});

export const appsRead = defineCapability({
  gate: ({ app }, ctx) =>
    connectedAppGate(ctx.services.apps, app, "mcp", ctx.role),
  input: z.object({
    app: AppField,
    uri: z
      .string({
        error: `read takes a document's address after the slug. See \`${APP_COMMAND.name} resources <slug>\`.`,
      })
      .min(1)
      .meta({
        description:
          "The document's address, as `instrument app resources` lists it.",
      }),
  }),
  name: "apps.read",
  // Each text part as the server sent it, and each binary part by where it was
  // saved.
  output: z.string(),
  async run({ app: slug, uri }, ctx) {
    const { apps } = ctx.services;

    const app = await gatedApp(apps, slug, "mcp", ctx.role);
    const { manifest } = app;
    if (!isMcpManifest(manifest)) {
      throw new CapabilityFailure(
        `"${app.slug}" is not an MCP app.`,
        "refused",
      );
    }
    const isStill = watchSignIn(app.slug);
    const keys = await keysFor(apps, app.slug, manifest, ctx.role);
    const redact = await redactorFor(apps, app.slug, manifest, keys);
    const result = await atPaceOf(app, ctx, false, (paced) =>
      withAppMcpClient({
        apps,
        keys,
        manifest,
        manifestHash: app.manifestHash,
        paced,
        run: (client) => {
          noteServerGuidance(app.slug, app.manifestHash, client);
          return readMcpResource(client, uri);
        },
        signal: withTimeout(ctx.signal, REQUEST_TIMEOUT_MS),
        slug: app.slug,
      }),
    );
    if (result.isErr()) {
      await noteIfSignInLost(apps, app.slug, manifest, result.error, isStill);
      throw (
        (await needsUserAgain(apps, app, ctx.role, result.error)) ??
        new CapabilityFailure(redact(result.error.message))
      );
    }
    const parts = await Promise.all(
      result.value.map(async (part) => {
        if ("text" in part) {
          return redact(part.text);
        }
        const file = redact(
          await keepAppFile({ ...part, chatId: ctx.chatId, slug: app.slug }),
        );
        recordAppBeside(file);
        return file;
      }),
    );
    const [only] = result.value;
    if (only && "bytes" in only && result.value.length === 1) {
      recordFileAnswer(only);
    }
    return parts.join("\n\n");
  },
  summary: "Read one document a connected MCP app's server offers.",
  surfaces: {
    cli: {
      help: "--out writes it to that file instead.",
      positional: ["app", "uri"],
      words: ["app", "read"],
    },
    script: { positional: ["app", "uri"] },
  },
  text: (contents) => `${contents.trimEnd()}\n`,
});

export const appsList = defineCapability({
  input: z.object({}),
  name: "apps.list",
  output: z.object({
    apps: z.array(
      z.object({
        /** Whom it is signed in as on this computer, by its own setup or else the first of its connections that says. */
        account: z.string().optional(),
        /** What is known of the account otherwise. */
        accountNote: z.string().optional(),
        /** What the user calls the account. */
        accountName: z.string().optional(),
        /** Whether any of its connections works here. */
        connected: z.boolean(),
        /** Each of its connections, where it has several. */
        connections: z
          .array(
            z.object({
              account: z.string().optional(),
              connected: z.boolean(),
              slug: z.string(),
            }),
          )
          .optional(),
        name: z.string(),
        slug: z.string(),
        status: z.string(),
        type: z.string(),
      }),
    ),
    invalid: z.array(z.object({ message: z.string(), slug: z.string() })),
  }),
  async run(_input, { services }) {
    const [{ apps, invalid }, recorded] = await Promise.all([
      listApps(),
      services.apps.connections.list(),
    ]);
    const everyWay = await withWays(apps);
    const waysOf = waysByApp(everyWay);
    const connections = await connectionsAsMacosSays(everyWay, recorded);
    const elsewhere = await connectedElsewhere(apps);
    const looks = await accountLooks(services.apps, apps);
    const noSignInAt = await Promise.all(
      apps.map(async ({ manifest, slug }) =>
        manifest.type === "web" &&
        (await webSignInStanding(
          services.personData,
          slug,
          manifest,
          connections[slug],
        )) === "nothing-in-browser"
          ? manifest.url
          : undefined,
      ),
    );
    const eachOf = (app: AppInfo) =>
      [app, ...(waysOf.get(app.slug) ?? [])].map((each) => ({
        account: accountHere(each, connections[each.slug]),
        connected: isConnected(connections[each.slug], each.manifestHash),
        slug: each.slug,
      }));
    return {
      apps: apps.map((app, index) => ({
        account: eachOf(app).find(({ account }) => account !== undefined)
          ?.account,
        // With further ways, `status` says each connection's.
        accountNote: waysOf.has(app.slug)
          ? undefined
          : accountNote(app, connections[app.slug]),
        accountName: looks.get(app.slug)?.name,
        connected: eachOf(app).some(({ connected }) => connected),
        connections: waysOf.has(app.slug) ? eachOf(app) : undefined,
        name: app.name,
        slug: app.slug,
        status: standingWithWays(app, {
          connections,
          elsewhere,
          models: services.models,
          noSignInAt: noSignInAt[index],
          ways: waysOf.get(app.slug) ?? [],
        }),
        type: app.manifest.type,
      })),
      invalid: invalid.map(({ message, slug }) => ({ message, slug })),
    };
  },
  summary: "Every app in the workspace and where it stands.",
  surfaces: {
    cli: { help: "", words: ["app", "list"] },
    script: {},
  },
  text({ apps, invalid }) {
    if (apps.length === 0 && invalid.length === 0) {
      return `No apps yet. \`${APP_COMMAND.name} catalog <name>\` to look one up, \`${APP_COMMAND.name} new\` to set it up.\n`;
    }
    return `${[
      ...apps.map(
        (app) =>
          `${app.slug}  ${app.name}${app.accountNote ? ` (${app.accountNote})` : ""}${app.accountName === undefined ? "" : ` (${accountCalled(app.accountName)})`}  ${app.type}  ${app.status}`,
      ),
      ...invalid.map(
        (entry) => `${entry.slug}  broken manifest: ${entry.message}`,
      ),
    ].join("\n")}\n`;
  },
});
