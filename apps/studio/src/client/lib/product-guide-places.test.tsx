// turn end, regenerating: packages/workspace/system-skills/instrument-guide/places.md
import { type WindowTab } from "@/shared/window/window-tab";
import { fileHref } from "@/shared/computer-href";
import { listedApp } from "@/tests/listed-app";
import { applyBookmarkOpsAtom } from "@/client/bookmarks/store";
import { BranchFromReply } from "@/client/components/branch-from-reply";
import { ChatFileMenuItems } from "@/client/components/chat-file-menu";
import { ComposerDraftContext } from "@/client/components/composer-draft-context";
import { MemorySection } from "@/client/components/settings/memory-section";
import { SkillsSection } from "@/client/components/settings/skills-section";
import { PermissionAsksFoot } from "@/client/components/permission-asks";
import { PromptInput } from "@/client/components/prompt-input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuTrigger,
} from "@/client/components/ui/context-menu";
import {
  contextMenuComponents,
  dropdownMenuComponents,
} from "@/client/components/ui/menu-components";
import { AdBlockingExtensionRow } from "@/client/components/window/ad-blocking-extension-row";
import { AdBlockingPanel } from "@/client/components/window/ad-blocking-panel";
import {
  AppContextMenu,
  AppMenuButton,
} from "@/client/components/window/app-menu";
import { AppsHome } from "@/client/components/window/apps-home";
import { BookmarksBar } from "@/client/components/window/bookmarks-bar";
import { BrowserDownloadsButton } from "@/client/components/window/browser-downloads";
import { BrowserPageMenu } from "@/client/components/window/browser-page-menu";
import { useChatActionsFor } from "@/client/components/window/chat-actions";
import { ChatHeader } from "@/client/components/window/chat-header";
import { ChatRow } from "@/client/components/window/chat-row";
import { ConnectBanner } from "@/client/components/window/connect-banner";
import { RightClickMenu } from "@/client/components/window/right-click-menu";
import { SiteInfo } from "@/client/components/window/site-info";
import { type Chat, type Project } from "@/client/components/window/chats";
import { useCommandMenuRows } from "@/client/components/window/command-menu";
import {
  FolderMenuItems,
  FolderOverflowMenu,
} from "@/client/components/window/folder-menu";
import { LinkSurface } from "@/client/components/window/link-surface";
import {
  WindowContext,
  type WindowContextValue,
} from "@/client/components/window/context";
import {
  GroupRow,
  GroupSidebar,
} from "@/client/components/window/group-sidebar";
import { PageZoomStepper } from "@/client/components/window/page-menu-items";
import { PaneTabs } from "@/client/components/window/pane-tabs";
import { PlaceMenu } from "@/client/components/window/place-menu";
import { seedProjectWellsAtom } from "@/client/components/window/project-wells";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { AllChats, SidePanel } from "@/client/components/window/side-panel";
import {
  HistoryButton,
  RecentlyClosedMenu,
} from "@/client/components/window/recently-closed-menu";
import {
  ShellContext,
  type WindowShell,
} from "@/client/components/window/shell-context";
import {
  TabMenuAtPoint,
  TabMenuItems,
} from "@/client/components/window/tab-menu-items";
import { type TabGroup } from "@/client/components/window/tab-groups";
import { type WindowTabs } from "@/shared/window/tab-model";
import { WindowSpaceMenu } from "@/client/components/window/window-space-menu";
import { HeldTabsContext } from "@/client/components/window/window-tabs";
import type { FileSystemItem } from "@/client/components/extend/file-system-types";
import { useGesturesFor } from "@/client/hooks/use-open-target";
import { APP_PROTOCOL } from "@instrument-org/shared";
import { MessageBubble } from "@/client/components/user-message";
import { attachGuestInteractions } from "@/electron-main/browser-view/guest-interactions";
import { SEARCH_ENGINES } from "@/shared/search-engines";
import { renderWithProviders } from "@/tests/render";
import {
  BrowserTargetIdSchema,
  ChatIdSchema,
  DeviceIdSchema,
  StoreId,
} from "@instrument-org/workspace/client";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import {
  type ContextMenuParams,
  type MenuItemConstructorOptions,
  type WebContents,
} from "electron";
import { atom } from "jotai";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type ComponentProps, type ReactElement, type ReactNode } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * The part of the product guide skill that is read off the app's own menus
 * and bars: each is rendered as each system has it, and what it offers is
 * written to the skill's `places.md`, so a renamed or added item reaches the
 * agent with the change that makes it. Every name in angle brackets stands
 * for the user's own.
 *
 * It renders most of the window and takes half a minute on a busy computer, so
 * the end of a turn does not regenerate the file after a component edit. The
 * tests related to the edit include this one, at landing and in CI; when it
 * fails there, `pnpm fix` writes the file again.
 */

const rpc = vi.hoisted(() => ({
  /** What a query answers, by its route; every other one stays pending. */
  answers: {} as Record<string, unknown>,
}));

vi.mock("@/client/rpc/client", () => {
  const pending = () => new Promise(() => undefined);
  const procedure = (route: string[]): unknown =>
    new Proxy(() => undefined, {
      apply: () => pending(),
      get(_target, key) {
        if (key === "queryOptions" || key === "experimental_liveOptions") {
          const answer = rpc.answers[route.join(".")];
          return () => ({
            ...(answer === undefined ? {} : { initialData: answer }),
            queryFn: pending,
            queryKey: route,
          });
        }
        if (key === "mutationOptions") {
          return (options: object) => ({ mutationFn: pending, ...options });
        }
        return typeof key === "string" ? procedure([...route, key]) : undefined;
      },
    });
  // Every answer is there on the first render, since a screen is read for its
  // places as soon as it is up.
  // oxlint-disable-next-line studio/no-handmade-rpc-mock -- see above
  return { rpcClient: procedure([]) };
});
vi.mock("@/client/components/theme-provider", () => ({
  useTheme: () => ({ setTheme: () => undefined, theme: "system" }),
}));

