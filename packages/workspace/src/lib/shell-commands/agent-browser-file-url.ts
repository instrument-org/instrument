import { fileUrlOfHostPath } from "../local-page-address";
import { normalizePath } from "../normalize-path";
import {
  resolveHostPath,
  shellPath,
  unsandboxedOperandRefusal,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import { parseAgentBrowserArgs } from "./agent-browser-args";
import { isTabClose } from "./agent-browser-tab-ids";

/**
 * Subcommands whose first positional is a URL to load, besides `tab new`,
 * whose URL comes after `new`. Deliberately narrow:
 * the other path-taking subcommands (`screenshot`, `pdf`, `download`) name an
 * output file that must stay a sandbox path, not become an address, and
 * `pushstate` takes a same-document route that a new address would break.
 */
const NAVIGATION_SUBCOMMANDS = new Set(["goto", "navigate", "open", "read"]);

/** The shell a command's paths are read in. */
interface SandboxContext {
  cwd: string;
  fs: {
    exists(path: string): Promise<boolean>;
    resolvePath(cwd: string, path: string): string;
  };
}

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:/i;

/** What a navigation command is told to load, or nothing for any other command. */
function navigationTarget(args: string[]) {
  const { subArgs, subcommand } = parseAgentBrowserArgs(args);
  // `tab new <url>` opens a tab at its address, the URL after `new`.
  const opensTab = subcommand === "tab" && subArgs[1]?.value === "new";
  if (
    subcommand === undefined ||
    (!opensTab && !NAVIGATION_SUBCOMMANDS.has(subcommand))
  ) {
    return undefined;
  }
  // `--` rather than `-`, matching how the CLI itself picks the URL out of a
  // navigation command's remaining args, so the rewrite lands on exactly the
  // argument the browser will be told to load.
  return subArgs
    .slice(opensTab ? 2 : 1)
    .find(({ value }) => !value.startsWith("--"));
}

/** Commands that look at the page already open, and act on nothing in it. */
const PRINTS = new Set(["pdf", "screenshot", "wait"]);

/**
 * Whether a command is one of those that turn a file into a printed page or a
 * picture: opening a file on this computer, waiting for it, `pdf`,
 * `screenshot` and closing its tab.
 */
export async function printsLocalFile(
  args: string[],
  ctx: SandboxContext,
): Promise<boolean> {
  const { subcommand = "" } = parseAgentBrowserArgs(args);
  if (PRINTS.has(subcommand) || isTabClose(args)) {
    return true;
  }
  const target = subcommand === "read" ? undefined : navigationTarget(args);
  return (
    target !== undefined &&
    (/^file:/i.test(target.value) ||
      (await parseSandboxTarget(target.value, ctx)) !== undefined)
  );
}

/**
 * Point the browser at a file the agent can reach, by the address the person
 * would see it at: its `file://` URL on this computer. The agent asks for
 * `work/report.html`, `/Users/sam/Docs/page.html`, or
 * `file:///Users/sam/Docs/page.html` and the page loads where the person's own
 * tab would load it, with the same folder rules, so what the agent checks is
 * what the person sees. The browser's output is spelled back in the agent's
 * paths ({@link agentSpellingOfFileUrls}).
 *
 * A `file:` argument that names nothing the agent can read is refused here
 * rather than passed on: the browser's `file://` root is the whole computer.
 */
export async function rewriteNavigationArgToFileUrl(
  args: string[],
  layout: WorkspaceFsLayout,
  ctx: SandboxContext,
): Promise<{ args: string[] } | { error: string }> {
  const target = navigationTarget(args);
  if (target === undefined) {
    return { args };
  }

  const parsed = await parseSandboxTarget(target.value, ctx);
  if (parsed === undefined) {
    return /^file:/i.test(target.value)
      ? { error: unreachableFileMessage(target.value) }
      : { args };
  }

  // A path the agent named that no folder holds is refused whatever its
  // spelling: passed on, the CLI would read `/Users/...` as a host name.
  const resolved = resolveHostPath(layout, parsed.path);
  if (resolved === null) {
    return { error: unreachableFileMessage(target.value) };
  }
  // A page the agent opens is a file it reads, held to the same rules, where
  // its links lead too.
  const refusal = unsandboxedOperandRefusal(
    layout,
    shellPath(resolved.hostPath),
    "read",
  );
  if (refusal) {
    return { error: refusal };
  }

  const fileUrl = `${fileUrlOfHostPath(resolved.hostPath)}${parsed.suffix}`;
  return {
    args: args.map((arg, index) => (index === target.index ? fileUrl : arg)),
  };
}

async function parseSandboxTarget(
  arg: string,
  ctx: SandboxContext,
): Promise<undefined | { isFileUrl: boolean; suffix: string; path: string }> {
  if (arg.toLowerCase().startsWith("file:")) {
    let url: URL;
    try {
      url = new URL(arg);
    } catch {
      return undefined;
    }
    // `file://host/path` addresses another machine; only the local forms
    // (`file:///path`, `file://localhost/path`) name a path in the shell.
    if (url.host !== "" && url.host !== "localhost") {
      return undefined;
    }
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return undefined;
    }
    return {
      isFileUrl: true,
      suffix: `${url.search}${url.hash}`,
      path: normalizePath(pathname),
    };
  }

  if (SCHEME_PATTERN.test(arg) || arg.startsWith("//")) {
    return undefined;
  }

  if (arg.startsWith("/")) {
    return { isFileUrl: false, suffix: "", path: normalizePath(arg) };
  }

  // A bare relative path is indistinguishable from a bare hostname the CLI
  // would normalize to https (`example.com/pricing`), so it only becomes a
  // file address when the sandbox actually holds that file.
  const path = normalizePath(ctx.fs.resolvePath(ctx.cwd, arg));
  return (await ctx.fs.exists(path))
    ? { isFileUrl: false, suffix: "", path }
    : undefined;
}

function unreachableFileMessage(arg: string) {
  return `${arg} is not a file you can open. Open a file by its path (agent-browser open site/page.html, or the full path of a file in one of your folders).`;
}
