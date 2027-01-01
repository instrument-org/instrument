import { APP_NAME, isExpectedNetworkError } from "@instrument-org/shared";
import {
  type OAuthClientProvider,
  UnauthorizedError,
} from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import {
  StreamableHTTPClientTransport,
  StreamableHTTPError,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  InvalidGrantError,
  InvalidTokenError,
  OAuthError,
} from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { type Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  ErrorCode,
  ListToolsResultSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { type JsonSchemaType } from "@modelcontextprotocol/sdk/validation";
import { err, ok, type Result } from "neverthrow";
import { isPlainObject, noop } from "radashi";
import { type z } from "zod";

import { AppPausedError, type PacedCall } from "../app-pace";
import { checkAppUrl } from "../safe-url";
import { type AnswerFile, answerParts, ToolAnswerSchema } from "./answer";
import { fetchForMcp } from "./fetch";
import {
  keepConnection,
  type KeptConnection,
  takeConnection,
} from "./kept-connections";
import { type LocalServerLaunch } from "./local-server";
import { SignInAgainError } from "./sign-in-again-error";

/**
 * How to reach and authenticate to an MCP server: its address, and the
 * headers its keys ride in (the credentials from the app's store), none for
 * an open server or one signed in to.
 */
export interface McpConnectionConfig {
  headers: Record<string, string>;
  url: string;
}

export interface McpConnectionError {
  /** What the connection threw, when it threw, so a caller can tell a server that is not there from a fault. */
  cause?: unknown;
  message: string;
  /**
   * `unauthorized`: the key or sign-in was refused, and a new one may fix it.
   * `forbidden`: the server refused anyway (HTTP 403), which a new sign-in
   * does not change.
   * `client-refused`: the server would not register Instrument as a client, so
   * no sign-in to it can start.
   */
  reason:
    | "client-refused"
    | "connect"
    | "forbidden"
    | "protocol"
    | "unapproved"
    | "unauthorized";
}

interface McpCallResult {
  /** The answer's pictures and documents, each as `keepFile` named it. */
  files: string[];
  isError: boolean;
  /** The result's `_meta`, as the server sent it. */
  meta: unknown;
  /** The tool's `structuredContent`, where the server sent one: the result as data rather than prose. */
  structured?: object;
  /** The whole answer in order: its words, and each file as `keepFile` named it. */
  text: string;
  /** The answer's words alone. */
  words: string;
}

interface McpToolSummary {
  /** The server's own hints: whether the tool only reads, or can destroy. */
  annotations?: {
    destructiveHint?: boolean;
    openWorldHint?: boolean;
    readOnlyHint?: boolean;
    title?: string;
  };
  description: string;
  inputSchema: unknown;
  name: string;
  outputSchema?: unknown;
}

/**
 * Call one MCP tool and flatten its content to text for the agent, keeping
 * its structured result beside the text where the server sent one, and each
 * picture or document in it where `keepFile` puts one.
 */
export async function callMcpTool(
  client: Client,
  {
    args,
    keepFile,
    name,
    onProgress,
    signal,
    slug,
    timeoutMs,
  }: {
    args: Record<string, unknown>;
    /** Puts a file the answer has where the agent can open it, and says where. */
    keepFile: (file: AnswerFile) => Promise<string>;
    name: string;
    /** Hears what the server says of the call before it answers, where the server is told to. */
    onProgress?: (progress: unknown) => void;
    signal?: AbortSignal;
    /** The app, as the agent's commands name it. */
    slug: string;
    /** How long to wait for the answer, where the SDK's own minute is not it. */
    timeoutMs?: number;
  },
): Promise<McpCallResult> {
  // The SDK goes on listening to the signal it is given after the answer, and
  // tells the server a finished call is canceled if it aborts later, which on
  // a connection kept for the next call is one more request to the app.
  const stopped = new AbortController();
  const stop = () => {
    stopped.abort(signal?.reason);
  };
  if (signal?.aborted) {
    stop();
  }
  signal?.addEventListener("abort", stop);
  let result: z.output<typeof ToolAnswerSchema>;
  try {
    // A plain request, since the SDK's `callTool` throws where the answer
    // does not fit the output schema the server lists for the tool: the tool
    // has run by then, and a send reported as failed is sent again.
    // An abort tells the server the call is canceled, so it stops the work too.
    result = await client.request(
      { method: "tools/call", params: { arguments: args, name } },
      ToolAnswerSchema,
      { onprogress: onProgress, signal: stopped.signal, timeout: timeoutMs },
    );
  } catch (error) {
    // Some servers check arguments at the protocol level, answering with
    // InvalidParams where the SDK's own servers send a refused result.
    if (
      error instanceof McpError &&
      error.code === Number(ErrorCode.InvalidParams)
    ) {
      const refusal = describeMcpFailure(error);
      return {
        files: [],
        isError: true,
        meta: undefined,
        text: refusal,
        words: refusal,
      };
    }
    throw error;
  } finally {
    signal?.removeEventListener("abort", stop);
  }
  const parts = await Promise.all(
    answerParts(result.content ?? [], { slug }).map(async (part) =>
      "file" in part
        ? { file: await keepFile(part.file) }
        : { words: part.words },
    ),
  );
  const structured = structuredOf(result.structuredContent);
  const text = parts.map((part) => part.file ?? part.words).join("\n");
  return {
    files: parts.flatMap((part) => part.file ?? []),
    isError: result.isError === true,
    meta: result._meta,
    structured,
    // A server should send the text form too, but one that sends only the
    // data still has said something.
    text:
      text === "" && structured ? JSON.stringify(structured, null, 2) : text,
    words: parts.flatMap((part) => part.words ?? []).join("\n"),
  };
}

/** The structured result, which the protocol has be an object and some servers make a list. */
function structuredOf(value: unknown): object | undefined {
  return Array.isArray(value) || isPlainObject(value)
    ? (value satisfies object)
    : undefined;
}

/**
 * Whether a call ended with no answer to it, so the server may have done it
 * all the same: it timed out, the connection dropped, or a gateway in front
 * of the server gave up on it.
 */
export function callUnanswered(error: unknown): boolean {
  if (error instanceof McpError) {
    return (
      error.code === Number(ErrorCode.RequestTimeout) ||
      error.code === Number(ErrorCode.ConnectionClosed)
    );
  }
  if (error instanceof StreamableHTTPError) {
    return error.code !== undefined && error.code >= 500;
  }
  return isExpectedNetworkError(error);
}

const schemaValidator = new AjvJsonSchemaValidator();

/**
 * The listed tool whose name differs from `name` only in hyphens and
 * underscores: a Python script calling a tool as a method can only write
 * `notion-fetch` as `notion_fetch`. Nothing where the server lists `name`
 * itself, or where more than one tool fits.
 */
export async function mcpToolSpelledLike(
  client: Client,
  name: string,
): Promise<string | undefined> {
  const names = (await everyTool(client).catch(() => [])).map(
    (tool) => tool.name,
  );
  if (names.includes(name)) {
    return undefined;
  }
  const underscored = name.replaceAll("-", "_");
  const alike = names.filter(
    (each) => each.replaceAll("-", "_") === underscored,
  );
  return alike.length === 1 ? alike[0] : undefined;
}

/**
 * What in a refused call's arguments does not fit the tool's input schema,
 * with the schema, so the call can be fixed without looking the tool up
 * first. Nothing where they fit (the refusal was about something else),
 * where the server no longer lists the tool, or where its schema does not
 * compile.
 */
export async function mcpArgumentProblem(
  client: Client,
  { args, name }: { args: Record<string, unknown>; name: string },
): Promise<{ problem: string; schema: unknown } | undefined> {
  const listed = await everyTool(client).catch(() => []);
  const tool = listed.find((candidate) => candidate.name === name);
  if (!tool) {
    return undefined;
  }
  try {
    // The listing types the schema loosely; the SDK hands the same object
    // to its validator when it checks a tool's output.
    const check = schemaValidator.getValidator(
      tool.inputSchema as JsonSchemaType,
    )(args);
    return check.valid
      ? undefined
      : { problem: check.errorMessage, schema: tool.inputSchema };
  } catch {
    return undefined;
  }
}

/**
 * What a connected server says about itself at the handshake: its
 * instructions for using it, and whether it offers resources. Read from the
 * connection in hand, so it is what the server says now.
 */
export function mcpServerGuidance(client: Client): McpServerGuidance {
  const instructions = client.getInstructions()?.trim();
  return {
    ...(instructions ? { instructions } : {}),
    resources: client.getServerCapabilities()?.resources !== undefined,
  };
}

export interface McpServerGuidance {
  instructions?: string;
  resources: boolean;
}

/** How many pages of a resource listing are followed before it is called cut. */
const RESOURCE_PAGES = 10;

interface McpResourceListing {
  resources: {
    description?: string;
    mimeType?: string;
    name: string;
    uri: string;
  }[];
  templates: { description?: string; name: string; uriTemplate: string }[];
  /** Whether a listing had more pages than were followed. */
  truncated: boolean;
}

/** The resources and resource templates a server offers, across its pages. */
export async function listMcpResources(
  client: Client,
): Promise<McpResourceListing> {
  const listing: McpResourceListing = {
    resources: [],
    templates: [],
    truncated: false,
  };
  let cursor: string | undefined;
  for (let page = 0; ; page++) {
    if (page === RESOURCE_PAGES) {
      listing.truncated = true;
      break;
    }
    const result = await client.listResources(cursor ? { cursor } : {});
    for (const { description, mimeType, name, uri } of result.resources) {
      listing.resources.push({ description, mimeType, name, uri });
    }
    cursor = result.nextCursor;
    if (!cursor) {
      break;
    }
  }
  // A server may offer fixed resources without templates, and some answer
  // the templates request with an error rather than an empty list.
  const templates = await client.listResourceTemplates().catch(() => undefined);
  for (const {
    description,
    name,
    uriTemplate,
  } of templates?.resourceTemplates ?? []) {
    listing.templates.push({ description, name, uriTemplate });
  }
  return listing;
}

/**
 * One resource's contents: each text part as it came, each binary part as
 * its bytes, in the order the server sent them.
 */
export async function readMcpResource(
  client: Client,
  uri: string,
): Promise<
  (
    | { bytes: Buffer; mimeType?: string; uri: string }
    | { mimeType?: string; text: string; uri: string }
  )[]
> {
  const result = await client.readResource({ uri });
  return result.contents.map((content) =>
    "text" in content
      ? { mimeType: content.mimeType, text: content.text, uri: content.uri }
      : {
          bytes: Buffer.from(content.blob, "base64"),
          mimeType: content.mimeType,
          uri: content.uri,
        },
  );
}

/** Past any server's listing: what stops one whose pages never end. */
const TOOL_PAGES_MAX = 100;

/** Every tool a server lists, across its pages. */
async function everyTool(client: Client): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < TOOL_PAGES_MAX; page++) {
    // A plain request, since the SDK's `listTools` compiles every tool's output
    // schema, blocking the thread, for a check only its own `callTool` makes.
    const result = await client.request(
      { method: "tools/list", params: cursor ? { cursor } : {} },
      ListToolsResultSchema,
    );
    tools.push(...result.tools);
    cursor = result.nextCursor;
    if (!cursor) {
      return tools;
    }
  }
  throw new Error(
    `The server's list of tools has more than ${TOOL_PAGES_MAX} pages.`,
  );
}

