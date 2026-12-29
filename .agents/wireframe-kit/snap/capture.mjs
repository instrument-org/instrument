// A studio-drive sequence (`studio-drive.mjs run`) that puts a booted Studio into each
// state a wireframe may start from and keeps it as a snapshot: the page whole, as the
// wireframe skill's snapshot.js keeps any page, with the app's full stylesheets so a
// part can write new markup in the app's own classes, and with its picture and its
// outline, the names `studio-drive snapshot` prints. library.mjs turns those into the
// library snap() reads. Taken at 1280x800 and 1x, in presentation mode, with the
// developer strip left out, in each theme a state asks for.
//
// Run directly, it does the whole round for the states it names, or for every state
// when it names none, and leaves the library's other states as they are:
//
//   node .agents/wireframe-kit/snap/capture.mjs <state>...
//
// That puts the wf-pricing walkthrough seed back in its clean room, boots it off screen,
// runs this file in it through studio-drive, has library.mjs fold the new snapshots into
// the library, and stops the room. A new state is one entry in STATES below.
//
// As a sequence, args: { out, folder, chats: { pricing, soc2, board, renewal }, only?: string[] }
import fs from "node:fs";
import path from "node:path";

import { SKILL } from "../kit.mjs";

const here = import.meta.dirname;
const IN_PAGE = fs.readFileSync(path.join(here, "../../skills/studio-walkthrough/scripts/in-page.js"), "utf8");
const SNAPSHOT = fs.readFileSync(path.join(SKILL, "snapshot.js"), "utf8");
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The skill's snapshot of the page, then what Studio needs of it: what capture marked
 * unseen left out (the icon sprites kept, since every icon draws from them), each page
 * of the in-app browser, which runs outside this DOM, drawn as the picture taken of its
 * box, test ids renamed (content blockers hide anything whose `data-testid` starts with
 * "app", which is Studio's whole page), and the stylesheets the snapshot cut to what
 * this page uses swapped for the app's whole sheets, each kept as its own block so the
 * states share them. A part writes new markup in the app's classes, which a cut sheet
 * would not draw.
 *
 * A page of the in-app browser comes with its picture already in the slot that shows it
 * (`pictureGuests`), where it moves and resizes with its card when a part changes the
 * layout, so the box standing in for the page itself, and the pool's wrapper around it on
 * the body, go.
 */
const studioSnapshot = (/** @type {Record<string, string>} */ pictures) => `(async () => {
  const s = await (0, eval)(${JSON.stringify(SNAPSHOT)});
  const pictures = ${JSON.stringify(pictures)};
  const d = new DOMParser().parseFromString(s.html, "text/html");
  [...d.querySelectorAll("[data-snapshot-embed]")].forEach((box, i) => {
    if (d.querySelector('[data-snap-guest-host="' + i + '"] > [data-snap-guest-picture]')) {
      const wrapper = box.parentElement;
      box.remove();
      if (wrapper && wrapper.parentElement === d.body && !wrapper.children.length) wrapper.remove();
      return;
    }
    const picture = pictures[i];
    if (!picture) return box.remove();
    const img = d.createElement("img");
    img.src = picture;
    img.alt = "The page in the in-app browser, as it looked";
    img.className = box.className;
    img.setAttribute("style", box.getAttribute("style") + ";display:block;width:100%;height:100%;object-fit:cover;object-position:top left");
    box.replaceWith(img);
  });
  for (const el of d.querySelectorAll("[data-snap-guest-host]")) el.removeAttribute("data-snap-guest-host");
  for (const el of d.querySelectorAll("[data-snap-guest-static]")) el.removeAttribute("data-snap-guest-static");
  for (const el of d.querySelectorAll("[data-snap-guest-picture]")) el.removeAttribute("data-snap-guest-picture");
  // The icon sprites sit in hidden wrappers, so they come out of them first, still unshown.
  for (const svg of d.querySelectorAll("svg[data-icon-sprite]")) {
    svg.style.display = "none";
    d.body.append(svg);
  }
  for (const el of d.querySelectorAll("[data-snap-drop], [data-walkthrough-hidden], [data-measure-hidden], [aria-hidden='true'].invisible.absolute"))
    if (!el.matches("svg[data-icon-sprite]")) el.remove();
  for (const el of d.querySelectorAll("[data-snap-drop]")) el.removeAttribute("data-snap-drop");
  for (const el of d.querySelectorAll("[data-testid]")) {
    el.setAttribute("data-tid", el.getAttribute("data-testid"));
    el.removeAttribute("data-testid");
  }
  const cache = new Map();
  const data = (url) => {
    if (!cache.has(url))
      cache.set(url, fetch(url).then((r) => r.blob()).then((b) => new Promise((done) => { const f = new FileReader(); f.onload = () => done(f.result); f.readAsDataURL(b); })));
    return cache.get(url);
  };
  const inline = async (css, base) => {
    let out = "", last = 0;
    for (const m of css.matchAll(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g)) {
      out += css.slice(last, m.index);
      last = m.index + m[0].length;
      if (m[2].startsWith("data:") || m[2].startsWith("#")) { out += m[0]; continue; }
      try { out += 'url("' + (await data(new URL(m[2], base).href)) + '")'; } catch { out += m[0]; }
    }
    return out + css.slice(last);
  };
  // A family's faces stay when the page drew with that family, in the subsets that hold
  // Latin text, so every state carries the same fonts.
  const drawn = new Set([...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replace(/["']/g, "")));
  const latin = (range) => !range || /U\\+0{0,4}(?:0|20)-/i.test(range) || /U\\+0{0,4}41\\b/i.test(range);
  // The app's Chromium writes color-mix() in its default space with the space left out,
  // which a browser from before that spelling drops, and with it every /opacity color.
  const spelled = (css) => css.replace(/color-mix\\((?!\\s*in\\s)/g, "color-mix(in oklab, ");
  let fonts = "";
  const blocks = [];
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    let text = "";
    for (const rule of rules) {
      if (rule instanceof CSSFontFaceRule) {
        const family = rule.style.getPropertyValue("font-family").replace(/["']/g, "").trim();
        if (drawn.has(family) && latin(rule.style.getPropertyValue("unicode-range"))) fonts += (await inline(rule.cssText, sheet.href ?? location.href)) + "\\n";
      } else text += rule.cssText + "\\n";
    }
    if (text.trim()) blocks.push(await inline(spelled(text), sheet.href ?? location.href));
  }
  const styles = [...d.head.querySelectorAll("style")];
  const freeze = styles.pop();
  for (const el of styles) el.remove();
  for (const el of d.head.querySelectorAll("link[rel~=stylesheet]")) el.remove();
  for (const css of [fonts, ...blocks]) {
    const el = d.createElement("style");
    el.textContent = css;
    d.head.insertBefore(el, freeze);
  }
  s.notes = s.notes.filter((n) => !n.startsWith("kept ")).concat(["the app's whole stylesheets in " + blocks.length + " blocks, " + Math.round(blocks.join("").length / 1024) + " KB, fonts " + Math.round(fonts.length / 1024) + " KB"]);
  s.html = "<!doctype html>\\n" + d.documentElement.outerHTML;
  s.kb = Math.round(s.html.length / 1024);
  return s;
})()`;

/**
 * The bookmarks of the tg-* states that show any, as the ops that add them: a folder of
 * the competitors' pricing pages on the bar, then two loose bookmarks.
 * @type {({ type: "addFolder", folder: { id: string, order: number, title: string } } | { type: "add", bookmark: { id: string, folder?: string, order: number, title: string, url: string } })[]}
 */
const BOOKMARKS = [
  { folder: { id: "snap-competitors", order: 1, title: "Competitors" }, type: "addFolder" },
  { bookmark: { folder: "snap-competitors", id: "snap-zendesk", order: 1, title: "Zendesk pricing", url: "https://www.zendesk.com/pricing" }, type: "add" },
  { bookmark: { folder: "snap-competitors", id: "snap-intercom", order: 2, title: "Intercom pricing", url: "https://www.intercom.com/pricing" }, type: "add" },
  { bookmark: { folder: "snap-competitors", id: "snap-freshdesk", order: 3, title: "Freshdesk pricing", url: "https://www.freshworks.com/freshdesk/pricing/" }, type: "add" },
  { bookmark: { id: "snap-notion", order: 2, title: "Notion pricing", url: "https://www.notion.com/pricing" }, type: "add" },
  { bookmark: { id: "snap-hn", order: 3, title: "Hacker News", url: "https://news.ycombinator.com" }, type: "add" },
];

/** Two more kept in All Bookmarks rather than on the bar, for the states that show its chip. */
const ALL_BOOKMARKS = [
  { bookmark: { id: "snap-g2", order: 1, root: "other", title: "Help desk software on G2", url: "https://www.g2.com/categories/help-desk" }, type: "add" },
  { bookmark: { id: "snap-soc2", order: 2, root: "other", title: "SOC 2 on Wikipedia", url: "https://en.wikipedia.org/wiki/System_and_Organization_Controls" }, type: "add" },
];

/**
 * Each state, by name: what it shows (INDEX.md's line for it), the themes it is taken in,
 * and how to get there from a window with one tab and nothing open (on the tab-groups
 * branch, one new group). `h` is the run's helpers: `h.app` the studio-drive handle
 * (`click`, `press`, `type`, `eval`, `goto`, and the drive words at `h.app.words`),
 * `h.go(href)`, `h.files(view, select)`, `h.chats` the seed's chats by role, `h.folder`
 * the Instrument folder, `h.after(fn)` to undo what the state left open, and for the
 * tab-groups window `h.chatAlone(id)`, `h.bookmarks()` and `h.bookmarksBar(on)`.
 */
/** Closes the tabs of these chats in the group up, where an earlier state opened them. */
const closeChatTabs = async (/** @type {any} */ h, /** @type {string[]} */ ids) => {
  for (const id of ids) {
    const { title } = await h.app.rpc("workspace.chats.byId", { id });
    try {
      await h.app.words.tab(title).close();
    } catch {}
  }
};

/**
 * Right-clicks a chat's row in the side panel's list of chats. The model titles the
 * seed's chats when the seed is made, so the row is found by the chat's own title, and
 * since a row's text runs on past it (its project, its time), the shown row holding it
 * is marked and clicked.
 */
const panelChatMenu = async (/** @type {any} */ h, /** @type {string} */ id) => {
  const { title } = await h.app.rpc("workspace.chats.byId", { id });
  await h.app.eval(`(() => { document.querySelectorAll('[data-snap-row]').forEach((e) => e.removeAttribute('data-snap-row')); [...document.querySelectorAll('aside[aria-label="Side Panel"] [role=button]')].find((b) => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && b.textContent.includes(${JSON.stringify(title)}))?.setAttribute('data-snap-row', ''); })()`);
  await h.app.click({ selector: "[data-snap-row]" }, "chat row", { button: "right" });
  await wait(400);
};

/** The SOC 2 quotes, the board update and the pricing chat, each alone in a group of its own, with `up`'s group up. */
const threeGroups = async (/** @type {any} */ h, /** @type {string} */ up) => {
  await h.bookmarksBar(false);
  await h.bookmarks();
  await h.chatAlone(h.chats.pricing);
  await closeChatTabs(h, [h.chats.soc2, h.chats.board]);
  for (const id of [h.chats.soc2, h.chats.board]) {
    const { title } = await h.app.rpc("workspace.chats.byId", { id });
    await h.app.words.press("Meta+n");
    await h.app.words.chat(title).open();
  }
  const { title } = await h.app.rpc("workspace.chats.byId", { id: up });
  await h.app.words.group(title).open();
  h.after(() => h.oneGroup());
};

/**
 * threeGroups with a fourth group of Zendesk and Intercom pricing split side by side
 * (⌘N, then New Tab in Split), the SOC 2 quotes chat's group pinned, and the pricing
 * chat's group up again, for ⌘K to list the others under Open tabs.
 */
const cmdkGroups = async (/** @type {any} */ h) => {
  const { omnibar, press } = h.app.words;
  await threeGroups(h, h.chats.pricing);
  await press("Meta+n");
  await omnibar.go("https://www.zendesk.com/pricing");
  await press("Alt+Meta+n");
  await omnibar.go("https://www.intercom.com/pricing");
  await wait(800);
  const soc2 = await h.app.rpc("workspace.chats.byId", { id: h.chats.soc2 });
  await h.app.words.group(soc2.title).menu("Pin Tab Group");
  h.after(() => h.app.words.group(soc2.title).menu("Unpin Tab Group"));
  const { title } = await h.app.rpc("workspace.chats.byId", { id: h.chats.pricing });
  await h.app.words.group(title).open();
  await wait(600);
};

/** cmdkGroups with the sidebar hidden, brought back before the groups are put away. */
const groupsNoSidebar = async (/** @type {any} */ h) => {
  h.after(async () => {
    await h.app.eval(`document.querySelector('button[aria-label="Show the sidebar"]')?.click()`);
    await wait(600);
  });
  await cmdkGroups(h);
  await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
  await wait(600);
};

/** groupsNoSidebar with All Tabs up, put away first. */
const allTabs = async (/** @type {any} */ h) => {
  h.after(async () => {
    if (await h.app.eval(`!!document.querySelector('[role="dialog"]')`)) await h.app.words.press("Shift+Meta+a");
    await wait(400);
  });
  await groupsNoSidebar(h);
  await h.app.words.press("Shift+Meta+a");
  await wait(900);
};

/** Names the group up through its sidebar row's Name Tab Group, as a person does. */
const nameUpGroup = async (/** @type {any} */ h, /** @type {string} */ name) => {
  await h.app.click({ selector: 'nav[aria-label="Tab groups"] [data-group-row][data-up]' }, "group row", { button: "right" });
  await wait(400);
  await h.app.eval(`[...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim() === "Name Tab Group").click()`);
  await wait(400);
  await h.app.type(name);
  await h.app.words.press("Enter");
  await wait(400);
};

/** Settings up and drawn: it loads its code the first time it opens, which takes seconds on a busy machine. */
const openSettings = async (/** @type {any} */ h) => {
  await h.app.openModal("settings");
  const isUp = () => h.app.eval(`!!document.querySelector('nav[aria-label="Settings"]')`);
  for (let tries = 0; tries < 300 && !(await isUp()); tries++) await wait(200);
  if (!(await isUp())) throw new Error("Settings never came up: capture this state again");
  await wait(700);
};

/** The window at 900 by 720 for one state, where the side panel has no room beside a group, then back at 1280 by 800. */
const narrowWindow = async (/** @type {any} */ h) => {
  await h.app.cdp.send("Emulation.setDeviceMetricsOverride", { width: 900, height: 720, deviceScaleFactor: 1, mobile: false });
  await wait(800);
  h.after(async () => {
    await h.app.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(500);
  });
};

/**
 * The last commit that dropped something from the window every state shows. library.mjs
 * marks a state captured before it as showing the app from before, so no one draws today's
 * screen from it. Move it forward in the commit that drops a surface from the sidebar,
 * the side panel or the window's frame, with `what` saying what went.
 */
export const APP_SINCE = { commit: "3d17b43c4f", what: "the Feedback button moved from the end of a chat's head to the sidebar's foot, and Browser took its place in the head" };

export const STATES = {
  help: {
    about: "Help scrolled to its foot: the What's new section's release cards and See all.",
    themes: ["light"],
    run: async (h) => {
      await h.go("/help", 2500);
      await h.app.eval(`document.querySelector('[data-keyboard-home]')?.scrollTo(0, 1e6)`);
      await wait(600);
    },
  },
  "whats-new-version": {
    about: "What's new opened from Help's second release card, at that version, unfolded and scrolled to.",
    themes: ["light"],
    run: async (h) => {
      await h.go("/help", 2500);
      // A real click on the card: the release cards are the buttons that open on a version.
      await h.app.eval(`(() => { document.querySelectorAll('[data-snap-card]').forEach((e) => e.removeAttribute('data-snap-card')); [...document.querySelectorAll('section button')].filter((b) => b.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && /\\b(?:beta|version)\\b/i.test(b.textContent) && /\\d+\\.\\d+/.test(b.textContent))[1]?.setAttribute('data-snap-card', ''); })()`);
      await h.app.click({ selector: "[data-snap-card]" });
      await wait(2500);
    },
  },
  chat: {
    about: "The pricing chat open: the chat's head, an answer with a table, the reply box.",
    themes: ["light", "dark"],
    run: async (h) => h.go(`/chats/${h.chats.pricing}`, 1400),
  },
  "chat-plus-menu": {
    about: "The chat with the reply box's + menu open (Browser, This Mac, Attach files, Add a folder, Apps, Skills).",
    themes: ["light"],
    run: async (h) => {
      await h.go(`/chats/${h.chats.pricing}`, 1200);
      await h.app.click({ selector: 'button[aria-label="Add to this prompt"]' });
    },
  },
  "chat-view-options": {
    about: "tg-panel-all-chats with the chat list's View options open: Three lines, Two lines and One line, each with its line on what a row shows, One line checked.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.sidePanel();
      await h.app.click({ selector: 'aside[aria-label="Side Panel"] h3 button[aria-label="See all chats"]' });
      await wait(700);
      h.after(() => h.oneGroup());
      await h.app.click({ selector: 'aside[aria-label="Side Panel"] button[aria-label="View options"]' });
      await wait(400);
    },
  },
  "chat-row-menu": {
    about: "tg-panel-all-chats with the SOC 2 chat's row right-clicked: Open, Open in New Tab, Open in New Window, Open in Split, Open in New Tab Group, Mark as Read, Add to Bookmarks, Rename, Project, Export as Markdown…, Copy, Send Feedback…, Archive, Delete Chat.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.sidePanel();
      await h.app.click({ selector: 'aside[aria-label="Side Panel"] h3 button[aria-label="See all chats"]' });
      await wait(700);
      h.after(() => h.oneGroup());
      await panelChatMenu(h, h.chats.soc2);
    },
  },
  apps: {
    about: "The Apps page.",
    themes: ["light", "dark"],
    run: async (h) => h.go("/apps", 1400),
  },
  feedback: {
    about: "Send feedback open over the pricing chat, from the chat's menu: topic chips, the note, Add images, what's sent with it.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.chatAlone(h.chats.pricing);
      await h.app.click({ selector: 'button[aria-label="Chat menu"]' }, "chat menu");
      await wait(300);
      await h.app.eval(`[...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim().startsWith("Send Feedback")).click()`);
      await wait(500);
    },
  },
  "files-table": {
    about: "Files on the Instrument folder in Table view, pricing-comparison.html selected.",
    themes: ["light", "dark"],
    run: async (h) => h.files("Table view", "pricing-comparison.html"),
  },
  "files-list": {
    about: "Files in List view, the same selection.",
    themes: ["light"],
    run: async (h) => h.files("List view", "pricing-comparison.html"),
  },
  "files-list-preview": {
    about: "files-list with the side panel closed, so the folder is 640px or wider and List view shows pricing-comparison.html in its preview pane beside the rows.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.files("List view", "pricing-comparison.html");
      await h.app.words.button("Close Side Panel").click();
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('[aria-label="Show Side Panel"]')`)) await h.app.words.button("Show Side Panel").click();
      });
      await wait(1200);
    },
  },
  "files-grid": {
    about: "Files in Grid view, the same selection.",
    themes: ["light", "dark"],
    run: async (h) => h.files("Grid view", "pricing-comparison.html"),
  },
  "files-context-menu": {
    about: "Files in Table view with a file's context menu open.",
    themes: ["light"],
    run: async (h) => {
      await h.files("Table view", "pricing-comparison.html");
      await h.app.words.files.item("pricing-comparison.html").nth(-1).rightClick();
      await wait(400);
    },
  },
  "files-info": {
    about: "Files with the Info card open on pricing-comparison.html (from the context menu's Info ⌘I).",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.files("Table view", "pricing-comparison.html");
      await h.app.words.files.item("pricing-comparison.html").nth(-1).rightClick();
      await wait(400);
      await h.app.click({ text: "Info ⌘I" });
      await wait(700);
    },
  },
  "file-in-tab": {
    about: "pricing-comparison.html alone in its tab, from its own address: the toolbar row, then the file.",
    themes: ["light"],
    run: async (h) => h.go(`/files?file=${encodeURIComponent(`${h.folder}/pricing-comparison.html`)}&path=&root=${encodeURIComponent(h.folder)}`, 1800),
  },
  "image-fit": {
    about: "An image (harbor-desk-pricing.png) open in Files at Fit, its toolbar above.",
    themes: ["light", "dark"],
    run: async (h) => h.go(`/files?file=${encodeURIComponent(`${h.folder}/Screenshots/harbor-desk-pricing.png`)}&path=Screenshots&root=${encodeURIComponent(h.folder)}`, 1800),
  },
  "image-zoom-menu": {
    about: "The image open with the Zoom menu down.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.go(`/files?file=${encodeURIComponent(`${h.folder}/Screenshots/harbor-desk-pricing.png`)}&path=Screenshots&root=${encodeURIComponent(h.folder)}`, 1800);
      await h.app.click({ selector: 'button[aria-label^="Zoom:"]' });
      await wait(400);
    },
  },
  "quick-look": {
    about: "Quick Look over Files on an image, Space pressed.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.app.goto(`/files?path=Screenshots&root=${encodeURIComponent(h.folder)}&view=table`);
      await wait(1000);
      await h.app.words.files.item("harbor-desk-pricing.png").nth(-1).click();
      await h.app.press(" ");
      await wait(900);
    },
  },
  "browser-find": {
    about: "The browser with Find in Page open on \"domain\", 1 of 2. The page is a picture.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.go("/browser");
      await h.app.eval(`document.querySelector('[role=combobox]').focus()`);
      await h.app.type("https://example.com");
      await h.app.press("Enter");
      await wait(2500);
      // ⌘F belongs to the menu bar, which CDP cannot reach; the More menu has the same item.
      await h.app.click({ selector: 'button[aria-label="More actions"]' });
      await wait(300);
      await h.app.click({ text: "Find in Page ⌘F" });
      await wait(400);
      await h.app.type("domain");
      await wait(800);
    },
  },
  "app-page-linear": {
    about: "Linear's own page in the Apps directory, not set up: its name and site, Connect Linear with Sign in, and a box to ask about it with suggestions under it. A new group from ⌘N, the side panel beside it.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.go("/apps/linear", 1500);
      await h.app.words.see("Connect Linear", { timeout: 15_000 });
      h.after(() => h.oneGroup());
    },
  },
  "app-page-connected": {
    about: "Costco's own page once it is set up and signed in (a website app): its name over www.costco.com · Connected, Open Costco and ⋯, its line, the box to ask it with suggestions under it. The side panel's Apps shows its icon.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.chatAlone(h.chats.pricing);
      await h.app.rpc("apps.setUp", { add: true, slug: "costco" });
      await h.app.rpc("apps.markWebSignedIn", { slug: "costco" });
      h.after(() => h.app.rpc("apps.remove", { slug: "costco" }));
      await h.app.words.press("Meta+n");
      await h.go("/apps/costco", 1500);
      h.after(() => h.oneGroup());
    },
  },
  settings: {
    about: "Settings open on General.",
    themes: ["light"],
    run: async (h) => {
      await h.go(`/chats/${h.chats.pricing}`, 900);
      await openSettings(h);
    },
  },
  "settings-permissions-location": {
    about: "Settings open on Permissions, scrolled to its foot: the Location section, with Approximate location set to Ask first.",
    themes: ["light"],
    run: async (h) => {
      await h.go(`/chats/${h.chats.pricing}`, 900);
      await openSettings(h);
      await h.app.eval(`[...document.querySelectorAll('button, a')].find((e) => e.textContent.trim() === "Permissions").click()`);
      await wait(900);
      await h.app.eval(`document.querySelector('[data-setting="location"]').scrollIntoView({ block: "center" })`);
      await wait(300);
    },
  },
  "tg-new-tab": {
    about: "Tab groups: a new group just made with ⌘N, up above the pricing chat's group in the sidebar. The new tab as it ships: back, forward and reload off, + at the toolbar's end, the Instrument mark, \"How can I help?\" and the composer (+, Project, Auto), nothing typed, and the side panel at the window's right: Apps with Add an app, Chats, and Files (Browse files, the files opened lately, Downloads, Documents), with no Bookmarks section while there are none.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.sidePanel();
    },
  },
  "tg-page-beside-chat": {
    about: "Tab groups: the pricing chat's group with the chat's card on the left and a card of pages on the right, Zendesk pricing behind and Intercom pricing up, loaded, the keyboard on the page side. Bookmarks kept (the star filled on Intercom), the bookmarks bar off. The pages are a picture.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
    },
  },
  "tg-two-pages": {
    about: "Tab groups: a group of two pages split side by side, no chat card (its chat not started): Zendesk pricing on the left, Intercom pricing on the right with the keyboard, each side its own toolbar with no tab strip. The bookmarks bar off. The pages are a picture.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await omnibar.go("https://www.zendesk.com/pricing");
      await h.app.words.press("Alt+Meta+n");
      await omnibar.go("https://www.intercom.com/pricing");
    },
  },
  "tg-page-more-menu": {
    about: "tg-page-beside-chat with the page toolbar's ⋮ (More actions) open and its Bookmarks submenu out: Bookmark this tab…, Bookmark all tabs…, Show bookmarks bar, Bookmark manager, then the Competitors folder, Notion pricing and Hacker News.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { button, item, omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await button("More actions").click();
      await item("Bookmarks").hover();
      await wait(400);
    },
  },
  "tg-page-bar": {
    about: "tg-page-beside-chat with the bookmarks bar turned on: under the page's toolbar, Apps, Chats and Files, the Competitors folder, Notion pricing and Hacker News, and the All Bookmarks chip at the bar's right end (G2 and Wikipedia kept there). The pages are a picture.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(true);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
    },
  },
  "tg-page-bar-all-menu": {
    about: "tg-page-bar with the All Bookmarks chip's menu open: what it lists and offers today.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { button, omnibar, press } = h.app.words;
      await h.bookmarksBar(true);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await button("All Bookmarks").click();
      await wait(400);
    },
  },
  "tg-chat-alone": {
    about: "Tab groups: the pricing chat's group with the chat alone and no pages, bookmarks kept and the bookmarks bar off (a chat never shows it).",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
    },
  },
  "tg-chat-unfiled": {
    about: "Tab groups: the board update chat, filed in no project, alone in its group: the Chats crumb before its title. Bookmarks kept, the bookmarks bar off.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.board);
    },
  },
  "tg-toast-archived": {
    about: "tg-chat-unfiled after Archive from the chat head's menu: the Archived toast with Undo at the window's top right under the tab row, held by the pointer over it.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.board);
      h.after(() => h.app.rpc("workspace.chats.unarchive", { id: h.chats.board }));
      await h.app.click({ selector: 'button[aria-label="Chat menu"]' }, "chat menu");
      await wait(400);
      await h.app.eval(`[...document.querySelectorAll('[role="menuitem"]')].find((e) => e.textContent.trim().startsWith("Archive")).click()`);
      await wait(700);
      await h.app.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1100, y: 90 });
      await wait(400);
    },
  },
  "tg-chat-tabs": {
    about: "Tab groups: the pricing chat's group with two more chats opened from the side panel's rows (Open in New Tab), each a tab beside it (the SOC 2 quotes and the board update), the pricing chat's tab up and the panel closed again. Bookmarks kept, the bookmarks bar off.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.sidePanel();
      for (const id of [h.chats.soc2, h.chats.board]) {
        await panelChatMenu(h, id);
        await h.app.words.menu("Open in New Tab");
        await wait(400);
      }
      h.after(() => closeChatTabs(h, [h.chats.soc2, h.chats.board]));
      const { title } = await h.app.rpc("workspace.chats.byId", { id: h.chats.pricing });
      await h.app.words.tab(title).click();
      await h.app.words.button("Close Side Panel").click();
      await wait(400);
    },
  },
  "tg-three-groups": {
    about: "Tab groups: three chats each alone in a group of its own, made with ⌘N (the SOC 2 quotes, the board update, then the pricing chat's group brought back up). Bookmarks kept, the bookmarks bar off.",
    themes: ["light", "dark"],
    run: async (h) => threeGroups(h, h.chats.pricing),
  },
  "tg-three-groups-soc2": {
    about: "tg-three-groups with the SOC 2 quotes chat's group up.",
    themes: ["light", "dark"],
    run: async (h) => threeGroups(h, h.chats.soc2),
  },
  "tg-cmdk": {
    about: "Tab groups: the pricing chat alone in its group with ⌘K open and nothing typed.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+k");
      await wait(500);
    },
  },
  "cmdk-groups": {
    about: "⌘K over the pricing chat with four tab groups open and nothing typed: Open tabs lists the others as their sidebar rows (the SOC 2 quotes pinned, the board update, Zendesk and Intercom pricing split side by side) and All Tabs, then Recent chats, This chat and the commands.",
    themes: ["light", "dark"],
    run: async (h) => {
      await cmdkGroups(h);
      await h.app.words.press("Meta+k");
      await wait(600);
    },
  },
  "all-tabs-no-sidebar": {
    about: "All Tabs over the open tab groups with the sidebar hidden: the groups as their sidebar rows, the picked one's sides pictured beside them, the keys under them.",
    themes: ["light", "dark"],
    run: async (h) => allTabs(h),
  },
  "all-tabs-no-match": {
    about: "all-tabs-no-sidebar with \"notion\" typed, which no open tab has: nothing found.",
    themes: ["light"],
    run: async (h) => {
      await allTabs(h);
      await h.app.type("notion");
      await wait(700);
    },
  },
  "cmdk-search": {
    about: "⌘K over the Q3 board update chat with \"pricing\" typed, the pricing chat in no group, pricing-comparison.html among the files opened lately, and Zendesk and Intercom pricing split in a group of their own: rows found under Top result (Intercom pricing, with Switch to tab), Projects, Files, Open tabs, Chats and Web, the web search row just past the list's foot.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.board);
      h.after(() => h.oneGroup());
      // As Files tells history of a file the person stayed on.
      await h.app.rpc("history.noteFileOpened", { path: path.join(h.folder, "pricing-comparison.html") });
      await press("Meta+n");
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Alt+Meta+n");
      await omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      const { title } = await h.app.rpc("workspace.chats.byId", { id: h.chats.board });
      await h.app.words.group(title).open();
      await wait(600);
      await press("Meta+k");
      await wait(400);
      await h.app.type("pricing");
      await wait(1200);
    },
  },
  "cmdk-switch-to-tab": {
    about: "cmdk-groups with \"intercom\" typed: Intercom pricing, open in the split pages' group, is the top result with that group's name and its Switch to tab button, then the pricing chat's group under Open tabs and the web search row.",
    themes: ["light"],
    run: async (h) => {
      await cmdkGroups(h);
      await h.app.words.press("Meta+k");
      await wait(400);
      await h.app.type("intercom");
      await wait(1200);
    },
  },
  "tg-files-beside-chat": {
    about: "Tab groups: the pricing chat with Files open beside it, at the Instrument folder (the side panel's Browse files, then Instrument in Files' sidebar).",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.filesFromSidePanel();
      await wait(800);
    },
  },
  "tg-files-beside-chat-opened": {
    about: "tg-files-beside-chat after pricing-comparison.html is double-clicked: the file opens as its own tab on the right side, after Files, and the chat stays on the left.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.filesFromSidePanel();
      await wait(800);
      await h.app.words.files.item("pricing-comparison.html").nth(-1).dblclick();
      await wait(1800);
      h.after(() => h.oneGroup());
    },
  },
  "tg-files-tab-in-chat": {
    about: "Tab groups: the pricing chat alone in its group, then ⌘T and the Instrument folder from the new tab's side panel, so Files is a second tab beside the chat's in one strip.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+t");
      await h.filesFromSidePanel();
      await wait(800);
    },
  },
  "tg-chat-new-split": {
    about: "Tab groups: the pricing chat alone in its group, then New Tab in Split, so a narrow new tab sits beside the chat with the keyboard in it.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Alt+Meta+n");
      await wait(800);
    },
  },
  "tg-files-in-place": {
    about: "Tab groups: a new group from ⌘N whose new tab's side panel opened Files in that same tab (Browse files, then Instrument in Files' sidebar), so the group has one tab, at the Instrument folder.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await h.filesFromSidePanel();
      await wait(800);
      h.after(() => h.oneGroup());
    },
  },
  "tg-page-alone": {
    about: "Tab groups: a new group from ⌘N that went to Intercom's pricing page, a page alone with no chat beside it.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      h.after(() => h.oneGroup());
    },
  },
  "tg-three-tabs": {
    about: "Tab groups: a new group with three tabs, Files, example.com and a new tab, the new tab up.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await h.filesFromSidePanel();
      await press("Meta+t");
      await omnibar.go("https://example.com");
      await press("Meta+t");
      await wait(800);
      h.after(() => h.oneGroup());
    },
  },
  "tg-three-tabs-files": {
    about: "Tab groups: a new group with three tabs, example.com, a new tab and Files, Files up.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await omnibar.go("https://example.com");
      await press("Meta+t");
      await press("Meta+t");
      await h.filesFromSidePanel();
      await wait(800);
      h.after(() => h.oneGroup());
    },
  },
  "tg-image-alone": {
    about: "Tab groups: a new group from ⌘N whose new tab's side panel went to the Instrument folder, then Screenshots, and harbor-desk-pricing.png double-clicked: Files on the left with the image selected, the image at Fit in its own tab on a new right side.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { files, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await h.filesFromSidePanel();
      await files.item("Screenshots").nth(-1).dblclick();
      await wait(1000);
      await files.item("harbor-desk-pricing.png").nth(-1).dblclick();
      await wait(10_000);
      h.after(() => h.oneGroup());
    },
  },
  "tg-image-zoomed": {
    about: "tg-image-alone, then a click on the picture and ⌘= twice, so the right side's image is zoomed in with the keyboard on it.",
    themes: ["light"],
    run: async (h) => {
      const { files, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await h.filesFromSidePanel();
      await files.item("Screenshots").nth(-1).dblclick();
      await wait(1000);
      await files.item("harbor-desk-pricing.png").nth(-1).dblclick();
      await wait(10_000);
      await h.app.click({ selector: "[data-picture-keys][tabindex]" });
      await press("Meta+=");
      await press("Meta+=");
      await wait(800);
      h.after(() => h.oneGroup());
    },
  },
  "tg-file-alone": {
    about: "Tab groups: a new group from ⌘N whose new tab's side panel went to the Instrument folder (Browse files, then Instrument in Files' sidebar), and q3-board-update.md double-clicked there: Files on the left with the file selected and its preview, the file in its own tab on a new right side.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { files, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await h.filesFromSidePanel();
      await files.item("q3-board-update.md").nth(-1).dblclick();
      // The side panel is still moving two seconds after the file opens, and settled by ten.
      await wait(10_000);
      h.after(() => h.oneGroup());
    },
  },
  "tg-files-wide": {
    about: "Tab groups: Files alone in a group on the Instrument folder in Table view, with folders a few levels deep (Research, Archive), search folded to the toolbar's magnifying glass.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
    },
  },
  "tg-files-this-mac": {
    about: "Tab groups: Files alone in a group at This Mac, where the side panel's Browse files lands: Folders, Drives with free space, Cloud storage.",
    themes: ["light"],
    run: async (h) => {
      await h.app.goto(`/files?path=&root=${encodeURIComponent("computer:")}`);
      await wait(1400);
    },
  },
  "tg-files-wide-search": {
    about: "tg-files-wide with search opened from the magnifying glass and \"pricing\" typed: matches from every folder under Instrument.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.click({ selector: 'input[aria-label="Search files"], button[aria-label="Search"]' });
      await wait(300);
      await h.app.type("pricing");
      await wait(1500);
    },
  },
  "tg-files-wide-search-open": {
    about: "tg-files-wide with search opened from the magnifying glass and nothing typed yet.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.click({ selector: 'input[aria-label="Search files"], button[aria-label="Search"]' });
      await wait(500);
    },
  },
  "tg-files-search-opened-folder": {
    about: "tg-files-wide-search with the Help desk pricing folder opened from the results (double-click): Files in that folder, Back lit.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.click({ selector: 'input[aria-label="Search files"], button[aria-label="Search"]' });
      await wait(300);
      await h.app.type("pricing");
      await wait(1500);
      await h.app.click({ text: "Help desk pricing" }, "result row", { count: 2 });
      await wait(1000);
    },
  },
  "tg-files-search-back": {
    about: "tg-files-search-opened-folder after Back: what the tab returns to.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.click({ selector: 'input[aria-label="Search files"], button[aria-label="Search"]' });
      await wait(300);
      await h.app.type("pricing");
      await wait(1500);
      await h.app.click({ text: "Help desk pricing" }, "result row", { count: 2 });
      await wait(1000);
      await h.app.click({ selector: 'button[aria-label="Back"]' });
      await wait(1500);
    },
  },
  "tg-files-opened": {
    about: "Tab groups: pricing-comparison.html opened (double-click) from the Instrument folder in a Files tab on its own, so the file opens in its own tab on a new right side and Files stays on the left.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.words.files.item("pricing-comparison.html").nth(-1).dblclick();
      await wait(1800);
    },
  },
  "tg-files-more-menu": {
    about: "tg-files-wide with the folder's More menu open: the folder's items, then Hide Sidebar at its foot.",
    themes: ["light"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.click({ selector: 'button[aria-label="More"]' });
      await wait(500);
    },
  },
  "tg-files-no-sidebar": {
    about: "tg-files-wide after Hide Sidebar from the More menu: the folder runs the side's full width, no places.",
    themes: ["light"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.click({ selector: 'button[aria-label="More"]' });
      await wait(400);
      await h.app.words.menu("Hide Sidebar");
      await wait(600);
      h.after(async () => {
        await h.app.click({ selector: 'button[aria-label="More"]' });
        await wait(400);
        await h.app.words.menu("Show Sidebar");
      });
    },
  },
  "tg-files-narrow": {
    about: "Tab groups: Files on the left of a split with a new tab on the right, so its toolbar folds to More and Search.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.words.press("Alt+Meta+n");
      await wait(800);
    },
  },
  "tg-files-narrow-search": {
    about: "tg-files-narrow with its search opened from the magnifying glass and \"pricing\" typed.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.words.press("Alt+Meta+n");
      await wait(800);
      await h.app.click({ selector: 'input[aria-label="Search files"], button[aria-label="Search"]' });
      await wait(300);
      await h.app.type("pricing");
      await wait(1500);
    },
  },
  "tg-files-narrow-searched": {
    about: "tg-files-narrow-search after the keyboard moved to the new tab: the search folded back into a button naming \"pricing\", results still filtered.",
    themes: ["light", "dark"],
    run: async (h) => {
      h.deepFolders();
      await h.files("Table view");
      await h.app.words.press("Alt+Meta+n");
      await wait(800);
      await h.app.click({ selector: 'input[aria-label="Search files"], button[aria-label="Search"]' });
      await wait(300);
      await h.app.type("pricing");
      await wait(1500);
      await h.app.click({ text: "How can I help?" });
      await wait(500);
    },
  },
  "tg-new-tab-bar": {
    about: "tg-new-tab with bookmarks: the side panel ends in Bookmarks, its one row the Bookmarks bar folder with its count, 3.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.sidePanel();
    },
  },
  "tg-page-alone-panel": {
    about: "tg-page-alone with the side panel shown beside the page: Apps, Chats, Files and Bookmarks (the bar's folder, then G2 and Wikipedia from All Bookmarks). The bookmarks bar off.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.sidePanel();
      h.after(() => h.oneGroup());
    },
  },
  "tg-page-star-card": {
    about: "tg-page-alone with the address field's star pressed: the bookmark's card under it (its name, the folder it is filed in, Remove and Done).",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.app.click({ selector: "[data-bookmark-star]" });
      await wait(500);
      h.after(() => h.oneGroup());
    },
  },
  "tg-web-start": {
    about: "Tab groups: a new group on the web's start (Browser with no page): the address row, the bookmarks bar under it, and Recent pages.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(true);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.go("/browser", 1200);
      h.after(() => h.oneGroup());
    },
  },
  "tg-pinned-group": {
    about: "tg-three-groups with the SOC 2 quotes chat's group pinned, above the line in the sidebar.",
    themes: ["light", "dark"],
    run: async (h) => {
      await threeGroups(h, h.chats.pricing);
      const { title } = await h.app.rpc("workspace.chats.byId", { id: h.chats.soc2 });
      await h.app.words.group(title).menu("Pin Tab Group");
      await wait(500);
      // Before the groups close, which a pinned one would outlast.
      h.after(() => h.app.words.group(title).menu("Unpin Tab Group"));
    },
  },
  "tg-chat-alone-panel": {
    about: "tg-chat-alone with the side panel shown beside the chat.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.sidePanel();
    },
  },
  "tg-panel-all-bookmarks": {
    about: "tg-new-tab-bar with the panel's See all pressed on Bookmarks: every bookmark in the panel, Back and the list's name in its head.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.sidePanel();
      await h.app.click({ selector: 'aside[aria-label="Side Panel"] h3 button[aria-label="See all bookmarks"]' });
      await wait(700);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('aside[aria-label="Side Panel"] button[aria-label="Back"]')`)) await h.app.click({ selector: 'aside[aria-label="Side Panel"] button[aria-label="Back"]' });
      });
    },
  },
  "tg-split-panel": {
    about: "tg-page-beside-chat with the side panel shown by its shortcut (⇧⌘B) in a window with the sidebar open: no room beside the chat and the pages, so the panel floats over the pages' far edge.",
    themes: ["light"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await press("Shift+Meta+b");
      await wait(700);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
      });
    },
  },
  "tg-split-panel-no-sidebar": {
    about: "tg-split-panel with the sidebar hidden, so the chat, the pages and the side panel have the whole window.",
    themes: ["light"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      if (!(await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`))) await press("Shift+Meta+b");
      await wait(700);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
      });
    },
  },
  "tg-page-alone-no-sidebar": {
    about: "tg-page-alone with the sidebar hidden: the page's toolbar starts at the window's left edge.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
        await h.oneGroup();
      });
    },
  },
  "tg-pages-strip-no-sidebar": {
    about: "Tab groups: a new group from ⌘N of three pages (Zendesk and Intercom pricing, G2's help desk category) in one side's tab strip, G2 up, with the sidebar hidden and no side panel.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.g2.com/categories/help-desk");
      await wait(800);
      if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
        await h.oneGroup();
      });
    },
  },
  "tg-pages-strip-no-sidebar-narrow": {
    about: "tg-pages-strip-no-sidebar in a window 900 by 720 with a fourth page (Wikipedia on help desks), so the strip is crowded.",
    themes: ["light"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await narrowWindow(h);
      await press("Meta+n");
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.g2.com/categories/help-desk");
      await press("Meta+t");
      await omnibar.go("https://en.wikipedia.org/wiki/Help_desk");
      await wait(800);
      if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
        await h.oneGroup();
      });
    },
  },
  "tg-named-strip-no-sidebar": {
    about: "tg-pages-strip-no-sidebar with the group named Competitor pricing from its row's Name Tab Group: the name's chip leads the strip.",
    themes: ["light", "dark"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.g2.com/categories/help-desk");
      await wait(800);
      if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
      await nameUpGroup(h, "Competitor pricing");
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
        await h.oneGroup();
      });
    },
  },
  "tg-named-strip-renaming": {
    about: "tg-named-strip-no-sidebar with the chip pressed: the name field in its place, the name selected.",
    themes: ["light"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.g2.com/categories/help-desk");
      await wait(800);
      if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
      await nameUpGroup(h, "Competitor pricing");
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      await h.app.click({ selector: 'button[aria-label^="Rename tab group"]' });
      await wait(400);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
        await h.oneGroup();
      });
    },
  },
  "tg-chat-pages-no-sidebar": {
    about: "tg-page-beside-chat with the sidebar hidden: the chat's head holds the toggle, the pages' strip on the right.",
    themes: ["light"],
    run: async (h) => {
      const { omnibar, press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await omnibar.go("https://www.zendesk.com/pricing");
      await press("Meta+t");
      await omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      if (await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await h.app.words.button("Close Side Panel").click();
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
      });
    },
  },
  "tg-chat-alone-no-sidebar": {
    about: "tg-chat-alone with the sidebar hidden: the chat's head starts at the window's left edge.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
      await wait(600);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('button[aria-label="Show the sidebar"]')`)) await h.app.click({ selector: 'button[aria-label="Show the sidebar"]' });
      });
    },
  },
  "tg-bookmarks-page": {
    about: "Tab groups: a new group on the Bookmarks page (Bookmark manager): its search, the bar's bookmarks and All Bookmarks as an outline.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.go("/bookmarks", 1200);
      h.after(() => h.oneGroup());
    },
  },
  "tg-files-folder-menu": {
    about: "tg-files-in-place with the Screenshots folder's context menu open: Add to Bookmarks and Add to Favorites both in it.",
    themes: ["light"],
    run: async (h) => {
      const { press } = h.app.words;
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await press("Meta+n");
      await h.filesFromSidePanel();
      await wait(800);
      await h.app.click({ text: "Screenshots" }, "row", { button: "right" });
      await wait(500);
      h.after(() => h.oneGroup());
    },
  },
  "tg-omni-typed": {
    about: "tg-page-alone with \"pricing\" typed into the address field: its list of matches, the bookmarks among them.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      // The field's own input, which the address drawn over it covers until it has the keyboard.
      await h.app.eval(`document.querySelector('[role=combobox]').focus()`);
      await wait(300);
      await h.app.type("pricing");
      await wait(900);
      h.after(() => h.oneGroup());
    },
  },
  "tg-group-row-menu": {
    about: "tg-three-groups with the SOC 2 quotes chat's row right-clicked in the sidebar: the tab group's menu, Pin in it.",
    themes: ["light"],
    run: async (h) => {
      await threeGroups(h, h.chats.pricing);
      const { title } = await h.app.rpc("workspace.chats.byId", { id: h.chats.soc2 });
      await h.app.click({ selector: `nav[aria-label="Tab groups"] [data-group-row][aria-label=${JSON.stringify(`${title} tab group`)}]` }, "group row", { button: "right" });
      await wait(500);
    },
  },
  "tg-project-sidebar": {
    about: "tg-three-groups with the Pricing project pinned to the sidebar from ⌘K (Pin “Pricing” to Sidebar): its well under Projects, folded, with the pin at its end, the groups below it.",
    themes: ["light"],
    run: async (h) => {
      const { commandMenu } = h.app.words;
      await threeGroups(h, h.chats.pricing);
      // A project made here comes pinned, so it is unpinned first and pinned again,
      // and left pinned.
      await commandMenu.open();
      await commandMenu.search("Pin “Pricing”");
      const pinned = await h.app.eval(`[...document.querySelectorAll('[role=option]')].some((o) => o.textContent.includes("Unpin “Pricing” from Sidebar"))`);
      if (pinned) {
        await commandMenu.pick("Unpin “Pricing” from Sidebar");
        await wait(500);
        await commandMenu.open();
        await commandMenu.search("Pin “Pricing”");
      }
      await commandMenu.pick("Pin “Pricing” to Sidebar");
      await wait(700);
      if (pinned) return;
      h.after(async () => {
        const { title } = await h.app.rpc("workspace.chats.byId", { id: h.chats.pricing });
        await h.app.words.chat(title).open();
        await commandMenu.open();
        await commandMenu.search("Unpin “Pricing”");
        await commandMenu.pick("Unpin “Pricing” from Sidebar");
      });
    },
  },
  "projects-page": {
    about: "The Projects page from the sidebar's Projects row: search, New Project, and a row per project (Pricing with three chats, Security reviews, Website refresh, Hiring, Office move), Pricing pinned.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.projectsRoom();
      h.after(() => h.oneGroup());
    },
  },
  "project-page": {
    about: "The Pricing project's page: its mark, name and folder, its instructions quoted, the composer, and its three chats beside the newest files in its folder and its two other folders.",
    themes: ["light", "dark"],
    run: async (h) => {
      await h.projectsRoom();
      await h.projectPage("Pricing");
      h.after(() => h.oneGroup());
    },
  },
  "project-page-new": {
    about: "The page of a project just made, Hiring: Create Instructions, the composer, No chats yet and No files yet.",
    themes: ["light"],
    run: async (h) => {
      await h.projectsRoom();
      await h.projectPage("Hiring");
      h.after(() => h.oneGroup());
    },
  },
  "tg-panel-all-chats": {
    about: "tg-new-tab-bar with the panel's See all pressed on Chats: every chat in the panel, Back and Chats in its head, its search with View options beside it, and Drafts and Archived.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.sidePanel();
      await h.app.click({ selector: 'aside[aria-label="Side Panel"] h3 button[aria-label="See all chats"]' });
      await wait(700);
      h.after(async () => {
        if (await h.app.eval(`!!document.querySelector('aside[aria-label="Side Panel"] button[aria-label="Back"]')`)) await h.app.click({ selector: 'aside[aria-label="Side Panel"] button[aria-label="Back"]' });
        await h.oneGroup();
      });
    },
  },
  "tg-narrow-new-tab": {
    about: "tg-new-tab-bar in a window 900 by 720: a new tab where the side panel has no room beside the group.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await narrowWindow(h);
      await h.app.words.press("Meta+n");
      await wait(800);
    },
  },
  "tg-narrow-page-float": {
    about: "tg-page-alone in a window 900 by 720 with the side panel shown by its shortcut: no room beside the page, so it floats over the page's far edge.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await narrowWindow(h);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      if (!(await h.app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`))) await h.app.words.press("Shift+Meta+b");
      await wait(700);
      h.after(async () => {
        await h.app.press("Escape");
        await h.oneGroup();
      });
    },
  },
  "tg-narrow-files": {
    about: "tg-files-in-place in a window 900 by 720: Files with no side panel.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks();
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.filesFromSidePanel();
      await wait(800);
      await narrowWindow(h);
      h.after(() => h.oneGroup());
    },
  },
  "tg-history-popover": {
    about: "tg-page-alone-panel with the sidebar's History button pressed: Recently Closed over the sidebar's foot, the tab groups closed lately and Show All History.",
    themes: ["light"],
    run: async (h) => {
      await threeGroups(h, h.chats.pricing);
      for (const id of [h.chats.soc2, h.chats.board]) {
        const { title } = await h.app.rpc("workspace.chats.byId", { id });
        await h.app.words.group(title).menu("Close Tab Group");
        await wait(400);
      }
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.sidePanel();
      await h.app.click({ selector: 'button[aria-label="History"]' });
      await wait(600);
      h.after(async () => {
        await h.app.press("Escape");
        await h.oneGroup();
      });
    },
  },
  "tg-history-page": {
    about: "Tab groups: History's page as Show History opens it, All shown: its search, the filters, Recently closed over the day's rows. The side panel beside it.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.sidePanel();
      await h.app.words.press("Meta+y");
      await wait(1500);
      h.after(() => h.oneGroup());
    },
  },
  "tg-history-page-row-menu": {
    about: "tg-history-page filtered to Websites with a row's menu open: where it opens, More from and Remove from History.",
    themes: ["light"],
    run: async (h) => {
      await h.bookmarksBar(false);
      await h.bookmarks({ all: true });
      await h.chatAlone(h.chats.pricing);
      await h.app.words.press("Meta+n");
      await h.app.words.omnibar.go("https://www.intercom.com/pricing");
      await wait(800);
      await h.sidePanel();
      await h.app.words.press("Meta+y");
      await wait(1500);
      await h.app.click({ selector: 'nav[aria-label="History"] button', text: "Websites" });
      await wait(700);
      await h.app.click({ selector: '[aria-label^="Select Intercom"]' }, "row", { button: "right" });
      await wait(500);
      h.after(async () => {
        await h.app.press("Escape");
        await h.oneGroup();
      });
    },
  },
};

