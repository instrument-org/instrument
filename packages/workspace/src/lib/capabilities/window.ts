import { signedOutAppNoteFor } from "../apps/signed-out-app-site";
import {
  withoutWww,
  chatAddressOf,
  filePathOfInstrumentLink,
  GROUP_NAME_MAX,
  groupAddressOf,
  instrumentLinkOf,
  isInstrumentAddress,
  pathOfFileLink,
  plainGroupName,
} from "@instrument-org/shared";
import os from "node:os";
import nodePath from "node:path";
import { z } from "zod";

import {
  type BrowserSite,
  type BrowserSiteRead,
  BrowserSiteSchema,
} from "../../schemas/browser-site";
import { type ChatId } from "../../schemas/chat-id";
import {
  type LayoutSnapshot,
  type ListedGroup,
  ListedGroupSchema,
} from "../../schemas/group-layout";
import { type Refused } from "../../schemas/refused";
import {
  type TabAct,
  type TabRead,
  type WindowTabAnswer,
  type WindowTabTarget,
} from "../../schemas/window-tab";
import {
  layoutTabName,
  notChangedWorkedIn,
  notOpenedBehind,
  notShownOver,
  outOfSightWords,
  showingLine,
  tablessPlace,
  tabPlace,
} from "../../model-text/notes/group-layout-model-text";
import {
  allWindowsLines,
  groupLines,
  groupNamed,
  type ListFacts,
  otherGroupsLine,
  NO_GROUP_PAGES_LINE,
  openedLines,
  tablessLines,
  type WindowGroups,
} from "../../model-text/notes/window-list-model-text";
import { parseBrowserTargetId } from "../../types";
import {
  HISTORY_READ_LIMIT,
  personPagesOn,
  readActionsNewestFirst,
} from "../actions/read";
import { splitWay } from "../apps/app-ways";
import { listApps, listWays } from "../apps/store";
import { cutNote } from "../cut-note";
import { whyActionsNotShared } from "../actions/sharing";
import { type PersonData } from "../person-data";
import { noteBrowserAgentActivity } from "../browser-agent-activity";
import { recordVisitedHosts } from "../browser-state";
import { ChatStateSchema, chatStateOf } from "../chat/chat-state";
import { listChats } from "../chat/chats";
import { recordAsk } from "../chat/asks";
import { closeOncePageFinished } from "../chat/watch-handed-page";
import { closeOnceCheckPasses } from "../chat/watch-human-check";
import { actOnTabs } from "../chat/act-on-tabs";
import {
  readTabs,
  tablessPageNamed,
  tablessPagesOf,
  WINDOW_TAB_TIMEOUT_MS,
} from "../chat/window-tab";
import { listedWindows } from "../chat/listed-windows";
import { comesAcrossOnInput } from "../chat/tab-bring-across";
import { isPersonsTurn } from "../chat/person-turn";
import {
  chatPageTabs,
  noteOpenedTab,
  noteTabClosedByChat,
  pageTabNamed,
  tabHolders,
} from "../chat/chat-tabs";
import { closeTabsOverCap, type SeenTabsOptions } from "../chat/tab-cap";
import { chatTabs } from "../chat/chat-page-tabs";
import { openTablessPage } from "../chat/open-tabless-page";
import { type TabHost } from "../tab-host";
import { pageIsDownloadModelText } from "../../model-text/commands/page-is-download-model-text";
import { liveTabTitles } from "../chat/tab-page";
import { notePageOpener, noteTabCommand, pageOfTab } from "../tab-activity";
import { agentPathOfFileUrl, isLocalAddress } from "../local-page-address";
import { recordRaisedAsk } from "../shell-commands/raised-asks";
import { windowJustSentFrom } from "../chat/window-sends";
import { takeWindowPicture } from "../window-picture";
import { shellPath } from "../shell-path";
import {
  LOOKING_IS_THE_CHATS,
  NEW_WINDOW_IS_THE_USERS,
  WAITING_IS_THE_CHATS,
  WINDOW_COMMAND,
  WINDOW_IS_THE_CHATS,
} from "../../model-text/commands/window-command";
import { PROJECTS_COMMAND } from "../../model-text/commands/projects-command";
import { report } from "../reporter";
import {
  type AvailabilityServices,
  type CapabilityContext,
  CapabilityFailure,
  defineCapability,
} from "./define";
import { NO_PROJECT, projectNamed, projectsInUse } from "./projects";
import {
  ABOVE_REPLY_BOX,
  MOVE_TO_NEW_TAB_GROUP,
  RECENTLY_CLOSED,
  WAIT_CARD_WORDS,
} from "../screen-words";
import { type Workspace } from "../workspace";

const NAME = WINDOW_COMMAND.name;

/** A change the window gave no answer to, which it may have begun in time. */
const NO_ANSWER =
  "it did not answer in time. Look at the tabs before trying again.";

/** Whether the app has tabs to ask, which it has with every window closed too. */
const hasTabs = ({ tabHost }: AvailabilityServices) =>
  tabHost.tabs !== undefined;

/** Changing what the person sees is the chat's. */
const CHATS = {
  available: hasTabs,
  roleRefusal: WINDOW_IS_THE_CHATS,
  roles: ["chat"],
} as const;

/** What one argument of a change came to: done, or why not. */
const Outcome = z.object({
  /** The argument as it was given: a tab's id, an address or a path. */
  target: z.string(),
  /** The tab it is in, where there is one. */
  tab: z.string().optional(),
  failed: z.boolean(),
  said: z.string(),
});
type Outcome = z.output<typeof Outcome>;

const Outcomes = z.array(Outcome);

/**
 * Each argument's line: what was done on stdout, and each failure on stderr,
 * exit 1 when any failed or nothing was done.
 */
function renderOutcomes(outcomes: readonly Outcome[]) {
  const done = outcomes.filter((each) => !each.failed);
  const failed = outcomes.filter((each) => each.failed);
  return {
    exitCode: failed.length > 0 || done.length === 0 ? 1 : 0,
    stderr: failed.map((each) => `${NAME}: ${each.said}\n`).join(""),
    stdout: done.map((each) => `${each.said}\n`).join(""),
  };
}

/** The chat, with what its tabs are read from. */
function chatTabsOptions({
  chatId,
  services: { browser, tabHost },
}: CapabilityContext): SeenTabsOptions {
  return { browser, chatId, tabHost };
}

/**
 * One change to the tabs, as the chat's agent makes it: what it came to, or
 * `refused`, the sentence the agent is told of one that was not made or that
 * no window answered in time (`NO_ANSWER`).
 */
async function act(
  action: TabAct,
  ctx: CapabilityContext,
): Promise<Partial<Refused> & WindowTabAnswer> {
  const done = await actOnTabs({
    action,
    askedBy: ctx.chatId,
    group: ctx.chatId,
    sessionId: ctx.sessionId,
    signal: ctx.signal,
    tabHost: ctx.services.tabHost,
    timeoutMs: WINDOW_TAB_TIMEOUT_MS,
  });
  return "answer" in done
    ? done.answer
    : { refused: "refused" in done ? done.refused : NO_ANSWER };
}

/** Something the chat's agent reads from the tabs, or `refused` with why it could not. */
async function readTabsAs(
  tabHost: Pick<TabHost, "tabs">,
  action: TabRead,
  ctx: Pick<CapabilityContext, "chatId" | "signal">,
): Promise<Refused | WindowTabAnswer> {
  const done = await readTabs({
    action,
    askedBy: ctx.chatId,
    group: ctx.chatId,
    signal: ctx.signal,
    tabHost,
    timeoutMs: WINDOW_TAB_TIMEOUT_MS,
  });
  return "refused" in done ? done : done.answer;
}

/** The same (`readTabsAs`), failing the command with why it could not be read. */
async function readOrFail(
  action: TabRead,
  ctx: CapabilityContext,
): Promise<WindowTabAnswer> {
  const answer = await readTabsAs(ctx.services.tabHost, action, ctx);
  if ("refused" in answer) {
    throw new Error(answer.refused);
  }
  return answer;
}

/** The tabs as listed now, or nothing where they could not be read. */
async function listNow(
  tabHost: Pick<TabHost, "tabs">,
  ctx: Pick<CapabilityContext, "chatId" | "signal">,
): Promise<undefined | WindowTabAnswer> {
  const answer = await readTabsAs(tabHost, { kind: "list" }, ctx);
  return "refused" in answer ? undefined : answer;
}

/** Which task is at work in a tab, and the clause for the line that reports what happened to it. */
async function holderOf(tabId: string, ctx: CapabilityContext) {
  const holders = await tabHolders({
    ...chatTabsOptions(ctx),
    workspace: ctx.services.workspace,
  });
  // With a task at work in any tab, the tab by the id agents name it by,
  // where the agent named its page's, as earlier builds named a tab on an
  // HTML file, and the page it draws.
  const page =
    holders.size === 0
      ? undefined
      : pageTabNamed(await chatPageTabs(chatTabsOptions(ctx)), tabId);
  const id = page?.id ?? tabId;
  const holder = holders.get(id);
  return {
    clause: holder
      ? ` Task ${holder.id} ("${holder.title}") was working in it; its next browser command tells it so.`
      : "",
    id,
    session: holder?.session,
    targetId: page?.targetId ?? parseBrowserTargetId(tabId),
  };
}

/**
 * The tasks at work in tabs a move may take out of the chat's tab group,
 * read before the move, and after it the way to tell each task whose tab
 * left the group, where its agent-browser no longer reaches it: its next
 * browser command says so, as for a tab the chat closed. `tellHolders`
 * gives the clause for the line that reports each such tab, by its id.
 */
async function holdersOfMoved(ids: readonly string[], ctx: CapabilityContext) {
  const held = (
    await Promise.all(
      ids.map(async (id) => ({ holder: await holderOf(id, ctx), id })),
    )
  ).filter(({ holder }) => holder.session !== undefined);
  return {
    async tellHolders(): Promise<Map<string, string>> {
      const clauses = new Map<string, string>();
      if (held.length === 0) {
        return clauses;
      }
      const pages = await chatPageTabs(chatTabsOptions(ctx));
      for (const { holder, id } of held) {
        if (
          pages === undefined ||
          holder.session === undefined ||
          holder.targetId === null ||
          pages.some((page) => page.id === holder.id)
        ) {
          continue;
        }
        await noteTabClosedByChat(
          ctx.chatId,
          {
            id: holder.id,
            session: holder.session,
            url: ctx.services.browser.getTargetAddress(holder.targetId) ?? "",
          },
          "movedOut",
        );
        clauses.set(id, holder.clause);
      }
      return clauses;
    },
  };
}

/** The holder clauses of tabs one line reports together, each naming its tab when there are several. */
function movedClauses(ids: readonly string[], clauses: Map<string, string>) {
  return ids
    .map((id) => {
      const clause = clauses.get(id);
      return clause === undefined
        ? ""
        : ids.length === 1
          ? clause
          : ` Tab ${id}:${clause}`;
    })
    .join("");
}

/** Whether an argument names a tab rather than a page, file or folder to show. */
function isTabId(arg: string): boolean {
  return /^tab_[0-9A-Za-z]+$/.test(arg);
}