/** List the tools an MCP server exposes (name, description, input schema). */
export async function listMcpTools(client: Client): Promise<McpToolSummary[]> {
  const tools = await everyTool(client);
  return tools.map((tool) => ({
    annotations: tool.annotations,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema,
    name: tool.name,
    outputSchema: tool.outputSchema,
  }));
}

/**
 * The same, for a server that runs on this machine: spawn it, speak MCP over
 * its stdio, and end the process when the operation does. The launch comes
 * from `prepareLocalServer`, which is what decides that a package may run at
 * all; nothing here reads the manifest.
 *
 * A server that dies on startup says why on stderr (a missing app, an
 * unsupported OS), so that is captured and carried into the error rather than
 * left as an unexplained closed pipe.
 */
export async function withLocalMcpClient<T>({
  launch,
  run,
}: {
  launch: LocalServerLaunch;
  run: (client: Client) => Promise<T>;
}): Promise<Result<T, McpConnectionError>> {
  const transport = new StdioClientTransport({
    args: launch.args,
    command: launch.command,
    env: launch.env,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk: Buffer) => {
    stderr = `${stderr}${chunk.toString("utf8")}`.slice(-800);
  });
  return runWithTransport(
    transport,
    run,
    () => stderr.trim(),
    launch.startTimeoutMs,
  );
}

