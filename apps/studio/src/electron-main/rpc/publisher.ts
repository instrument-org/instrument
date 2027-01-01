import { type SystemPress } from "@/shared/system-press";
import { type TrackpadSwipe } from "@/shared/trackpad-swipe";
import { type GettingStartedGroups } from "@/shared/getting-started";
import { type MenuActionId } from "@/shared/menu-actions";
import {
  type ChatId,
  type BrowserTargetId,
  type StoreId,
} from "@instrument-org/workspace/schemas";
import { type BillingStatus } from "@/electron-main/lib/billing-status";
import { type AppUpdaterStatus } from "@/electron-main/lib/update-status";
import { type AppWindowAsk } from "@/electron-main/windows/app-window-asks";
import { type AppCommand } from "@/shared/app-command";
import { type PopupEvent, type PopupState } from "@/shared/browser";
import { type ConnectProvider } from "@instrument-org/shared";
import { type LinkMenuRowId } from "@/shared/link-menu";
import { type PageKey } from "@/shared/page-key";
import { type PagePress } from "@/shared/page-spot";
import { type GroupTabLanding, type TabCarryView } from "@/shared/tabs";
import { EventPublisherWithDropAlarm } from "@instrument-org/workspace/event-publisher";

interface PublisherEvents {
  // The wait for a synced Instrument folder's files began or ended.
  "workspace.cloud-wait-changed": null;
  // The notices from us changed: a fetch brought new ones, or one was seen,
  // dismissed or toasted.
  "notices.updated": null;
  // The message about scheduled runs missed while the app was closed was
  // answered, or the window that had it went.
  "missedRuns.offer": null;
  // An upgrade introduction was finished, or made due again.
  "upgradeIntros.updated": null;
  // The speech model's download began, moved along or ended, or the model was
  // removed.
  "dictation.model-changed": null;
  // The problems from earlier sessions waiting in Help changed: one was
  // found at start, sent, or dismissed.
  "problems.updated": null;
  // A picture an account shows to anyone at its service arrived.
  // The in-app browser's download list changed: a download began, moved
  // along, ended, or was taken off the list. The agent's own downloads report
  // through agent-browser instead and are not on it.
  "browser.downloads-changed": null;
  // A person trusted a site's bad certificate anyway, which its tabs' address
  // field says is not secure.
  "browser.certificate-exceptions-changed": null;
  // A tab's page asked for a username and password, or stopped waiting for one.
  "browser.page-dialogs-changed": null;
  // A page that asks before it closes, brought up in its window so the
  // person sees the question, as Chromium shows each such tab in turn.
  "browser.show-page": { targetId: BrowserTargetId };
  // An extension closed a tab (`tabs.remove`), or its own page as it
  // unloaded; the window closes it as the person's own close does, and main
  // closes a page no window has in a tab (`closePagesNoWindowShows`).
  "browser.close-page": { targetId: BrowserTargetId };
  "browser.sign-ins-changed": null;
  // A tab's page asked which certificate to identify the person with, or
  // stopped waiting for one.
  "browser.certificate-requests-changed": null;
  // A tab's page asked to share a screen or window where the system has no
  // picker of its own, or stopped waiting for one.
  "browser.screen-shares-changed": null;
  // A tab's page stopped answering the person, answered again, or the
  // person chose Wait on it.
  "browser.page-hangs-changed": null;
  // A tab's page started or stopped using the microphone or camera, was
  // refused them, or left for another page.
  "browser.capture-changed": null;
  // A tab's page asked for the computer's location, or was answered.
  "browser.location-changed": null;
  // A tab's page started or stopped making sound, was let play it, or a
  // video of its went into or out of its own floating window.
  "browser.media-changed": null;
  // Something started that a person listens to or speaks into: a page's sound
  // or a dictation, which a reply being read aloud makes way for.
  "sound.started": null;
  // What plays out of sight, as the sidebar's card shows it, changed.
  "browser.now-playing-changed": null;
  // A tab's page started or stopped running busy, or the person chose to
  // keep it running.
  "browser.busy-pages-changed": null;
  // Ad blocking refused something on a tab's page, a page began, its lists
  // were fetched again, or an agent turned it off or on in a tab.
  "browser.ad-blocking-changed": null;
  // How much each app is used was worked out again, which orders the app lists.
  "apps.use-updated": null;
  // macOS restyled every app's icon, so Mac apps' are to be read again.
  "apps.mac-icons-restyled": null;
  // The card of steps for a step taken in another app went up or closed.
  "apps.steps-card-changed": null;
  // The browser's extensions changed: one was added, removed, turned on or
  // off, or has an update waiting on the person.
  "browser.extensions-changed": null;
  // An extension's side panel opened, closed or moved to another page in a tab.
  "browser.extension-side-panels-changed": null;
  // The Chrome Web Store's install or remove button was pressed, or an
  // extension asked to be allowed more: the window asks, and answers by the
  // ask's id.
  "browser.extension-install-asked": {
    askId: string;
    icon: null | string;
    kind: "add" | "allow-more" | "remove";
    lines: string[];
    name: string;
    /** The line saying its main job does not work in the in-app browser, for one known not to. */
    notWorking: null | string;
  };
  // A window answered the ask, so every other window's dialog closes.
  "browser.extension-install-answered": { askId: string };
  // The person pressed the pointer in a guest, which the host document
  // never sees, so the renderer can give the side showing it the keyboard.
  "browser.page-pressed": { targetId: BrowserTargetId };
  // The person is typing in a guest, which the host document never sees, so
  // what the pointer left up can go. Never says which key. Its own event, not
  // a `window.command`: a window too busy to read these would lose commands
  // queued behind them.
  "browser.page-typed": { targetId: BrowserTargetId };
  // Where the pointer is in a page, in the page's own pixels, while it is on
  // a link: the window keeps the bubble showing the link's address clear of it.
  "browser.link-pointer": { targetId: BrowserTargetId; x: number; y: number };
  // A page in a tab an agent drives tried to go to a file outside the agent's
  // folders and was kept where it is. The app window says so,
  // since otherwise a link the person clicked just does nothing.
  "browser.navigation-refused": {
    targetId: BrowserTargetId;
  };
  // A person asked for a link on a page to open in a tab of its own: a
  // middle- or Cmd-click, a `target=_blank` link, or the page's menu. The
  // app window opens it in a tab of its own, behind
  // the one up when `background`.
  "browser.open-in-new-tab": {
    /** With `asBookmark` and `byAgent`, the tab it opens after for a page with no tab of its own: its chat's. */
    after?: string;
    /** A file's, a folder's or the app's own address an extension asked for, which opens as its bookmark would. */
    asBookmark?: boolean;
    background: boolean;
    /** A popup an agent's click opened, which is no link the person followed and never makes a group; with `asBookmark`, a link into the app it pressed, which only ever waits behind. */
    byAgent?: boolean;
    /** With `asBookmark`, an app link's Open Link from the page's menu: in the page's own tab. */
    here?: boolean;
    /** A place the page's menu picked: the other side of the page's tab group, a new tab group, or a new window. */
    into?: "group" | "split" | "window";
    /** A Shift-click, whose tab opens in front like any other not opened behind. */
    newWindow?: boolean;
    /** The page is open already, a popup's, so the tab takes it as it is. */
    isLoaded?: boolean;
    /** The id the tab opens under, which an agent's result names: a popup's, or a tab an extension asked for; or one a sign-in's page opened, which the sign-in notes by it. */
    tabId?: StoreId.Tab;
    targetId: BrowserTargetId;
    url: string;
  };
  // What a popup's page did, with its state after, for the window's handle on
  // it (`popup-pool.ts`): a popup has no `<webview>` to hear it from.
  "browser.popup-changed": {
    event: PopupEvent | null;
    state: PopupState;
    targetId: BrowserTargetId;
  };
  // A page's popup closed itself, or an extension closed a window it opened,
  // which takes that window's tabs. The window showing the tab closes it,
  // putting the tab it opened beside up if this one was.
  "browser.popup-closed": {
    /** The app window showing the tab, by its web contents: the page has gone by the time a window hears of it, and its opener may have before. */
    hostId: number;
    openerId: BrowserTargetId;
    targetId: BrowserTargetId;
  };
  // A person pressed the X on the agent's overlay over a popup, which the
  // window dismisses the chip for, closing the overlay.
  "browser.popup-agent-overlay-dismiss": { targetId: BrowserTargetId };
  // A link a person asked a page's menu to keep (Add Link to Bookmarks…),
  // named by its text; the window opens the bookmark editor on it.
  "browser.bookmark-link": {
    targetId: BrowserTargetId;
    title: string;
    url: string;
  };
  // A press on a local page whose menu was asked for a comment. The window
  // places it in the page, asks what is there (`pageSpot`) and opens the card.
  "browser.comment-on-page": { press: PagePress; targetId: BrowserTargetId };
  // A page whose first navigation became a person's download, which leaves it
  // nothing to show. The window takes its tab back to what it showed before,
  // or closes it, as Chromium closes a tab whose initial navigation was a
  // download.
  "browser.page-became-download": { targetId: BrowserTargetId };
  // A page an agent, or a page of its, sent to an address that is a file to
  // download, which leaves its tab nothing to show. Main closes the tab,
  // whether or not a window is open.
  "browser.agent-tab-became-download": { targetId: BrowserTargetId };
  // Agent-driven browser input can move Chromium keyboard focus into a guest.
  // The renderer owns the exact Studio element that must be restored.
  // `taken` says the guest holds Chromium's keyboard focus, which the window
  // does not always hear: a page the person is in loses the keyboard to it
  // with no event on its element while the window's document has no focus.
  "browser.restore-host-focus": { taken: boolean; targetId: BrowserTargetId };
  // The size a target's parked guest should lay out at, or null to fall back to
  // the size the panel last showed it at. Only the renderer can resize a guest:
  // the `<webview>` element is its DOM.
  "browser.set-guest-surface": {
    size: null | { height: number; width: number };
    targetId: BrowserTargetId;
  };
  // A page on screen to zoom out to the desktop width an agent's pages lay
  // out at, until it has been out of sight a while.
  "browser.zoom-out-for-agent": { targetId: BrowserTargetId };
  // A page's own menu asked to step back or forward. The window walks the
  // tab the page is in, the way its arrows and thumb buttons do, rather
  // than the guest stepping its own history alone.
  "browser.step-page": {
    direction: "back" | "forward";
    targetId: BrowserTargetId;
  };
  // Ctrl and the wheel over a page asked to zoom it, which the window does
  // as it does for the zoom chords.
  "browser.zoom-page": {
    direction: "in" | "out";
    targetId: BrowserTargetId;
  };
  // A page's zoom moved without its window asking: a page on its site was
  // zoomed, or it opened at the zoom remembered for its site.
  "browser.page-zoomed": { targetId: BrowserTargetId };
  // Fired whenever the set of browser targets (entries) changes, so the
  // renderer pool can reconcile its `<webview>` guests to the desired set.
  "browser.targets-changed": null;
  // Pictures of tabs, pages or tab groups were deleted, by the addresses they
  // were served at.
  "tab-pictures.thrown-away": { urls: string[] };
  // The ChatGPT account's sign-in state changed: signed in or out, a sign-in
  // started or ended, or a token was refreshed.
  "chatgpt-account.updated": null;
  // Something setup reads changed, or a step was answered: the window and
  // the renderer read `readSetupState` again.
  "setup.updated": null;
  // The page that opens when setup finishes arrived, or went.
  "setup.page-updated": null;
  // The Grok account signed in or out, a sign-in started or ended, or its
  // token was refreshed.
  "grok-account.updated": null;
  // What the Claude Code CLI on this computer says about its sign-in changed.
  "claude-account.updated": null;
  // A plan's sign-in page is ready for the window that started it to open in
  // a tab.
  "plan-sign-in.page": {
    provider: Exclude<ConnectProvider, "instrument">;
    url: string;
  };
  // A billing status read that found the account's plan, trial or state changed.
  "billing.status-changed": BillingStatus;
  // What a window waits on the browser for changed; see `website-wait.ts`.
  "website-wait.changed": null;
  "exceptions.updated": null;
  // The network status the window's corner shows changed.
  "network.status.updated": null;
  "preferences.updated": null;
  // What links from outside opened, as the side panel lists it, changed.
  "outsideLinks.updated": null;
  "provider-config.updated": null;
  "session.apiBearerToken.updated": null;
  "updates.status": { status: AppUpdaterStatus };
  "updates.trigger-check": null;
  // The app menu's Restart to Update, which installs as the pill does.
  "updates.trigger-install": null;
  // Asked of the app window by a swipe, a thumb button, a menu
  // chord, or a link from outside the app, all of which reach the main process
  // rather than the page: history either way, the close of the tab on screen,
  // the caret in the window's field, a screen to put up, or a file to open.
  // The chords that can mean a page (history, reload, find, zoom) come as they
  // were pressed, and the window decides which page, if any, they mean.
  "window.command": { command: WindowCommand; webContentsId: number };
  // The windows open changed, or one of them is called something else: what a
  // tab's menu offers to move it to, and what the Window menu's commands can do.
  "windows.changed": null;
  // A window changed which tab groups it has open.
  "window.tab-groups-changed": null;
  // What a window's strip shows of a tab held by the pointer.
  "window.tab-carry": {
    view: TabCarryView;
    webContentsId: number;
  };
  // A window came to the front, or one closed, which names none.
  "window.focus-changed": { webContentsId: null | number };
  // A row picked from the window's native menu over a link in text being
  // edited, by its id: the page that drew the link offered the rows, and
  // does what the picked one says.
  "window.open-menu-link": { id: LinkMenuRowId; webContentsId: number };
  // Listen from Here was picked in the window's native menu, over words of a
  // reply the page remembers.
  "window.listen-from-here": { webContentsId: number };
  "window.state-changed": null;
  // macOS gave a window a press of the main button.
  // A step of a two-finger swipe over a window; see `trackpad-swipes.ts`.
  "window.trackpad-swipe": { swipe: TrackpadSwipe; webContentsId: number };
  "window.system-press": { press: SystemPress; webContentsId: number };
  // Main built the window's menu again.
  "menu.updated": null;
}

