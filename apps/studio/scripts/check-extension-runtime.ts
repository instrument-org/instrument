// Checks electron-chrome-extensions (packages/) against what Chrome does,
// in Electron itself, without the app: listeners, tabs.remove,
// windows.remove, permissions.request's user gesture, when an action's popup
// closes, an offscreen document opening dialogs and asking for media
// devices, an extension unloading with its page open, and native messaging. Each expectation is
// Chromium's (docs/findings/password-manager-extensions.md says where to
// read it), but for the offscreen document's, which the library refuses. Run
// after changing the library:
//
//   pnpm --filter @instrument-org/studio check:extension-runtime
//
// macOS and Linux: the fixture's native host is a node script. Opens no
// window; exits 0 when every check passes. Exit 133 partway through is main
// crashing.

import { app, BrowserWindow, screen, session, webContents } from "electron";
import { ElectronChromeExtensions } from "electron-chrome-extensions";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { isEqual } from "radashi";

const fixture = path.join(import.meta.dirname, "extension-runtime-fixture");
const userData = fs.mkdtempSync(path.join(os.tmpdir(), "extension-runtime-"));
app.setPath("userData", userData);
app.dock?.hide();

const uncaught: string[] = [];
process.on("uncaughtException", (error) => {
  uncaught.push(error.message);
});
process.on("unhandledRejection", (reason) => {
  uncaught.push(String(reason));
});
setTimeout(() => {
  console.log("Gave up after 60 s");
  process.exit(2);
}, 60_000).unref();

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));
let failed = 0;
/** Passes when what was seen is what Chrome gives. */
const check = (name: string, seen: unknown, expected: unknown) => {
  const passed = isEqual(seen, expected);
  console.log(
    passed
      ? `pass ${name}`
      : `FAIL ${name}: saw ${JSON.stringify(seen)}, expected ${JSON.stringify(expected)}`,
  );
  if (!passed) {
    failed++;
  }
};
/** How many of the fixture's native hosts are running. */
const echoHosts = () => {
  try {
    return execFileSync("pgrep", ["-f", "echo-host.mjs"], { encoding: "utf8" })
      .trim()
      .split("\n")
      .filter(Boolean).length;
  } catch {
    return 0;
  }
};

