// Every kind of link the window draws, under every gesture and every row of
// its menu, each from a tab group of its own: where the result lands (a tab
// in front or behind, the other side, a new group or window, in place) and
// that no row offered does nothing. Returns each case's outcome beside what
// it should be, and fails when any differs.
//
// args.only: kinds to run ("web", "html", "reply", "markdown", "bookmark");
// args.explore: report outcomes without failing.
//
// The clipboard is the system's, and the person at the machine may be using
// it: a Copy row's text is read and theirs put straight back, and an action
// that is no Copy row but finds the clipboard changed (they copied meanwhile)
// is run again. A Download Linked File lands in the Downloads folder and is
// removed again; Download Linked File As… asks where to save it, held for
// the run, and is canceled. Rows that leave the app (Open Link in the
// default browser, a mail link's Open Link) open nothing off screen: the
// address kept (`opened()`) is the outcome.
const { execFileSync } = await import("node:child_process");
const { mkdirSync, rmSync, writeFileSync } = await import("node:fs");
const http = await import("node:http");

const only = args?.only ? [args.only].flat() : undefined;
const runs = (kind) => !only || only.includes(kind);

const server = http.createServer((request, response) => {
  const pages = {
    "/page.html": `<title>Links page</title><body style="font: 16px sans-serif">
      <p><a href="/target.html">web link</a></p>
      <p><a href="mailto:sam@example.com">mail link</a></p>
      <p><a href="instrument://screen/bookmarks">app link</a></p></body>`,
    "/target.html": `<title>Target page</title><body>Target page</body>`,
  };
  const body = pages[request.url];
  response.writeHead(body ? 200 : 404, { "content-type": "text/html" });
  response.end(body ?? "missing");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const target = `${origin}/target.html`;

const setClipboard = (text) => execFileSync("pbcopy", { input: text });
const readClipboard = () => execFileSync("pbpaste", { encoding: "utf8" });

// --- what each kind is drawn from ------------------------------------

const report = seed.file(
  "links/report.html",
  `<title>Report</title><body style="font: 16px sans-serif">
    <p><a href="appendix.html">appendix</a></p>
    <p><a href="instrument://screen/bookmarks">app link</a></p></body>`,
);
seed.file("links/appendix.html", "<title>Appendix</title><body>Appendix here</body>");
// A file a Markdown file links to opens through the window's reach: the
// home and output folders, the first of which a person's workspace is in.
// The drive's workspace is in the app's data, out of that reach, so the
// Markdown file is written to the output folder beside it.
const reached = `${report.split("/").slice(0, -3).join("/")}-output/links`;
mkdirSync(reached, { recursive: true });
const notes = `${reached}/notes.md`;
writeFileSync(notes, `# Plan\n\nDetails in [design](design.md), [site](${target}) and [jump](#plan).\n`);
writeFileSync(`${reached}/design.md`, "# Design\n");

// Every window up as the run begins is marked, the spare a new window is
// made from included, so a window an action opens is one with no mark.
const MARK = "window.__linksSceneKept";
for (const { at } of await windows()) {
  await (await window(at)).js(`${MARK} = true`);
}
const newWindows = async () => {
  const found = [];
  for (const { at } of await windows()) {
    const other = await window(at);
    // A spare made since shows no tab group.
    const isNew =
      !(await other.js(`${MARK} === true`).catch(() => true)) &&
      (await other.groups().catch(() => [])).length > 0;
    if (isNew) found.push(other);
  }
  return found;
};

const baseline = await groups();
const home = baseline.find((each) => each.isUp)?.id ?? baseline[0].id;

let chatAddress;
let chatFile;
if (runs("reply")) {
  await model.replies([
    `See [the site](${target}), the file [summary](summary.txt), mail [Sam](mailto:sam@example.com), [Shortcuts](instrument://screen/shortcuts), and a note[^1].\n\n[^1]: The footnote.`,
  ]);
  await sidebar.new();
  await seed.chat("Links please");
  await chat().idle();
  chatAddress = (await groups()).find((each) => each.isUp).sides[0].tabs.find((each) => each.isUp).address;
  const chatId = decodeURIComponent(chatAddress.split("/chats/")[1].split(/[?#/]/)[0]);
  const workFolder = await rpc("utils.chatWorkFolderPath", { id: chatId });
  chatFile = `${workFolder}/summary.txt`;
  execFileSync("sh", ["-c", 'printf "Summary" > "$1"', "sh", chatFile]);
}

// The bookmarks as main has them: what the preload heard last, or read first.
const bookmarkIds = () =>
  js(`new Promise((resolve) => {
    const stop = window.api.bookmarks.onChange((snapshot) => resolve(snapshot.bookmarks.map((each) => each.id)));
    setTimeout(() => resolve(window.api.bookmarks.initial.bookmarks.map((each) => each.id)), 300);
    setTimeout(stop, 400);
  })`);
const editBookmarks = (ops) =>
  js(`window.api.bookmarks.apply({ client: "links-scene", seq: Date.now(), ops: ${JSON.stringify(ops)} })`);
const BOOKMARK = "links-scene-target";
const bookmarksWere = await bookmarkIds();
// Kept for every kind, as the web links' Add Link to Bookmarks… finds it.
await editBookmarks([{ type: "add", bookmark: { id: BOOKMARK, order: 0, root: "other", title: "Target bookmark", url: target } }]);

// Each source opens in a tab group of its own and hands back the thing to
// act on: click(options) and menu(...rows).
const fromPage = (address, name) => async () => {
  await sidebar.new();
  await omnibar.go(address);
  const it = page();
  await it.see(name);
  return {
    click: (options) => it.click(name, options),
    menu: (...rows) => it.menu(name, ...rows),
    url: () => it.url(),
  };
};

const fromScreen = (open, thing) => async () => {
  await sidebar.new();
  await open();
  const it = thing();
  await it.wait();
  return {
    click: (options) => it.click(options),
    menu: async (...rows) => {
      if (rows[0] === SHIFT) {
        await it.click({ button: "right", modifiers: ["Shift"] });
        if (rows.length === 1) {
          const offered = await menu.items();
          await menu.close();
          return offered;
        }
        return menu(...rows.slice(1));
      }
      return it.menu(...rows);
    },
  };
};
const SHIFT = Symbol("shift");

// The chat in the new group: a chat open in another group is brought up
// there instead, with whatever an earlier case left in it.
const openChat = async () => {
  const up = (await groups()).find((each) => each.isUp);
  const showing = (await groups())
    .filter((each) => each.id !== up.id && flatTabs([each]).some((tab) => tab.address === chatAddress))
    .map((each) => each.id);
  if (showing.length > 0) {
    await js(`window.__studioDrive.closeGroups(${JSON.stringify(showing)}, ${JSON.stringify(up.id)})`);
  }
  await goto(chatAddress);
};

const sources = {
  "web link": runs("web") && fromPage(`${origin}/page.html`, "web link"),
  "web page mail link": runs("web") && fromPage(`${origin}/page.html`, "mail link"),
  "web page app link": runs("web") && fromPage(`${origin}/page.html`, "app link"),
  "HTML file link": runs("html") && fromPage(`file://${report}`, "appendix"),
  "HTML file app link": runs("html") && fromPage(`file://${report}`, "app link"),
  "reply web link": runs("reply") && fromScreen(openChat, () => link("the site")),
  "reply app chip": runs("reply") && fromScreen(openChat, () => button("Shortcuts")),
  "reply mail chip": runs("reply") && fromScreen(openChat, () => link("Sam")),
  "reply file chip": runs("reply") && fromScreen(openChat, () => button("summary")),
  "reply footnote": runs("reply") && fromScreen(openChat, () => link("1")),
  "Markdown file link": runs("markdown") && fromScreen(() => omnibar.go(`file://${notes}`), () => link("design")),
  "Markdown web link": runs("markdown") && fromScreen(() => omnibar.go(`file://${notes}`), () => link("site")),
  "Markdown # link": runs("markdown") && fromScreen(() => omnibar.go(`file://${notes}`), () => link("jump")),
  bookmark: runs("bookmark") && fromScreen(async () => {}, () => button("Favicon for 127.0.0.1 Target bookmark")),
};

// --- what an action did ----------------------------------------------

const flatTabs = (list) =>
  list.flatMap((group) =>
    group.sides.flatMap((side, at) =>
      side.tabs.map((each) => ({ ...each, group: group.id, groupUp: group.isUp, side: at, sides: group.sides.length })),
    ),
  );

const downloadsNow = async () => {
  const listed = await js(`(async () => { const it = await window.__studioDebug.rpc("browser.live.downloads"); const { value } = await it.next(); await it.return?.(); return value; })()`).catch(() => null);
  return Array.isArray(listed) ? listed : (listed?.downloads ?? []);
};

const take = async (source) => ({
  clipboard: readClipboard(),
  opened: await opened(),
  downloads: await downloadsNow(),
  groups: await groups(),
  toasts: await toast(),
  url: source.url ? await source.url().catch(() => null) : null,
  windows: (await newWindows()).length,
});

const describe = async (before, source) => {
  // Opens land a moment after the click: a page's ask goes through main.
  let after;
  const deadline = Date.now() + 2500;
  for (;;) {
    after = await take(source);
    const changed =
      JSON.stringify({ ...after, toasts: undefined }) !== JSON.stringify({ ...before, toasts: undefined }) ||
      after.toasts.length > before.toasts.length ||
      (await dialog.isOpen());
    if (changed || Date.now() > deadline) break;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  if (after.windows > before.windows) return "new window";
  const was = flatTabs(before.groups);
  const now = flatTabs(after.groups);
  const made = now.filter((each) => !was.some((old) => old.id === each.id));
  const up = before.groups.find((each) => each.isUp);
  const sourceTab = was.find((each) => each.group === up?.id && each.isUp);
  if (made.length > 0) {
    const opened = made[0];
    const where = !before.groups.some((each) => each.id === opened.group)
      ? "new group"
      : opened.sides > (up?.sides.length ?? 1) || opened.side !== sourceTab?.side
        ? "split"
        : "new tab";
    return `${where}, ${opened.isUp && opened.groupUp ? "in front" : "behind"}: ${opened.title || opened.address}`;
  }
  const sourceNow = now.find((each) => each.id === sourceTab?.id);
  if (sourceTab && sourceNow && sourceNow.address !== sourceTab.address) return `in place: ${sourceNow.title}`;
  if (before.url && after.url && before.url !== after.url) return `in place: ${after.url.replace(origin, "")}`;
  if (after.opened.length > before.opened.length) return `opened outside: ${after.opened.at(-1).target}`;
  if (after.clipboard !== before.clipboard) return `copied: ${after.clipboard}`;
  const native = await rpc("debug.drive.held", {}).catch(() => ({ dialogs: [] }));
  if (native.dialogs?.length > 0) {
    const shown = native.dialogs[0];
    await dialog.cancel();
    return shown.kind === "save" ? `asked where to save: ${shown.message.split("/").at(-1)}` : `system dialog: ${shown.message}`;
  }
  if (await dialog.isOpen()) {
    // The dialog's text runs on into its fields: its title is what comes before them.
    const text = (await dialog.text()).split(/\n| Name /)[0];
    const named = await dialog.find("textbox", "Name").value().catch(() => "");
    await dialog.cancel();
    return `dialog: ${text}, named "${named}"`;
  }
  const fresh = after.downloads.filter((each) => !before.downloads.some((old) => old.id === each.id));
  if (fresh.length > 0) {
    for (const each of fresh) {
      const file = each.path ?? each.savePath;
      if (file) rmSync(file, { force: true });
      await rpc("browser.downloads.remove", { id: each.id }).catch(() => {});
    }
    return `downloaded: ${fresh[0].filename ?? fresh[0].path?.split("/").at(-1)}`;
  }
  if (after.toasts.length > before.toasts.length) return `toast: ${after.toasts.at(-1)}`;
  return "nothing";
};

const tidy = async () => {
  if ((await rpc("debug.drive.held", {}).catch(() => ({})))?.menu) await menu.close();
  if (await dialog.isOpen()) await dialog.cancel();
  // A window an action opened is one the run did not mark as it began.
  for (const other of await newWindows()) {
    await other.js("window.close()").catch(() => {});
  }
  await until(async () => (await newWindows()).length === 0, { label: "new windows closed", timeout: 5000 }).catch(() => {});
  const extra = (await groups()).map((each) => each.id).filter((id) => !baseline.some((each) => each.id === id));
  await js(`window.__studioDrive.closeGroups(${JSON.stringify(extra)}, ${JSON.stringify(home)})`);
  // A bookmark an action added.
  const added = (await bookmarkIds()).filter((id) => id !== BOOKMARK && !bookmarksWere.includes(id));
  if (added.length > 0) await editBookmarks(added.map((id) => ({ type: "remove", id })));
  await settle();
};

const actOnce = async (open, action, copies) => {
  try {
    const source = await open();
    const before = await take(source);
    await action(source);
    const outcome = await describe(before, source);
    // Theirs again, read as soon as the row wrote it; a change no Copy row
    // made is theirs, and left.
    if (copies && outcome.startsWith("copied: ")) setClipboard(before.clipboard);
    return outcome;
  } catch (error) {
    return `failed: ${String(error.message ?? error).split("\n")[0]}`;
  } finally {
    await tidy();
  }
};
// `copies` for a Copy row, whose outcome is the clipboard; anything else
// that finds it changed met a copy of the person's, and runs once more.
const act = async (open, action, { copies = false } = {}) => {
  const outcome = await actOnce(open, action, copies);
  return !copies && outcome.startsWith("copied: ") ? actOnce(open, action, copies) : outcome;
};

// --- the cases -------------------------------------------------------

const GESTURES = {
  click: {},
  "Cmd-click": { modifiers: ["Meta"] },
  "middle-click": { button: "middle" },
  "Shift-click": { modifiers: ["Shift"] },
  "Shift-middle-click": { button: "middle", modifiers: ["Shift"] },
  "Shift-Cmd-click": { modifiers: ["Shift", "Meta"] },
};
// Rows that are about the page, the text or the file rather than the link,
// and rows that leave the app, which are checked as offered and never pressed.
const NOT_PRESSED = /^(Back|Forward|Reload|Cut|Copy|Paste|Select All|Inspect Element|Look Up.*|Open With.*|Add to Chat|Save As…|Show in Files|Edit…|Move To.*|Delete|New Folder…|Manage Bookmarks…|Show Bookmarks Bar|Always Show Bookmarks Bar)$/;
const LEAVES_APP = new Set(["reply mail chip", "web page mail link"]);

// --- what each should come to ----------------------------------------

// A click opens where the surface says; a Cmd-click or a middle click in a
// tab behind; Shift with either, or a Shift-click, in front.
const clicks = (click, inFront, behind) => ({
  click,
  "Cmd-click": behind,
  "middle-click": behind,
  "Shift-click": inFront,
  "Shift-middle-click": inFront,
  "Shift-Cmd-click": inFront,
});
const NONE = clicks("nothing", "nothing", "nothing");
// The window's places, in the order every menu lists them.
const places = (opens) => [`${opens} in New Tab`, `${opens} in New Window`, `${opens} in Split`, `${opens} in New Tab Group`];
// A menu's rows and what each pressed one does, by label.
const menuOf = (rows, pressed) => ({
  menu: rows.join(" | "),
  ...Object.fromEntries(Object.entries(pressed).map(([row, outcome]) => [`menu › ${row}`, outcome])),
});
// A link's places: a new tab in front, a window, the other side, a group.
const placed = (opens, title, { newTab = `new tab, in front: ${title}`, split = `split, in front: ${title}` } = {}) => ({
  [`${opens} in New Tab`]: newTab,
  [`${opens} in New Window`]: "new window",
  [`${opens} in Split`]: split,
  [`${opens} in New Tab Group`]: `new group, in front: ${title}`,
});
const bookmarkDialog = (named) => `dialog: Add bookmark, named "${named}"`;
// The run's bookmark is kept at the web links' address, so their Add Link
// to Bookmarks… opens it, as a browser's star does a page kept already.
const KEPT_DIALOG = `dialog: Edit bookmark, named "Target bookmark"`;

// A page in a chat's group opens beside the chat, so a tab in front from a
// reply lands on the other side, as its plain click does.
const BESIDE = "split, in front: Target page";

const EXPECTED = {
  "web link": {
    ...clicks("in place: Target page", "new tab, in front: Target page", "new tab, behind: Target page"),
    ...menuOf(["Open Link", ...places("Open Link"), "Download Linked File", "Download Linked File As…", "Add Link to Bookmarks…", "Copy Link"], {
      "Open Link": "in place: Target page",
      ...placed("Open Link", "Target page"),
      "Download Linked File": "downloaded: target.html",
      "Download Linked File As…": "asked where to save: target.html",
      "Add Link to Bookmarks…": KEPT_DIALOG,
      "Copy Link": "copied: /target.html",
    }),
  },
  "web page mail link": menuOf(["Copy Email Address"], { "Copy Email Address": "copied: sam@example.com" }),
  // A website's link into the app opens nothing from its menu.
  "web page app link": {
    ...clicks("system dialog: Open Instrument?", "nothing", "nothing"),
    ...menuOf(["Copy Link"], { "Copy Link": "copied: instrument://screen/bookmarks" }),
  },
  "HTML file link": {
    ...clicks("in place: appendix.html", "new tab, in front: appendix.html", "new tab, behind: appendix.html"),
    ...menuOf(["Open Link", ...places("Open Link"), "Add Link to Bookmarks…", "Copy Link"], {
      "Open Link": "in place: appendix.html",
      ...placed("Open Link", "appendix.html"),
      "Add Link to Bookmarks…": bookmarkDialog("appendix"),
      "Copy Link": "copied: file://links/appendix.html",
    }),
  },
  // A file's link into the app opens from its menu.
  "HTML file app link": {
    ...clicks("system dialog: Open Instrument?", "nothing", "nothing"),
    ...menuOf(["Open Link", ...places("Open Link"), "Add Link to Bookmarks…", "Copy Link"], {
      "Open Link": "in place: Bookmarks",
      ...placed("Open Link", "Bookmarks"),
      "Add Link to Bookmarks…": bookmarkDialog("app link"),
      "Copy Link": "copied: instrument://screen/bookmarks",
    }),
  },
  "reply web link": {
    ...clicks(BESIDE, BESIDE, "new tab, behind: Target page"),
    ...menuOf([...places("Open Link"), "Open Link in Browser", "Add Link to Bookmarks…", "Copy Link"], {
      ...placed("Open Link", "Target page", { newTab: BESIDE }),
      "Open Link in Browser": "opened outside: /target.html",
      "Add Link to Bookmarks…": KEPT_DIALOG,
      "Copy Link": "copied: /target.html",
    }),
    "Shift menu": "Copy Link",
    "Shift menu › Copy Link": "copied: /target.html",
  },
  "reply app chip": {
    ...clicks("split, in front: Help", "split, in front: Help", "new tab, behind: Help"),
    ...menuOf([...places("Open Link"), "Add Link to Bookmarks…", "Copy Link"], {
      ...placed("Open Link", "Help", { newTab: "split, in front: Help" }),
      "Add Link to Bookmarks…": bookmarkDialog("Shortcuts"),
      "Copy Link": "copied: instrument://screen/shortcuts",
    }),
  },
  "reply mail chip": menuOf(["Open Link", "Copy Email Address"], {
    "Open Link": "opened outside: mailto:sam@example.com",
    "Copy Email Address": "copied: sam@example.com",
  }),
  "reply file chip": {
    ...clicks("split, in front: summary.txt", "split, in front: summary.txt", "new tab, behind: summary.txt"),
    ...menuOf(["Open", ...places("Open"), "Add to Bookmarks", "Open With", "Add to Chat", "Copy", "Save As…", "Show in Files"], {
      Open: "split, in front: summary.txt",
      ...placed("Open", "summary.txt", { newTab: "split, in front: summary.txt" }),
      "Add to Bookmarks": "toast: Added to All Bookmarks summary.txt",
    }),
  },
  // A footnote's mark moves within the reply, and its menu offers no link rows.
  "reply footnote": { ...NONE, menu: "" },
  // In text being edited a plain click places the caret.
  "Markdown file link": {
    ...clicks("nothing", "new tab, in front: design.md", "new tab, behind: design.md"),
    ...menuOf(["Open Link", ...places("Open Link"), "Add Link to Bookmarks…", "Copy Path"], {
      "Open Link": "in place: design.md",
      ...placed("Open Link", "design.md"),
      "Add Link to Bookmarks…": bookmarkDialog("design"),
      "Copy Path": "copied: links/design.md",
    }),
  },
  // A website opens in a tab of its own beside the file.
  "Markdown web link": {
    ...clicks("nothing", "new tab, in front: Target page", "new tab, behind: Target page"),
    ...menuOf(["Open Link", ...places("Open Link"), "Open Link in Browser", "Add Link to Bookmarks…", "Copy Link"], {
      "Open Link": "new tab, in front: Target page",
      ...placed("Open Link", "Target page"),
      "Open Link in Browser": "opened outside: /target.html",
      "Add Link to Bookmarks…": KEPT_DIALOG,
      "Copy Link": "copied: /target.html",
    }),
  },
  "Markdown # link": { ...NONE, menu: "" },
  // A bookmark in the side panel opens in a tab of its own.
  bookmark: {
    ...clicks("new tab, in front: Target page", "new tab, in front: Target page", "new tab, behind: Target page"),
    ...menuOf(["Open", ...places("Open"), "Edit…", "Copy Link", "Move To", "Delete", "New Folder…", "Manage Bookmarks…", "Show Bookmarks Bar"], {
      Open: "new tab, in front: Target page",
      ...placed("Open", "Target page"),
      "Copy Link": "copied: /target.html",
    }),
  },
};

const results = [];
for (const [kind, open] of Object.entries(sources)) {
  if (!open) continue;
  // A mail link's click opens the mail app; only its menu is read.
  const gestures = LEAVES_APP.has(kind) ? {} : GESTURES;
  for (const [gesture, options] of Object.entries(gestures)) {
    results.push({ kind, action: gesture, outcome: await act(open, (source) => source.click(options)) });
  }
  const rowsOf = async (shift) => {
    try {
      const source = await open();
      return (await (shift ? source.menu(SHIFT) : source.menu())).filter((each) => each !== "—");
    } catch (error) {
      return [`failed: ${String(error.message ?? error).split("\n")[0]}`];
    } finally {
      await tidy();
    }
  };
  const menus = { menu: await rowsOf(false) };
  if (kind === "reply web link") menus["Shift menu"] = await rowsOf(true);
  for (const [which, offered] of Object.entries(menus)) {
    results.push({ kind, action: which, outcome: offered.map((each) => each.replace(/\s+(CommandOrControl|Cmd|Shift)\+.*$/, "").replace(/ \(disabled\)$/, "")).join(" | ") });
    for (const row of offered) {
      const label = row.replace(/\s+(CommandOrControl|Cmd|Shift)\+.*$/, "");
      if (/\(disabled\)$|^failed: /.test(label) || NOT_PRESSED.test(label)) continue;
      // The default browser's row by one name, as the menu is read.
      const named = /^Open Link in (?!Split$|New Tab$|New Window$|New Tab Group$)/.test(label) ? "Open Link in Browser" : label;
      results.push({
        kind,
        action: `${which} › ${named}`,
        outcome: await act(open, (source) => (which === "Shift menu" ? source.menu(SHIFT, label) : source.menu(label)), {
          copies: label.startsWith("Copy"),
        }),
      });
    }
  }
}

server.close();
if (chatFile) rmSync(chatFile, { force: true });
await editBookmarks([{ type: "remove", id: BOOKMARK }]).catch(() => {});

// --- what each came to, beside what it should -----------------------

// A menu read as its link rows: the text rows a right click over a word
// adds (it selects the word) left out, and the default browser's row by
// one name, whichever browser the system names.
const folder = report.split("/").slice(0, -1).join("/");
const readOutcome = (action, outcome) => {
  let read = outcome.replaceAll(origin, "");
  try {
    read = decodeURIComponent(read);
  } catch {}
  read = read.replaceAll(folder, "links").replaceAll(reached, "links");
  if (chatFile) read = read.replaceAll(chatFile, "work/summary.txt");
  if (action !== "menu" && action !== "Shift menu") return read;
  const rows = read.split(" | ");
  const isText = rows.includes("Select All");
  return rows
    .filter((row) => !/^(Cut|Paste|Select All|Inspect Element|Look Up.*)$/.test(row) && !(isText && row === "Copy"))
    .map((row) => (/^Open Link in (?!Split$|New Tab$|New Window$|New Tab Group$)/.test(row) ? "Open Link in Browser" : row))
    .join(" | ");
};

const lines = [];
const failures = [];
for (const { action, kind, outcome } of results) {
  const read = readOutcome(action, outcome);
  const wanted = EXPECTED[kind]?.[action];
  const problem =
    action.includes(" › ") && (read === "nothing" || read.startsWith("failed: "))
      ? "dead row"
      : wanted === undefined
        ? "not expected"
        : read !== wanted
          ? `should be: ${wanted}`
          : undefined;
  lines.push(`${problem ? "✗" : "✓"} ${kind} | ${action} | ${read}${problem ? `  ← ${problem}` : ""}`);
  if (problem) failures.push(`${kind} | ${action}`);
}
// A case the spec has that the run never reached: a row not offered.
for (const [kind, cases] of Object.entries(EXPECTED)) {
  if (!sources[kind]) continue;
  for (const [action, wanted] of Object.entries(cases)) {
    if (!results.some((each) => each.kind === kind && each.action === action)) {
      lines.push(`✗ ${kind} | ${action} | not reached  ← should be: ${wanted}`);
      failures.push(`${kind} | ${action}`);
    }
  }
}
const summary = `${lines.join("\n")}\n\n${results.length - failures.length} of ${results.length} as expected`;
if (failures.length > 0 && !args?.explore) {
  throw new Error(`${failures.length} cases differ:\n${summary}`);
}
return summary;