/** What one window is asked to do; see `window.command`. */
export type WindowCommand =
  | "allTabs"
  | "archiveChat"
  | "back"
  | "bookmarkAllTabs"
  | "bookmarkTab"
  | "clearBrowsingData"
  | "closeTab"
  | "chooseModel"
  | "commandMenu"
  | "dictate"
  | "findInPage"
  | "findNext"
  | "fileInfo"
  | "findPrevious"
  | "forward"
  | "focusLeftSide"
  | "focusRightSide"
  | "hardReload"
  | "markUnread"
  | "newChat"
  | "newTab"
  | "nextChat"
  | "nextTab"
  | "openDebugPages"
  | "openSettings"
  | "openShortcutGuide"
  | "reportProblem"
  | "previousChat"
  | "previousTab"
  | "printPage"
  | "reloadPage"
  | "reopenTab"
  | "savePage"
  | "sharePage"
  | "takeCapture"
  | "search"
  | "searchChats"
  | "showActivity"
  | "showBookmarks"
  | "toggleBookmarksBar"
  | "toggleSidebar"
  | "toggleSidePanel"
  | "viewSource"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset"
  | "moveTabToNewWindow"
  | "newTabInSplit"
  | "closeSplit"
  | "closeGroup"
  /** Close Tab's chord held down past its first press: the next tab in the group that press closed one in, never that group's last. */
  | { type: "closeTabHeld" }
  | AppWindowAsk
  /** A menu bar row that runs the command menu's action for what is in front, by its id there. */
  | { id: MenuActionId; type: "menuAction" }
  /**
   * F10 or Alt where the window draws its own menu bar: its first menu, or
   * the one with this command id (Alt and its access key), opened from the
   * keyboard. `toggle` closes the bar's open menu in place of opening one.
   */
  | { menu?: number; toggle?: boolean; type: "openMenuBar" }
  /**
   * A chat a phone started here, or given its tab group with no window open
   * (`group`): into a tab group behind the one up, and say so
   * (`window.phoneChatListed`).
   */
  | { chat: ChatId; group?: string; type: "listChat" }
  /**
   * Getting started's tab groups, one per draft, into the project's well:
   * close the groups showing `replacing`, list the new ones, come up on the
   * first with `show`, and say so (`window.gettingStartedListed`).
   */
  | (GettingStartedGroups & { type: "listGettingStarted" })
  /** A tab group's tab another window let go here, by its strip key, into one of this window's groups. */
  | { key: string; landing: GroupTabLanding; type: "receiveGroupTab" }
  /** Another window asked for what a tab here shows: bring it up and say so (`window.tabShown`). */
  | { href: string; requestId: string; type: "showTab" }
  /**
   * A guide in a tab here (`tabId`) asked for a step: write `words` into the
   * box of `chat`, or of a new chat, beside the guide, in place of what the
   * box has; bring that chat's tab up and put the keyboard in its box; then
   * say which draft the words are in (`window.guideStarted`). `draft` is the
   * one a request of the guide already waits in, whose box takes this one;
   * with `isAgain` the box has this request already, and is only lit again.
   * `waitingElsewhere` are the drafts of other boxes a request of the guide
   * waits in, which is taken out of them.
   */
  | {
      chat?: ChatId;
      draft?: string;
      isAgain: boolean;
      requestId: string;
      tabId: string;
      type: "guideStart";
      waitingElsewhere: string[];
      words: string;
    }
  /** A link in a guide in a tab here (`tabId`) was followed: open its address beside the guide. */
  | { tabId: string; type: "guideOpen"; url: string }
  /** A guide was started over: take its requests out of the boxes of these drafts. */
  | { drafts: string[]; type: "guideTakeOut" }
  /** A trackpad swipe for history, with the pointer at `at` in the window's own px. */
  | {
      at: { x: number; y: number };
      direction: "back" | "forward";
      type: "swipe";
    }
  | { index: number; type: "selectTab" }
  | { index: number; type: "selectGroup" }
  /** An extension's shortcut for its button: press it, as a click does. */
  | { extensionId: string; type: "openExtensionPopup" }
  | { key: PageKey; type: "pageKey" }
  /** A page took the Command Menu's chord: show, or put away, the line saying to press it again. */
  | { isShown: boolean; type: "commandMenuHint" };

// Per subscription, starting empty when it subscribes: what a subscriber that
// is still busy with one event holds of the ones after it. Several of these
// are commands to the renderer (a guest's surface, a tab to open, a finished
// download), which must each arrive, so they queue rather than leave only the
// newest. A live route re-reading state on them collapses a burst into one
// read (`liveRead`), so queuing costs it nothing.
export const publisher = new EventPublisherWithDropAlarm<PublisherEvents>({
  maxBufferedEvents: 100,
  name: "main publisher",
});

interface CommandEvents {
  // Imperative app commands from the main process's menus to the renderers.
  "app.command": AppCommand;
}

// Buffer a small burst of commands per subscriber. The buffer is per
// subscription and starts empty at subscribe time, so a reconnecting renderer
// can never replay commands from before it subscribed; the only real hazard is
// dropping a command published while the previous one's send is in flight
// (e.g. key-repeat Cmd+Plus), which a positive buffer preserves in order.
export const commandPublisher = new EventPublisherWithDropAlarm<CommandEvents>({
  maxBufferedEvents: 32,
  name: "command publisher",
});
