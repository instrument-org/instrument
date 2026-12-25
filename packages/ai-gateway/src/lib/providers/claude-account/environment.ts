/**
 * Environment that would run Claude Code on something other than the Claude
 * account Instrument signed it in to: an API key or token, which wins over
 * the account without a word, another endpoint, or a cloud provider.
 */
const SCRUBBED = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_OAUTH_TOKEN",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_VERTEX",
  // Skips the OAuth sign-in, so the account would not be used.
  "CLAUDE_CODE_SIMPLE",
];

/**
 * Environment that would override what Instrument asks of Claude Code: an
 * effort level that wins over the one each request sets, a timeout on every
 * MCP call, which would fail any of our tools that runs longer, and moving a
 * long call to the background, which answers the model without its result.
 */
const OVERRIDES = [
  "CLAUDE_AUTO_BACKGROUND_TASKS",
  "CLAUDE_CODE_EFFORT_LEVEL",
  "CLAUDE_CODE_MCP_AUTO_BACKGROUND_MS",
  "MCP_TOOL_TIMEOUT",
];

/**
 * Environment a running Claude Code gives the programs it starts, there when
 * Instrument itself was started from one (a developer's terminal, an agent
 * booting the app): kept, it would start every process here as a nested
 * session of that one, reporting to its messaging socket under its session
 * id, at its effort, as its entrypoint rather than the Agent SDK's.
 */
const INHERITED = [
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_EXECPATH",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_CODE_SESSION_ATTENDED",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_EFFORT",
  "CLAUDE_PID",
];

/** Where Claude Code sends its requests, whose route the proxy is looked up by. */
const CLAUDE_API_URL = "https://api.anthropic.com/";

/** Proxy settings the person may have given this process, which Claude Code then reads as they are. */
const PROXY_VARIABLES = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
];

let systemProxyFor: ((url: string) => string | undefined) | undefined;

/**
 * Says where the system proxy for a URL comes from. Claude Code reads only
 * the proxy environment variables, not the system's settings, so it is given
 * the proxy the system names for its API. The answer has to come at once, so
 * the host gives the last one it knows; asking here starts the first lookup.
 */
export function setClaudeCodeSystemProxy(
  proxyFor: (url: string) => string | undefined,
) {
  systemProxyFor = proxyFor;
  proxyFor(CLAUDE_API_URL);
}

/**
 * The environment Instrument runs Claude Code in, for every request and every
 * status check alike: this process's own, less anything in `SCRUBBED`,
 * `OVERRIDES` or `INHERITED`, with the config folder holding the account's
 * sign-in when there is one, and the system proxy for its API when one is
 * named and the person set no proxy variables of their own.
 */
export function claudeCodeEnvironment(
  configDir: string | undefined,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      !SCRUBBED.includes(name) &&
      !OVERRIDES.includes(name) &&
      !INHERITED.includes(name)
    ) {
      env[name] = value;
    }
  }
  if (configDir) {
    env.CLAUDE_CONFIG_DIR = configDir;
  }
  const proxy = systemProxyFor?.(CLAUDE_API_URL);
  if (
    proxy !== undefined &&
    !PROXY_VARIABLES.some((name) => env[name] !== undefined)
  ) {
    env.HTTPS_PROXY = proxy;
    env.HTTP_PROXY = proxy;
    // Loopback goes direct, as it does for this process's own requests.
    if (env.NO_PROXY === undefined && env.no_proxy === undefined) {
      env.NO_PROXY = "localhost,127.0.0.1,::1";
    }
  }
  // Claude Code cuts an MCP tool's description at 2,048 characters and its
  // result at 25,000 tokens. Our tools are served to it over MCP, and some of
  // their descriptions run far longer, so the model would see a different
  // tool than every other provider does. Our tools cap their own output.
  env.CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH = "1000000";
  env.MAX_MCP_OUTPUT_TOKENS = "1000000";
  // Our loop keeps the context: Claude Code must neither summarize our
  // history on its own nor tell the model a token budget of its own.
  env.DISABLE_AUTO_COMPACT = "1";
  env.CLAUDE_CODE_TOTAL_TOKENS_REMINDER = "off";
  // After a while with no words to the person, Claude Code adds a reminder to
  // a tool result asking for a few on what the model is doing. When only the
  // answer is left, its own text can get that line as the whole reply, so ours
  // says which words reach the person and what ends the turn.
  env.CLAUDE_CODE_SILENT_TURN_REMINDER_TEXT =
    "The user hasn't heard from you in a while. Words beside a tool call reach them while you work. A message with no tool call ends your turn, and is the whole answer they get.";
  // Our loop answers a failed step: Claude Code must neither ask a model the
  // person did not pick when one declines, nor send a stream that broke off
  // again whole, unstreamed, after part of it already reached us.
  env.CLAUDE_CODE_DISABLE_REFUSAL_FALLBACK = "1";
  env.CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK = "1";
  // Features of Claude Code's own that Instrument has its own version of, or
  // that would act on the account where the person cannot see it: notes it
  // keeps between sessions, recaps of an idle session, asking a stronger
  // model mid-task, and hiding MCP tools (all of ours) behind a search.
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  env.CLAUDE_CODE_ENABLE_AWAY_SUMMARY = "0";
  env.CLAUDE_CODE_DISABLE_ADVISOR_TOOL = "1";
  env.ENABLE_TOOL_SEARCH = "false";
  return env;
}