/**
 * Run an operation on a connected MCP client over Streamable HTTP with the
 * given auth. Never throws: connection and protocol failures come back as a
 * typed Result.
 *
 * With a `keepAs`, the connection is kept for a while afterward and the next
 * operation under the same name runs on it, which spares the server the two
 * requests a connection opens with. One operation has it at a time, so several
 * at once open one each. A kept connection the server has since forgotten is
 * replaced and the operation run again, which repeats nothing: the server
 * refuses such a request before looking at what it asks.
 */
export async function withMcpClient<T>({
  authProvider,
  config,
  keepAs,
  paced,
  run,
  signal,
}: {
  // When present (OAuth apps), the SDK reads/refreshes tokens through the
  // provider and injects the Authorization header itself; config.headers are
  // ignored. On a missing/expired token with no interactive follow-up the
  // connect throws UnauthorizedError, or the provider's SignInAgainError,
  // surfaced here as `unauthorized`.
  authProvider?: OAuthClientProvider;
  config: McpConnectionConfig;
  /** Everything two operations must share to run on one connection: the app, who is signed in, and the session asking. */
  keepAs?: string;
  /** The agent's call this is for, whose requests go at the app's pace. */
  paced?: PacedCall;
  run: (client: Client) => Promise<T>;
  signal?: AbortSignal;
}): Promise<Result<T, McpConnectionError>> {
  let url: URL;
  try {
    url = new URL(config.url);
  } catch {
    return err({
      message: `Invalid MCP server URL: ${config.url}`,
      reason: "connect",
    });
  }
  // Same guard the api path runs, so a manifest cannot send a credential over
  // plain http by choosing the mcp type.
  const unsafe = await checkAppUrl(url);
  if (unsafe !== null) {
    return err({ message: unsafe, reason: "connect" });
  }

  const kept = keepAs === undefined ? undefined : takeConnection(keepAs);
  if (kept) {
    kept.use.paced = paced;
    kept.use.signal = signal;
    const result = await runConnected(kept, run, keepAs);
    if (result.isOk() || !forgotten(result.error.cause)) {
      return result;
    }
  }

  const use: KeptConnection["use"] = { paced, signal };
  const transport = new StreamableHTTPClientTransport(url, {
    authProvider,
    fetch: fetchForUse(url, use),
    requestInit: { headers: authProvider ? {} : config.headers },
  });
  const client = new Client({ name: APP_NAME, version: "1.0.0" });
  try {
    await client.connect(transport);
  } catch (error) {
    await transport.close().catch(noop);
    return err(connectionError(error, "connect", undefined));
  }
  return runConnected({ client, use }, run, keepAs);
}