/** Whether an argument names a tab group by its id. */
function isGroupId(arg: string): boolean {
  return /^group:[\w-]+$/.test(arg);
}

/**
 * An argument as the id it names: a tab's or a group's `instrument://`
 * address is that tab or group, the way a reply links it.
 */
function idOf(arg: string): string {
  const link = instrumentLinkOf(arg);
  return link?.kind === "group" || link?.kind === "tab" ? link.name : arg;
}

/** Every window's tab groups as they are listed now, or none when they could not be read. */
async function windowsOf(ctx: CapabilityContext): Promise<WindowGroups> {
  return listedWindows(
    ctx.services.workspace,
    (await listNow(ctx.services.tabHost, ctx)) ?? {},
  );
}

/** A group's name, or its title where it has none, and its address, as a result line names it. */
function groupWords(layout: ListedGroup): string {
  return `"${layout.name ?? layout.title}" ${groupAddressOf(layout.group.id)}`;
}

function describeTarget(target: WindowTabTarget) {
  switch (target.kind) {
    case "app": {
      return target.address;
    }
    case "page": {
      return target.url ?? "a new page";
    }
    case "path": {
      return target.path;
    }
  }
}

/** The agent opening a page is its first work in it, which the tab's working mark shows from the start. */
function noteOpenedPage(page: string | undefined) {
  const targetId = parseBrowserTargetId(page ?? "");
  if (targetId !== null) {
    noteBrowserAgentActivity(targetId);
  }
}

/**
 * What an argument asks a tab to show: a page by its address, a chat, an
 * app, a task or a built-in page by its `instrument://` address, or a file or
 * folder the window can show, by its path. A folder is handed on with the
 * trailing slash that names one everywhere else a path reaches the user, so
 * the window has a single opener to answer with rather than one per kind of
 * thing a path can be.
 */
async function targetOf(
  arg: string,
  ctx: CapabilityContext,
): Promise<WindowTabTarget | { error: string }> {
  if (arg.startsWith("http://") || arg.startsWith("https://")) {
    return { kind: "page", url: arg };
  }
  if (isInstrumentAddress(arg)) {
    // A file's app address names its path, which opens as the path does,
    // in the shell's spelling of where it leads.
    const path = filePathOfInstrumentLink(arg);
    if (path !== undefined) {
      return targetOf(
        shellPath(pathOfFileLink(path, os.homedir(), nodePath)),
        ctx,
      );
    }
    return instrumentLinkOf(arg) === undefined
      ? { error: `"${arg}" names nothing the window shows.` }
      : { address: arg, kind: "app" };
  }
  if (ctx.shellPath === undefined) {
    return { error: `"${arg}" is a path, which only the shell resolves.` };
  }
  const found = await ctx.shellPath(arg);
  switch (found.kind) {
    case "none":
      return { error: `"${arg}" does not exist.` };
    case "other":
      return { error: `"${arg}" is not a file or a folder.` };
    case "folder":
      return { kind: "path", path: `${found.path}/` };
    case "file":
      return { kind: "path", path: found.path };
  }
}

/**
 * Whether a tab's page, by the page's id, is on a file of this computer the
 * chat's own tools could not read, which the window would otherwise read
 * for it.
 */
async function showsFileOutside(
  page: string | undefined,
  ctx: CapabilityContext,
): Promise<boolean> {
  const targetId = parseBrowserTargetId(page ?? "");
  if (targetId === null) {
    return false;
  }
  const url = await ctx.services.browser.getLoadedDocumentUrl(targetId);
  return (
    url !== undefined &&
    isLocalAddress(url) &&
    (ctx.layout === undefined || agentPathOfFileUrl(ctx.layout, url) === null)
  );
}

function outsideFile(tabId: string) {
  return `tab ${tabId} shows a file outside your folders, so it can't be read.`;
}

const TabField = (verb: string, form: string) =>
  z.string({ error: `${verb} takes one tab id: ${NAME} ${verb} ${form}.` });

/** The flag that acts on the tab the user is working in, which is otherwise left as it is (`notChangedWorkedIn`). */
const AnywayField = z.boolean().default(false).meta({
  description: "Act even on the tab the user is working in.",
});

/** What a list prints from: the group it is of (none for `--all`), every window's groups, and which task is at work in each tab. */
const ListedSchema = z.object({
  all: z.boolean(),
  /** Where each chat's tab's chat stands, by the tab's id. */
  chats: z.record(z.string(), ChatStateSchema),
  layout: ListedGroupSchema.optional(),
  /** For a chat with no tab in any group: the page tabs its agents opened. */
  opened: z
    .array(z.object({ id: z.string(), title: z.string(), url: z.string() }))
    .optional(),
  /** The projects in use, their names by the ids the groups have. */
  projects: z.record(z.string(), z.string()),
  /** The step of the task whose page a tab shows, by the tab's id, while it works. */
  steps: z.record(z.string(), z.string()),
  /** The chat's pages with no tab (`tablessPagesOf`), oldest first. */
  tabless: z.array(
    z.object({ id: z.string(), title: z.string(), url: z.string() }),
  ),
  /** The task at work in a tab, by the tab's id, and whether that is the session asking. */
  tasks: z.record(
    z.string(),
    z.object({ id: z.string(), title: z.string(), you: z.boolean() }),
  ),
  windows: z.array(
    z.object({
      groups: z.array(ListedGroupSchema),
      isThisWindow: z.boolean().optional(),
    }),
  ),
});

/** The chat's pages with no tab, as `window list` names them. */
async function tablessListed(
  ctx: CapabilityContext,
): Promise<{ id: string; title: string; url: string }[]> {
  const { browser, tabHost } = ctx.services;
  const pages = tablessPagesOf(tabHost, ctx.chatId);
  if (pages.length === 0) {
    return [];
  }
  const titles = await liveTabTitles(browser);
  return pages.map((page) => ({
    id: page.tabId,
    title: titles.get(page.targetId) ?? "",
    url: browser.getTargetAddress(page.targetId) ?? "about:blank",
  }));
}