// A website's tab offers Reload only while its page is loaded, as it is here.
vi.mock("@/client/lib/browser-pool", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/client/lib/browser-pool")>()),
  getGuest: () => ({ reload: () => undefined, zoom: () => 1 }),
}));

/** The menu a web page's right click raises, which the main process builds. */
const pageMenuBuilt = vi.hoisted(() => ({
  template: [] as MenuItemConstructorOptions[],
}));
// The little of Electron and the main process the page's menu touches while
// it is built; none of what its rows do runs.
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => null },
  clipboard: {},
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => {
      pageMenuBuilt.template = template;
      return { popup: () => undefined };
    },
  },
}));
vi.mock("@/electron-main/stores/workspace/preferences", () => ({
  getWorkspacePreferences: () => ({ get: () => "google" }),
  isDeveloperMode: () => false,
}));
vi.mock("@/electron-main/browser-view/downloads", () => ({}));
vi.mock("@/electron-main/browser-view/save-page", () => ({}));

const none = () => undefined;

/** A project's mark, which is no part of its name. */
const MARK = "◦";
const PROJECT: Project = {
  color: "#0f9d6e",
  created: new Date(1),
  emoji: MARK,
  id: "project",
  name: "<project>",
};
const CHAT: Chat = {
  archived: false,
  firstAsk: "",
  holds: { apps: [], files: [], sites: [] },
  id: ChatIdSchema.parse("2026-11-14-chat"),
  lastUserMessageAt: 0,
  messageCount: 0,
  project: PROJECT.id,
  sessionId: StoreId.newSessionId(),
  starred: false,
  status: "working",
  title: "<chat>",
  titleByApp: true,
  unread: false,
  unreadByUser: false,
  working: true,
};
const PAGE = {
  group: "group",
  id: "tab_01M7EKJA7JST69N0RVMKWTP7Q9",
  kind: "page",
  openedAt: 0,
  title: "<page>",
  url: "https://example.com",
} as const;
const TARGET = BrowserTargetIdSchema.parse("tab_01M7EKJA7JST69N0RVMKWTP7Q8");
const FILE: FileSystemItem = {
  kind: "file",
  metadata: { hostPath: "/Users/mac-user/Documents/<file>" },
  path: "Documents/<file>",
};
const FOLDER: FileSystemItem = {
  kind: "folder",
  metadata: { hostPath: "/Users/mac-user/Documents/<folder>" },
  path: "Documents/<folder>/",
};
const FILE_ACTIONS = {
  menuComponents: contextMenuComponents,
  bookmark: { isKept: false, onToggle: none },
  onAddToChat: none,
  onCopy: none,
  onCopyPath: none,
  onCut: none,
  onDuplicate: none,
  onInfo: none,
  onNewFolder: none,
  onOpen: none,
  onOpenInNewGroup: none,
  onOpenInNewTab: none,
  onOpenInNewWindow: none,
  onOpenInSplit: none,
  onQuickLook: none,
  onRename: none,
  onReveal: none,
  onSaveCopy: none,
  onTrash: none,
  paste: { into: "<folder>", onMove: none, onPaste: none },
} satisfies Omit<ComponentProps<typeof FolderMenuItems>, "item">;
const TAB_ACTIONS = {
  actions: [],
  components: dropdownMenuComponents,
  isSelected: true,
  onClose: none,
  onCloseOthers: none,
  onCloseSplit: none,
  onCloseToLeft: none,
  onCloseToRight: none,
  onDuplicate: none,
  onJoinSides: none,
  onMoveToNewGroup: none,
  onMoveToNewWindow: none,
  onMoveToOtherSide: none,
  onNewChatInSplit: none,
  onOpenInSplit: none,
} satisfies ComponentProps<typeof TabMenuItems>;
// Only what the menus read of an app is here.
const APP = listedApp({
  hasCredential: true,
  name: "<app>",
  service: "app",
  slug: "app",
  status: "connected",
  type: "mcp",
}) as unknown as ComponentProps<typeof AppMenuButton>["app"];
// A site the directory doesn't list, added from its site card: named by the user, so renamable.
const SITE_APP = listedApp({
  hasCredential: false,
  name: "<app>",
  slug: "site",
  status: "connected",
  type: "web",
}) as unknown as ComponentProps<typeof AppMenuButton>["app"];

