// ---- pages in a tab group -----------------------------------------------------------
// A side of a tab group that shows web pages (group-side.tsx, app-tab-strip.tsx,
// browser-panel.tsx), measured off tg-page-alone, tg-page-bar,
// tg-pages-strip-no-sidebar, tg-named-strip-no-sidebar and tg-web-start (2026-12-02).
// One page alone has no tab strip: its toolbar row is the side's top, with the sidebar
// toggle before it and New Tab and the side panel toggle after. Two or more pages put a
// 40px strip over the toolbar: the tabs (32px, growing to 240px, the one up raised
// white with its ×, a hairline between two at rest), + after them, and at the strip's end the side panel toggle, or ×
// for a side beside a chat. The bookmarks bar, when on, is a 32px row under the toolbar.

/**
 * One page tab in the strip: its mark and its title fading at its end, raised white with
 * its × when `on`. `rule` draws the hairline after it that parts two tabs at rest. `t` is
 * a tab (see tabMark), or finished HTML.
 */
const pageTab = (t, { on = false, rule = false } = {}) =>
  typeof t === "string"
    ? t
    : `<div class="relative flex h-8 max-w-60 min-w-20 flex-1 items-center gap-2 rounded-lg px-2.5 ${rule ? "after:absolute after:top-1/4 after:-right-0.5 after:h-1/2 after:w-px after:bg-gray-300 after:content-['']" : ""} text-sm font-medium ${on ? "bg-card text-foreground shadow-xs" : "text-foreground/55"}"><span class="flex size-4 shrink-0 items-center justify-center">${tabMark(t, "size-3.5 text-[7px]")}</span><span class="min-w-0 flex-1 overflow-hidden whitespace-nowrap ${fadeEnd}">${t.title ?? tabTitle(t)}</span>${on ? `<span class="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-md bg-card"><i class="ph ph-x text-[12px]"></i></span>` : ""}</div>`;

/** The group's name as a small gray chip leading the strip (group-name-chip.tsx; a group named from its row's Name Tab Group). */
const groupNameChip = (name) =>
  `<span class="flex min-w-0 shrink items-center pr-2 pl-1"><span class="max-w-44 min-w-0 truncate rounded-[5px] bg-foreground/8 px-1.5 pb-px text-[11px] leading-3.75 font-semibold text-foreground/70">${name}</span></span>`;

/**
 * The 40px strip over a side's pages (app-tab-strip.tsx): `toggle` the sidebar toggle at
 * its left, `name` the group's name chip, the `tabs` with `active` up, +, then `end`:
 * "panel" (the side panel toggle, a side at the window's right), "close" (×, a side
 * beside a chat) or finished HTML.
 */
const tabStrip = ({ tabs, active = 0, toggle = false, name = "", end = "panel" } = {}) => `
  <div class="flex h-10 shrink-0 items-center pr-1.5">
    ${toggle ? `<div class="flex shrink-0 items-center px-1">${bareGlyph("sidebar-simple")}</div>` : `<span class="w-1.5"></span>`}
    <div class="flex min-w-0 flex-1 items-center gap-1 pl-1.5">${name ? groupNameChip(name) : ""}${tabs.map((t, i) => pageTab(t, { on: i === active, rule: i !== active && i + 1 !== active })).join("")}<span class="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground/70"><i class="ph ph-plus text-[16px]"></i></span></div>
    <span class="w-10 shrink-0"></span>
    ${end === "panel" ? bareGlyph("sidebar-simple", { cls: "-scale-x-100" }) : end === "close" ? bareGlyph("x") : end}
  </div>`;

/** The Apps, Chats and Files drop-downs that lead the bookmarks bar, each a word and a caret. */
const barDrop = (mark, word) =>
  `<span class="flex h-6 shrink-0 items-center gap-1.5 rounded-md pr-1 pl-1.5 text-xs text-foreground/80">${mark}${word}<i class="ph ph-caret-down text-[10px] text-foreground/60"></i></span>`;

/** One bookmark on the bar: a site's mark (or a folder) and its name. */
const barBookmark = (mark, name) =>
  `<span class="flex h-6 max-w-40 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs text-foreground/80">${mark}<span class="truncate">${name}</span></span>`;