/** The task a tab's address names, by its session. */
const TASK_ADDRESS = /^instrument:\/\/task\/([^/?#]+)/;

/** What the workspace knows of the chats, tasks and projects the windows' groups name. */
async function factsOf(
  workspace: Workspace,
  windows: WindowGroups,
): Promise<Pick<ListFacts, "chats" | "projects" | "steps">> {
  const listed = await listChats(workspace);
  const chats = new Map(listed.map((chat) => [chatAddressOf(chat.id), chat]));
  const running = new Map<string, string>(
    listed.flatMap((chat) =>
      chat.runningTasks.map(({ id, step = "" }) => [id, step]),
    ),
  );
  const tabs = windows
    .flatMap((window) => window.groups)
    .flatMap((group) => group.sides)
    .flatMap((side) => side.tabs);
  return {
    chats: Object.fromEntries(
      tabs.flatMap((tab) => {
        const chat = tab.kind === "chat" ? chats.get(tab.address) : undefined;
        return chat === undefined ? [] : [[tab.id, chatStateOf(chat)]];
      }),
    ),
    projects: Object.fromEntries(
      (await projectsInUse()).map((project) => [project.id, project.name]),
    ),
    steps: Object.fromEntries(
      tabs.flatMap((tab) => {
        const step = running.get(TASK_ADDRESS.exec(tab.address)?.[1] ?? "");
        return step === undefined ? [] : [[tab.id, step]];
      }),
    ),
  };
}

export const windowList = defineCapability({
  input: z.object({
    group: z.string().optional().meta({
      description:
        "A tab group's id or name; by default the group of the chat's tab the person last sent from.",
    }),
    all: z.boolean().default(false).meta({
      description: "Every window's tab groups and their tabs.",
    }),
  }),
  name: "window.list",
  output: ListedSchema,
  async run({ all, group }, ctx) {
    const answer = await readOrFail({ kind: "list" }, ctx);
    const windows = await listedWindows(ctx.services.workspace, answer);
    const holders = await tabHolders({
      ...chatTabsOptions(ctx),
      workspace: ctx.services.workspace,
    });
    const tasks = Object.fromEntries(
      [...holders].map(([tab, holder]) => [
        tab,
        {
          id: holder.id,
          title: holder.title,
          you: holder.session === ctx.sessionId,
        },
      ]),
    );
    const facts = {
      tabless: await tablessListed(ctx),
      tasks,
      ...(await factsOf(ctx.services.workspace, windows)),
    };
    if (all) {
      return { all, ...facts, windows };
    }
    if (group !== undefined) {
      const named = groupNamed(windows, group);
      if ("error" in named) {
        throw new Error(named.error);
      }
      return { all, layout: named.group, ...facts, windows };
    }
    if (!answer.read) {
      const opened = (answer.opened ?? []).map(({ id, title, url }) => ({
        id,
        title,
        url,
      }));
      if (facts.tabless.length > 0 || opened.length > 0) {
        return { all, ...facts, opened, windows };
      }
      throw new Error(
        `this chat has no tab in any group. \`${NAME} list --all\` lists every group.`,
      );
    }
    const own = answer.read.layout;
    // As its window lists it, which says what a layout alone does not.
    const listed = windows
      .flatMap((window) => window.groups)
      .find((each) => each.group.id === own.group.id);
    return {
      all,
      layout: listed ?? { ...own, title: own.group.id },
      ...facts,
      windows,
    };
  },
  summary:
    "A tab group's sides and tabs, one line each, by default the group the chat works in: the group's title, the name it was given where it has one, its address, whether it is pinned, its project, whether it is on screen and when it was last brought up (absent when not known), each tab's id (which every other subcommand and `agent-browser tab` take), where it stands, what it has open and the address a reply links it by outside your own group, which task is at work in it, whether an agent opened it, words in a new tab not sent yet, whether a page uses the microphone or camera or can't connect, the step of a task's page or that its task stopped, and whether its chat is working, waiting on the user or unread, its latest line and when it was last active; then the chat's pages with no tab, out of the user's sight; then what the user sees, and the other groups there are. A group is named by its id, its name or its title; --all lists every window's groups, the pinned first.",
  surfaces: {
    cli: { help: "", positional: ["group"], words: ["window", "list"] },
    script: { positional: ["group"] },
  },
  text: ({ all, layout, opened = [], windows, ...facts }) => {
    if (all) {
      return [...allWindowsLines(windows, facts), ...tablessLines(facts)].join(
        "\n",
      );
    }
    return layout === undefined
      ? [
          NO_GROUP_PAGES_LINE,
          ...openedLines({ opened, tasks: facts.tasks, windows }),
          ...tablessLines(facts),
        ].join("\n")
      : [
          ...groupLines(layout, { facts }),
          ...tablessLines(facts),
          showingLine(layout),
          otherGroupsLine(windows, layout.group.id),
        ].join("\n");
  },
  where: { available: hasTabs },
});

export const windowRead = defineCapability({
  input: z.object({ tab: TabField("read", "<id>") }),
  name: "window.read",
  output: z.string(),
  async run({ tab }, ctx) {
    // Checked on both sides of the read, since a page can take its own tab to
    // another file while the window reads it, by the page the tab draws,
    // which for a tab on an HTML file is not the tab's id.
    if (await showsFileOutside(tab, ctx)) {
      throw new Error(outsideFile(tab));
    }
    const page = pageTabNamed(await chatPageTabs(chatTabsOptions(ctx)), tab);
    if (page !== undefined && (await showsFileOutside(page.targetId, ctx))) {
      throw new Error(outsideFile(page.id));
    }
    const answer = await readOrFail({ kind: "read", tabId: tab }, ctx);
    if (await showsFileOutside(answer.targetId ?? tab, ctx)) {
      throw new Error(outsideFile(answer.tabId ?? tab));
    }
    const note = await signedOutAppNoteFor({
      apps: ctx.services.apps,
      address: page?.url,
      role: ctx.role,
      sessionId: ctx.sessionId,
    });
    return `${answer.text ?? ""}${note === undefined ? "" : `\n\n${note.trimEnd()}`}`;
  },
  summary:
    "The text of the page in a tab, as the user sees it, signed in where they are, and what each of its form fields holds now.",
  surfaces: {
    cli: { help: "", positional: ["tab"], words: ["window", "read"] },
    script: { positional: ["tab"] },
  },
  text: (text) => text,
  where: { available: hasTabs },
});

/** Why a look is refused outside a turn the person's own message started. */
const NOT_JUST_ASKED =
  "you can look at the user's window only while answering a message they just sent from it. Ask them what they see.";

const NO_SIGHT = `the model you run on can't see pictures. \`${NAME} list\` says what is open, and \`${NAME} read <id>\` prints a page's text.`;

export const windowLook = defineCapability({
  // Before anything is drawn: a turn something other than the person woke,
  // or one still going long after they asked, sees nothing.
  async gate(_input, ctx) {
    const window = await windowJustSentFrom(ctx);
    if (window === undefined) {
      return { kind: "refused", message: NOT_JUST_ASKED };
    }
    return (await ctx.callingModel()).features.includes("inputImage")
      ? { kind: "allowed" }
      : { kind: "refused", message: NO_SIGHT };
  },
  input: z.object({}),
  name: "window.look",
  output: z.object({
    hidden: z.array(z.object({ tab: z.string().optional(), why: z.string() })),
    pointer: z.boolean(),
  }),
  async run(_input, ctx) {
    const window = await windowJustSentFrom(ctx);
    if (window === undefined) {
      throw new Error(NOT_JUST_ASKED);
    }
    const picture = await takeWindowPicture({
      askedBy: ctx.chatId,
      layout: ctx.layout,
      tabHost: ctx.services.tabHost,
      window,
    });
    if ("error" in picture) {
      throw new Error(picture.error);
    }
    ctx.windowPicture(picture.png);
    return { hidden: picture.hidden, pointer: picture.pointer };
  },
  summary:
    "Shows you the user's window as it looks now, in a picture with this call's result, what you can't read in it left gray; only while you answer a message they just sent.",
  surfaces: { cli: { help: "", words: ["window", "look"] } },
  text: ({ hidden, pointer }) =>
    [
      "The user's window as it looks now is in the picture with this result.",
      pointer
        ? "The mouse pointer is the black arrow edged in white in it, its tip where the pointer is."
        : "The mouse pointer is outside the window.",
      ...(hidden.length === 0
        ? []
        : [
            `Gray in it, and not for you to see: ${hidden
              .map(({ tab, why }) =>
                tab === undefined ? why : `${tab} (${why})`,
              )
              .join("; ")}. Say you can't see it rather than guess at it.`,
          ]),
    ].join("\n"),
  where: {
    available: (services) =>
      hasTabs(services) && services.tabHost.windowCamera !== undefined,
    roleRefusal: LOOKING_IS_THE_CHATS,
    roles: ["chat"],
  },
});

export const windowShow = defineCapability({
  input: z.object({
    targets: z
      .array(z.string(), {
        error: `nothing to show: give a url, a path or a tab's id (${NAME} show <url, path or id>...).`,
      })
      .min(
        1,
        `nothing to show: give a url, a path or a tab's id (${NAME} show <url, path or id>...).`,
      ),
    into: z.string().optional().meta({
      description:
        "A tab of the chat's, by its id, to show the one url or path in, in place of what it shows.",
    }),
    group: z.string().optional().meta({
      description:
        "A tab group, by its id or name, to open each in, without the window switching to it.",
    }),
    behind: z.boolean().default(false).meta({
      description:
        "Open each even while the user is working on the side it opens on, hidden behind their tab.",
    }),
    front: z.boolean().default(false).meta({
      description:
        "Open each, or bring up a tab named by its id, even while the user is working on that side, over their tab.",
    }),
    anyway: AnywayField.meta({
      description:
        "With --in, show it there even in the tab the user is working in.",
    }),
  }),
  name: "window.show",
  output: Outcomes,
  render: renderOutcomes,
  async run({ anyway, behind, front, group, into, targets }, ctx) {
    if (behind && front) {
      throw new Error(
        "show takes one of --behind and --front: behind the user's tab, or over it.",
      );
    }
    if (into !== undefined) {
      return noteShownPages(
        [await replace(into, targets, { anyway }, ctx)],
        ctx,
      );
    }
    if (anyway) {
      throw new Error(
        "--anyway goes with --in <id>; a tab of its own opens where the user is working with --behind or --front.",
      );
    }
    let inGroup: LayoutSnapshot | undefined;
    if (group !== undefined) {
      const named = groupNamed(await windowsOf(ctx), group);
      if ("error" in named) {
        throw new Error(named.error);
      }
      inGroup = named.group;
    }
    // Each in turn: a tab by its id comes up in its group, and a page,
    // file or folder opens in a tab of its own.
    // One address opened --behind in the chat's group is a page for the
    // agent's own browsing; several at once are shown side by side.
    const forWork = behind && targets.length === 1 && inGroup === undefined;
    const outcomes: Outcome[] = [];
    for (const arg of targets) {
      outcomes.push(
        await showOne(idOf(arg), ctx, {
          behind,
          forWork,
          front,
          inGroup,
        }),
      );
    }
    return noteShownPages(outcomes, ctx);
  },
  summary:
    "Show each to the user in a tab of its own, never in place of you: a url, file, folder or app address (a chat, an app, a task, a built-in page). Prints each tab's id, which `agent-browser tab` takes, and where it landed. In a group on screen it opens nothing while the user is working on the side it would open on, or in a tab covering you: --behind opens it behind their tab, --front over it. One web address with --behind is a page for your own browsing, with no tab while you are alone in the group. A tab's id brings that tab up on its side in its own group, over a tab the user is working in only with --front; the window stays on the user's group. --in shows it in that tab of yours, but not in the tab the user is working in unless --anyway. --group opens into that group and the window stays where it is.",
  surfaces: {
    cli: {
      flagNames: { into: "in" },
      help: "A path is a file or folder you can read; an app address is the instrument://\naddress `window list` prints. It opens nothing in the user's own\napplications and downloads nothing.",
      positional: ["targets"],
      words: ["window", "show"],
    },
  },
  text: (outcomes) => outcomes.map((each) => each.said).join("\n"),
  where: CHATS,
});

/**
 * Each web page shown is one the session has been on, as a page an
 * agent-browser command reaches is: `connect_app` records a web app the
 * agent saw signed in only on a site the chat has been on, and a page shown
 * here is read with `read`.
 */
async function noteShownPages(
  outcomes: Outcome[],
  ctx: CapabilityContext,
): Promise<Outcome[]> {
  const urls = outcomes
    .filter((each) => !each.failed && /^https?:\/\//i.test(each.target))
    .map((each) => each.target);
  if (urls.length > 0) {
    const noted = await recordVisitedHosts({
      chatId: ctx.chatId,
      sessionId: ctx.sessionId,
      urls,
    });
    if (noted.isErr()) {
      report(noted.error);
    }
  }
  return outcomes;
}

async function showOne(
  arg: string,
  ctx: CapabilityContext,
  {
    behind,
    forWork,
    front,
    inGroup,
  }: {
    behind: boolean;
    /** It opens a page for the agent's own browsing, with no tab while the chat is alone in its group and up there. */
    forWork: boolean;
    front: boolean;
    inGroup: LayoutSnapshot | undefined;
  },
): Promise<Outcome> {
  const { apps } = ctx.services;

  // Only the user switches the window to a group: one switched by a chat
  // working out of sight takes the screen from what they are doing.
  if (isGroupId(arg)) {
    const group = (await windowsOf(ctx))
      .flatMap((window) => window.groups)
      .find((each) => each.group.id === arg);
    const sight = group === undefined ? undefined : outOfSightWords(group);
    if (group !== undefined && sight !== undefined) {
      return {
        failed: true,
        said: `Tab group ${groupWords(group)} is not on screen, since ${sight}, and only the user puts it on screen: link it in your reply, which takes them there when clicked.`,
        target: arg,
      };
    }
    return group === undefined
      ? { failed: true, said: `no tab group ${arg} is open.`, target: arg }
      : group.isShown !== false
        ? {
            failed: false,
            said: `Tab group ${groupWords(group)}: on screen.`,
            target: arg,
          }
        : {
            failed: true,
            said: `Tab group ${groupWords(group)} is not on screen, and only the user switches the window to a group: link it in your reply, which takes them there when clicked.`,
            target: arg,
          };
  }
  if (isTabId(arg)) {
    const answer = await act(
      { ...(front ? { front } : {}), kind: "show", tabId: arg },
      ctx,
    );
    const { refused } = answer;
    // By the id agents name the tab by, where the agent named its page's.
    const shown = answer.tabId ?? arg;
    if (answer.unshown) {
      return {
        failed: true,
        said: await notShownLine(shown, ctx),
        tab: shown,
        target: arg,
      };
    }
    return refused === undefined
      ? {
          failed: false,
          said: `Tab ${shown}: ${(await placeOf(shown, ctx)) ?? "showing on its side"}.`,
          tab: shown,
          target: arg,
        }
      : { failed: true, said: refused, target: arg };
  }
  const target = await targetOf(arg, ctx);
  if ("error" in target) {
    return { failed: true, said: target.error, target: arg };
  }
  // A web page for the agent's own browsing has no tab while the chat is
  // alone in its group and up there, where a tab would wait behind it.
  const tabless =
    forWork &&
    target.kind === "page" &&
    target.url !== undefined &&
    (await isChatAloneAndUp(ctx));
  // One web page opened --behind for the agent's own browsing has no tab
  // there, as a page `agent-browser` opens has none.
  if (tabless && target.url !== undefined) {
    const opened = await openTablessPage({
      browser: ctx.services.browser,
      chatId: ctx.chatId,
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      tabHost: ctx.services.tabHost,
      url: target.url,
    });
    if ("refused" in opened) {
      return { failed: true, said: opened.refused, target: arg };
    }
    if ("download" in opened) {
      return {
        failed: false,
        said: pageIsDownloadModelText(target.url),
        target: arg,
      };
    }
    const note = await signedOutAppNoteFor({
      apps,
      address: arg,
      role: ctx.role,
      sessionId: ctx.sessionId,
    });
    return {
      failed: false,
      said: `Opened ${describeTarget(target)} (tab ${opened.tabId}): ${tablessPlace(opened.tabId)}.${note === undefined ? "" : ` ${note.trimEnd()}`}`,
      tab: opened.tabId,
      target: arg,
    };
  }
  const answer = await act(
    {
      ...(behind ? { behind } : {}),
      ...(front ? { front } : {}),
      kind: "open",
      show: true,
      target,
      ...(inGroup === undefined ? {} : { group: inGroup.group.id }),
    },
    ctx,
  );
  if (answer.refused !== undefined) {
    return { failed: true, said: answer.refused, target: arg };
  }
  if (answer.unopened) {
    const listed = await listNow(ctx.services.tabHost, ctx);
    return {
      failed: true,
      said: notOpenedBehind(listed?.read?.layout, {
        again: `${NAME} show ${shellWord(arg)}`,
        shows:
          target.kind !== "path"
            ? "link"
            : target.path.endsWith("/")
              ? "folder"
              : "file",
      }),
      target: arg,
    };
  }
  const tabId = answer.tabId;
  noteOpenedPage(answer.targetId ?? tabId);
  if (forWork && tabId !== undefined) {
    await keepTabForWork(tabId, answer.targetId, ctx);
  }
  const place =
    tabId === undefined
      ? undefined
      : ((await placeOf(tabId, ctx)) ??
        (answer.behind
          ? "hidden behind another tab, since the user is working on that side"
          : undefined));
  // A page on the site of an app that needs a sign-in says the page's
  // sign-in is not the app's.
  const note = await signedOutAppNoteFor({
    apps,
    address: arg,
    role: ctx.role,
    sessionId: ctx.sessionId,
  });
  return {
    failed: false,
    said: `Opened ${describeTarget(target)}${tabId ? ` (tab ${tabId})` : ""}${place ? `: ${place}` : ""}.${note === undefined ? "" : ` ${note.trimEnd()}`}`,
    ...(tabId ? { tab: tabId } : {}),
    target: arg,
  };
}

/**
 * Keeps a tab `show --behind` opened as one the chat opened for its own
 * browsing, which counts toward `CHAT_HIDDEN_TAB_CAP`.
 */
async function keepTabForWork(
  tabId: string,
  page: string | undefined,
  ctx: CapabilityContext,
): Promise<void> {
  const id = parseBrowserTargetId(tabId);
  if (id === null) {
    return;
  }
  const targetId = parseBrowserTargetId(page ?? "") ?? id;
  noteTabCommand(ctx.services.browser, { tabId, targetId }, ctx);
  await noteOpenedTab(ctx.chatId, id, ctx.sessionId).catch(report);
  void closeTabsOverCap(chatTabsOptions(ctx)).catch(report);
}

/**
 * Whether the chat is alone in its tab group with its own tab up, as the
 * window lists the group, where a page opened to work in waits behind it.
 */
async function isChatAloneAndUp(ctx: CapabilityContext): Promise<boolean> {
  const layout = (await chatTabs(chatTabsOptions(ctx)))?.layout;
  return (
    layout?.sides.length === 1 &&
    layout.sides[0]?.tabs.find((tab) => tab.isUp === true)?.isThisChat === true
  );
}

/**
 * Why a tab was not brought up (`notShownOver`), read from the window: the
 * tab the user is working in on its side, in the chat's group or in another,
 * named.
 */
async function notShownLine(
  tabId: string,
  ctx: CapabilityContext,
): Promise<string> {
  const { inGroup, layout } = await layoutHaving(tabId, ctx);
  return notShownOver(layout, {
    again: `${NAME} show ${tabId} --front`,
    ...(inGroup === undefined ? {} : { inGroup }),
    tabId,
  });
}

/**
 * Why a command left a tab as it was (`notChangedWorkedIn`), read from the
 * window: the tab the user is working in, in the chat's group or in another,
 * named.
 */
async function workedInLine(
  tabId: string,
  ctx: CapabilityContext,
  words: Omit<Parameters<typeof notChangedWorkedIn>[1], "inGroup" | "tabId">,
): Promise<string> {
  const { inGroup, layout } = await layoutHaving(tabId, ctx);
  return notChangedWorkedIn(layout, {
    ...words,
    ...(inGroup === undefined ? {} : { inGroup }),
    tabId,
  });
}

/**
 * The layout of the group a tab is in, as the window lists it: the chat's
 * own, or another, with that group named (`inGroup`); none where no window
 * lists it.
 */
async function layoutHaving(
  tabId: string,
  ctx: CapabilityContext,
): Promise<{ inGroup?: string; layout?: LayoutSnapshot }> {
  const answer = await listNow(ctx.services.tabHost, ctx);
  const has = (layout: LayoutSnapshot) =>
    layout.sides.some((side) => side.tabs.some((tab) => tab.id === tabId));
  const own = answer?.read?.layout;
  if (own !== undefined && has(own)) {
    return { layout: own };
  }
  const listed = (await listedWindows(ctx.services.workspace, answer ?? {}))
    .flatMap((window) => window.groups)
    .find(has);
  return listed === undefined
    ? {}
    : { inGroup: groupWords(listed), layout: listed };
}

/** An argument as a command line takes it back: as it is, or in single quotes where the shell would read it apart. */
function shellWord(arg: string): string {
  return /^[\w@%+=:,./~-]+$/.test(arg)
    ? arg
    : `'${arg.replaceAll("'", String.raw`'\''`)}'`;
}

/**
 * Where a tab stands now, read from the window (`tabPlace`): in the chat's
 * group, or in another group, named; undefined when the window does not say.
 */
async function placeOf(tabId: string, ctx: CapabilityContext) {
  const { tabHost, workspace } = ctx.services;
  const { chatId } = ctx;
  return (await tabStanding({ chatId, tabHost, tabId, workspace }))?.place;
}

/**
 * Where a tab of the window stands for a chat, as {@link placeOf} words it,
 * and whether the user sees it: up on its side, in the group on screen.
 * Only reads the window; undefined when it does not say.
 */
export async function tabStanding({
  chatId,
  tabHost,
  tabId,
  workspace,
}: {
  chatId: ChatId;
  tabHost: Pick<TabHost, "tablessPages" | "tabs">;
  tabId: string;
  workspace: Workspace;
}): Promise<{ place: string; shown: boolean } | undefined> {
  if (tablessPageNamed(tabHost, tabId)?.chatId === chatId) {
    return { place: tablessPlace(tabId), shown: false };
  }
  const answer = await listNow(tabHost, { chatId });
  const own = answer?.read?.layout;
  const place =
    own === undefined
      ? undefined
      : tabPlace(own, tabId, { comesAcross: comesAcrossOnInput(tabId) });
  if (own !== undefined && place !== undefined) {
    return { place, shown: isTabShown(own, tabId) };
  }
  const layout = (await listedWindows(workspace, answer ?? {}))
    .flatMap((window) => window.groups)
    .find((each) =>
      each.sides.some((side) => side.tabs.some((tab) => tab.id === tabId)),
    );
  const there = layout === undefined ? undefined : tabPlace(layout, tabId);
  return layout === undefined || there === undefined
    ? undefined
    : {
        place: `in the tab group ${groupWords(layout)}, ${there}`,
        shown: isTabShown(layout, tabId),
      };
}

function isTabShown(layout: LayoutSnapshot, tabId: string): boolean {
  return (
    layout.isShown !== false &&
    layout.outOfSight === undefined &&
    layout.sides.some((side) =>
      side.tabs.some((tab) => tab.id === tabId && tab.isUp),
    )
  );
}

/** Shows something else in a tab the chat has, in its place. */
async function replace(
  tabId: string,
  targets: readonly string[],
  { anyway }: { anyway: boolean },
  ctx: CapabilityContext,
): Promise<Outcome> {
  const [arg, ...extra] = targets;
  if (arg === undefined || extra.length > 0 || isTabId(arg)) {
    throw new Error(
      `--in takes one url or path to show in the tab: ${NAME} show <url or path> --in <id>.`,
    );
  }
  const target = await targetOf(arg, ctx);
  if ("error" in target) {
    return { failed: true, said: target.error, target: arg };
  }
  const holder = await holderOf(tabId, ctx);
  const answer = await act(
    { ...(anyway ? { anyway } : {}), kind: "replace", tabId, target },
    ctx,
  );
  const { refused } = answer;
  if (refused !== undefined) {
    return { failed: true, said: refused, target: arg };
  }
  if (answer.workedIn !== undefined) {
    return {
      failed: true,
      said: await workedInLine(answer.workedIn, ctx, {
        again: `${NAME} show ${shellWord(arg)} --in ${tabId} --anyway`,
        done: "shown",
        instead: `Show it in a tab of its own instead, with \`${NAME} show ${shellWord(arg)}\`.`,
        verb: `show it in ${tabId}`,
      }),
      target: arg,
    };
  }
  // The chat's act in the tab, which the task's next command there reports,
  // on the page drawing it now, which the window names when the tab shows
  // a page.
  const page = parseBrowserTargetId(answer.targetId ?? "") ?? holder.targetId;
  if (holder.session !== undefined && page !== null) {
    noteTabCommand(
      ctx.services.browser,
      { tabId: holder.id, targetId: page },
      { chatId: ctx.chatId, sessionId: ctx.sessionId },
    );
  }
  // The window answers with the id agents name the tab by, which is the one
  // to use next where the agent named it by its page's id.
  const now = answer.tabId ?? tabId;
  if (target.kind === "page") {
    notePageOpener(now, { chatId: ctx.chatId, sessionId: ctx.sessionId });
  }
  const place = await placeOf(now, ctx);
  return {
    failed: false,
    said: `Tab ${tabId} now shows ${describeTarget(target)}${now !== tabId ? `, as tab ${now}` : ""}${place ? `: ${place}` : ""}.${holder.clause}`,
    tab: now,
    target: arg,
  };
}

export const windowClose = defineCapability({
  input: z.object({
    tabs: z
      .array(z.string(), {
        error: `close needs the id of a tab or a tab group (${NAME} close <id>...).`,
      })
      .min(
        1,
        `close needs the id of a tab or a tab group (${NAME} close <id>...).`,
      ),
    anyway: AnywayField,
  }),
  name: "window.close",
  output: Outcomes,
  render: renderOutcomes,
  async run({ anyway, tabs }, ctx) {
    const outcomes: Outcome[] = [];
    for (const arg of tabs) {
      const tabId = idOf(arg);
      if (isGroupId(tabId)) {
        outcomes.push(await closeGroup(tabId, { anyway }, ctx));
        continue;
      }
      const holder = await holderOf(tabId, ctx);
      const windows = await windowsOf(ctx);
      // A tab named by its page's id, as earlier builds named a tab on an
      // HTML file, is on its side under the tab's own.
      const side =
        sideOf(windows, holder.id) ??
        sideOf(
          windows,
          pageTabNamed(await chatPageTabs(chatTabsOptions(ctx)), tabId)?.id ??
            tabId,
        );
      const url =
        holder.targetId === null
          ? undefined
          : ctx.services.browser.getTargetAddress(holder.targetId);
      const answer = await act(
        { ...(anyway ? { anyway } : {}), kind: "close", tabId },
        ctx,
      );
      const { refused } = answer;
      if (answer.workedIn !== undefined) {
        outcomes.push({
          failed: true,
          said: await workedInLine(answer.workedIn, ctx, {
            again: `${NAME} close ${tabId} --anyway`,
            done: "closed",
            verb: "close it",
          }),
          target: tabId,
        });
        continue;
      }
      if (
        refused === undefined &&
        holder.session !== undefined &&
        holder.targetId !== null
      ) {
        await noteTabClosedByChat(ctx.chatId, {
          id: holder.id,
          session: holder.session,
          url: url ?? "",
        });
      }
      const closed = answer.tabId ?? tabId;
      outcomes.push(
        refused === undefined
          ? {
              failed: false,
              said: `Closed tab ${closed}.${side ? await closedSideLine(side, ctx) : ""}${holder.clause}`,
              tab: closed,
              target: tabId,
            }
          : { failed: true, said: refused, target: tabId },
      );
    }
    return outcomes;
  },
  summary: `Close tabs, or a tab group whole by its id; the user can bring back from ${RECENTLY_CLOSED} what was theirs or a pinned group, not an agent's tab they never used; closing leaves its chats working, and leaves the tab the user is working in open, unless --anyway. A pinned group whose last tab closes gets a new tab; its id closes it.`,
  surfaces: {
    cli: { help: "", positional: ["tabs"], words: ["window", "close"] },
  },
  text: (outcomes) => outcomes.map((each) => each.said).join("\n"),
  where: CHATS,
});

/**
 * Steps a tab back or forward as its Back and Forward buttons do, saying
 * what it shows then: its page's own history first, then the pages and
 * screens it showed.
 */
async function stepTab(
  tabId: string,
  direction: "back" | "forward",
  { anyway }: { anyway: boolean },
  ctx: CapabilityContext,
): Promise<string> {
  const answer = await act(
    { ...(anyway ? { anyway } : {}), direction, kind: "step", tabId },
    ctx,
  );
  if (answer.refused !== undefined) {
    throw new Error(answer.refused);
  }
  if (answer.workedIn !== undefined) {
    throw new Error(
      await workedInLine(answer.workedIn, ctx, {
        again: `${NAME} ${direction} ${tabId} --anyway`,
        done: `stepped ${direction}`,
        verb: `step it ${direction}`,
      }),
    );
  }
  const now = answer.tabId ?? tabId;
  const as = now === tabId ? "" : `, as tab ${now}`;
  if (answer.stepped === "page") {
    return `Tab ${tabId} went ${direction} a page in its own history${as}; \`${NAME} list\` says where it landed once it loads.`;
  }
  const tab = (await windowsOf(ctx))
    .flatMap((window) => window.groups)
    .flatMap((layout) => layout.sides.flatMap((side) => side.tabs))
    .find((each) => each.id === now);
  const place = await placeOf(now, ctx);
  return `Tab ${tabId} went ${direction}${as}${tab ? `, to ${layoutTabName(tab)}` : ""}${place ? `: ${place}` : ""}.`;
}

const STEP_FORM = "<id>";

export const windowBack = defineCapability({
  input: z.object({ tab: TabField("back", STEP_FORM), anyway: AnywayField }),
  name: "window.back",
  output: z.string(),
  run: ({ anyway, tab }, ctx) => stepTab(idOf(tab), "back", { anyway }, ctx),
  summary:
    "Take a tab back, as its Back button does: through its page's own history, then to the page or screen it showed before, leaving the tab the user is working in as it is unless --anyway.",
  surfaces: {
    cli: { help: "", positional: ["tab"], words: ["window", "back"] },
  },
  text: (said) => said,
  where: CHATS,
});

export const windowForward = defineCapability({
  input: z.object({
    tab: TabField("forward", STEP_FORM),
    anyway: AnywayField,
  }),
  name: "window.forward",
  output: z.string(),
  run: ({ anyway, tab }, ctx) => stepTab(idOf(tab), "forward", { anyway }, ctx),
  summary:
    "Take a tab forward, as its Forward button does, leaving the tab the user is working in as it is unless --anyway.",
  surfaces: {
    cli: { help: "", positional: ["tab"], words: ["window", "forward"] },
  },
  text: (said) => said,
  where: CHATS,
});

/** The group a tab is in and the other tabs on its side, read before it closes. */
function sideOf(windows: WindowGroups, tabId: string) {
  for (const layout of windows.flatMap((window) => window.groups)) {
    const side = layout.sides.find((each) =>
      each.tabs.some((tab) => tab.id === tabId),
    );
    if (side !== undefined) {
      return {
        group: layout.group.id,
        isLastTab: layout.sides.length === 1 && side.tabs.length === 1,
        mates: side.tabs.filter((tab) => tab.id !== tabId).map((tab) => tab.id),
      };
    }
  }
  return undefined;
}

/**
 * What the side a tab closed from shows now, read from the window after the
 * close, as a sentence after the one saying it closed; empty when the window
 * does not answer.
 */
async function closedSideLine(
  before: { group: string; isLastTab: boolean; mates: readonly string[] },
  ctx: CapabilityContext,
): Promise<string> {
  const answer = await listNow(ctx.services.tabHost, ctx);
  if (!answer?.windows) {
    return "";
  }
  const layout = (await listedWindows(ctx.services.workspace, answer))
    .flatMap((window) => window.groups)
    .find((each) => each.group.id === before.group);
  if (layout === undefined) {
    return " Its tab group closed with it.";
  }
  if (before.isLastTab) {
    return ` It was the last tab of the pinned tab group ${groupAddressOf(before.group)}, which stays, with a new tab.`;
  }
  const where =
    layout.group.id === answer.read?.layout.group.id
      ? ""
      : ` of the tab group ${groupWords(layout)}`;
  const side = layout.sides.find((each) =>
    each.tabs.some((tab) => before.mates.includes(tab.id)),
  );
  if (side === undefined) {
    return ` Its side${where} closed. ${showingLine(layout)}`;
  }
  const up = side.tabs.find((tab) => tab.isUp);
  const name =
    up === undefined ? "nothing" : up.isThisChat ? "you" : layoutTabName(up);
  const sight = outOfSightWords(layout);
  return ` That side${where} now shows ${name}${sight !== undefined ? `; ${sight}, so it is out of sight` : layout.isShown === false ? "; the window shows another tab group, so it is out of sight" : ""}.`;
}

/** Closes a group whole, as the sidebar's X does, naming it and its tabs. */
async function closeGroup(
  group: string,
  { anyway }: { anyway: boolean },
  ctx: CapabilityContext,
): Promise<Outcome> {
  const layout = (await windowsOf(ctx))
    .flatMap((window) => window.groups)
    .find((each) => each.group.id === group);
  const answer = await act(
    { ...(anyway ? { anyway } : {}), group, kind: "closeGroup" },
    ctx,
  );
  const { refused } = answer;
  if (refused !== undefined) {
    return { failed: true, said: refused, target: group };
  }
  if (answer.workedIn !== undefined) {
    return {
      failed: true,
      said: await workedInLine(answer.workedIn, ctx, {
        again: `${NAME} close ${group} --anyway`,
        done: "closed",
        verb: "close the group",
      }),
      target: group,
    };
  }
  const count = layout?.sides.reduce((sum, side) => sum + side.tabs.length, 0);
  return {
    failed: false,
    said: `Closed the tab group ${layout ? groupWords(layout) : group}${count === undefined ? "" : count === 1 ? ", its one tab" : `, its ${count} tabs`}.${answer.isListed === false ? "" : ` The user can bring it back with Undo or from ${RECENTLY_CLOSED}.`}`,
    target: group,
  };
}

/** The form `wait` takes, as its errors spell it. */
const WAIT_FORM =
  "<id> --title '<what to do, a few words>' --reason '<why, one short sentence>'";
const WAIT_TITLE = "--title '<what to do, a few words>', the card's title";
const WAIT_REASON =
  "--reason '<why, one short sentence>', which the card shows under the title";

/**
 * Hands the user a page of the chat's to do there what only they can (a
 * sign-in, a check that they are a person) and waits on them: a card says
 * why, with Done and Skip, the page shows that it waits on them, and the
 * turn ends. Done is how the agent hears they finished, since no signal says
 * so for every site; the one the app can see for itself is a page that was a
 * human check giving way to the site, which closes the card too.
 */
export const windowWait = defineCapability({
  input: z.object({
    tab: TabField("wait", WAIT_FORM),
    title: z.string({ error: `wait needs ${WAIT_TITLE}.` }).meta({
      description:
        "What the user does there, in a few words starting with a verb: Sign in to Shopify, Confirm you're human.",
    }),
    reason: z.string({ error: `wait needs ${WAIT_REASON}.` }).meta({
      description:
        "Why the work needs it, in one short sentence the card shows under the title.",
    }),
  }),
  name: "window.wait",
  output: z.string(),
  async run({ reason, tab, title }, ctx) {
    if (!title.trim()) {
      throw new Error(`wait needs ${WAIT_TITLE}.`);
    }
    if (!reason.trim()) {
      throw new Error(`wait needs ${WAIT_REASON}.`);
    }
    const own = await readOrFail({ kind: "list" }, ctx);
    // By the id agents name the tab by, or its page's, which earlier builds
    // named a tab on an HTML file by. A page of the chat's with no tab is
    // given its tab by the show below.
    const tabless = tablessPageNamed(ctx.services.tabHost, tab);
    const page =
      own.pages?.find((each) => each.id === tab) ??
      own.pages?.find((each) => each.targetId === tab) ??
      (tabless === undefined
        ? undefined
        : (await tablessListed(ctx)).find((each) => each.id === tabless.tabId));
    if (!page) {
      throw new Error(
        own.read?.layout.sides.some((side) =>
          side.tabs.some((each) => each.id === tab),
        )
          ? `tab ${tab} is not a page: wait is for a page the user has something to do in.`
          : `no tab ${tab} in this chat. \`${NAME} list\` names its tabs.`,
      );
    }
    // Up on its side, so the page they are asked to use is the one they see
    // once they come to the chat; the window stays on the group they are in.
    // A page that would come up over the tab they are working in stays
    // behind it, and the card brings it up when they press for it.
    const shown = await act({ kind: "show", tabId: page.id }, ctx);
    if (shown.refused !== undefined) {
      throw new Error(
        `tab ${page.id} could not be shown, so no card was raised: ${shown.refused}`,
      );
    }
    const isLeftBehind = shown.unshown === true;
    const place = await placeOf(page.id, ctx);
    const askId = await recordAsk(
      { ...ctx.asker, reason: reason.trim(), title: title.trim() },
      "page",
      page.id,
      { page: { title: page.title, url: page.url } },
    );
    recordRaisedAsk(askId);
    const closesOn = await watchHandedPage(page.id, askId, ctx, {
      reason: reason.trim(),
      title: title.trim(),
    });
    return `${isLeftBehind ? "Left" : "Brought up"} tab ${page.id} ("${page.title || page.url}") ${isLeftBehind ? "behind the tab the user is working in, " : ""}with a card ${ABOVE_REPLY_BOX} titled "${title.trim()}", your reason, ${isLeftBehind ? `${WAIT_CARD_WORDS.show}, ` : ""}${WAIT_CARD_WORDS.done} and ${WAIT_CARD_WORDS.skip}.${place ? ` Tab ${page.id}: ${place}.` : ""} Your turn ends here; their answer wakes you${closesOn === "check" ? ", and so does the human check there being passed, which closes the card" : closesOn === "finished" ? ", and so does the page showing that they have finished, which closes the card" : ""}.`;
  },
  summary: `Hand the user a page of this chat's for what only they can do there (sign in, prove they are a person) and wait: a card shows your title and reason with ${WAIT_CARD_WORDS.done} and ${WAIT_CARD_WORDS.skip}, your turn ends, and their answer wakes you.`,
  surfaces: {
    cli: { help: "", positional: ["tab"], words: ["window", "wait"] },
  },
  text: (said) => said,
  where: {
    available: hasTabs,
    roleRefusal: WAITING_IS_THE_CHATS,
    roles: ["chat"],
  },
});

/**
 * Has a card close by itself, answering on what: its page's human check being
 * passed, where the page is one that can be seen to, and otherwise the page
 * showing the person has finished. Nothing for a page that can't be read.
 */
async function watchHandedPage(
  tabId: string,
  askId: string,
  ctx: CapabilityContext,
  asked: { reason: string; title: string },
): Promise<"check" | "finished" | undefined> {
  const { browser, tabHost } = ctx.services;
  const targetId = pageOfTab(tabId) ?? parseBrowserTargetId(tabId);
  if (targetId === null) {
    return undefined;
  }
  const check = await browser.humanCheck?.(targetId).catch(() => undefined);
  if (check?.documentId === undefined) {
    if (!browser.pageStanding) {
      return undefined;
    }
    closeOncePageFinished(
      {
        askId,
        browser,
        chatId: ctx.chatId,
        models: ctx.services.models,
        tabHost,
      },
      targetId,
      asked,
    ).catch(report);
    return "finished";
  }
  const { documentId, url } = check;
  closeOnceCheckPasses(
    { askId, browser, chatId: ctx.chatId, tabHost },
    targetId,
    { documentId, url },
  ).catch(report);
  return "check";
}

/** A group's layout as every window's list has it, by its id; undefined for one none has. */
async function groupById(group: string, ctx: CapabilityContext) {
  return (await windowsOf(ctx))
    .flatMap((window) => window.groups)
    .find((each) => each.group.id === group);
}

const TabsField = (verb: string, form: string) =>
  z
    .array(z.string(), {
      error: `${verb} needs the id of a tab (${NAME} ${verb} ${form}).`,
    })
    .min(1, `${verb} needs the id of a tab (${NAME} ${verb} ${form}).`);

export const windowGroup = defineCapability({
  input: z.object({
    tabs: TabsField("group", "<tab id>..."),
    anyway: AnywayField,
  }),
  name: "window.group",
  output: z.string(),
  async run({ anyway, tabs }, ctx) {
    const ids = tabs.map(idOf);
    const holders = await holdersOfMoved(ids, ctx);
    const answer = await act(
      { ...(anyway ? { anyway } : {}), kind: "groupTabs", tabIds: ids },
      ctx,
    );
    if (answer.refused !== undefined) {
      throw new Error(answer.refused);
    }
    if (answer.workedIn !== undefined) {
      throw new Error(
        await workedInLine(answer.workedIn, ctx, {
          again: `${NAME} group ${ids.join(" ")} --anyway`,
          done: "moved",
          verb: "move it",
        }),
      );
    }
    if (answer.group === undefined) {
      throw new Error(NO_ANSWER);
    }
    const made = await groupById(answer.group, ctx);
    const words = made ? groupWords(made) : groupAddressOf(answer.group);
    const sight = made === undefined ? undefined : outOfSightWords(made);
    const shown =
      made?.isShown === false
        ? "the window stays on the group it shows"
        : sight === undefined
          ? "it is on screen, since the group the window showed had no tab left"
          : `the window shows it, since the group it showed had no tab left, but ${sight}`;
    const clauses = await holders.tellHolders();
    return `Made the tab group ${words} of ${ids.join(", ")}; ${shown}.${movedClauses(ids, clauses)}`;
  },
  summary: `Make a new tab group of tabs, moved out of their groups as ${MOVE_TO_NEW_TAB_GROUP} moves one, in the window the chat works in; the window stays on the group it shows, and the tab the user is working in stays in its group, unless --anyway. The sidebar titles a group by its tabs.`,
  surfaces: {
    cli: {
      help: "To give the user a link that opens several things in a new tab group when they\nclick it, leaving their tabs where they are, write\n[label](instrument://files?group=<name>&left=<value>&right=<value>): one left\nor right per tab (path where the side does not matter), each value encoded as\nencodeURIComponent does: a full path, an https URL, or a chat, app, task or\nscreen address.",
      positional: ["tabs"],
      words: ["window", "group"],
    },
  },
  text: (said) => said,
  where: CHATS,
});

const MOVE_FORM = "<tab id>... --group <group>";

export const windowMove = defineCapability({
  input: z.object({
    tabs: TabsField("move", MOVE_FORM),
    group: z.string().optional().meta({
      description:
        "The tab group to move them into, by its id or name; without it, they stay in theirs, or go into that of the tab they are put beside.",
    }),
    side: z.enum(["left", "right"]).optional().meta({
      description:
        "The side to put them on, beside what stays on the other; a group of one side is split.",
    }),
    before: z.string().optional().meta({
      description: "The tab they go just before in its strip, in order.",
    }),
    after: z.string().optional().meta({
      description: "The tab they go just after in its strip, in order.",
    }),
    anyway: AnywayField,
  }),
  name: "window.move",
  output: z.string(),
  async run({ after, anyway, before, group, side, tabs }, ctx) {
    const placed = [side, before, after].filter((each) => each !== undefined);
    if (placed.length > 1) {
      throw new Error(
        "move takes one of --side, --before and --after; a tab is put on the side of the tab it goes beside.",
      );
    }
    if (group === undefined && placed.length === 0) {
      throw new Error(
        `move needs the group to move them into (${NAME} move ${MOVE_FORM}), or --side, --before or --after.`,
      );
    }
    const named =
      group === undefined
        ? undefined
        : groupNamed(await windowsOf(ctx), idOf(group));
    if (named && "error" in named) {
      throw new Error(named.error);
    }
    const ids = tabs.map(idOf);
    const holders = await holdersOfMoved(ids, ctx);
    const anchor = before ?? after;
    const answer = await act(
      {
        ...(anyway ? { anyway } : {}),
        kind: "moveTabs",
        tabIds: ids,
        ...(named === undefined ? {} : { group: named.group.group.id }),
        ...(side === undefined ? {} : { side }),
        ...(anchor === undefined
          ? {}
          : {
              place: {
                anchor: idOf(anchor),
                where:
                  before === undefined
                    ? ("after" as const)
                    : ("before" as const),
              },
            }),
      },
      ctx,
    );
    if (answer.refused !== undefined) {
      throw new Error(answer.refused);
    }
    if (answer.workedIn !== undefined) {
      const placing =
        side === undefined
          ? anchor === undefined
            ? ""
            : ` --${before === undefined ? "after" : "before"} ${shellWord(anchor)}`
          : ` --side ${side}`;
      throw new Error(
        await workedInLine(answer.workedIn, ctx, {
          again: `${NAME} move ${ids.join(" ")}${group === undefined ? "" : ` --group ${shellWord(group)}`}${placing} --anyway`,
          done: "moved",
          verb: "move it",
        }),
      );
    }
    const clauses = await holders.tellHolders();
    if (named !== undefined && placed.length === 0) {
      const into = await groupById(named.group.group.id, ctx);
      return `Moved ${ids.join(", ")} into the tab group ${groupWords(named.group)}${into ? `; ${sightOf(into)}` : ""}.${movedClauses(ids, clauses)}`;
    }
    const lines: string[] = [];
    for (const id of ids) {
      const place = await placeOf(id, ctx);
      lines.push(
        `Moved ${id}${place ? `: ${place}` : ""}.${clauses.get(id) ?? ""}`,
      );
    }
    return lines.join("\n");
  },
  summary:
    "Move tabs: into an existing tab group, by its id or name, as dropping each on its row does; with --side, onto its left or right side, beside what stays on the other, as Move to Other Side does; with --before or --after, beside a tab in its strip, in order, as dragging does. Where the user has the keyboard stays, and the tab the user is working in stays in its group, unless --anyway. A group left with no tab closes, or, pinned, gets a new tab.",
  surfaces: {
    cli: { help: "", positional: ["tabs"], words: ["window", "move"] },
  },
  text: (said) => said,
  where: CHATS,
});

export const windowJoin = defineCapability({
  input: z.object({
    group: z.string().optional().meta({
      description:
        "A tab group's id or name; by default the group of the chat's tab the person last sent from.",
    }),
  }),
  name: "window.join",
  output: z.string(),
  async run({ group }, ctx) {
    const list = await readOrFail({ kind: "list" }, ctx);
    const windows = await listedWindows(ctx.services.workspace, list);
    const own = list.read?.layout;
    // As its window lists it, which names it as its sidebar row does.
    const listed =
      own &&
      windows
        .flatMap((window) => window.groups)
        .find((each) => each.group.id === own.group.id);
    const named =
      group === undefined
        ? own && { group: listed ?? { ...own, title: own.group.id } }
        : groupNamed(windows, idOf(group));
    if (named === undefined) {
      throw new Error(
        `this chat has no tab in any group. \`${NAME} list --all\` lists every group.`,
      );
    }
    if ("error" in named) {
      throw new Error(named.error);
    }
    const answer = await act(
      { group: named.group.group.id, kind: "joinSides" },
      ctx,
    );
    const { refused } = answer;
    if (refused !== undefined) {
      throw new Error(refused);
    }
    const joined = await groupById(named.group.group.id, ctx);
    return `Joined the sides of the tab group ${groupWords(named.group)}.${joined ? ` ${showingLine(joined)}` : ""}`;
  },
  summary:
    "Make a split tab group's two sides one, as Join Sides does: the right side's tabs after the left's, the tab the user has the keyboard in still showing.",
  surfaces: {
    cli: { help: "", positional: ["group"], words: ["window", "join"] },
  },
  text: (said) => said,
  where: CHATS,
});

export const windowNew = defineCapability({
  input: z.object({
    targets: z
      .array(z.string(), {
        error: `new needs a tab group or the ids of tabs (${NAME} new <group>).`,
      })
      .min(
        1,
        `new needs a tab group or the ids of tabs (${NAME} new <group>).`,
      ),
  }),
  name: "window.new",
  output: z.string(),
  async run({ targets }, ctx) {
    if (
      !(await isPersonsTurn(ctx.services.workspace, ctx.chatId, ctx.sessionId))
    ) {
      throw new CapabilityFailure(NEW_WINDOW_IS_THE_USERS, "refused");
    }
    const ids = targets.map(idOf);
    const tabs = ids.filter(isTabId);
    let group: string | undefined;
    if (tabs.length < ids.length) {
      const named = ids.length === 1 ? ids[0] : undefined;
      if (named === undefined) {
        throw new Error("new takes one tab group, or tabs by their ids.");
      }
      const found = groupNamed(await windowsOf(ctx), named);
      if ("error" in found) {
        throw new Error(found.error);
      }
      group = found.group.group.id;
    }
    const answer = await act(
      {
        kind: "newWindow",
        tabIds: tabs,
        ...(group === undefined ? {} : { group }),
      },
      ctx,
    );
    if (answer.refused !== undefined || answer.group === undefined) {
      throw new Error(answer.refused ?? NO_ANSWER);
    }
    return `Opened a new window on the tab group ${groupAddressOf(answer.group)}.`;
  },
  summary:
    "Put a tab group, by id or name, or tabs, by their ids, in a new window, as Open in New Window does. Only when the message you are answering asks for a new window; refused in a turn the user did not start.",
  surfaces: {
    cli: { help: "", positional: ["targets"], words: ["window", "new"] },
  },
  text: (said) => said,
  where: CHATS,
});

async function pinGroups(
  args: readonly string[],
  pinned: boolean,
  ctx: CapabilityContext,
): Promise<Outcome[]> {
  const outcomes: Outcome[] = [];
  for (const arg of args) {
    const named = groupNamed(await windowsOf(ctx), idOf(arg));
    if ("error" in named) {
      outcomes.push({ failed: true, said: named.error, target: arg });
      continue;
    }
    const { id } = named.group.group;
    const words = groupWords(named.group);
    const answer = await act({ group: id, kind: "pinGroup", pinned }, ctx);
    const { refused } = answer;
    outcomes.push(
      refused === undefined
        ? {
            failed: false,
            said:
              (named.group.pinned === true) === pinned
                ? `The tab group ${words} is already ${pinned ? "pinned" : "unpinned"}.`
                : `${pinned ? "Pinned" : "Unpinned"} the tab group ${words}.`,
            target: arg,
          }
        : { failed: true, said: refused, target: arg },
    );
  }
  return outcomes;
}

const GroupsField = (verb: string) =>
  z
    .array(z.string(), {
      error: `${verb} needs a tab group (${NAME} ${verb} <group>...).`,
    })
    .min(1, `${verb} needs a tab group (${NAME} ${verb} <group>...).`);

export const windowPin = defineCapability({
  input: z.object({ groups: GroupsField("pin") }),
  name: "window.pin",
  output: Outcomes,
  render: renderOutcomes,
  run: ({ groups }, ctx) => pinGroups(groups, true, ctx),
  summary: "Pin tab groups, by id or name, above the sidebar's others.",
  surfaces: {
    cli: { help: "", positional: ["groups"], words: ["window", "pin"] },
  },
  text: (outcomes) => outcomes.map((each) => each.said).join("\n"),
  where: CHATS,
});

export const windowUnpin = defineCapability({
  input: z.object({ groups: GroupsField("unpin") }),
  name: "window.unpin",
  output: Outcomes,
  render: renderOutcomes,
  run: ({ groups }, ctx) => pinGroups(groups, false, ctx),
  summary: "Take the pin off tab groups, by id or name; they stay open.",
  surfaces: {
    cli: { help: "", positional: ["groups"], words: ["window", "unpin"] },
  },
  text: (outcomes) => outcomes.map((each) => each.said).join("\n"),
  where: CHATS,
});

export const windowName = defineCapability({
  input: z.object({
    group: z.string({
      error: `name needs a tab group: ${NAME} name <group> '<name>'.`,
    }),
    name: z.string().optional().meta({
      description:
        "What the group's work is for, in the user's words ('Best running shoes'), never what a tab already shows (a site, a file's name).",
    }),
    clear: z.boolean().default(false).meta({
      description: "Take the group's name off.",
    }),
  }),
  name: "window.name",
  output: z.string(),
  async run({ clear, group, name }, ctx) {
    if (clear === (name !== undefined)) {
      throw new Error(
        `name takes a name or --clear: ${NAME} name <group> '<name>', or ${NAME} name <group> --clear.`,
      );
    }
    const plain = name === undefined ? undefined : plainGroupName(name);
    if (name !== undefined && plain === undefined) {
      throw new Error(
        `a tab group's name is a few words, at most ${GROUP_NAME_MAX} characters.`,
      );
    }
    const named = groupNamed(await windowsOf(ctx), idOf(group));
    if ("error" in named) {
      throw new Error(named.error);
    }
    const words = groupWords(named.group);
    const answer = await act(
      {
        group: named.group.group.id,
        kind: "nameGroup",
        ...(plain === undefined ? {} : { name: plain }),
      },
      ctx,
    );
    if (answer.refused !== undefined) {
      throw new Error(answer.refused);
    }
    return plain === undefined
      ? `Took the name off the tab group ${words}.`
      : `Named the tab group ${words} "${plain}"; a link or \`--group\` that names "${plain}" opens into it.`;
  },
  summary:
    "Name a tab group, by id or name, for what its work is for, shown under its row's title, as Name Tab Group does; --clear takes the name off.",
  surfaces: {
    cli: {
      help: "",
      positional: ["group", "name"],
      words: ["window", "name"],
    },
  },
  text: (said) => said,
  where: CHATS,
});

const PROJECT_FORM = `${NAME} project <project> <group>...`;

export const windowProject = defineCapability({
  input: z.object({
    project: z.string({
      error: `project needs a project, or "${NO_PROJECT}" (${PROJECT_FORM}).`,
    }),
    groups: z
      .array(z.string(), {
        error: `project needs a tab group (${PROJECT_FORM}).`,
      })
      .min(1, `project needs a tab group (${PROJECT_FORM}).`),
  }),
  name: "window.project",
  output: Outcomes,
  render: renderOutcomes,
  async run({ groups, project }, ctx) {
    const found =
      project === NO_PROJECT
        ? undefined
        : projectNamed(await projectsInUse(), project);
    if (project !== NO_PROJECT && found === undefined) {
      throw new Error(
        `no project named "${project}", so no group moved. \`${PROJECTS_COMMAND.name} list\` names them.`,
      );
    }
    const outcomes: Outcome[] = [];
    for (const arg of groups) {
      const named = groupNamed(await windowsOf(ctx), idOf(arg));
      if ("error" in named) {
        outcomes.push({ failed: true, said: named.error, target: arg });
        continue;
      }
      const words = groupWords(named.group);
      const where = found ? `under ${found.name}` : "under no project";
      if (named.group.project === found?.id) {
        outcomes.push({
          failed: false,
          said: `The tab group ${words} is already ${where}.`,
          target: arg,
        });
        continue;
      }
      const answer = await act(
        {
          group: named.group.group.id,
          kind: "setGroupProject",
          ...(found === undefined ? {} : { project: found.id }),
        },
        ctx,
      );
      const { refused } = answer;
      outcomes.push(
        refused === undefined
          ? {
              failed: false,
              said: found
                ? `Put the tab group ${words} under ${found.name} in the sidebar.`
                : `Took the tab group ${words} out of its project in the sidebar.`,
              target: arg,
            }
          : { failed: true, said: refused, target: arg },
      );
    }
    return outcomes;
  },
  summary: `Put tab groups, by id or name, under a project in the sidebar, pinning the project there, or under "${NO_PROJECT}"; it files no chat.`,
  surfaces: {
    cli: {
      help: "",
      positional: ["project", "groups"],
      words: ["window", "project"],
    },
  },
  text: (outcomes) => outcomes.map((each) => each.said).join("\n"),
  where: CHATS,
});

export const windowPlace = defineCapability({
  input: z.object({
    group: z.string({
      error: `place needs a tab group: ${NAME} place <group> --before <group>.`,
    }),
    before: z.string().optional().meta({
      description: "The group it goes just above, by its id or name.",
    }),
    after: z.string().optional().meta({
      description: "The group it goes just below, by its id or name.",
    }),
  }),
  name: "window.place",
  output: z.string(),
  async run({ after, before, group }, ctx) {
    const beside = before ?? after;
    if (beside === undefined || (before !== undefined && after !== undefined)) {
      throw new Error(
        `place takes one of --before and --after: ${NAME} place <group> --before <group>.`,
      );
    }
    const windows = await windowsOf(ctx);
    const named = groupNamed(windows, idOf(group));
    const anchor = groupNamed(windows, idOf(beside));
    if ("error" in named) {
      throw new Error(named.error);
    }
    if ("error" in anchor) {
      throw new Error(anchor.error);
    }
    const answer = await act(
      {
        anchor: anchor.group.group.id,
        group: named.group.group.id,
        kind: "placeGroup",
        where: before === undefined ? "after" : "before",
      },
      ctx,
    );
    if (answer.refused !== undefined) {
      throw new Error(answer.refused);
    }
    return `Placed the tab group ${groupWords(named.group)} just ${before === undefined ? "below" : "above"} ${groupWords(anchor.group)}.`;
  },
  summary:
    "Move a tab group in the sidebar to just above or below another, each by id or name: both pinned or both not, in the same project, in the window the chat works in.",
  surfaces: {
    cli: { help: "", positional: ["group"], words: ["window", "place"] },
  },
  text: (said) => said,
  where: CHATS,
});

/** Whether a group tabs went into is on screen, as a clause: the one its window shows, in a window in sight. */
function sightOf(layout: LayoutSnapshot): string {
  const sight = outOfSightWords(layout);
  if (sight !== undefined) {
    return `${sight}, so they are out of sight`;
  }
  return layout.isShown === false
    ? "the window shows another group, so they are out of sight"
    : "it is on screen";
}

/**
 * The tabs a restore brought back, as a sentence: one tab's id and where it
 * stands, or several tabs' ids, their group where the sentence before did
 * not name it (`named`), and whether it is on screen; for a group not on
 * screen, its link for a reply, which is how the user gets to it.
 */
async function restoredLine(
  restored: readonly string[],
  groups: readonly ListedGroup[],
  named: string | undefined,
  ctx: CapabilityContext,
): Promise<string> {
  const [first] = restored;
  if (first === undefined) {
    return "";
  }
  const layout = groups.find((each) =>
    each.sides.some((side) => side.tabs.some((tab) => tab.id === first)),
  );
  let line: string;
  if (restored.length === 1) {
    const place = await placeOf(first, ctx);
    line = place ? ` Tab ${first}: ${place}.` : ` As tab ${first}.`;
  } else {
    const where =
      layout === undefined || layout.group.id === named
        ? ""
        : ` in the tab group ${groupWords(layout)}`;
    line = ` As tabs ${restored.join(", ")}${where}${layout ? `; ${sightOf(layout)}` : ""}.`;
  }
  if (
    layout === undefined ||
    (layout.isShown !== false && layout.outOfSight === undefined)
  ) {
    return line;
  }
  // The group's link, once: the sentence before, or this one, may name it.
  const address = groupAddressOf(layout.group.id);
  const isNamed = layout.group.id === named || line.includes(address);
  return `${line} Only the user puts the tab group on screen: link it in your reply${isNamed ? "" : ` (${address})`}, which takes them there when clicked.`;
}

/** Every tab id open in any window. */
function tabIdsOf(windows: WindowGroups): Set<string> {
  return new Set(
    windows.flatMap((window) =>
      window.groups.flatMap((layout) =>
        layout.sides.flatMap((side) => side.tabs.map((tab) => tab.id)),
      ),
    ),
  );
}

/** How many History rows a list prints unless asked for another number. */
const HISTORY_LIMIT = 20;

const HISTORY_WORDS = {
  closedGroup: "closed tab group",
  closedSide: "closed side",
  closedTab: "closed tab",
  visit: "visited",
} as const;

const HistoryRowSchema = z.object({
  address: z.string().optional(),
  at: z.number(),
  context: z.string(),
  id: z.string(),
  kind: z.enum(["closedGroup", "closedSide", "closedTab", "visit"]),
  title: z.string(),
});

type HistoryRow = z.output<typeof HistoryRowSchema>;

/** A site as `--site` names it: a host, or an address's host, without `www.`. */
function siteNamed(named: string): string {
  const host = /^https?:\/\//i.test(named)
    ? (URL.parse(named)?.hostname ?? named)
    : named;
  return host
    .trim()
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");
}

/** The pages the user visited on a site, as History's rows: by title, the host as context. */
async function siteRows(
  personData: Pick<PersonData, "readPersonHistory">,
  site: string,
  limit: number,
): Promise<HistoryRow[]> {
  return (await personPagesOn(personData, site, limit)).map((page) => ({
    address: page.url,
    at: Date.parse(page.at),
    context: withoutWww(URL.parse(page.url)?.hostname ?? page.url),
    id: page.at,
    kind: "visit",
    title: page.title || page.url.replace(/^https?:\/\//, ""),
  }));
}

function historyText(rows: readonly HistoryRow[]): string {
  return rows.length === 0
    ? "Nothing in History yet."
    : rows
        .map(
          (row) =>
            `${row.kind === "visit" ? "" : `${row.id}  `}${new Date(row.at).toISOString()}  ${HISTORY_WORDS[row.kind]}: ${row.title}${row.context === "" ? "" : ` (${row.context})`}${row.address === undefined ? "" : `  ${row.address}`}`,
        )
        .join("\n");
}

/** How many of the person's newest actions a history reads at least, since not every one is a place visited. */
const ACTIONS_READ = 50;

/** What the person did last, for main to list the places among it. */
async function placesVisited(
  personData: Pick<PersonData, "readPersonHistory">,
  limit: number,
) {
  const { actions, more } = await readActionsNewestFirst({
    limit: Math.max(limit, ACTIONS_READ),
    personData,
    since: 0,
    skip: 0,
    until: Date.now(),
  });
  return { actions, isComplete: !more };
}

/** The rows a list was asked for, of one more than that many read. */
function upTo(read: readonly HistoryRow[], limit: number) {
  return { more: read.length > limit, rows: read.slice(0, limit) };
}

export const windowHistory = defineCapability({
  input: z.object({
    closed: z.boolean().default(false).meta({
      description: "Only the tabs, sides and tab groups closed.",
    }),
    limit: z.number().int().min(1).default(HISTORY_LIMIT).meta({
      description: "How many rows, newest first.",
    }),
    site: z
      .string()
      .optional()
      .meta({
        description: `Only the pages visited on this site and on every host under it, among History's newest ${HISTORY_READ_LIMIT.toString()}.`,
      }),
  }),
  name: "window.history",
  output: z.object({
    /** Whether there were more rows than the limit. */
    more: z.boolean(),
    rows: z.array(HistoryRowSchema),
  }),
  render: ({ more, rows }, { limit, site }) => ({
    ...(more && {
      stderr: `${cutNote({ rest: `--limit ${limit * 5} shows more of them.`, shown: rows.length, what: "rows" })}\n`,
    }),
    stdout: `${rows.length === 0 && site !== undefined ? `No page on ${siteNamed(site)} in History.` : historyText(rows)}\n`,
  }),
  async run({ closed, limit, site }, ctx) {
    // The places visited are the person's history, which "Chats can see
    // this" keeps from every chat; what was closed is the window's own.
    const notShared = closed
      ? undefined
      : whyActionsNotShared(ctx.services.preferences);
    if (notShared !== undefined) {
      throw new Error(
        `${notShared} \`${NAME} history --closed\` still lists what was closed.`,
      );
    }
    if (site !== undefined) {
      if (closed) {
        throw new Error(
          `history takes --closed or --site, not both: ${NAME} history --site <site>.`,
        );
      }
      return upTo(
        await siteRows(ctx.services.personData, siteNamed(site), limit + 1),
        limit,
      );
    }
    const answer = await readOrFail(
      {
        kind: "history",
        limit: limit + 1,
        ...(!closed && {
          visited: await placesVisited(ctx.services.personData, limit + 1),
        }),
      },
      ctx,
    );
    return upTo(answer.history ?? [], limit);
  },
  summary:
    "The window's History, newest first, as its History list shows it: the tabs, sides and tab groups closed, each by the id `restore` takes, and the places visited. --closed lists only what was closed; --site <site> only the pages the user visited on a site and every host under it.",
  surfaces: {
    cli: { help: "", words: ["window", "history"] },
  },
  text: ({ rows }) => historyText(rows),
});

/** The words a time is printed in: to the minute, in UTC. */
function minuteOf(at: number): string {
  return `${new Date(at).toISOString().slice(0, 16)}Z`;
}

/** Whether a site was used rather than only setting cookies from other sites' pages: a page on it visited, or data kept. */
function isUsed(site: BrowserSiteRead): boolean {
  return site.visits.user + site.visits.agent > 0 || site.siteData.length > 0;
}

/**
 * The sites with the workspace's apps set up on each: those an address of
 * which, or of a further way of which, is on the site's host or one under
 * it, taking the longest such site. A server or a command that runs here
 * has no address.
 */
async function withAppsOn(
  sites: readonly BrowserSiteRead[],
): Promise<BrowserSite[]> {
  const [{ apps }, ways] = await Promise.all([listApps(), listWays()]);
  const names = new Set(sites.map(({ site }) => site));
  const appsOn = new Map<string, Set<string>>();
  for (const { manifest, slug } of [...apps, ...ways]) {
    if (manifest.type === "mcp-local" || manifest.type === "cli") {
      continue;
    }
    const labels = (URL.parse(manifest.url)?.hostname ?? "").split(".");
    const site = labels
      .map((_, index) => labels.slice(index).join("."))
      .find((name) => names.has(name));
    if (site !== undefined) {
      appsOn.set(site, (appsOn.get(site) ?? new Set()).add(splitWay(slug).app));
    }
  }
  return sites.map((site) => ({
    ...site,
    setUpAs: [...(appsOn.get(site.site) ?? [])].toSorted(),
  }));
}

const SitesSchema = z.object({
  /** How many sites only set cookies from other sites' pages, which only `--all` lists. */
  cookieOnly: z.number().int(),
  sites: z.array(BrowserSiteSchema),
});

const COOKIE_IS_NO_SIGN_IN =
  "A cookie is not a sign-in: open a site to see whether it is signed in.";

function sitesText({
  cookieOnly,
  sites,
}: z.output<typeof SitesSchema>): string {
  const count = cookieOnly.toString();
  const noun = cookieOnly === 1 ? "site" : "sites";
  if (sites.length === 0) {
    return cookieOnly === 0
      ? "The in-app browser has no cookies, site data or visits yet."
      : `No site was visited or keeps site data; ${count} ${noun} only set cookies from other sites' pages, which \`${NAME} sites --all\` lists.`;
  }
  const cells = [
    [
      "site",
      "cookies",
      "last used",
      "visits user/agent",
      "site data",
      "set up as",
    ],
    ...sites.map((site) => [
      site.site,
      site.cookies.toString(),
      site.usedAt === undefined ? "-" : minuteOf(site.usedAt),
      `${site.visits.user.toString()}/${site.visits.agent.toString()}`,
      site.siteData.length === 0 ? "-" : site.siteData.join(", "),
      site.setUpAs.join(", "),
    ]),
  ];
  const last = (cells[0]?.length ?? 1) - 1;
  const widths = Array.from({ length: last }, (_, column) =>
    Math.max(...cells.map((row) => (row[column] ?? "").length)),
  );
  return [
    ...(cookieOnly === 0
      ? []
      : [
          `${count} more ${noun} only set cookies from other sites' pages; \`${NAME} sites --all\` lists them.`,
        ]),
    COOKIE_IS_NO_SIGN_IN,
    ...cells.map((row) =>
      row
        .map((cell, column) =>
          column === last ? cell : cell.padEnd(widths[column] ?? 0),
        )
        .join("  ")
        .trimEnd(),
    ),
  ].join("\n");
}

export const windowSites = defineCapability({
  input: z.object({
    all: z.boolean().default(false).meta({
      description:
        "Every site with cookies, those set only from other sites' pages too.",
    }),
  }),
  name: "window.sites",
  output: SitesSchema,
  async run({ all }, { services: { personData, preferences } }) {
    // Each site's visits and when it was last used are the person's history,
    // which "Share recent activity with chats" keeps from every chat.
    const notShared = whyActionsNotShared(preferences);
    if (notShared !== undefined) {
      throw new Error(notShared);
    }
    const read = personData.readBrowserSites;
    if (!read) {
      throw new Error("there is no in-app browser here to read.");
    }
    const sites = (await withAppsOn(await read())).toSorted(
      (a, b) =>
        (b.usedAt ?? 0) - (a.usedAt ?? 0) || a.site.localeCompare(b.site),
    );
    const shown = all ? sites : sites.filter(isUsed);
    return { cookieOnly: sites.length - shown.length, sites: shown };
  },
  summary:
    "The sites the in-app browser has cookies or site data for, most recently used first: each one's cookies, when it was last used, its pages visited by the user and by agents, the data it keeps (IndexedDB, Local Storage) and the apps set up on it. Only those visited or keeping data; --all adds the ones that only set cookies from other sites' pages.",
  surfaces: {
    cli: { help: "", words: ["window", "sites"] },
  },
  text: sitesText,
});

export const windowRestore = defineCapability({
  input: z.object({
    entry: z.string({
      error: `restore takes the id \`${NAME} history --closed\` prints: ${NAME} restore <id>.`,
    }),
  }),
  name: "window.restore",
  output: z.string(),
  async run({ entry }, ctx) {
    const open = tabIdsOf(await windowsOf(ctx));
    // Asked in a turn the user started, it is their "bring it back", and
    // comes back as their own restore does.
    const isPersonsAsk = await isPersonsTurn(
      ctx.services.workspace,
      ctx.chatId,
      ctx.sessionId,
    );
    const answer = await act(
      {
        entry,
        ...(isPersonsAsk ? { isPersonsTurn: true } : {}),
        kind: "reopenClosed",
      },
      ctx,
    );
    if (answer.refused !== undefined) {
      throw new Error(answer.refused);
    }
    // The window names no tab it brought back, so they are the ones open now
    // that were not before.
    const windows = await windowsOf(ctx);
    const groups = windows.flatMap((window) => window.groups);
    const back =
      answer.group === undefined
        ? undefined
        : groups.find((each) => each.group.id === answer.group);
    const restored = [...tabIdsOf(windows)].filter((id) => !open.has(id));
    return `Restored ${entry}${back ? ` in the tab group ${groupWords(back)}` : ""}.${await restoredLine(restored, groups, back?.group.id, ctx)}`;
  },
  summary:
    "Reopen a closed tab, side or tab group by its History id, where History's restore puts it: in a turn the user started, brought up as their own restore does; otherwise the window stays on the group the user is in.",
  surfaces: {
    cli: { help: "", positional: ["entry"], words: ["window", "restore"] },
  },
  text: (said) => said,
  where: CHATS,
});