rpc.answers["apps.live.catalog"] = [
  {
    name: "<app>",
    offeredHere: true,
    hasAccounts: true,
    offersAnotherAccount: true,
    slug: "app",
  },
  {
    category: "notes",
    domain: "example.org",
    name: "<service>",
    offeredHere: true,
    slug: "service",
  },
];
rpc.answers["apps.live.catalogMarks"] = [
  { name: "<app>", hasAccounts: true, offersAnotherAccount: true, slug: "app" },
  { domain: "example.org", name: "<service>", slug: "service" },
];
rpc.answers["workspace.apps.live.list"] = {
  apps: [{ ...APP, home: PAGE.url, type: "web" }],
  commandLines: [],
  invalid: [],
};
rpc.answers["apps.connectBannerAt"] = {
  benefit: "<what it does>",
  host: "example.org",
  name: "<service>",
  signInKind: "web",
  site: "https://example.org",
  slug: "service",
};
rpc.answers["apps.fromBrowser"] = [{ host: "example.org", slug: "service" }];
rpc.answers["apps.onThisMac"] = [];
rpc.answers["apps.readyToSetUpClosed"] = [];
rpc.answers["browser.live.adBlocking"] = {
  listsUpdatedAt: null,
  pages: [{ agentOff: false, blocked: [], site: "<site>", targetId: TARGET }],
};
// A page making sound, whose tab and group offer to mute it.
rpc.answers["browser.live.media"] = [
  { pictureInPicture: false, sound: "playing", targetId: PAGE.id },
];
rpc.answers["browser.live.downloads"] = [
  {
    exists: true,
    filename: "<file>",
    id: "download",
    path: "/Users/mac-user/Downloads/<file>",
    receivedBytes: 1,
    state: "completed",
    totalBytes: 1,
    url: PAGE.url,
  },
];
rpc.answers["files.clipboardHasFiles"] = { hasFiles: true };
// The project's folder is on this computer, so its menu offers it.
rpc.answers["workspace.projects.get"] = {
  ...PROJECT,
  folder: "/Users/mac-user/Instrument/Projects/<project>",
  instructions: "",
  missing: false,
};
rpc.answers["workspace.computer.places"] = {
  favorites: [
    { kind: "folder", name: "<folder>", path: "/Users/mac-user/<folder>" },
  ],
  volumes: [],
};
rpc.answers["workspace.chats.live.asks"] = [
  {
    answerable: true,
    askedAt: new Date(0),
    askers: [{ at: new Date(0), sessionId: CHAT.sessionId }],
    computer: "<this computer>",
    device: DeviceIdSchema.parse("dev_MAC00000"),
    here: true,
    id: "ask",
    kind: "admin",
    status: "open",
    target: "<command>",
  },
];
rpc.answers["user.live.me"] = null;
rpc.answers["utils.browserOpenTarget"] = { appName: "<default browser>" };
rpc.answers["utils.fileOpenTarget"] = {
  appName: "<default app>",
  iconUrl: null,
  opensUnnamed: false,
};
rpc.answers["workspace.skill.broken"] = [
  {
    folder: "/Users/mac-user/Skills/<skill>",
    name: "<skill>",
    problem: "no-skill-file",
  },
];
rpc.answers["workspace.skill.list"] = [
  {
    editable: true,
    id: "skill",
    name: "<skill>",
    path: "/Users/mac-user/Skills/<skill>",
    source: "workspace",
    title: "<skill>",
    userInvocable: true,
  },
];
rpc.answers["workspace.memory.live.list"] = {
  dir: "/Users/mac-user/Memory",
  memories: [
    {
      at: 0,
      name: "<memory>",
      path: "/Users/mac-user/Memory/<memory>.md",
      text: "",
    },
  ],
  notAtHand: [],
  unreadable: [],
};
rpc.answers["workspace.storage.location"] = { rootDir: "/Users/mac-user" };
rpc.answers["window.live.others"] = [{ id: "other", title: "<window>" }];

/** Rows that stand for a list the user's own things fill. */
const LISTS: Record<string, string> = {
  "Loading apps…": "<apps that open it>",
  "No closed tabs": "<tabs and groups closed lately>",
  "No pages yet": "<recent pages>",
  "/ (<skill>, Show in Files)": "<skill>",
  "/ (<skill>, Your workspace)": "<skill>",
};

/** One thing a place offers: its words, the keys beside it, and a submenu's groups. */
type Offer = { keys: string; label: string; under: Offer[][] };

/** The words of a row, without its keys, and those apart. */
function offerOf(element: HTMLElement): Offer {
  const copy = element.cloneNode(true);
  if (!(copy instanceof HTMLElement)) {
    throw new TypeError("not an element");
  }
  const keys = copy.querySelector(
    '[data-slot$="shortcut"],[data-slot="soft-key"]',
  );
  keys?.remove();
  // A section's count is the fixture's, not a part of the app.
  copy.querySelector('[data-slot="section-count"]')?.remove();
  // A second line or a size beside the name is a part of its own.
  const parts = [...copy.querySelectorAll("*")]
    .flatMap(({ childNodes }) => [...childNodes])
    .concat([...copy.childNodes])
    .filter((node) => node.nodeType === Node.TEXT_NODE)
    .toSorted((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
  const words: string[] = [];
  let from: Node | null = null;
  for (const part of parts) {
    const text = part.textContent?.replace(MARK, "") ?? "";
    if (text.trim() !== "") {
      // Text beside text, a name set into a line, is one part.
      if (from === part.parentNode && words.length > 0) {
        words.push(`${words.pop() ?? ""}${text}`);
      } else {
        words.push(text);
      }
      from = part.parentNode;
    }
  }
  const [name = "", ...notes] = words.map((each) => each.trim());
  const label =
    element.getAttribute("aria-label") ??
    (notes.length > 0 ? `${name} (${notes.join(", ")})` : name);
  return {
    keys: keys?.textContent ?? "",
    label:
      LISTS[label] ?? (label || (element.getAttribute("placeholder") ?? "")),
    under: [],
  };
}

/** A menu's rows in its groups, each submenu opened and read in turn. */
async function groupsOf(menu: Element, depth = 0): Promise<Offer[][]> {
  const groups: Offer[][] = [[]];
  const parts = menu.querySelectorAll<HTMLElement>(
    '[role^="menuitem"],[role="separator"],button',
  );
  for (const part of parts) {
    if (part.getAttribute("role") === "separator") {
      groups.push([]);
      continue;
    }
    const offer = offerOf(part);
    if (part.getAttribute("aria-haspopup") === "menu" && depth < 2) {
      fireEvent.click(part);
      await act(() => Promise.resolve());
      const sub = document.getElementById(
        part.getAttribute("aria-controls") ?? "",
      );
      if (sub && sub !== menu) {
        offer.under = await groupsOf(sub, depth + 1);
      }
    }
    groups.at(-1)?.push(offer);
  }
  return groups.filter((group) => group.length > 0);
}

/** What the window's own parts read of it: nothing is open, and every act does nothing. */
function standIn<T extends object>(known: Partial<T>): T {
  // Only what the parts under test read is here, the rest answering as an act.
  return new Proxy(known, {
    get: (target, key) => (key in target ? Reflect.get(target, key) : none),
  }) as T;
}
const shell = standIn<WindowShell>({
  chatTitles: new Map([[CHAT.id, CHAT.title]]),
  childTitles: new Map(),
  projects: [PROJECT],
});
const appWindow = standIn<WindowContextValue>({
  browser: null,
  chatId: undefined,
});

function show(children: ReactNode) {
  return renderWithProviders(
    <ShellContext.Provider value={shell}>
      <WindowContext.Provider value={appWindow}>
        {children}
        <RightClickMenu />
      </WindowContext.Provider>
    </ShellContext.Provider>,
  );
}

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 0)));

