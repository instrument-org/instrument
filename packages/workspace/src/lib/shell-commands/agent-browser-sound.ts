import { z } from "zod";

import {
  TAB_SOUND_REFUSED_MODEL_TEXT,
  tabSoundLabel,
  tabSoundNewsModelText,
  tabSoundSetModelText,
} from "../../model-text/notes/tab-sound-model-text";
import { type BrowserConfig, parseBrowserTargetId } from "../../types";
import {
  type ChatPageTab,
  chatPageTabs,
  type ChatTabsOptions,
  pageTabNamed,
} from "../chat/chat-page-tabs";
import { parseAgentBrowserArgs } from "./agent-browser-args";
import { FOLLOW_UP_TABS_ARGS } from "./agent-browser-follow-up";
import { activeTabId } from "./agent-browser-tab-ids";

type SoundBrowser = Pick<BrowserConfig, "tabSound">;

/** A chat, with what its tabs and their sound are read from. */
type ChatSoundOptions = ChatTabsOptions & { browser: SoundBrowser };

interface CommandOutput {
  exitCode: number | undefined;
  stderr: string;
  stdout: string;
}

/** `mute` and `unmute`, which the app answers, since a tab's sound is the window's. */
export function soundCommandOf(args: readonly string[]): boolean | undefined {
  const { subcommand } = parseAgentBrowserArgs([...args]);
  return subcommand === "mute"
    ? true
    : subcommand === "unmute"
      ? false
      : undefined;
}

/**
 * `agent-browser mute [tab]` or `unmute [tab]`: the tab named by its id, or
 * the active one. Unmuting a tab the person muted is refused.
 */
export async function setTabSound({
  args,
  browser,
  chatId,
  muted,
  run,
  tabHost,
}: ChatSoundOptions & {
  args: readonly string[];
  muted: boolean;
  run: (args: string[]) => Promise<CommandOutput>;
}): Promise<CommandOutput> {
  const command = muted ? "mute" : "unmute";
  const named = parseAgentBrowserArgs([...args]).subArgs[1]?.value;
  let id = named;
  if (id === undefined) {
    const tabs = await run(FOLLOW_UP_TABS_ARGS);
    if (tabs.exitCode !== 0) {
      return tabs;
    }
    id = activeTabId(tabs.stdout);
  }
  const pages = await chatPageTabs({ browser, chatId, tabHost });
  const tab = id === undefined ? undefined : pageTabNamed(pages, id);
  const targetId =
    tab === undefined ? null : parseBrowserTargetId(tab.targetId);
  const sound =
    targetId === null ? undefined : await browser.tabSound(targetId, muted);
  if (tab === undefined || sound === undefined) {
    return {
      exitCode: 1,
      stderr:
        named === undefined
          ? `agent-browser: ${command} applies to this chat's tabs, and it has none yet. Open the page first.\n`
          : `agent-browser: no tab ${named} in this chat's tab group. \`agent-browser tab list\` names them.\n`,
      stdout: "",
    };
  }
  if (sound.refused) {
    return { exitCode: 1, stderr: TAB_SOUND_REFUSED_MODEL_TEXT, stdout: "" };
  }
  return {
    exitCode: 0,
    stderr: "",
    stdout: tabSoundSetModelText({
      muted,
      state: sound.state,
      tab: tab.id,
      title: tab.title,
    }),
  };
}

/** The sound label of the tab agents name `id`, or none for a silent one. */
async function labelOf(
  browser: SoundBrowser,
  pages: readonly ChatPageTab[] | undefined,
  id: string,
): Promise<string | undefined> {
  const tab = pageTabNamed(pages, id);
  const targetId =
    tab === undefined ? null : parseBrowserTargetId(tab.targetId);
  const state =
    targetId === null ? undefined : (await browser.tabSound(targetId))?.state;
  return state === undefined ? undefined : tabSoundLabel(state);
}

/** `tab list` with `· sound: <state>` after each tab that has sound. */
export async function withTabSound(
  text: string,
  { browser, chatId, tabHost }: ChatSoundOptions,
): Promise<string> {
  const pages = await chatPageTabs({ browser, chatId, tabHost });
  const tabLine = /^(.*\[(tab_[^\]]+)\].*?)$/gm;
  const labels = new Map<string, string | undefined>();
  for (const [, , id] of text.matchAll(tabLine)) {
    if (id !== undefined && !labels.has(id)) {
      labels.set(id, await labelOf(browser, pages, id));
    }
  }
  return text.replace(tabLine, (line, _all, id: string) => {
    const label = labels.get(id);
    return label === undefined ? line : `${line} · sound: ${label}`;
  });
}

/** What `tab list --json` says of each tab that this reads: the window's id for it. */
const TabListSchema = z.looseObject({
  data: z.looseObject({
    tabs: z.array(z.looseObject({ targetId: z.string() })),
  }),
});

/** `tab list --json` with a `sound` field on each tab that has sound. */
export async function jsonWithTabSound(
  json: string,
  { browser, chatId, tabHost }: ChatSoundOptions,
): Promise<string> {
  let parsed: z.output<typeof TabListSchema>;
  try {
    parsed = TabListSchema.parse(JSON.parse(json));
  } catch {
    return json;
  }
  const pages = await chatPageTabs({ browser, chatId, tabHost });
  const tabs = await Promise.all(
    parsed.data.tabs.map(async (tab) => {
      const sound = await labelOf(browser, pages, tab.targetId);
      return sound === undefined ? tab : { ...tab, sound };
    }),
  );
  return `${JSON.stringify({ ...parsed, data: { ...parsed.data, tabs } })}\n`;
}

/**
 * The lines a result ends with for what changed in the chat's tabs' sound
 * since the agent was last told: sound its action started muted, and the
 * person muting or unmuting a tab.
 */
export async function tabSoundNote({
  browser,
  chatId,
  tabHost,
}: ChatTabsOptions & {
  browser: Pick<BrowserConfig, "tabsWithSoundNews" | "takeTabSoundNews">;
}): Promise<string | undefined> {
  const waiting = browser.tabsWithSoundNews();
  if (waiting.length === 0) {
    return undefined;
  }
  const pages = await chatPageTabs({ browser, chatId, tabHost });
  const lines: string[] = [];
  for (const tab of pages ?? []) {
    const targetId = parseBrowserTargetId(tab.targetId);
    if (targetId !== null && waiting.includes(targetId)) {
      const news = await browser.takeTabSoundNews(targetId);
      lines.push(...news.map((each) => tabSoundNewsModelText(tab.id, each)));
    }
  }
  return lines.length === 0 ? undefined : `${lines.join("\n")}\n`;
}