/**
 * The 32px bookmarks bar (bookmarks-bar.tsx): Apps, Chats and Files as drop-downs, a
 * line, then the bar's bookmarks (`items`: [mark HTML, name]; the scenario's Competitors
 * folder, Notion pricing and Hacker News), and All Bookmarks at the right.
 */
const bookmarksBar = ({ items = BAR_BOOKMARKS } = {}) => `
  <div class="flex h-8 shrink-0 items-center gap-1 border-b border-border bg-background px-1.5">
    ${barDrop(`<i class="ph ph-shapes text-[14px] text-foreground/70"></i>`, "Apps")}${barDrop(`<i class="ph ph-chats text-[14px] text-foreground/70"></i>`, "Chats")}${barDrop(fileMark("folder", "text-[13px]"), "Files")}
    <span class="mx-1 h-4 w-px shrink-0 bg-border"></span>
    <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">${items.map(([m, n]) => barBookmark(m, n)).join("")}</div>
    <span class="h-4 w-px shrink-0 bg-border"></span>
    ${barBookmark(`<i class="ph ph-folder text-[14px] text-foreground/60"></i>`, "All Bookmarks")}
  </div>`;

/**
 * A side of pages, inside its card. `tabs` (tab objects, a site's `{ site }` usually) with
 * `active` up; one tab alone draws no strip. `url` overrides the address ("host/path");
 * `body` replaces the page (PAGES[site]() by default); `bookmarks` turns the bar on.
 * `toggle` draws the sidebar toggle at the side's top left (the sidebar hidden, or the
 * group's first side); `name` the group's name chip; `end` what closes the strip or
 * the lone row: "panel", "close" or HTML. `field` passes addressField's options
 * (focus, typed, star, chat); `extensions` the pinned extensions' marks.
 */