async function menuUp() {
  await settle();
  const menu = document.querySelector('[role="menu"]');
  if (!menu) {
    throw new Error("no menu came up");
  }
  return groupsOf(menu);
}

/** The menu a button opens. */
async function menuOf(name: RegExp | string) {
  const [button] = screen.getAllByRole("button", { name });
  if (!button) {
    throw new Error(`no button ${name.toString()}`);
  }
  fireEvent.keyDown(button, { key: "Enter" });
  return menuUp();
}

/** The menu a right-click raises. */
async function rightClick(target: HTMLElement) {
  fireEvent.contextMenu(target);
  return menuUp();
}

/** Every control on screen, or in `root`, the ones that show only on pointing included. */
function controls(root: ParentNode = document) {
  const seen = new Set<string>();
  const offers = [
    ...root.querySelectorAll<HTMLElement>(
      'button,input:not([type="file"],[type="checkbox"]),[role="textbox"],[role="combobox"]:not(input)',
    ),
  ].flatMap((element) => {
    const offer =
      element.getAttribute("role") === "switch"
        ? offerOf(
            element.closest("label") ??
              (element instanceof HTMLButtonElement
                ? element.labels[0]
                : undefined) ??
              element,
          )
        : offerOf(element);
    if (offer.label === "" || seen.has(offer.label)) {
      return [];
    }
    seen.add(offer.label);
    return [offer];
  });
  return [offers];
}

/** A menu raised over a stand-in row. */
async function contextMenuOf(content: ReactElement) {
  show(
    <ContextMenu>
      <ContextMenuTrigger>
        <p>here</p>
      </ContextMenuTrigger>
      {content}
    </ContextMenu>,
  );
  return rightClick(screen.getByText("here"));
}
const rowsMenu = (rows: ReactNode) =>
  contextMenuOf(<ContextMenuContent>{rows}</ContextMenuContent>);

async function tabMenu(props: Partial<ComponentProps<typeof TabMenuItems>>) {
  show(
    <TabMenuAtPoint at={{ x: 0, y: 0 }} onDismiss={none}>
      <TabMenuItems {...TAB_ACTIONS} {...props} />
    </TabMenuAtPoint>,
  );
  return menuUp();
}

function strip(tab: WindowTab = PAGE) {
  show(
    <PaneTabs
      chatTitles={new Map([[CHAT.id, CHAT.title]])}
      chosenId={PAGE.id}
      onClose={none}
      onDuplicate={none}
      onNew={none}
      onSelect={none}
      tabs={[tab]}
      taskTitles={new Map()}
    />,
  );
}

function Row() {
  const actionsFor = useChatActionsFor();
  return (
    <ChatRow
      actions={actionsFor(CHAT)}
      appsBySlug={new Map()}
      chat={CHAT}
      density="two"
      isOpen={false}
      now={new Date(0)}
      onDelete={none}
      onNewProject={none}
      onOpen={none}
      onSetProject={none}
      projects={[PROJECT]}
    />
  );
}

function Commands() {
  const { commands } = useCommandMenuRows({
    active: true,
    closeGroups: () => undefined,
    done: (run) => run,
    openPage: none,
    openScreen: none,
    showTab: none,
    words: "",
  });
  return commands.map(({ id, label }) => <button key={id}>{label}</button>);
}

/** The card the start of a page's address field opens. */
async function siteCard(url: string) {
  show(<SiteInfo url={url} />);
  await settle();
  fireEvent.click(screen.getByRole("button"));
  await settle();
  const card = document.querySelector('[role="dialog"]');
  if (!card) {
    throw new Error("no site card came up");
  }
  return controls(card);
}

function LinkMenu() {
  const { destinations } = useGesturesFor()({ kind: "page", url: PAGE.url });
  return destinations.map(({ id, label }) => <button key={id}>{label}</button>);
}

function chatHead() {
  show(
    <ChatHeader
      chat={CHAT}
      onNewProject={none}
      onSetProject={none}
      onOpenProject={none}
      onShowChats={none}
      projects={[PROJECT]}
    />,
  );
}

function bar() {
  const { store } = show(<BookmarksBar files isAlwaysShown onOpen={none} />);
  act(() => {
    void store.set(applyBookmarkOpsAtom, [
      {
        folder: { id: "folder", order: 1, title: "<folder>" },
        type: "addFolder",
      },
      {
        bookmark: {
          id: "bookmark",
          order: 2,
          title: "<bookmark>",
          url: PAGE.url,
        },
        type: "add",
      },
    ]);
  });
}

/** The side panel's own lists, with a chat and an app in them. */
function panel() {
  const { queryClient } = show(
    <SidePanel group="group" onOpen={none} onVisit={none} />,
  );
  act(() => {
    queryClient.setQueryData(chatListOptions().queryKey, [CHAT]);
  });
}

/** The sidebar, with the project pinned to it as a well, and the `open` groups. */
function sidebar(open: TabGroup[] = []) {
  const { store } = show(
    <GroupSidebar
      chatTitles={new Map()}
      elsewhere={[]}
      groupUp={undefined}
      onClose={none}
      onCloseAll={none}
      onDuplicate={none}
      onMoveToWindow={none}
      onNew={none}
      onNewProject={none}
      onPin={none}
      onPlace={none}
      onReopenLast={none}
      onShow={none}
      open={open}
      projects={[PROJECT]}
    />,
  );
  act(() => {
    store.set(seedProjectWellsAtom, [{ id: PROJECT.id }]);
  });
}

/**
 * A web page's own right-click menu over what the click lands on (`params`),
 * as the main process builds it for a page in a tab, on the system read.
 */
