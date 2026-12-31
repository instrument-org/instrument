import { type PageType } from "./beside-chat";
import { type Screen } from "./window-href";

/** The places the rail at the window's edge switches between: the chat, the files, the browser, and the apps. */
export type AppPlace = "apps" | "browser" | "chat" | "files";

/** How a kind of screen behaves as a tab. */
interface ScreenRule {
  /**
   * What its bare address (`/apps`) asks of a tab already at the screen and
   * walked somewhere in it: to go back to its `start`, or nothing.
   */
  bareAddress: "nothing" | "start";
  /**
   * Whether a tab group of nothing else is listed once it closes. One that
   * is a press away anyway is not.
   */
  isListedClosed: boolean;
  /** Whether Reload draws it again from the start. */
  isReloaded: boolean;
  /**
   * What the action log names it by once it has been in front: its address,
   * what its tab says it shows (`view`), or nothing, where it is not logged
   * or something else logs it. An address is named by its title in `SCREENS`,
   * so a kind with none there also needs a name in `screenActionOf`.
   */
  logged: "address" | "no" | "view";
  /**
   * How a command opens it where no tab shows it: as a tab of the group up,
   * or as a tab group of its own, for a page a person visits and leaves
   * rather than works in beside a chat, or one that needs the width.
   */
  opensAs: "group" | "tab";
  /**
   * What a plain click in it is read as (`CLICK_PLACES`). A file, a part of
   * Settings that lists things and a new chat written in are told apart by
   * `pageTypeOf`.
   */
  pageType: PageType;
  /** The place of the rail it is in, which is lit. */
  place: AppPlace | undefined;
  /**
   * Whether a tab of a group can stand at it. The rest are the window's own
   * to place.
   */
  standsInGroup: boolean;
  /**
   * Whether it stays drawn, out of sight, while another tab is up
   * (`kept-screens.ts`). A new chat starts empty, and a chat would go on
   * drawing its replies and goes back to where its reader was by itself.
   */
  staysDrawn: boolean;
  /**
   * How many tabs of it there can be: `one` whatever part of it is up,
   * `onePerThing` it shows (a file, a chat, an app), or `any` number
   * (`tabIdentityOf`).
   */
  tabs: "any" | "one" | "onePerThing";
}

/** An address a link names that is no screen (`LINK_ADDRESSES`): it opens where the thing lives. */
const LINK_ADDRESS: ScreenRule = {
  bareAddress: "nothing",
  isListedClosed: true,
  isReloaded: false,
  logged: "no",
  opensAs: "tab",
  pageType: "builtIn",
  place: undefined,
  standsInGroup: false,
  staysDrawn: true,
  tabs: "any",
};

/**
 * How each kind of screen behaves as a tab: the one place that says it, so a
 * new kind compiles only once it answers every question here. What a screen
 * is called and its icon are `screenIdentity`'s.
 */
export const SCREEN_RULES: Readonly<Record<Screen["kind"], ScreenRule>> = {
  activity: {
    bareAddress: "start",
    isListedClosed: false,
    isReloaded: true,
    logged: "address",
    opensAs: "tab",
    pageType: "list",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  app: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "address",
    opensAs: "tab",
    pageType: "builtIn",
    place: "apps",
    standsInGroup: true,
    staysDrawn: true,
    tabs: "onePerThing",
  },
  apps: {
    bareAddress: "start",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "tab",
    pageType: "builtIn",
    place: "apps",
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  bookmarks: {
    bareAddress: "start",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "tab",
    pageType: "list",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  browser: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: true,
    logged: "no",
    opensAs: "tab",
    pageType: "newTab",
    place: "browser",
    standsInGroup: true,
    staysDrawn: true,
    tabs: "any",
  },
  chat: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: true,
    // Only by the window's own address: one up in a tab group is left out
    // (`groupScreenHrefOf`).
    logged: "address",
    opensAs: "tab",
    pageType: "chat",
    place: "chat",
    standsInGroup: false,
    staysDrawn: false,
    tabs: "onePerThing",
  },
  chatLink: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "no",
    opensAs: "tab",
    pageType: "builtIn",
    place: "chat",
    standsInGroup: false,
    staysDrawn: false,
    tabs: "onePerThing",
  },
  chatOfSession: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "no",
    opensAs: "tab",
    pageType: "builtIn",
    place: "chat",
    standsInGroup: false,
    staysDrawn: false,
    tabs: "onePerThing",
  },
  chats: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "tab",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  computer: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "view",
    opensAs: "tab",
    pageType: "folder",
    place: "files",
    standsInGroup: true,
    staysDrawn: true,
    tabs: "onePerThing",
  },
  context: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "no",
    opensAs: "tab",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "onePerThing",
  },
  debug: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: true,
    logged: "no",
    opensAs: "tab",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  extensions: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "tab",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  group: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "no",
    opensAs: "tab",
    pageType: "builtIn",
    place: "chat",
    standsInGroup: false,
    staysDrawn: true,
    tabs: "onePerThing",
  },
  help: {
    bareAddress: "start",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "group",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  // A new chat. One written in is a draft, which has one tab.
  inbox: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "no",
    opensAs: "tab",
    pageType: "newTab",
    place: "chat",
    standsInGroup: false,
    staysDrawn: false,
    tabs: "any",
  },
  memory: LINK_ADDRESS,
  namedScreen: LINK_ADDRESS,
  project: LINK_ADDRESS,
  projects: {
    bareAddress: "start",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "group",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  scheduled: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "group",
    pageType: "list",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  // A row of Settings, which has the one tab.
  setting: { ...LINK_ADDRESS, tabs: "one" },
  settings: {
    bareAddress: "start",
    isListedClosed: true,
    isReloaded: true,
    logged: "address",
    opensAs: "group",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "one",
  },
  skill: LINK_ADDRESS,
  tabGroup: LINK_ADDRESS,
  task: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "view",
    opensAs: "tab",
    pageType: "chat",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "onePerThing",
  },
  // An address no screen answers, where the tab says the page isn't there.
  unknown: {
    bareAddress: "nothing",
    isListedClosed: true,
    isReloaded: false,
    logged: "no",
    opensAs: "tab",
    pageType: "builtIn",
    place: undefined,
    standsInGroup: true,
    staysDrawn: true,
    tabs: "any",
  },
  windowTab: LINK_ADDRESS,
};

/** Whether a name is a kind of screen. */
export function isScreenKind(name: string): name is Screen["kind"] {
  return Object.hasOwn(SCREEN_RULES, name);
}