const pageSide = ({ tabs = [{ site: "zendesk" }], active = 0, url, body, bookmarks = false, toggle = false, name = "", end = "panel", field = {}, extensions = [] } = {}) => {
  const t = tabs[active];
  const lone = tabs.length === 1 && !name;
  const lead = lone && toggle ? bareGlyph("sidebar-simple") : "";
  const trail = lone ? `${bareGlyph("plus")}${end === "panel" ? bareGlyph("sidebar-simple", { cls: "-scale-x-100" }) : end === "close" ? bareGlyph("x") : end}` : "";
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${lone ? "" : tabStrip({ tabs, active, toggle, name, end })}
    ${toolbarRow(t, { lead, trail, field: { url, ...field }, extensions })}
    ${bookmarks ? bookmarksBar() : ""}
    <div class="relative min-h-0 flex-1 overflow-hidden bg-white">${body ?? (t?.site ? PAGES[t.site]() : "")}</div>
  </div>`;
};

/**
 * The web's start, a tab with no page (browser-start.tsx): the toolbar with an empty
 * field, the bookmarks bar, then Recent pages (`recent`: SITES keys) as cards under a
 * ruled label. Drawn inside pageSide as its `body`, with `tabs` holding `{ browser: true }`.
 */
const webStart = ({ recent = ["zendesk"] } = {}) => `
  <div class="h-full bg-background px-10 pt-20">
    <div class="flex items-center gap-3 text-[13px] text-muted-foreground">Recent pages<span class="h-px flex-1 bg-border"></span></div>
    <div class="mt-4 grid grid-cols-2 gap-3">${recent
      .map((k) => `<div class="flex h-16 items-center gap-3 rounded-xl bg-foreground/5 px-3.5">${SITES[k].mark("size-4 text-[8px]")}<div class="min-w-0"><div class="truncate text-sm font-medium">${SITES[k].title}</div><div class="text-[12px] text-muted-foreground">${SITES[k].host} · 4 minutes ago</div></div></div>`)
      .join("")}</div>
  </div>`;

/**
 * The Bookmarks page (bookmark-manager.tsx): its title, Search bookmarks ⌘F and ⋯ in a
 * head, then the bookmarks as an outline in one white card: the bar's folders and
 * bookmarks, then All Bookmarks opened. `rows` are [depth, kind, name, detail, open]
 * (kind folder, or a mark's HTML).
 */
const bookmarksPage = ({ rows = BOOKMARK_ROWS } = {}) => `
  <div class="h-full bg-background">
    <div class="flex h-14 items-center gap-4 border-b border-border px-6"><span class="text-[15px] font-semibold">Bookmarks</span><span class="flex h-9 w-64 items-center gap-2 rounded-lg bg-foreground/5 px-3 text-sm text-muted-foreground"><i class="ph ph-magnifying-glass text-[14px]"></i><span class="flex-1">Search bookmarks</span>${kbd("⌘F")}</span><span class="flex-1"></span><i class="ph ph-dots-three text-[18px] text-foreground/60"></i></div>
    <div class="p-6"><div class="rounded-xl bg-card py-2 shadow-xs ring-1 ring-border">${rows
      .map(
        ([depth, kind, name, detail, open]) =>
          `<div class="flex h-10 items-center gap-2.5 px-5 text-sm" style="padding-left:${20 + depth * 30}px">${kind === "folder" ? `<i class="ph ph-caret-${open ? "down" : "right"} text-[12px] text-muted-foreground"></i><i class="ph ph-folder text-[16px] text-foreground/60"></i>` : kind}<span>${name}</span><span class="truncate text-[13px] text-muted-foreground">${detail}</span></div>`,
      )
      .join("")}</div></div>
  </div>`;

/** The bookmark's card under the star (bookmark-editor.tsx): its name, the folder it is filed in, Remove and Done. Placed in the window's pixels. */
const starCard = ({ name = "Intercom Pricing", folder = "Bookmarks bar", left = 780, top = 52 } = {}) =>
  popover(
    `<div class="flex flex-col gap-3"><div class="text-sm font-medium">Bookmark added</div>${textField({ value: name })}${selectBox(folder)}<div class="flex justify-end gap-2">${button("Remove", { tone: "outline", size: "sm" })}${button("Done", { tone: "brand", size: "sm" })}</div></div>`,
    { left, top, w: 300, p: 4 },
  );

/**
 * The toolbar's ⋮ menu (browser-page-menu.tsx), as built: Open in Browser Tab, History
 * and Bookmarks, Clear browsing data…, then the page's own commands, Extensions, View
 * as, Hard reload and Developer tools. `bookmarks` hangs the Bookmarks submenu out
 * beside it. Placed by its right edge's `left` and `top` in the window's pixels.
 */
const pageMenu = ({ left = 1042, top = 88, bookmarks = false } = {}) =>
  menu(
    [
      { icon: "app-window", label: "Open in Browser Tab", muted: true },
      { icon: "clock-counter-clockwise", label: "History", sub: true },
      { icon: "bookmark-simple", label: "Bookmarks", sub: true, on: bookmarks },
      { icon: "broom", label: "Clear browsing data…" },
      "rule",
      { icon: "printer", label: "Print…", keys: "⌘P" },
      { icon: "magnifying-glass", label: "Find in page", keys: "⌘F" },
      { icon: "floppy-disk", label: "Save page as…" },
      { icon: "link", label: "Copy URL" },
      { icon: "export", label: "Share…" },
      "rule",
      { icon: "puzzle-piece", label: "Extensions", sub: true },
      "rule",
      { icon: "device-mobile", label: "View as", sub: true },
      { icon: "arrow-counter-clockwise", label: "Hard reload" },
      { icon: "terminal-window", label: "Developer tools" },
    ],
    { left, top, w: 224 },
  ) +
  (bookmarks
    ? menu(
        [
          { icon: "star", label: "Bookmark this tab…", keys: "⌘D" },
          { label: "Bookmark all tabs…", keys: "⇧⌘D" },
          { label: "Show bookmarks bar", keys: "⇧⌘B" },
          { icon: "bookmarks-simple", label: "Bookmark manager", keys: "⌥⌘B" },
          "rule",
          { icon: "folder", label: "Competitors", sub: true },
          ...BAR_BOOKMARKS.slice(1).map(([m, n]) => ({ icon: m, label: n })),
        ],
        { left: left - 238, top: top + 76, w: 240 },
      )
    : "");