function pageMenu(params: Partial<ContextMenuParams>): Offer[][] {
  const platform = process.platform;
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: window.electron.process.platform,
  });
  try {
    let raise: ((event: null, params: ContextMenuParams) => void) | undefined;
    // Only what building the menu reads of the page is here.
    const guest = {
      navigationHistory: { canGoBack: () => true, canGoForward: () => true },
      on: (event: string, handler: typeof raise) => {
        if (event === "context-menu") {
          raise = handler;
        }
      },
    } as unknown as WebContents;
    attachGuestInteractions(guest, {
      bookmark: none,
      mayOpen: () => true,
      openApp: none,
      openIn: none,
      step: none,
    });
    // Electron's params are far wider than the fields the menu reads.
    raise?.(null, {
      dictionarySuggestions: [],
      editFlags: {
        canCopy: true,
        canCut: true,
        canPaste: true,
        canRedo: true,
        canUndo: true,
      },
      frameURL: "",
      hasImageContents: true,
      isEditable: false,
      linkText: "",
      linkURL: "",
      mediaFlags: { canSave: true },
      referrerPolicy: { policy: "strict-origin-when-cross-origin", url: "" },
      suggestedFilename: "",
      mediaType: "none",
      misspelledWord: "",
      pageURL: PAGE.url,
      selectionText: "",
      srcURL: "",
      x: 0,
      y: 0,
      ...params,
    } as ContextMenuParams);
  } finally {
    Object.defineProperty(process, "platform", {
      configurable: true,
      value: platform,
    });
  }
  const groups: Offer[][] = [[]];
  for (const { label, type } of pageMenuBuilt.template) {
    if (type === "separator") {
      groups.push([]);
    } else if (label !== undefined) {
      groups.at(-1)?.push({
        keys: "",
        // The engine is the one picked in Settings.
        label: label.replace(
          `Search ${SEARCH_ENGINES.google.name} `,
          "Search <search engine> ",
        ),
        under: [],
      });
    }
  }
  return groups.filter((group) => group.length > 0);
}