async function main() {
  const guestSession = session.fromPartition("persist:extension-runtime");
  const calls = { removeTab: 0, removeWindow: 0, requestPermissions: 0 };
  /** The tabs the library asked the app to show, newest last. */
  const shownTabs: number[] = [];
  const extensions = new ElectronChromeExtensions({
    createTab: () => Promise.reject(new Error("not used")),
    // A window the app never shows, as an extension's own are in the app.
    createWindow: async (details) => {
      const created = new BrowserWindow({
        show: false,
        webPreferences: { session: guestSession },
      });
      const url = Array.isArray(details.url) ? details.url[0] : details.url;
      await created.loadURL(url ?? "about:blank");
      extensions.addTab(created.webContents, created);
      extensions.selectTab(created.webContents);
      return created;
    },
    removeTab: (tab) => {
      calls.removeTab++;
      setTimeout(() => {
        tab.close();
      }, 50);
    },
    removeWindow: (window) => {
      calls.removeWindow++;
      window.close();
    },
    selectTab: (tab) => {
      shownTabs.push(tab.id);
    },
    requestPermissions: () => {
      calls.requestPermissions++;
      return Promise.resolve(false);
    },
    session: guestSession,
  });
  const extension = await guestSession.extensions.loadExtension(fixture);
  const hosts = path.join(userData, "NativeMessagingHosts");
  fs.mkdirSync(hosts, { recursive: true });
  fs.writeFileSync(
    path.join(hosts, "com.instrument.echo.json"),
    JSON.stringify({
      allowed_origins: [`chrome-extension://${extension.id}/`],
      description: "echo",
      name: "com.instrument.echo",
      path: path.join(fixture, "echo-host.mjs"),
      type: "stdio",
    }),
  );

  const window = new BrowserWindow({
    show: false,
    webPreferences: { session: guestSession },
  });
  await window.loadURL(`chrome-extension://${extension.id}/page.html`);
  extensions.addTab(window.webContents, window);
  /** Runs script in the extension's page and answers what it returns. */
  const run = (code: string, userGesture = false): Promise<unknown> =>
    Promise.race([
      window.webContents
        .executeJavaScript(code, userGesture)
        .then((value: unknown) => value)
        .catch((error: unknown) => ({ error: String(error) })),
      sleep(3000).then(() => ({ error: "no answer in 3 s" })),
    ]);
  const other = new BrowserWindow({
    show: false,
    webPreferences: { session: guestSession },
  });
  const otherTab = other.webContents;
  await otherTab.loadURL("data:text/html,one");
  extensions.addTab(otherTab, other);
  const navigateOther = async (text: string) => {
    await otherTab.loadURL(`data:text/html,${text}`);
    await sleep(300);
  };
  await run(`
    window.tabsRemoved = [];
    window.windowsRemoved = [];
    chrome.tabs.onRemoved.addListener((id) => tabsRemoved.push(id));
    chrome.windows.onRemoved.addListener((id) => windowsRemoved.push(id));
  `);

  // Listeners: Chromium's EventEmitter (extensions/renderer/bindings).
  check(
    "removeListener takes off the function addListener was given",
    await run(`(() => {
      window.removedCalls = 0;
      window.keptCalls = 0;
      window.removed = () => removedCalls++;
      window.kept = () => keptCalls++;
      const event = chrome.tabs.onUpdated;
      event.addListener(removed);
      event.addListener(removed);
      event.addListener(kept);
      const had = event.hasListener(removed) && event.hasListeners();
      event.removeListener(removed);
      return { had, kept: event.hasListener(kept), still: event.hasListener(removed) };
    })()`),
    { had: true, kept: true, still: false },
  );
  await navigateOther("two");
  check(
    "a removed listener is not called and the one left is",
    await run(`({ kept: keptCalls > 0, removed: removedCalls })`),
    { kept: true, removed: 0 },
  );
  await run(`
    window.onceCalls = 0;
    window.once = () => { onceCalls++; chrome.tabs.onUpdated.removeListener(once); };
    chrome.tabs.onUpdated.addListener(once);
  `);
  await navigateOther("three");
  check(
    "a listener that removes itself runs once",
    await run(
      `({ calls: onceCalls, has: chrome.tabs.onUpdated.hasListener(once) })`,
    ),
    { calls: 1, has: false },
  );
  await run(`
    window.afterThrow = 0;
    chrome.tabs.onUpdated.addListener(() => { throw new Error("thrown on purpose"); });
    chrome.tabs.onUpdated.addListener(() => afterThrow++);
  `);
  await navigateOther("four");
  check(
    "a listener that throws does not stop the next",
    await run(`afterThrow > 0`),
    true,
  );

  // tabs.remove: TabsRemoveFunction in chrome/browser/extensions/api/tabs/tabs_api.cc.
  check(
    "tabs.remove of an unknown id fails",
    await run(
      `chrome.tabs.remove(999999).then(() => "answered", (error) => error.message)`,
    ),
    "No tab with id: 999999.",
  );
  const otherTabId = otherTab.id;
  check(
    "tabs.remove closes through the app and answers once closed",
    {
      answer: await run(
        `chrome.tabs.remove(${otherTabId}).then(() => "answered", (error) => error.message)`,
      ),
      asked: calls.removeTab,
      closed: otherTab.isDestroyed(),
    },
    { answer: "answered", asked: 1, closed: true },
  );
  await sleep(300);
  check(
    "tabs.onRemoved goes out once, for the tab that closed",
    await run(`tabsRemoved`),
    [otherTabId],
  );

  // windows.remove: WindowsRemoveFunction in the same file. A page's
  // current window is the one it is a tab of, not the last focused
  // (ChromeExtensionFunctionDetails::GetCurrentWindowController).
  const third = new BrowserWindow({
    show: false,
    webPreferences: { session: guestSession },
  });
  await third.loadURL(`chrome-extension://${extension.id}/page.html`);
  extensions.addTab(third.webContents, third);
  const thirdId = third.id;
  check(
    "windows.remove of an unknown id fails",
    await run(
      `chrome.windows.remove(424242).then(() => "answered", (error) => error.message)`,
    ),
    "No window with id: 424242.",
  );
  check(
    "windows.getCurrent answers the window the page is in",
    await third.webContents.executeJavaScript(
      `chrome.windows.getCurrent().then((current) => current.id)`,
    ),
    thirdId,
  );
  await third.webContents
    .executeJavaScript(
      `chrome.windows.remove(chrome.windows.WINDOW_ID_CURRENT)`,
    )
    .catch(() => undefined);
  await sleep(400);
  check(
    "windows.remove of the current window closes the page's own, through the app; windows.onRemoved goes out once",
    {
      asked: calls.removeWindow,
      closed: third.isDestroyed(),
      first: window.isDestroyed(),
      removed: await run(`windowsRemoved.filter((id) => id === ${thirdId})`),
    },
    { asked: 1, closed: true, first: false, removed: [thirdId] },
  );

  // tabs.query: TabsQueryFunction in the same file. Each window has an
  // active tab, kept when another window's changes; currentWindow is the
  // caller's.
  const elsewhere = new BrowserWindow({
    show: false,
    webPreferences: { session: guestSession },
  });
  await elsewhere.loadURL("data:text/html,elsewhere");
  extensions.addTab(elsewhere.webContents, elsewhere);
  extensions.selectTab(window.webContents);
  extensions.selectTab(elsewhere.webContents);
  check(
    "tabs.query's currentWindow means the caller's window",
    await run(
      `chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => tabs.map((tab) => tab.id))`,
    ),
    [window.webContents.id],
  );
  extensions.removeTab(elsewhere.webContents);
  elsewhere.destroy();

  // contextMenus: an item for pages reaches the page's right-click menu
  // through the session's extensions (`guest-interactions.ts`).
  await run(
    `new Promise((resolve) => chrome.contextMenus.create({ contexts: ["page"], id: "fill", title: "Fill" }, resolve))`,
  );
  const pageMenuLabels = () =>
    extensions
      .getContextMenuItems(window.webContents, {
        editFlags: {},
        frameURL: "",
        linkURL: "",
        mediaType: "none",
        pageURL: window.webContents.getURL(),
        srcURL: "",
      } as Electron.ContextMenuParams)
      .map((item) => item.label);
  check(
    "a contextMenus item for pages is in the page's menu",
    pageMenuLabels(),
    ["Fill"],
  );

  // An item for the extension's button: in its button's menu and not the
  // page's (ExtensionContextMenuModel), and choosing it tells the extension.
  await run(`
    window.clickedItems = [];
    chrome.contextMenus.onClicked.addListener((info) => clickedItems.push(info.menuItemId));
    new Promise((resolve) => chrome.contextMenus.create({ contexts: ["action"], id: "lock", title: "Lock" }, resolve))
  `);
  const actionItems = extensions.getActionMenuItems(extension.id);
  check(
    "a contextMenus item for the button is in its menu",
    actionItems.map((item) => item.label),
    ["Lock"],
  );
  actionItems[0]?.click();
  await sleep(200);
  check(
    "choosing a button menu item reaches contextMenus.onClicked",
    await run(`clickedItems`),
    ["lock"],
  );

  // windows.create and windows.update: WindowsCreateFunction reports a
  // popup window as one; WindowsUpdateFunction's focused activates it.
  const made = (await run(
    `chrome.windows.create({ type: "popup", url: "page.html" }).then((made) => ({ id: made.id, type: made.type }))`,
  )) as { id: number; type: string };
  check("windows.create reports a popup window's type", made.type, "popup");
  shownTabs.length = 0;
  await run(
    `chrome.windows.update(${made.id}, { focused: true }).then(() => true)`,
  );
  const madeWindow = BrowserWindow.fromId(made.id);
  check(
    "windows.update with focused shows a window the app never shows",
    shownTabs,
    [madeWindow?.webContents.id],
  );
  if (madeWindow) {
    extensions.removeTab(madeWindow.webContents);
    madeWindow.destroy();
  }
  extensions.selectTab(window.webContents);

  // permissions.request: PermissionsRequestFunction in extensions/browser/api/permissions.
  const asked = `chrome.permissions.request({ permissions: ["bookmarks"] }).then((granted) => "answered " + granted, (error) => error.message)`;
  check(
    "permissions.request is refused without a user gesture",
    { answer: await run(asked), asked: calls.requestPermissions },
    {
      answer: "This function must be called during a user gesture",
      asked: 0,
    },
  );
  check(
    "permissions.request reaches the app with one",
    { answer: await run(asked, true), asked: calls.requestPermissions },
    { answer: "answered false", asked: 1 },
  );

  // Popups: ExtensionPopup in chrome/browser/ui/views/extensions/extension_popup.cc
  // and ExtensionViewHost in chrome/browser/extensions/extension_view_host.cc.
  // `show` is replaced so no window comes up.
  type Popup = {
    browserWindow?: BrowserWindow;
    destroy: () => void;
    hidden: boolean;
    isDestroyed: () => boolean;
    show: () => void;
  };
  const popups: Popup[] = [];
  extensions.on("browser-action-popup-created", (created: Popup) => {
    popups.push(created);
    created.show = () => {
      created.hidden = false;
    };
  });
  /** Opens a fresh popup, closing one a check before left open. */
  const openPopup = async () => {
    const count = popups.length;
    popups.at(-1)?.destroy();
    await run(`chrome.action.openPopup({ windowId: ${window.id} })`);
    for (let i = 0; i < 50; i++) {
      const created = popups[count];
      if (created && !created.hidden) {
        return created;
      }
      await sleep(50);
    }
    return undefined;
  };
  const pressEscape = async (opened?: Popup) => {
    const contents = opened?.browserWindow?.webContents;
    contents?.focus();
    contents?.sendInputEvent({ keyCode: "Escape", type: "keyDown" });
    contents?.sendInputEvent({ keyCode: "Escape", type: "keyUp" });
    await sleep(300);
  };

  extensions.selectTab(window.webContents);
  let opened = await openPopup();
  // Another window focused last, so only the popup's own window answers.
  other.emit("focus");
  check(
    "windows.getCurrent from a popup answers the window of its button",
    await opened?.browserWindow?.webContents.executeJavaScript(
      `chrome.windows.getCurrent().then((current) => current?.id ?? null, (error) => String(error))`,
    ),
    window.id,
  );
  window.emit("focus");
  await opened?.browserWindow?.webContents.executeJavaScript(
    `document.addEventListener("keydown", (event) => { if (event.key === "Escape") event.preventDefault(); }, { once: true }); true`,
  );
  await pressEscape(opened);
  const keptForPage = opened?.isDestroyed() === false;
  await pressEscape(opened);
  check(
    "Escape closes a popup unless its page handles it",
    { closed: opened?.isDestroyed(), keptForPage },
    { closed: true, keptForPage: true },
  );
  opened = await openPopup();
  const fourth = new BrowserWindow({
    show: false,
    webPreferences: { session: guestSession },
  });
  await fourth.loadURL("data:text/html,four");
  extensions.addTab(fourth.webContents, window);
  extensions.selectTab(fourth.webContents);
  await sleep(100);
  check(
    "a popup closes when another tab in its window becomes active",
    opened?.isDestroyed(),
    true,
  );
  extensions.selectTab(window.webContents);
  extensions.removeTab(fourth.webContents);
  fourth.destroy();
  // A window at the screen's bottom right: the popup goes above its button
  // and stays on screen (ExtensionPopup's kMirror and adjust_if_offscreen).
  const area = screen.getPrimaryDisplay().workArea;
  const placed = window.getBounds();
  window.setBounds({
    height: 120,
    width: 400,
    x: area.x + area.width - 300,
    y: area.y + area.height - 120,
  });
  opened = await openPopup();
  await sleep(200);
  const edge = opened?.browserWindow?.getBounds();
  check(
    "a popup near the screen's edge stays on screen",
    edge && {
      bottom: edge.y + edge.height <= area.y + area.height,
      right: edge.x + edge.width <= area.x + area.width,
    },
    { bottom: true, right: true },
  );
  window.setBounds(placed);
  const popupBeforeUnload = await openPopup();

  // Offscreen documents (`offscreen-guard.ts`): Electron ends the main process
  // when one, or a frame in it, opens a dialog or reaches its media check.
  const site = http.createServer((request, response) => {
    if (request.url === "/media.js") {
      response.setHeader("Content-Type", "text/javascript");
      response.end(fs.readFileSync(path.join(fixture, "media.js")));
      return;
    }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><script src="media.js"></script>`);
  });
  await new Promise<void>((resolve) => {
    site.listen(0, "127.0.0.1", resolve);
  });
  const { port } = site.address() as AddressInfo;
  const createOffscreen = `chrome.offscreen.createDocument({
    justification: "check",
    reasons: ["USER_MEDIA"],
    url: "offscreen.html?site=" + encodeURIComponent("http://127.0.0.1:${port.toString()}/"),
  })`;
  await run(`${createOffscreen}.then(() => true)`);
  const offscreen = webContents
    .getAllWebContents()
    .find((contents) => contents.getURL().includes("/offscreen.html"));
  const refusedMedia = {
    defaultSpeaker: "allowed",
    devices: 0,
    dialogs: "[null,false,null]",
    microphone: "NotAllowedError",
    namedSpeaker: "NotAllowedError",
    namedSpeakerContext: "NotAllowedError",
    screen: "NotAllowedError",
    speech: "not-allowed",
  };
  const answersIn = (frame?: Electron.WebFrameMain) =>
    Promise.race([
      frame?.executeJavaScript("mediaAnswers").catch(String),
      sleep(3000).then(() => "no answer in 3 s"),
    ]);
  check(
    "an offscreen document's dialogs are dismissed, and it is told there are no media devices",
    await answersIn(offscreen?.mainFrame),
    refusedMedia,
  );
  check(
    "a frame of another site in an offscreen document is told the same",
    await answersIn(offscreen?.mainFrame.frames[0]),
    refusedMedia,
  );
  await run(`chrome.offscreen.closeDocument()`);
  for (const wait of [0, 5, 10, 20, 40, 80]) {
    await run(
      `${createOffscreen}.catch(() => {}); new Promise((resolve) => setTimeout(resolve, ${wait.toString()})).then(() => chrome.offscreen.closeDocument()).catch(() => {})`,
    );
  }
  site.close();
  check(
    "an offscreen document closing as it loads throws nothing in main",
    uncaught,
    [],
  );

  // Native messaging: a port to a host, a message with non-ASCII text, and
  // the host ending with the port or the extension.
  const before = echoHosts();
  check(
    "a native message with non-ASCII text arrives whole",
    await run(`new Promise((resolve) => {
      const port = chrome.runtime.connectNative("com.instrument.echo");
      port.onMessage.addListener((message) => { resolve(message); port.disconnect(); });
      port.postMessage({ title: "Sign in – ✓ 日本" });
    })`),
    { echo: { title: "Sign in – ✓ 日本" } },
  );
  await sleep(500);
  check("the native host ends when its port disconnects", echoHosts(), before);
  await run(
    `window.port = chrome.runtime.connectNative("com.instrument.echo"); true`,
  );
  await sleep(500);
  const open = echoHosts();
  // Chromium closes an extension's own tabs as it unloads; this page is left
  // open on purpose, standing for one the app has not closed yet.
  guestSession.extensions.removeExtension(extension.id);
  await sleep(500);
  check(
    "an extension unloading ends its native hosts",
    { after: echoHosts(), open },
    { after: before, open: before + 1 },
  );
  await run(
    `try { chrome.tabs.onCreated.addListener(() => {}); } catch {} true`,
  );
  await sleep(300);
  check(
    "a popup closes when its extension unloads",
    popupBeforeUnload?.isDestroyed(),
    true,
  );
  check(
    "a page left after its extension unloads throws nothing in main",
    uncaught,
    [],
  );
  // MenuManager keeps an extension's items in its state store and reads them
  // back when it loads again, so those made once in onInstalled come back.
  await guestSession.extensions.loadExtension(fixture);
  check(
    "contextMenus items come back when the extension loads again",
    pageMenuLabels(),
    ["Fill"],
  );

  fs.rmSync(userData, { force: true, recursive: true });
  console.log(failed === 0 ? "Every check passed" : `${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

void app.whenReady().then(main);