/** Runs one operation on an open connection, then keeps it where it worked and closes it where it did not. */
async function runConnected<T>(
  connection: KeptConnection,
  run: (client: Client) => Promise<T>,
  keepAs: string | undefined,
): Promise<Result<T, McpConnectionError>> {
  let value: T;
  try {
    value = await run(connection.client);
  } catch (error) {
    await connection.client.close().catch(noop);
    return err(connectionError(error, "protocol", undefined));
  }
  if (keepAs === undefined) {
    await connection.client.close().catch(noop);
  } else {
    keepConnection(keepAs, connection);
  }
  return ok(value);
}

/**
 * Whether a server refused a request on a kept connection for the connection
 * itself: 404 for a session it has ended, as the spec has it, and the 400 some
 * servers send for one they do not know.
 */
function forgotten(error: unknown): boolean {
  return (
    error instanceof StreamableHTTPError &&
    (error.code === 404 || error.code === 400)
  );
}

/**
 * The connection's `fetch`, for whichever operation has it: requests to the
 * server go at the app's pace, and those the SDK makes to sign in or refresh
 * go straight out, ended by the operation's signal.
 *
 * For a paced operation, the stream the SDK opens for messages the server
 * sends unasked is answered here as one the server does not offer. Nothing
 * reads them, and it would be one more request against the app's limit.
 */
function fetchForUse(url: URL, use: KeptConnection["use"]): typeof fetch {
  return async (input, init) => {
    const { paced, signal } = use;
    const target = input instanceof Request ? input.url : String(input);
    if (target !== url.href) {
      return fetchForMcp(input, { ...init, signal: init?.signal ?? signal });
    }
    if (!paced) {
      return fetchForMcp(input, init);
    }
    if (
      init?.method === "GET" &&
      !new Headers(init.headers).has("last-event-id")
    ) {
      return new Response(null, { status: 405 });
    }
    return paced.send(() => fetchForMcp(input, init), init?.signal);
  };
}

/**
 * Connect a client over the given transport, run one operation, and always
 * close. Never throws: connection and protocol failures come back as a typed
 * Result.
 */
async function runWithTransport<T>(
  transport: Transport,
  run: (client: Client) => Promise<T>,
  detail: () => string,
  /** How long the server has to answer the first request, where the SDK's own minute is not it. */
  startTimeoutMs?: number,
): Promise<Result<T, McpConnectionError>> {
  const client = new Client({ name: APP_NAME, version: "1.0.0" });

  try {
    await client.connect(transport, { timeout: startTimeoutMs });
  } catch (error) {
    await transport.close().catch(noop);
    return err(connectionError(error, "connect", detail()));
  }

  try {
    const value = await run(client);
    return ok(value);
  } catch (error) {
    return err(connectionError(error, "protocol", detail()));
  } finally {
    await client.close().catch(noop);
  }
}