/** Each place, by section: how it is reached, then what reads it. */
const SECTIONS: {
  places: [reach: string, read: () => Promise<Offer[][]> | Offer[][]][];
  title: string;
}[] = [
  {
    places: [
      [
        "Top to bottom",
        () => {
          sidebar();
          return controls();
        },
      ],
      [
        "Right-click a tab group",
        () => {
          // A group of two pages, which offers a name and is led by the
          // first, in a project with another one to move to.
          show(
            <HeldTabsContext.Provider
              value={atom<WindowTabs>({
                activeByGroup: {},
                tabs: [PAGE, { ...PAGE, id: "tab_01M7EKJA7JST69N0RVMKWTP7QA" }],
              })}
            >
              <GroupRow
                chatTitles={new Map()}
                entry={{
                  group: "group",
                  kind: "tabs",
                  pinned: false,
                  title: "<group>",
                }}
                isUp={false}
                menu={{
                  isPinned: false,
                  onClose: none,
                  onCloseAbove: none,
                  onCloseBelow: none,
                  onCloseOthers: none,
                  moveToProject: { onPick: none, projects: [PROJECT] },
                  onDuplicate: none,
                  onMoveToNewWindow: none,
                  onMoveToWindow: none,
                  onName: none,
                  onRemoveFromProject: none,
                  onTogglePin: none,
                }}
              />
            </HeldTabsContext.Provider>,
          );
          return rightClick(screen.getByRole("button"));
        },
      ],
      [
        "Right-click the empty space",
        () => {
          show(
            <TabMenuAtPoint at={{ x: 0, y: 0 }} onDismiss={none}>
              <WindowSpaceMenu kind="group" onNew={none} onReopenLast={none} />
            </TabMenuAtPoint>,
          );
          return menuUp();
        },
      ],
      [
        "Right-click a pinned project",
        () => {
          // A group in its well, which its menu folds and closes.
          sidebar([
            {
              group: "group",
              kind: "tabs",
              pinned: false,
              project: PROJECT.id,
              title: "<group>",
            },
          ]);
          return rightClick(screen.getByRole("button", { name: PROJECT.name }));
        },
      ],
      [
        "Right-click the Projects heading",
        () => {
          sidebar();
          return rightClick(screen.getByRole("heading", { name: "Projects" }));
        },
      ],
      [
        "History button",
        () => {
          show(<HistoryButton />);
          fireEvent.click(screen.getByRole("button"));
          return [
            [{ keys: "", label: "<tab groups closed lately>", under: [] }],
            ...controls().map((each) => each.slice(1)),
          ];
        },
      ],
    ],
    title: "Sidebar",
  },
  {
    places: [
      [
        "A side's row of tabs",
        () => {
          strip();
          return controls();
        },
      ],
      [
        "Right-click any tab",
        async () => {
          const alone = await tabMenu({});
          cleanup();
          const several = await tabMenu({
            moveToWindow: {
              onMove: none,
              windows: [{ id: "other", title: "<window>" }],
            },
          });
          cleanup();
          return either(
            either(alone, several),
            await tabMenu({ onMoveToOtherSide: undefined }),
          );
        },
      ],
      [
        "A website's tab also has",
        async () => {
          const every = await tabMenu({});
          cleanup();
          strip();
          return except(await rightClick(screen.getByRole("tab")), every);
        },
      ],
      [
        "A file's tab also has",
        async () => {
          const every = await tabMenu({});
          cleanup();
          strip({
            group: "group",
            href: fileHref("/Users/mac-user/Documents/<file>.pdf"),
            id: PAGE.id,
            kind: "screen",
          });
          return except(await rightClick(screen.getByRole("tab")), every);
        },
      ],
      [
        "Right-click the row's empty space",
        () => {
          show(
            <TabMenuAtPoint at={{ x: 0, y: 0 }} onDismiss={none}>
              <WindowSpaceMenu
                kind="tab"
                onNew={none}
                onReopenLast={none}
                sides={{
                  hasKeyboard: true,
                  onCloseSplit: none,
                  onJoinSides: none,
                  onNewTabInSplit: none,
                }}
              />
            </TabMenuAtPoint>,
          );
          return menuUp();
        },
      ],
      [
        "Right-click the New tab button",
        () => contextMenuOf(<RecentlyClosedMenu />),
      ],
      [
        "Right-click a link in the app's own pages",
        () => {
          show(<LinkMenu />);
          return controls();
        },
      ],
    ],
    title: "Tabs",
  },
  {
    places: [
      [
        "More actions, the ⋮ at the toolbar's right end",
        () => {
          show(
            <BrowserPageMenu
              bookmark={{ canBookmark: true }}
              onOpenHistory={none}
              page={{
                copyUrl: none,
                devTools: none,
                find: none,
                hardReload: none,
                openIn: { url: PAGE.url },
                print: none,
                save: none,
                share: none,
                targetId: TARGET,
              }}
              zoom={<PageZoomStepper onZoom={none} zoom={1} />}
            />,
          );
          return menuOf("More actions");
        },
      ],
      ["Right-click the page", () => pageMenu({})],
      [
        "Right-click selected text",
        () => pageMenu({ selectionText: "<selected text>" }),
      ],
      [
        "Right-click in a text field",
        () => pageMenu({ isEditable: true, selectionText: "<selected text>" }),
      ],
      [
        "Right-click a link",
        () => pageMenu({ linkText: "<link>", linkURL: PAGE.url }),
      ],
      [
        "Right-click a picture",
        () => pageMenu({ mediaType: "image", srcURL: `${PAGE.url}/<picture>` }),
      ],
      [
        "Downloads, in the toolbar once something was downloaded",
        () => {
          show(
            <BrowserDownloadsButton
              surfaceRef={{ current: null }}
              targetId="tab-page"
            />,
          );
          fireEvent.click(screen.getByRole("button"));
          // The file's own row says its size and site.
          return controls().map((group) =>
            group.filter(({ label }) => !label.startsWith("<file>")),
          );
        },
      ],
      [
        "The site card, from the start of the address field, on an app's site",
        () => siteCard(PAGE.url),
      ],
      [
        "The site card on any other site",
        () => siteCard("https://example.net"),
      ],
      [
        "A bar over the site of a service not in the user's apps, once per site",
        async () => {
          // Read here alone: other parts read preferences through a
          // `select` the stand-in client does not run.
          rpc.answers["preferences.live.get"] = { suggestApps: true };
          try {
            show(<ConnectBanner tabId={PAGE.id} url="https://example.org" />);
            await settle();
            return controls();
          } finally {
            delete rpc.answers["preferences.live.get"];
          }
        },
      ],
      [
        "Ad blocking, the shield at the toolbar's right",
        async () => {
          show(<AdBlockingPanel onClose={none} targetId={TARGET} />);
          await settle();
          return controls();
        },
      ],
      [
        "Ad blocking's row on the Extensions page",
        () => {
          show(<AdBlockingExtensionRow />);
          return controls();
        },
      ],
    ],
    title: "A website's tab",
  },
  {
    places: [
      [
        "Left to right",
        () => {
          bar();
          return controls();
        },
      ],
      [
        "Right-click the bar",
        () => {
          bar();
          return rightClick(screen.getByRole("toolbar"));
        },
      ],
      [
        "Right-click a bookmark",
        () => {
          bar();
          return rightClick(screen.getByText("<bookmark>"));
        },
      ],
      [
        "Right-click a folder",
        () => {
          bar();
          return rightClick(screen.getByText("<folder>"));
        },
      ],
    ],
    title: "Bookmarks bar",
  },
  {
    places: [
      [
        "Its top",
        () => {
          chatHead();
          return controls();
        },
      ],
      [
        "Its menu, on the caret after the title or a right-click on its tab",
        () => {
          chatHead();
          return menuOf("Chat menu");
        },
      ],
      [
        "On a message of yours, pointing at it",
        () => {
          show(<MessageBubble onEdit={none} text="" tone="you" />);
          return controls();
        },
      ],
      [
        "Under a reply",
        () => {
          show(<BranchFromReply at={undefined} onBranch={pending} text="" />);
          return controls();
        },
      ],
      [
        "Reply box",
        () => {
          show(<Composer />);
          const idle = controls();
          cleanup();
          show(<Composer isWorking />);
          const busy = except(controls(), idle);
          return [
            ...idle,
            ...busy.map((group) =>
              group.map((offer) => ({
                ...offer,
                label: `${offer.label} while it works`,
              })),
            ),
          ];
        },
      ],
      [
        "Reply box's +",
        () => {
          show(<Composer />);
          return menuOf("Add to this message");
        },
      ],
      [
        "Reply box's + › Skills",
        async () => {
          show(<Composer />);
          await menuOf("Add to this message");
          fireEvent.click(screen.getByRole("menuitem", { name: "Skills" }));
          return menuUp();
        },
      ],
      [
        "A command that needs an administrator, a card over the reply box",
        async () => {
          show(<PermissionAsksFoot chatId={CHAT.id} sendMessage={none} />);
          await settle();
          return controls();
        },
      ],
    ],
    title: "A chat",
  },
  {
    places: [
      [
        "Top to bottom, a heading folding its section to its first row",
        async () => {
          panel();
          await settle();
          return [
            [
              ...document.querySelectorAll<HTMLElement>(
                '[aria-label="Close Side Panel"],h3',
              ),
            ].map(offerOf),
          ];
        },
      ],
      [
        "Right-click an app in it",
        () => {
          panel();
          return rightClick(screen.getByRole("button", { name: APP.name }));
        },
      ],
    ],
    title: "Side panel",
  },
  {
    places: [
      [
        "Top of the list",
        () => {
          show(<AllChats group="group" open={none} />);
          return controls();
        },
      ],
      [
        "View options, at the search's right",
        () => {
          show(<AllChats group="group" open={none} />);
          const before = controls();
          fireEvent.click(screen.getByRole("button", { name: "View options" }));
          return except(controls(), before);
        },
      ],
      [
        "On a chat, pointing at it",
        () => {
          show(<Row />);
          return controls();
        },
      ],
      [
        "Right-click a chat",
        () => {
          show(<Row />);
          return rightClick(screen.getByText(CHAT.title));
        },
      ],
    ],
    title: "Chats in the side panel",
  },
  {
    places: [
      [
        "Right-click a file",
        () => rowsMenu(<FolderMenuItems {...FILE_ACTIONS} item={FILE} />),
      ],
      [
        "A folder also has",
        async () => {
          const file = await rowsMenu(
            <FolderMenuItems {...FILE_ACTIONS} item={FILE} />,
          );
          cleanup();
          return except(
            await rowsMenu(
              <FolderMenuItems
                {...FILE_ACTIONS}
                favorite={{ isFavorite: false, onToggle: none }}
                item={FOLDER}
              />,
            ),
            file,
          );
        },
      ],
      [
        "Right-click the empty space",
        () => rowsMenu(<FolderMenuItems {...FILE_ACTIONS} item={undefined} />),
      ],
      [
        "Right-click a place in the sidebar or the address",
        () =>
          contextMenuOf(
            <PlaceMenu
              favorite={{ isFavorite: true, onToggle: none }}
              hostPath="/Users/mac-user/Documents"
              onOpen={none}
            />,
          ),
      ],
      [
        "Right-click a file in a chat",
        () =>
          rowsMenu(
            <ComposerDraftContext value={{ chatId: CHAT.id, scope: "chat" }}>
              <ChatFileMenuItems
                file={{
                  filename: "notes.md",
                  hostPath: "/Users/mac-user/notes.md",
                  mimeType: "text/markdown",
                  url: `${APP_PROTOCOL}://computer/Users/mac-user/notes.md`,
                }}
                menuComponents={contextMenuComponents}
              />
            </ComposerDraftContext>,
          ),
      ],
      [
        "Right-click a link to a file in a page or a Markdown file",
        () => {
          show(
            <LinkSurface>
              <a href="file:///Users/mac-user/notes.md">notes</a>
            </LinkSurface>,
          );
          return rightClick(screen.getByText("notes"));
        },
      ],
      [
        "More, the ⋯ at the toolbar's right, with nothing selected",
        async () => {
          const more = (isShown: boolean) => {
            show(
              <FolderOverflowMenu
                {...FILE_ACTIONS}
                item={undefined}
                onClosed={none}
                sidebar={{ isShown, onToggle: none }}
              />,
            );
            return menuOf("More");
          };
          const shown = await more(true);
          cleanup();
          const hidden = await more(false);
          // The sidebar's row, as it reads with the sidebar shown and hidden.
          const toggle = [...except(shown, hidden), ...except(hidden, shown)];
          return [...except(shown, toggle), toggle.flat()];
        },
      ],
    ],
    title: "Files",
  },
  {
    places: [
      [
        "A row under Ready to set up, a service used here and not added",
        async () => {
          show(<AppsHome onOpenApp={none} onOpenPart={none} />);
          await settle();
          // The pill's row, past the span at its end.
          const row = screen
            .getByRole("button", { name: "Set up" })
            .closest("div");
          if (!row) {
            throw new Error("no row under Ready to set up");
          }
          return controls(row);
        },
      ],
      [
        "Right-click an app's tile, with one account",
        () => {
          show(
            <AppContextMenu app={APP} name="<app>" opens={[]}>
              <p>here</p>
            </AppContextMenu>,
          );
          return rightClick(screen.getByText("here"));
        },
      ],
      [
        "⋯ by the app's name on its page, with one account listed in a row",
        () => {
          show(<AppMenuButton app={APP} name="<app>" />);
          return menuOf(/^More for/);
        },
      ],
      [
        "⋯ by the app's name on its page, with one account and no row for it",
        () => {
          show(<AppMenuButton app={APP} name="<app>" scope="all" />);
          return menuOf(/^More for/);
        },
      ],
      [
        "⋯ by the name of a site the user added, on its page",
        () => {
          show(<AppMenuButton app={SITE_APP} name="<app>" />);
          return menuOf(/^More for/);
        },
      ],
      [
        "⋯ on an account's row",
        () => {
          show(
            <AppMenuButton
              app={APP}
              name="<app>"
              onConnections={() => undefined}
              scope="account"
            />,
          );
          return menuOf(/^More for/);
        },
      ],
    ],
    title: "Apps",
  },
  {
    places: [
      [
        "Skills, top to bottom",
        async () => {
          show(<SkillsSection />);
          await settle();
          const seen = new Set<string>();
          return [
            [
              ...document.querySelectorAll<HTMLElement>(
                "h1,h2,h3,h4,button,input",
              ),
            ].flatMap((element) => {
              const offer = offerOf(element);
              if (offer.label === "" || seen.has(offer.label)) {
                return [];
              }
              seen.add(offer.label);
              return [offer];
            }),
          ];
        },
      ],
      [
        "⋯ on a skill of the user's own",
        () => {
          show(<SkillsSection />);
          return menuOf(/^More for/);
        },
      ],
      [
        "Memory, a memory's ⋯ or a right-click on it",
        async () => {
          show(<MemorySection />);
          const more = await menuOf(/^More for/);
          cleanup();
          show(<MemorySection />);
          return either(more, await rightClick(screen.getByText("<memory>")));
        },
      ],
    ],
    title: "Settings",
  },
  {
    places: [
      [
        "Commands",
        async () => {
          show(<Commands />);
          await settle();
          return controls().map((group) =>
            group.toSorted((a, b) => a.label.localeCompare(b.label, "en")),
          );
        },
      ],
    ],
    title: "Command menu",
  },
];

