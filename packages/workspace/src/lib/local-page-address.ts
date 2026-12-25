import { fileURLToPath, pathToFileURL } from "node:url";

import {
  classifyHostPath,
  otherFolders,
  shellPath,
  unsandboxedOperandRefusal,
  type WorkspaceFsLayout,
} from "./workspace-fs-layout";

/**
 * A page on this computer has one address, its `file://` URL, whoever opens
 * it. The person's browser tab shows that address; the agent's browser loads
 * that same address, so what the agent checks is the page the person sees.
 * The agent names such a page by its own path (`work/report.html`,
 * `/Users/sam/Docs/page.html`), and these translate between the two spellings
 * at the edge of the agent's browser. They differ on Windows, where the shell
 * spells `C:\Users\sam` as `/c/Users/sam`.
 */

/**
 * The agent's path for a `file://` address, or null when the address is not a
 * local file the agent could read (see {@link agentPathOfHostFile}).
 */
export function agentPathOfFileUrl(
  layout: WorkspaceFsLayout,
  url: string,
): null | string {
  let hostPath: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "file:") {
      return null;
    }
    hostPath = fileURLToPath(parsed);
  } catch {
    return null;
  }
  return agentPathOfHostFile(layout, hostPath);
}

/**
 * The agent's path for a file on this computer, or null when the agent could
 * not read that file with its own tools: outside every folder it reaches,
 * kept from it by the rules, or reached through a symlink that leaves its
 * folder or leads somewhere the rules keep from it. The home folder is one
 * mount, so a link from an open folder in it to a closed one leaves nothing.
 */
export function agentPathOfHostFile(
  layout: WorkspaceFsLayout,
  hostPath: string,
): null | string {
  const found = classifyHostPath(layout, hostPath);
  return found === null ||
    found.escapes ||
    unsandboxedOperandRefusal(layout, shellPath(hostPath), "read") !== undefined
    ? null
    : found.shellPath;
}

/** How a file outside every folder is named to the agent. */
const OUTSIDE_FILE_ADDRESS = "file://<a file outside your folders>";

/**
 * Text the agent's browser printed, with every `file://` address in a folder it reaches
 * spelled in the agent's own paths, which the agent can hand straight back to
 * `agent-browser open`; they differ from the host's on Windows
 * (`file:///C:/Users/sam/report.html` becomes `file:///c/Users/sam/report.html`). An address
 * outside every folder is a place on this computer the agent has no path for,
 * and is named only as that.
 */
export function agentSpellingOfFileUrls(
  text: string,
  layout: WorkspaceFsLayout,
): string {
  const folders = [layout.chat, ...otherFolders(layout)].toSorted(
    (a, b) => b.hostRoot.length - a.hostRoot.length,
  );
  let result = text;
  for (const folder of folders) {
    const hostUrl = fileUrlOfHostPath(folder.hostRoot);
    const agentUrl = `file://${folder.shellRoot}`;
    result = result.replaceAll(
      new RegExp(`${escapeRegExp(hostUrl)}(?=[/?#]|$|[^\\w%.-])`, "g"),
      agentUrl,
    );
  }
  const roots = folders
    .map((folder) => escapeRegExp(folder.shellRoot.slice(1)))
    .join("|");
  return result.replaceAll(
    new RegExp(
      String.raw`file:\/\/\/(?!(?:${roots})(?:[\/?#]|$|[^\w%.-]))[^\s"'<>)\]]*`,
      "g",
    ),
    OUTSIDE_FILE_ADDRESS,
  );
}

/** The `file://` address of a file on this computer. */
export function fileUrlOfHostPath(hostPath: string): string {
  return pathToFileURL(hostPath).href;
}

/**
 * Whether an address loads a file on this computer, however it is spelled:
 * the browser strips leading spaces and control characters and drops tabs
 * and newlines before it reads the scheme, so a pattern on the raw string
 * misses ` file://` and `file\n:///`, and `view-source:` shows the file it
 * wraps.
 */
export function isLocalAddress(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === "view-source:") {
    return isLocalAddress(parsed.href.slice("view-source:".length));
  }
  return parsed.protocol === "file:";
}

function escapeRegExp(text: string) {
  return text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
}