/** A state that takes longer than this is stuck: a call into a page a reload threw away never answers. */
const STATE_LIMIT = 180_000;
const NO_ANSWER = "no answer within";
/** @template T @param {number} ms @param {() => Promise<T>} work @returns {Promise<T>} */
const within = async (ms, work) => {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  try {
    return await Promise.race([work(), new Promise((_, fail) => (timer = setTimeout(() => fail(new Error(`${NO_ANSWER} ${ms / 1000} s`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
};

export default async (app, args) => {
  const out = args.out;
  fs.mkdirSync(path.join(out, "raw"), { recursive: true });
  const done = [];
  const afters = [];
  const h = {
    app,
    chats: args.chats,
    folder: args.folder,
    after: (fn) => afters.push(fn),
    // An address opened from the new tab a state starts on goes to a tab of its own
    // beside it, so the new tab left behind it is closed, as a person would have typed
    // the address into it.
    go: async (href, ms = 900) => {
      await app.goto(href);
      await wait(ms);
      const behind = `[role=tab]:not([aria-selected=true]) button[aria-label="Close New Tab"]`;
      if ((await app.eval(`!!document.querySelector('${behind}')`)) && (await app.words.tab("New Tab").exists())) {
        await app.words.tab("New Tab").close();
        await wait(500);
      }
    },
    // Files at the Instrument folder as a person reaches it, from the new tab's side panel,
    // then its View menu and a click on the file. Files opened by its address keeps the
    // new tab it replaced in the strip.
    // In the states, a file's row is the last of its name (`.nth(-1)`): the side panel
    // lists a file an earlier state opened as well.
    files: async (view, select) => {
      await h.filesFromSidePanel();
      const label = { "Grid view": "Grid", "Table view": "Table", "Columns view": "Columns", "List view": "List" }[view];
      await app.click({ selector: '[role=combobox][aria-label="View"]' });
      await wait(300);
      await app.words.find("option", label).click();
      await wait(600);
      // By its path in the folder: a List row is named by the title the file gives itself,
      // so the file's name alone finds the side panel's row for it, which opens it.
      if (select) await app.click({ selector: `[data-file-system-item=${JSON.stringify(select)}]` });
      await wait(400);
    },
    // The group up's side panel shown, where it is closed (a new tab opens with it, but a
    // window that once lacked room for it can leave it closed), and closed again after.
    sidePanel: async () => {
      if (!(await app.eval(`!!document.querySelector('[aria-label="Show Side Panel"]')`))) return;
      await app.words.button("Show Side Panel").click();
      h.after(async () => {
        if (await app.eval(`!!document.querySelector('[aria-label="Close Side Panel"]')`)) await app.words.button("Close Side Panel").click();
      });
      await wait(400);
    },
    // Files at the Instrument folder from the side panel: in place in a tab of its own,
    // beside a chat the group shows alone (side-panel.tsx). The panel's Browse files
    // opens the home folder, so Files' own sidebar goes on to the Instrument folder.
    filesFromSidePanel: async () => {
      await h.sidePanel();
      await app.words.button("Browse files").click();
      await app.words.button("Instrument").click();
      await wait(800);
    },
    // Folders a few levels under the Instrument folder, for a search that reaches past
    // its own listing. Outside Projects/, so none of them becomes a project.
    deepFolders: () => {
      const files = {
        "Research/Help desk pricing/pricing-tiers.md": "# Pricing tiers\n",
        "Research/Help desk pricing/drafts/pricing-email-draft.md": "# Pricing email\n",
        "Research/Help desk pricing/data/agents.csv": "agent,seats\n",
        "Research/Q3 board update/notes.md": "# Notes\n",
        "Research/SOC 2 audit/quotes/ridgeline-quote.md": "# Ridgeline quote\n",
        "Archive/2025/old-pricing-2025.md": "# 2025 pricing\n",
      };
      for (const [name, text] of Object.entries(files)) {
        const file = path.join(h.folder, name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (!fs.existsSync(file)) fs.writeFileSync(file, text);
      }
    },
    // The Projects page up over five projects, Pricing with instructions, files and three of
    // the seed's chats, two other folders, and the only one pinned to the sidebar. The projects made here are
    // deleted, the chats filed back and Pricing unpinned, after.
    projectsRoom: async () => {
      /** @type {Record<string, string>} */
      const ids = {};
      for (const [name, emoji] of [["Office move", "📦"], ["Hiring", "🤝"], ["Website refresh", "🎨"], ["Security reviews", "🛡️"], ["Pricing", "💼"]]) {
        const live = (await app.rpc("workspace.projects.list", {})).find((p) => p.name === name && !p.retired);
        ids[name] = (live ?? (await app.rpc("workspace.projects.create", { name, emoji }))).id;
        if (!live) h.after(() => app.rpc("workspace.projects.retire", { projectId: ids[name] }));
      }
      const files = {
        "AGENTS.md": "Compare list prices per agent per month, billed yearly. Quote the page a price came from and the date it was read.\n\nWrite for the leadership team: plain words, no jargon, and the recommendation first.\n",
        "competitor-prices.csv": "plan,price\nTeam,49\n",
        "pricing-comparison.html": "<title>Pricing comparison</title>",
        "pricing-page-faq.md": "# Pricing page FAQ\n",
        "Screenshots/intercom.txt": "",
      };
      for (const [name, text] of Object.entries(files)) {
        const file = path.join(h.folder, "Projects/Pricing", name);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (!fs.existsSync(file)) fs.writeFileSync(file, text);
      }
      const folders = ["Sales decks", "Customer interviews"].map((name) => ({ path: path.join(h.folder, name) }));
      for (const folder of folders) fs.mkdirSync(folder.path, { recursive: true });
      await app.rpc("workspace.projects.update", { folders, projectId: ids.Pricing });
      h.after(() => app.rpc("workspace.projects.update", { folders: [], projectId: ids.Pricing }));
      for (const id of [h.chats.board, h.chats.renewal]) {
        const { project } = await app.rpc("workspace.chats.byId", { id });
        await app.rpc("workspace.chats.setProject", { id, project: ids.Pricing });
        h.after(() => app.rpc("workspace.chats.setProject", { id, project: project ?? null }));
      }
      await wait(500);
      await h.go("/projects", 1200);
      for (const name of Object.keys(ids)) {
        const pin = `button[aria-label="${name === "Pricing" ? "Pin" : "Unpin"} “${name}” ${name === "Pricing" ? "to" : "from"} Sidebar"]`;
        // A pin shows only under the pointer, so it is pressed in the page.
        const pressed = await app.eval(`(() => { const pin = document.querySelector('${pin}'); pin?.click(); return !!pin; })()`);
        if (name !== "Pricing" || !pressed) continue;
        h.after(async () => {
          await h.go("/projects", 1200);
          await app.eval(`document.querySelector('button[aria-label="Unpin “Pricing” from Sidebar"]')?.click()`);
          await wait(300);
        });
      }
      await wait(700);
    },
    // A project's page, from its row on the Projects page.
    projectPage: async (/** @type {string} */ name) => {
      await app.click({ selector: 'ul[aria-label="Projects"] li > button:first-child', text: name });
      await wait(1500);
    },
    oneTab: async () => {
      for (let i = 0; i < 20; i++) {
        const count = await app.eval(`document.querySelectorAll('[role=tablist][aria-label="Open tabs"] [role=tab]').length`);
        if (count <= 1) break;
        await app.click({ selector: '[role=tab][aria-selected=true] button[aria-label^="Close"]' });
        await wait(250);
      }
    },
    // The tab-groups window: a new group up, every other group closed.
    oneGroup: async () => {
      if (!(await app.eval(`!!document.querySelector('nav[aria-label="Tab groups"]')`))) return;
      await app.words.press("Meta+n");
      // The rows slide into place under the new one, so a click straight away can land on another row.
      await wait(600);
      const rows = `nav[aria-label="Tab groups"] [data-group-row]`;
      const up = await app.eval(`document.querySelector('${rows}[data-up]')?.getAttribute('aria-label')?.replace(/ tab group$/, '') ?? ''`);
      if (!up || !(await app.eval(`document.querySelectorAll('${rows}:not([data-up])').length`))) return;
      // Earlier groups may share the up one's name ("New Tab"), so it is picked by where it sits among them.
      const at = await app.eval(
        `[...document.querySelectorAll('${rows}')].filter((r) => r.getAttribute('aria-label') === ${JSON.stringify(`${up} tab group`)}).findIndex((r) => r.hasAttribute('data-up'))`,
      );
      // The menu offers Close Other Tab Groups only for the rows of the up one's own list
      // (project-wells.tsx `groupsAround`), so rows in a project's well are closed one by one.
      const offered = await app.words.group(up).nth(at).menu();
      if (JSON.stringify(offered).includes("Close Other Tab Groups")) await app.words.group(up).nth(at).menu("Close Other Tab Groups");
      for (let tries = 0; tries < 30; tries++) {
        const other = await app.eval(
          `(() => { const all = [...document.querySelectorAll('${rows}')]; const row = all.find((r) => !r.hasAttribute('data-up')); if (!row) return null; const name = row.getAttribute('aria-label'); return { name: name.replace(/ tab group$/, ''), at: all.filter((r) => r.getAttribute('aria-label') === name).indexOf(row) }; })()`,
        );
        if (!other) break;
        await app.words.group(other.name).nth(other.at).menu("Close Tab Group");
        await wait(300);
      }
    },
    // A chat's group up with the chat alone in it: its pages, which the chat keeps
    // from one run to the next, closed with the side they are on.
    chatAlone: async (/** @type {string} */ id) => {
      const { title } = await app.rpc("workspace.chats.byId", { id });
      await app.words.chat(title).open();
      for (let tries = 0; tries < 3; tries++) {
        const up = (await app.words.groups()).find((g) => g.isUp);
        const at = up?.sides.findIndex((s) => !s.tabs.some((t) => t.address.startsWith("/chats")));
        if (!up || up.sides.length < 2 || at === undefined || at < 0) break;
        await app.words.side(at === 0 ? "left" : "right").button("Close Split").click();
        // Off the button, which leaves whatever comes up under it lit.
        await app.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 640 });
      }
    },
    // The bookmarks the tg-* states show, through the window's own bridge to main
    // (`shared/bookmarks.ts`), under fixed ids so a second add is a no-op, and taken
    // away again once the state is taken.
    // `all` adds the ones kept in All Bookmarks too.
    bookmarks: async ({ all = false } = {}) => {
      const batch = (/** @type {unknown[]} */ ops) =>
        app.eval(`window.api.bookmarks.apply({ client: 'snapshot-capture', seq: Date.now(), ops: ${JSON.stringify(ops)} }).then(() => true)`);
      const kept = all ? [...BOOKMARKS, ...ALL_BOOKMARKS] : BOOKMARKS;
      await batch(kept);
      h.after(() => batch(kept.filter((op) => op.type === "addFolder" || !op.bookmark.folder).map((op) => ({ id: op.type === "add" ? op.bookmark.id : op.folder.id, type: "remove" }))));
      await wait(300);
    },
    // The bookmarks bar on pages shown or not (View › Show Bookmarks Bar), put back as it was.
    bookmarksBar: async (/** @type {boolean} */ on) => {
      const { showBookmarksBar } = await app.rpc("preferences.get");
      if (showBookmarksBar === on) return;
      await app.rpc("preferences.setShowBookmarksBar", { enabled: on });
      h.after(() => app.rpc("preferences.setShowBookmarksBar", { enabled: showBookmarksBar }));
      await wait(300);
    },
  };
  // A page in the in-app browser runs in a process of its own, drawn on the body over the
  // slot that shows it (`browser-pool.ts`), and a window kept off screen composites it
  // from stale frames: cut, scaled, half painted. So each page shown is left to finish
  // loading, put at its top and pictured from its own debug target, which paints it as
  // it is now, and the picture stands in the slot while the window is taken, the page
  // made see-through above it (not hidden, which would take the keyboard off it). The
  // slot is the window's own element with the page's box, the innermost of them that is
  // not the page's wrapper. `restoreGuests` puts the pages back.
  const pictureGuests = async () => {
    const shown = await app.eval(`(async () => {
      const out = [];
      for (const [i, el] of [...document.querySelectorAll('webview, iframe')].entries()) {
        const r = el.getBoundingClientRect();
        if (el.tagName !== 'WEBVIEW' || getComputedStyle(el).visibility === 'hidden' || Number(getComputedStyle(el.parentElement ?? el).opacity) < 0.5 || r.width <= 4 || r.height <= 4) continue;
        for (let t = 0; t < 60; t++) {
          let loading = false;
          try { loading = el.isLoading(); } catch {}
          if (!loading) break;
          await new Promise((done) => setTimeout(done, 250));
        }
        const mark = 'snap-' + i + '-' + Math.random().toString(36).slice(2);
        try { await el.executeJavaScript('window.__snapGuest = ' + JSON.stringify(mark) + '; window.scrollTo(0, 0); 1'); } catch { continue; }
        const near = (a, b) => Math.abs(a - b) <= 2;
        let host = null;
        for (const e of document.body.querySelectorAll('*')) {
          if (e.contains(el) || e.matches('webview, iframe') || e.closest('svg')) continue;
          const q = e.getBoundingClientRect();
          if (near(q.x, r.x) && near(q.y, r.y) && near(q.width, r.width) && near(q.height, r.height)) host = e;
        }
        if (!host) continue;
        host.setAttribute('data-snap-guest-host', String(i));
        out.push({ i, mark, radius: getComputedStyle(el.parentElement ?? el).borderRadius });
      }
      return out;
    })()`);
    if (!shown.length) return;
    await wait(600);
    /** @type {{ i: number, radius: string, src: string }[]} */
    const taken = [];
    const targets = (await (await fetch(`http://127.0.0.1:${app.port}/json/list`)).json()).filter((/** @type {any} */ t) => t.type === "webview");
    for (const target of targets) {
      // A guest closing as this runs answers with an error, or not at all: it is passed over.
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      const opened = await within(10_000, () => new Promise((open, fail) => ((socket.onopen = open), (socket.onerror = fail)))).then(() => true, () => false);
      if (!opened) {
        socket.close();
        continue;
      }
      let id = 0;
      /** @returns {Promise<any>} */
      const send = (/** @type {string} */ method, params = {}) =>
        within(10_000, () =>
          new Promise((answer) => {
            const n = ++id;
            socket.addEventListener("message", function reply(m) {
              const msg = JSON.parse(String(m.data));
              if (msg.id !== n) return;
              socket.removeEventListener("message", reply);
              answer(msg.result ?? {});
            });
            socket.send(JSON.stringify({ id: n, method, params }));
          }),
        ).catch(() => ({}));
      try {
        const { result } = await send("Runtime.evaluate", { expression: "[window.__snapGuest, innerWidth, innerHeight, devicePixelRatio]", returnByValue: true });
        const [mark, width, height, ratio] = result?.value ?? [];
        const guest = shown.find((g) => g.mark === mark);
        if (!guest) continue;
        const { data } = await send("Page.captureScreenshot", { format: "jpeg", quality: 82, clip: { x: 0, y: 0, width, height, scale: 1 / ratio } });
        if (data) taken.push({ i: guest.i, radius: guest.radius, src: `data:image/jpeg;base64,${data}` });
      } finally {
        socket.close();
      }
    }
    await app.eval(`(async () => {
      for (const { i, radius, src } of ${JSON.stringify(taken)}) {
        const host = document.querySelector('[data-snap-guest-host="' + i + '"]');
        const el = document.querySelectorAll('webview, iframe')[i];
        if (!host || !el) continue;
        const img = document.createElement('img');
        img.src = src;
        img.alt = 'The page in the in-app browser, as it looked';
        img.setAttribute('data-snap-guest-picture', '');
        img.setAttribute('style', 'position:absolute;inset:0;display:block;width:100%;height:100%;object-fit:cover;object-position:left top;border-radius:' + radius);
        if (getComputedStyle(host).position === 'static') host.setAttribute('data-snap-guest-static', '');
        host.append(img);
        await img.decode().catch(() => {});
        el.setAttribute('data-snap-guest-hidden', el.style.opacity);
        el.style.opacity = '0';
      }
      for (const host of document.querySelectorAll('[data-snap-guest-static]')) host.style.position = 'relative';
    })()`);
    await wait(150);
  };
  const restoreGuests = () =>
    app.eval(`(() => {
      for (const img of document.querySelectorAll('[data-snap-guest-picture]')) img.remove();
      for (const host of document.querySelectorAll('[data-snap-guest-static]')) { host.style.position = ''; host.removeAttribute('data-snap-guest-static'); }
      for (const host of document.querySelectorAll('[data-snap-guest-host]')) host.removeAttribute('data-snap-guest-host');
      for (const el of document.querySelectorAll('[data-snap-guest-hidden]')) { el.style.opacity = el.getAttribute('data-snap-guest-hidden'); el.removeAttribute('data-snap-guest-hidden'); }
    })()`);
  // The developer strip goes, and so does a chat's billing note: the room runs on the
  // developer's own account, whose plan is no part of the screen a wireframe draws.
  const hideDevChrome = () =>
    app.eval(`(() => {
      for (const strip of document.querySelectorAll('[data-developer-strip]')) strip.setAttribute('data-snap-drop', '');
      for (const note of document.querySelectorAll('[data-billing-notice]')) note.setAttribute('data-walkthrough-gone', '');
    })()`);
  // What a reader never sees goes, so a page's text holds only what its frames show.
  // Inside an <svg> nothing is dropped: a sprite's symbols draw only where they are used.
  const markDrop = () =>
    app.eval(`(() => {
      let n = 0;
      for (const el of document.body.querySelectorAll('*')) {
        if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
        if (el.closest('[data-snap-drop]') !== el && el.closest('[data-snap-drop]')) continue;
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const srOnly = cs.position === 'absolute' && r.width <= 1 && r.height <= 1 && cs.overflow === 'hidden';
        if (cs.display === 'none' || srOnly) { el.setAttribute('data-snap-drop', ''); n++; }
      }
      return n;
    })()`);

  // The pricing and SOC 2 chats filed under projects, so the list shows its project pills.
  // The walkthrough seed has no projects, so they are made here when the room lacks them.
  const projects = await app.rpc("workspace.projects.list", {});
  for (const [name, emoji, chat] of [
    ["Pricing", "💼", args.chats.pricing],
    ["Security reviews", "🛡️", args.chats.soc2],
  ]) {
    const project = projects.find((p) => p.name === name) ?? (await app.rpc("workspace.projects.create", { name, emoji }));
    await app.rpc("workspace.chats.setProject", { id: chat, project: project.id });
  }

  // The page dressed for presentation at 1280x800, again after a reload, which takes the
  // walkthrough's script out of the page.
  const dressPage = async () => {
    await app.eval(IN_PAGE);
    await app.eval("window.__walkthroughPage.watchPictures()");
    await app.eval(`window.__walkthroughPage.present(${JSON.stringify({ rootCrumb: path.basename(h.folder) })})`);
    await app.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await wait(800);
    // A signed-in account whose trial has ended opens the plan dialog over everything.
    await app.eval(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === "Not now")?.click()`);
    await wait(300);
  };
  const before = await app.rpc("preferences.get");
  await dressPage();
  // The first time the sidebar is put away, a card under its toggle says how to bring it
  // back (sidebar-hidden-hint.tsx), so it is put away and back once here, before any
  // state, and no state that hides it shows the card.
  if (await app.eval(`!!document.querySelector('button[aria-label="Hide the sidebar"]')`)) {
    await app.click({ selector: 'button[aria-label="Hide the sidebar"]' });
    await wait(600);
    await app.press("Escape");
    await app.click({ selector: 'button[aria-label="Show the sidebar"]' });
    await wait(600);
  }
  for (const [name, state] of Object.entries(STATES)) {
    if (args.only && !args.only.includes(name)) continue;
    for (const theme of state.themes) {
      const key = theme === "light" ? name : `${name}.dark`;
      // The room boots --frozen, so nobody else's edit reloads the page; a state that
      // still reloads or stops answering is taken once more.
      for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        await within(STATE_LIMIT, async () => {
        await app.rpc("preferences.setTheme", { theme });
        await app.press("Escape");
        await app.press("Escape");
        await app.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 640 });
        await h.oneTab();
        await h.oneGroup();
        if (await app.eval(`!!document.querySelector('button[aria-label="Discard draft"]')`)) await app.click({ selector: 'button[aria-label="Close"]' });
        await wait(300);
        await hideDevChrome();
        await state.run(h);
        await wait(700);
        // A screen whose code Vite first bundles while the app runs can come up as the app's
        // error card, which is no picture of the screen: the library keeps its earlier capture.
        const broke = await app.eval(`[...document.querySelectorAll('h1, h2, h3, [data-slot="card-title"]')].some((e) => e.checkVisibility() && e.textContent.trim() === "Something went wrong")`);
        if (broke) throw new Error("the app's error card came up in place of the screen: capture this state again");
        await pictureGuests();
        await hideDevChrome();
        await app.eval(`window.__walkthroughPage.present(${JSON.stringify({ rootCrumb: path.basename(h.folder) })})`);
        await wait(200);
        await app.shot(path.join(out, "raw", `${key}.png`));
        const outline = await app.snapshot({ depth: 14 });
        fs.writeFileSync(path.join(out, "raw", `${key}.outline.txt`), typeof outline === "string" ? outline : JSON.stringify(outline, null, 1));
        await markDrop();
        // A frame in the window's own page that is another document is kept as a picture
        // of its box, drawn where it was; a page of the in-app browser already has its
        // picture in its slot (pictureGuests).
        const guests = await app.eval(`[...document.querySelectorAll('webview, iframe')].map((el, i) => {
          const r = el.getBoundingClientRect();
          const pictured = !!document.querySelector('[data-snap-guest-host="' + i + '"] > [data-snap-guest-picture]');
          return { i, x: r.x, y: r.y, width: r.width, height: r.height, shown: !pictured && getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el.parentElement ?? el).opacity) >= 0.5 };
        })`);
        /** @type {Record<string, string>} */
        const pictures = {};
        for (const g of guests) {
          if (!g.shown || g.width <= 4 || g.height <= 4) continue;
          const { data } = await app.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 82, clip: { x: g.x, y: g.y, width: g.width, height: g.height, scale: 1 } });
          pictures[g.i] = `data:image/jpeg;base64,${data}`;
        }
        const snapshot = await app.eval(studioSnapshot(pictures));
        fs.writeFileSync(path.join(out, "raw", `${key}.json`), JSON.stringify(snapshot));
        await app.eval(`document.querySelectorAll('[data-snap-drop]').forEach((e) => e.removeAttribute('data-snap-drop'))`);
        const html = snapshot.html;
        done.push(`${key} ${Math.round(html.length / 1024)} KB`);
        });
      } catch (error) {
        const message = String(error instanceof Error ? error.message : error);
        if (attempt === 1 && (message.includes("reloaded during") || message.includes(NO_ANSWER))) {
          await within(30_000, async () => {
            await dressPage().catch(() => {});
            for (const fn of afters.splice(0)) await Promise.resolve(fn()).catch(() => {});
          }).catch(() => afters.splice(0));
          continue;
        }
        // Shortened, but the failure's picture stays named whole.
        const picture = message.match(/\nPicture: .*/)?.[0] ?? "";
        done.push(`${key} FAILED: ${message.replace(picture, "").slice(0, 240)}${picture}`);
      }
      // Putting a state back can stop answering as well; the next state starts over anyway.
      await within(30_000, async () => {
        await restoreGuests().catch(() => {});
        for (const fn of afters.splice(0)) await Promise.resolve(fn()).catch(() => {});
      }).catch(() => afters.splice(0));
      break;
      }
    }
  }
  // A reload under these is no reason to lose the states taken.
  if (before?.theme) await app.rpc("preferences.setTheme", { theme: before.theme }).catch(() => {});
  await app.cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
  return done;
};

/** The capture round as one command; see the top of this file. */
async function captureStates(/** @type {string[]} */ names) {
  const { execFileSync } = await import("node:child_process");
  const os = await import("node:os");
  const { CHECKOUT_KEY, REPO_ROOT } = await import("../../skills/studio-chrome-devtools/scripts/studio-app.mjs");
  const { LIBRARY } = await import("./lib.mjs");
  const unknown = names.filter((n) => !(n in STATES));
  if (unknown.length)
    throw new Error(`no state ${unknown.join(", ")} in capture.mjs: add an entry to STATES for it. It has ${Object.keys(STATES).join(", ")}`);
  const DRIVE = path.join(REPO_ROOT, ".agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs");
  const WALK = path.join(REPO_ROOT, ".agents/skills/studio-walkthrough/scripts/walkthrough.mjs");
  const SEED = "wf-pricing";
  const ROOM = "Instrument";
  const node = (/** @type {string[]} */ argv) =>
    execFileSync("node", argv, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

  // A seed lives in studio-drive's cache for one checkout, so a checkout without one
  // takes the newest copy another checkout on this machine made, and a machine without
  // any makes it from seed/wf-pricing.seed.json, which runs its chats through the model.
  const cache = path.join(
    process.env.LOCALAPPDATA ??
      (process.platform === "darwin" ? path.join(os.homedir(), "Library", "Caches") : (process.env.XDG_CACHE_HOME ?? path.join(os.homedir(), ".cache"))),
    "instrument-studio-drive",
  );
  const mine = path.join(cache, CHECKOUT_KEY, "walkthrough-seeds", SEED);
  if (!fs.existsSync(path.join(mine, "seed.json"))) {
    const theirs = (fs.existsSync(cache) ? fs.readdirSync(cache) : [])
      .map((key) => path.join(cache, key, "walkthrough-seeds", SEED))
      .filter((dir) => fs.existsSync(path.join(dir, "seed.json")))
      .sort((a, b) => fs.statSync(path.join(b, "seed.json")).mtimeMs - fs.statSync(path.join(a, "seed.json")).mtimeMs)[0];
    if (theirs) fs.cpSync(theirs, mine, { recursive: true });
    else node([WALK, "seed", path.join(import.meta.dirname, "seed", `${SEED}.seed.json`)]);
  }

  /** Stops the room, if it runs, and waits for its port to come free, so a boot straight after finds it free. */
  const stop = async () => {
    let port;
    try {
      port = Number(node([DRIVE, "port", "--clean-room", ROOM]).trim());
    } catch {
      return;
    }
    node([DRIVE, "stop", "--clean-room", ROOM]);
    const { connect } = await import("node:net");
    const listening = () =>
      new Promise((done) => {
        const socket = connect({ host: "127.0.0.1", port });
        socket.once("connect", () => (socket.destroy(), done(true)));
        socket.once("error", () => done(false));
      });
    for (let tries = 0; tries < 100 && (await listening()); tries++) await wait(200);
  };
  const started = Date.now();
  // Signed in, so a chat's reply box shows its model rather than a sign-in warning.
  /** @returns {{ cleanRoom: string }} */
  const boot = () => JSON.parse(node([DRIVE, "boot", "--purpose", "snapshot capture", "--clean-room", ROOM, "--with-sign-ins", "--frozen"]));
  try {
    node([WALK, "open", SEED]);
  } catch (error) {
    // The seed's machine folder goes where the app keeps the room's, which it has only
    // after the room's first boot from this checkout.
    if (!String(/** @type {any} */ (error).stderr ?? error).includes("has not registered")) throw error;
    boot();
    node([WALK, "open", SEED]);
  }
  await stop();
  const room = boot();
  try {
    const ids = fs.readdirSync(path.join(room.cleanRoom, ".instrument", "chats"));
    const chat = (/** @type {string} */ slug) => ids.find((id) => id.includes(slug));
    const args = {
      out: LIBRARY,
      folder: room.cleanRoom,
      chats: { pricing: chat("help-desk"), soc2: chat("four-firms"), board: chat("q3-board"), renewal: chat("two-sentence") },
      ...(names.length ? { only: names } : {}),
    };
    const argsFile = path.join(os.tmpdir(), `snap-capture-${process.pid}.json`);
    fs.writeFileSync(argsFile, JSON.stringify(args));
    // A run that dies part way still folds in the states it finished: each one's
    // snapshot is written to raw/ as soon as it is taken.
    const foldFinished = () => {
      const raw = path.join(LIBRARY, "raw");
      const finished = fs.readdirSync(raw).filter((f) => f.endsWith(".json") && fs.statSync(path.join(raw, f)).mtimeMs >= started);
      const states = [...new Set(finished.map((f) => f.replace(/\.json$/, "").replace(/\.dark$/, "")))];
      if (states.length) process.stdout.write(node([path.join(here, "library.mjs"), "--only", states.join(",")]));
    };
    /** @type {any} */
    let result;
    try {
      result = JSON.parse(node([DRIVE, "run", import.meta.filename, "--quiet", "--clean-room", ROOM, "--args", `@${argsFile}`]));
    } catch (error) {
      foldFinished();
      throw error;
    }
    fs.rmSync(argsFile, { force: true });
    if (result.ok === false) {
      foldFinished();
      throw new Error(`capture stopped at ${result.stoppedAt}: ${result.error}`);
    }
    /** @type {string[]} */
    const done = result.value ?? result.result ?? result;
    for (const line of done) console.log(line);
    const taken = [...new Set(done.filter((l) => !l.includes("FAILED")).map((l) => l.split(" ")[0].replace(/\.dark$/, "")))];
    if (taken.length) process.stdout.write(node([path.join(here, "library.mjs"), "--only", taken.join(",")]));
    console.log(`${Math.round((Date.now() - started) / 1000)} s`);
    if (done.some((l) => l.includes("FAILED"))) process.exitCode = 1;
  } finally {
    await stop();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  try {
    await captureStates(process.argv.slice(2));
  } catch (error) {
    console.error(`capture: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
}