const pending = () => new Promise<void>(none);

function Composer({ isWorking = false }: { isWorking?: boolean }) {
  return (
    <PromptInput
      isLoading={false}
      {...(isWorking ? { onStop: none } : {})}
      draftKey={{ id: "composer", scope: "transient" }}
      modelURI={undefined}
      onModelChange={none}
      onSubmit={none}
      placeholder=""
      places={{
        computerName: "<this computer>",
        onOpenApps: none,
        onOpenComputer: none,
        onOpenWeb: none,
      }}
    />
  );
}

/** Two readings of a place as one, each row once, the first's order kept. */
function either(one: Offer[][], other: Offer[][]): Offer[][] {
  const both = one.map((group) => [...group]);
  const known = new Set(one.flat().map(({ label }) => label));
  let at = both[0];
  let index = 0;
  for (const group of other) {
    for (const offer of group) {
      const home = both.find((each) =>
        each.some(({ label }) => label === offer.label),
      );
      if (home) {
        at = home;
        index = home.findIndex(({ label }) => label === offer.label) + 1;
      } else if (!known.has(offer.label)) {
        known.add(offer.label);
        if (at) {
          at.splice(index, 0, offer);
          index += 1;
        } else {
          at = [offer];
          both.push(at);
        }
      }
    }
  }
  return both;
}