/**
 * What the SDK threw, as the agent should read it: the HTTP status, the OAuth
 * error code, or the JSON-RPC error's data beside the message, since the SDK
 * keeps those out of `message` and a badly written server is only debuggable
 * from what it actually said. Cut short past `FAILURE_CHARS`: a server that
 * answers with a web page has the SDK quote the whole page as its raw body,
 * and every reader of this (the agent, a toast, the log) wants only the start.
 */
export function describeMcpFailure(error: unknown): string {
  const said = describeMcpFailureWhole(error);
  return said.length > FAILURE_CHARS
    ? `${said.slice(0, FAILURE_CHARS).trimEnd()}…`
    : said;
}

const FAILURE_CHARS = 1000;

function describeMcpFailureWhole(error: unknown): string {
  if (error instanceof StreamableHTTPError) {
    // -1 is the SDK's own code for a response it could not read (an
    // unexpected content type), not a status.
    return error.code === undefined || error.code < 0
      ? error.message
      : `HTTP ${error.code}: ${error.message}`;
  }
  if (error instanceof OAuthError) {
    // `message` is only the server's `error_description`, which may be empty.
    return error.message === ""
      ? `OAuth ${error.errorCode}`
      : `OAuth ${error.errorCode}: ${error.message}`;
  }
  if (error instanceof McpError && error.data !== undefined) {
    return `${error.message} ${JSON.stringify(error.data).slice(0, 800)}`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * Whether the server refused who is asking, from the SDK's own error types
 * and the sign-in this app's OAuth provider found gone (`SignInAgainError`).
 * The token endpoint's `invalid_grant` (a refresh token revoked or expired)
 * reaches here only after the SDK has cleared the tokens and retried, so a new
 * sign-in is what fixes it. `invalid_client` and `unauthorized_client` reach
 * here only after the SDK has cleared the client registration and retried as
 * well: the server refuses this client outright, a new sign-in would meet the
 * same refusal, so they stay plain failures with their code shown.
 */
function authFailure(error: unknown): "forbidden" | "unauthorized" | undefined {
  if (
    error instanceof UnauthorizedError ||
    error instanceof SignInAgainError ||
    error instanceof InvalidGrantError ||
    error instanceof InvalidTokenError
  ) {
    return "unauthorized";
  }
  if (error instanceof StreamableHTTPError) {
    if (error.code === 401) {
      return "unauthorized";
    }
    if (error.code === 403) {
      return "forbidden";
    }
  }
  return undefined;
}

/**
 * Whether the server refused Instrument's sign-in client itself
 * (`invalid_client`, `unauthorized_client`), which a new sign-in meets again:
 * the SDK has already cleared the registration and retried by the time one
 * reaches here.
 */
export function clientRefused(error: unknown): boolean {
  return (
    error instanceof OAuthError &&
    (error.errorCode === "invalid_client" ||
      error.errorCode === "unauthorized_client")
  );
}

/** Whether a call was held back or refused because too many were sent, so it was not carried out. */
export function tooManyRequests(error: unknown): boolean {
  return (
    error instanceof AppPausedError ||
    (error instanceof StreamableHTTPError && error.code === 429)
  );
}

function connectionError(
  error: unknown,
  phase: "connect" | "protocol",
  said: string | undefined,
): McpConnectionError {
  const reason = authFailure(error) ?? phase;
  const lead = {
    connect: tooManyRequests(error)
      ? ""
      : "Could not connect to the MCP server: ",
    forbidden: "The MCP server refused access (forbidden): ",
    protocol: "",
    unauthorized: "The MCP server rejected the credential (unauthorized): ",
  }[reason];
  return {
    cause: error,
    message: `${lead}${describeMcpFailure(error)}${wrote(said)}`,
    reason,
  };
}

/** How much of what a server wrote goes on its failure's first line. */
const WROTE_CHARS = 200;

/**
 * What a server that stopped wrote, for the end of its failure. The last of
 * it, where the reason usually is, goes on the failure's own line, which is
 * all a card or a toast shows; all of it follows below when that is more.
 */
function wrote(said: string | undefined): string {
  if (!said) {
    return "";
  }
  const line = said.replaceAll(/\s+/g, " ");
  return line.length > WROTE_CHARS
    ? `; the server wrote: …${line.slice(-WROTE_CHARS)}\n${said}`
    : `; the server wrote: ${line}`;
}