/** What a place has beyond another. */
function except(groups: Offer[][], known: Offer[][]): Offer[][] {
  const labels = new Set(known.flat().map(({ label }) => label));
  return groups
    .map((group) => group.filter(({ label }) => !labels.has(label)))
    .filter((group) => group.length > 0);
}

const SYSTEMS = [
  { name: "Mac", platform: "darwin" },
  { name: "Windows", platform: "win32" },
  { name: "Linux", platform: "linux" },
] as const;
type System = (typeof SYSTEMS)[number]["name"];

/** A row as every system has it, or by which systems do. */
function rowText(label: string, per: Map<System, Offer>, all: number): string {
  const mac = per.get("Mac")?.keys ?? "";
  const others = [
    ...new Set(
      (["Windows", "Linux"] as const).flatMap(
        (name) => per.get(name)?.keys ?? [],
      ),
    ),
  ].filter(Boolean);
  const keys = [...new Set([mac, ...others])].filter(Boolean).join(" / ");
  const on = per.size === all ? "" : [...per.keys()].join(" and ");
  const notes = [keys, on && `${on} only`].filter(Boolean).join(", ");
  const under = merged(
    new Map([...per].map(([name, offer]) => [name, offer.under])),
  );
  return `${label}${notes ? ` (${notes})` : ""}${
    under.length > 0 ? ` › [${under.join("; ")}]` : ""
  }`;
}

/** A place's groups across the systems, a line each. */
function merged(readings: Map<System, Offer[][]>): string[] {
  const [first = [], ...rest] = readings.values();
  const groups = rest.reduce(either, first);
  return groups.map((group) =>
    group
      .map(({ label }) => {
        const per = new Map<System, Offer>();
        for (const [name, reading] of readings) {
          const offer = reading.flat().find((each) => each.label === label);
          if (offer) {
            per.set(name, offer);
          }
        }
        return rowText(label, per, readings.size);
      })
      .join(", "),
  );
}

const HEAD = `<!-- Generated by apps/studio/src/client/lib/product-guide-places.test.tsx from the app's own menus and bars. Do not edit by hand: run \`pnpm fix\`. -->

# What each place offers

Read one section, \`sed -n '/^## Tabs/,/^## /p'\` on this file; the sections are SECTIONS. \`;\` parts a menu's groups, \`› [ ]\` is a submenu, keys are the Mac's, then Windows and Linux's, and \`<words>\` stand for the user's own. An item that does not apply to what is up is left out of the menu or turned off. Places not here have more.
`;

const OUT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../packages/workspace/system-skills/instrument-guide/places.md",
);

describe("the product guide skill's places", () => {
  beforeAll(() => {
    // jsdom has no layout, and so no scrolling.
    HTMLElement.prototype.scrollTo = none;
    HTMLElement.prototype.scrollIntoView = none;
    // Styles injected on import (toasts'), which no place here reads: jsdom
    // matches each rule on every focus and computed style, which slows every place.
    for (const sheet of document.head.querySelectorAll("style")) {
      sheet.remove();
    }
    // The window's own browser, which a row of the page's menu is there for.
    vi.stubGlobal("chrome", {});
    // The app window, which every place here is in.
    Object.defineProperty(window, "api", {
      configurable: true,
      value: { ...window.api, windowType: "app" },
    });
    return () => {
      vi.unstubAllGlobals();
    };
  });

  /** Each place's line, by its section's title and its index there. */
  const placeLines = new Map<string, string[]>();

  describe.each(SECTIONS)("$title", ({ places, title }) => {
    it.each(places.map((place, index) => [...place, index] as const))(
      "%s",
      async (reach, read, index) => {
        const readings = new Map<System, Offer[][]>();
        for (const { name, platform } of SYSTEMS) {
          Object.defineProperty(window, "electron", {
            configurable: true,
            value: { process: { platform } },
          });
          readings.set(name, await read());
          cleanup();
        }
        const offers = merged(readings);
        // A place that reads as nothing came up empty, or never came up.
        expect(offers.join("")).not.toBe("");
        const lines = placeLines.get(title) ?? [];
        lines[index] = `- ${reach}: ${offers.join("; ")}`;
        placeLines.set(title, lines);
      },
    );
  });

  it("are what the app's menus and bars have", async () => {
    const lines = [
      HEAD.replace("SECTIONS", SECTIONS.map(({ title }) => title).join(", ")),
    ];
    for (const { places, title } of SECTIONS) {
      lines.push(`## ${title}`, "");
      for (const [index, [reach]] of places.entries()) {
        const line = placeLines.get(title)?.[index];
        // A place left unread would leave its line out of places.md under -u.
        if (line === undefined) {
          throw new Error(`${title} › ${reach} was not read`);
        }
        lines.push(line);
      }
      lines.push("");
    }
    await expect(lines.join("\n")).toMatchFileSnapshot(OUT);
  });
});
