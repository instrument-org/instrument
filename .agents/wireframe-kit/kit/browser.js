// ---- pages in a tab group -----------------------------------------------------------
// A side of a tab group that shows web pages (tab-strip.tsx, pane-tabs.tsx,
// app-tab-strip.tsx, browser-panel.tsx, bookmarks-bar.tsx, web-start.tsx,
// visited-page-rows.tsx, page-section.tsx, no-bookmarks-panel.tsx,
// bookmarks-page.tsx, bookmark-star.tsx, browser-page-menu.tsx,
// bookmarks-submenu.tsx, ad-blocking-panel.tsx, browser-page-hang.tsx,
// browser-page-dialog.tsx, page-agent-overlay.tsx), measured off tg-page-alone,
// tg-page-alone-panel, tg-pages-strip-no-sidebar, tg-page-bar, tg-page-more-menu,
// tg-page-star-card, tg-two-pages, tg-web-start and tg-bookmarks-page (2026-12-24).
// One page alone has no tab strip: its toolbar row is the side's top, with the sidebar
// toggle before it and New Tab and the side's end after. Two or more pages put a
// 40px strip over the toolbar: the tabs (32px, growing to 240px, the one up raised
// white with its ×, a hairline between two at rest), + after them, and at the strip's
// end the side panel toggle, or × for a split side. The bookmarks bar, when on, is a
// 32px row under the toolbar.

/**
 * One page tab in the strip: its mark and its title fading at its end, raised white with
 * its × when `on`; a tab with `sound` wears its speaker before the ×. A chat's tab at
 * work (`working`) has the spinner in its mark's place, and its title, like that of a
 * page a task drives (`agent`), shimmers gray. `rule` draws the hairline after it that
 * parts two tabs at rest. `t` is a tab (see tabMark), or finished HTML.
 */
const pageTab = (t, { on = false, rule = false } = {}) =>
  typeof t === "string"
    ? t
    : `<div class="relative flex h-8 max-w-60 min-w-20 flex-1 items-center gap-2 rounded-lg px-2.5 ${rule ? "after:absolute after:top-1/4 after:-right-0.5 after:h-1/2 after:w-px after:bg-gray-300 after:content-['']" : ""} text-sm font-medium ${on ? "bg-card text-foreground shadow-xs" : "text-foreground/55"}"><span class="flex size-4 shrink-0 items-center justify-center">${t.chats && t.working ? groupSpinner : tabMark(t, "size-3.5 text-[7px]")}</span><span class="min-w-0 flex-1 overflow-hidden whitespace-nowrap ${fadeEnd}">${(t.chats && t.working) || t.agent ? groupWorkLine(t.title ?? tabTitle(t)) : (t.title ?? tabTitle(t))}</span>${t.sound ? `<i class="ph ph-speaker-high shrink-0 text-[14px] text-foreground/60 ${on ? "mr-5" : ""}"></i>` : ""}${on ? `<span class="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded-md"><i class="ph ph-x text-[12px]"></i></span>` : ""}</div>`;

/** The group's name as a small gray chip leading the strip (group-name-chip.tsx; a group named from its row's Name Tab Group). (checked 2026-12-24) */
const groupNameChip = (name) =>
  `<span class="flex min-w-0 shrink items-center pr-2 pl-1"><span class="max-w-44 min-w-0 truncate rounded-[5px] bg-foreground/8 px-1.5 pb-px text-[11px] leading-3.75 font-semibold text-foreground/70">${name}</span></span>`;

/** What closes a side's top: "panel" (the side panel toggle), "close" (the gripper and ×, a split side), "none" (the side panel shows) or finished HTML. */
const sideEnd = (end) => (end === "panel" ? bareGlyph("sidebar-simple", { cls: "-scale-x-100" }) : end === "close" ? `<div class="flex shrink-0 items-center gap-0.5">${sideGripper}${bareGlyph("x")}</div>` : end === "none" ? "" : end);

/**
 * The 40px strip over a side's pages (tab-strip.tsx): `toggle` the sidebar toggle at
 * its left, `name` the group's name chip, the `tabs` with `active` up, +, then `end`
 * as sideEnd's.
 */
const tabStrip = ({ tabs, active = 0, toggle = false, name = "", end = "panel" } = {}) => `
  <div class="flex h-10 shrink-0 items-center pr-1.5">
    ${toggle ? `<div class="flex shrink-0 items-center px-1.5">${sidebarToggle}</div>` : `<span class="w-1.5"></span>`}
    <div class="flex min-w-0 flex-1 items-center gap-1 pl-1">${name ? groupNameChip(name) : ""}${tabs.map((t, i) => pageTab(t, { on: i === active, rule: i !== active && i + 1 !== active && i + 1 < tabs.length })).join("")}<span class="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground/70"><i class="ph ph-plus text-[16px]"></i></span></div>
    <span class="w-10 shrink-0"></span>
    ${sideEnd(end)}
  </div>`;

/** The Apps, Chats and Files drop-downs that lead the bookmarks bar, each a mark, a word and a caret. */
const barDrop = (mark, word) =>
  `<span class="flex h-6 shrink-0 items-center gap-1.5 rounded-md pr-1 pl-1.5 text-xs text-foreground/80">${mark}${word}<i class="ph ph-caret-down text-[10px] text-foreground/60"></i></span>`;

/** One bookmark on the bar: a site's mark (or a folder) and its name. */
const barBookmark = (mark, name) =>
  `<span class="flex h-6 max-w-40 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs text-foreground/80">${mark}<span class="truncate">${name}</span></span>`;

/**
 * The 32px bookmarks bar (bookmarks-bar.tsx): Apps, Chats and Files as drop-downs, a
 * line, then the bar's bookmarks (`items`: [mark HTML, name]; the scenario's Competitors
 * folder, Notion pricing and Hacker News), » when `more` of them don't fit, and All
 * Bookmarks after a line at the right. `bleeds` leaves off its rule and ground, as on
 * the web's start.
 * (checked 2026-12-24)
 */
const bookmarksBar = ({ items = BAR_BOOKMARKS, more = false, bleeds = false } = {}) => `
  <div class="flex h-8 shrink-0 items-center gap-1 px-1.5 ${bleeds ? "" : "border-b border-border bg-background"}">
    ${barDrop(`<i class="ph ph-shapes text-[14px] text-foreground/70"></i>`, "Apps")}${barDrop(`<i class="ph ph-chats text-[14px] text-foreground/70"></i>`, "Chats")}${barDrop(fileMark("folder", "text-[13px]"), "Files")}
    <span class="mx-1 h-4 w-px shrink-0 bg-border"></span>
    <div class="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">${items.map(([m, n]) => barBookmark(m, n)).join("")}</div>
    ${more ? `<span class="grid h-6 w-6 shrink-0 place-items-center text-foreground/70"><i class="ph ph-caret-double-right text-[13px]"></i></span>` : ""}
    <span class="mx-1 h-4 w-px shrink-0 bg-border"></span>
    ${barBookmark(`<i class="ph ph-folder text-[14px] text-foreground/60"></i>`, "All Bookmarks")}
  </div>`;

/**
 * A side of pages, inside its card. `tabs` (tab objects, a site's `{ site }` usually,
 * `sound: true` on one that plays) with `active` up; one tab alone draws no strip.
 * `url` overrides the address ("host/path"); `body` replaces the page (PAGES[site]()
 * by default) and `over` lies over it (pageHang, pageQuestion, pageGlow);
 * `bookmarks` turns the bar on (an object passes bookmarksBar's options). `toggle` draws the sidebar toggle at the side's top
 * left (the sidebar hidden, or the group's first side); `name` the group's name chip;
 * `end` closes the strip or the lone row, as sideEnd's, after + (`plus` false leaves
 * + off a lone row). `field` passes addressField's options (app, focus, typed, star,
 * sound); `controls` the page's own on the row (an app page's search and ⋯); `chat` false
 * leaves Chat off a page's row (a side beside a chat);
 * `extensions` the pinned extensions' marks (null folds them all), `shield` ad blocking's (false where a
 * narrow row folds it), `forward` false where a narrow row folds forward.
 */
const pageSide = ({ tabs = [{ site: "zendesk" }], active = 0, url, body, over = "", bookmarks = false, toggle = false, name = "", end = "panel", plus = true, field = {}, controls = "", chat = true, extensions = [], shield = true, forward = true } = {}) => {
  const t = tabs[active];
  const lone = tabs.length === 1 && !name;
  const lead = lone && toggle ? sidebarToggle : "";
  const trail = lone ? `${plus ? bareGlyph("plus") : ""}${sideEnd(end)}` : "";
  const isStart = Boolean(t?.browser);
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${lone ? "" : tabStrip({ tabs, active, toggle, name, end })}
    ${toolbarRow(t, { lead, trail, field: { url, sound: t?.sound, ...field }, controls, chat, extensions, shield, forward })}
    ${bookmarks ? bookmarksBar({ bleeds: isStart, ...(typeof bookmarks === "object" ? bookmarks : {}) }) : ""}
    <div class="relative min-h-0 flex-1 overflow-hidden ${t?.site || t?.file ? "bg-white" : "bg-background"}">${body ?? (t?.site ? PAGES[t.site]() : "")}${over}</div>
  </div>`;
};

/** A start page's shelf (PageSection): its quiet name on a hairline running to the column's edge (a caret after a name that `opens` its own page), and `inner` 16px under it. */
const pageSection = (title, inner, { opens = false } = {}) =>
  `<section><div class="-my-2 flex h-10 items-center gap-3"><h2 class="flex shrink-0 items-center gap-0.5 text-[13px] font-medium text-muted-foreground">${title}${opens ? `<i class="ph ph-caret-right text-[12px] opacity-60"></i>` : ""}</h2><span class="h-px flex-1 bg-border"></span></div><div class="mt-4">${inner}</div></section>`;

/**
 * The panel the web's start shows while there are no bookmarks (NoBookmarksPanel): a
 * bookmark's plate with the brand's ribbon and two fanned behind it, No bookmarks yet,
 * and how the star at the address's end keeps one.
 */
const noBookmarksPanel = () =>
  `<div class="flex flex-col items-center rounded-2xl bg-black/2 px-6 pt-10 pb-11"><div class="relative mb-5 grid size-16 place-items-center"><span class="absolute size-13 -translate-x-4.5 -rotate-12 rounded-xl bg-card/80 shadow-xs ring-1 ring-[color-mix(in_oklab,var(--color-border)_70%,var(--color-card))]"></span><span class="absolute size-13 translate-x-4.5 rotate-12 rounded-xl bg-card/80 shadow-xs ring-1 ring-[color-mix(in_oklab,var(--color-border)_70%,var(--color-card))]"></span><span class="relative grid size-16 place-items-center overflow-hidden rounded-2xl bg-card shadow-md ring-1 ring-[color-mix(in_oklab,var(--color-border)_70%,var(--color-card))]"><i class="ph ph-globe text-[28px] text-muted-foreground/45"></i><svg class="absolute top-0 right-3 h-4.5 w-3.5 fill-brand-400" viewBox="0 0 14 18"><path d="M0 0h14v18l-7-4.5L0 18z"/></svg></span></div><p class="text-sm font-medium text-foreground/80">No bookmarks yet</p><p class="mt-1.5 text-center text-[13px] leading-6 text-balance text-muted-foreground">Press<span class="mx-1 inline-grid size-5 place-items-center rounded-md bg-card align-middle shadow-xs ring-1 ring-border"><i class="ph ph-star text-[14px] text-foreground/70"></i></span>at the end of an address to bookmark a website</p></div>`;

/**
 * The web's start, a tab with no page (web-start.tsx), in the Apps page's 1024px
 * column under the bookmarks bar: the person's `apps` (mark HTML and name pairs) on a
 * line under Apps, the no-bookmarks panel while there are none (`noBookmarks`), the
 * sites visited most (`frequent`: SITES keys) as white cards, then Recent pages
 * (`recent`: SITES keys) as gray cards at least 320px wide. With none of them it says
 * No websites yet. `importFrom` (Chrome, Microsoft Edge or Brave) is the offer to import
 * that browser's bookmarks (browser-import-row.tsx), a row with the panel's fill, its
 * close button first, 12px under the no-bookmarks panel
 * and in the same place, over the history, once there are bookmarks. Drawn inside pageSide as its `body`, with `tabs` holding
 * `{ browser: true }`.
 */
const webStart = ({ recent = ["zendesk"], frequent = [], apps = [], noBookmarks = false, importFrom = "" } = {}) => {
  const importRow = importFrom
    ? `<div class="flex items-center gap-2.5 rounded-2xl bg-black/2 py-3 pr-3 pl-2.5"><span class="grid size-8 place-items-center text-muted-foreground"><i class="ph ph-x text-[14px]"></i></span><span class="grid size-5.5 shrink-0 place-items-center">${brand({ Chrome: "googlechrome", "Microsoft Edge": "microsoftedge", Brave: "brave" }[importFrom], "size-4.5")}</span><span class="min-w-0 flex-1 truncate text-[13px] font-medium">Import bookmarks from ${importFrom}</span>${button("Import", { tone: "secondary", size: "sm" })}</div>`
    : "";
  const shelves = [
    apps.length
      ? pageSection(
          "Apps",
          `<div class="-mt-1 -ml-3 flex flex-wrap gap-1">${apps.map(([mark, name]) => `<span class="flex w-16.5 shrink-0 flex-col items-center gap-1.5 rounded-xl py-1.5"><span class="grid size-10 place-items-center rounded-xl bg-white shadow-xs ring-1 ring-black/5">${mark}</span><span class="block max-w-full truncate px-0.5 text-[11px] leading-tight text-muted-foreground">${name}</span></span>`).join("")}</div>`,
          { opens: true },
        )
      : "",
    noBookmarks || importRow ? `<div class="space-y-3">${noBookmarks ? noBookmarksPanel() : ""}${importRow}</div>` : "",
    !noBookmarks && !frequent.length && !recent.length
      ? `<div class="flex flex-col items-center gap-1 pt-10 text-center"><p class="text-sm font-medium">No websites yet</p><p class="text-[13px] text-muted-foreground">Websites you visit show up here.</p></div>`
      : "",
    frequent.length
      ? pageSection(
          "Frequently visited",
          `<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-3">${frequent.map((k) => `<div class="flex min-w-0 flex-col items-start gap-3 rounded-xl border border-border bg-card p-4">${SITES[k].mark("size-7 text-[11px]")}<span class="w-full min-w-0"><span class="block truncate text-[13px] font-medium">${SITES[k].title.split(" · ").at(-1)}</span><span class="mt-1 block truncate text-xs text-muted-foreground">${SITES[k].host}</span></span></div>`).join("")}</div>`,
        )
      : "",
    recent.length
      ? pageSection(
          "Recent pages",
          `<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-2">${recent.map((k) => `<div class="flex min-h-16 items-center gap-2.5 rounded-lg bg-accent/60 px-3 py-2.5">${SITES[k].mark("size-4 text-[8px]")}<div class="min-w-0"><div class="truncate text-[13px] font-medium">${SITES[k].title}</div><div class="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">${SITES[k].host}<span>·</span>6 minutes ago</div></div></div>`).join("")}</div>`,
        )
      : "",
  ].filter(Boolean);
  return `<div class="h-full overflow-hidden"><div class="mx-auto w-full max-w-5xl space-y-10 px-10 pt-10 pb-14">${shelves.join("")}</div></div>`;
};

/**
 * The Bookmarks page's body (bookmarks-page.tsx): the bookmarks as an outline in one
 * white card, 24px in: the bar's folders and bookmarks, then All Bookmarks (its own
 * mark) opened. `rows` are [depth, kind, name, detail, open] (kind folder, or a mark's
 * HTML). Its name, ⋯ and Search bookmarks are on the tab's row: pass pageSide
 * `field: BOOKMARKS_FIELD` and `controls: barSearchField("Search bookmarks")`.
 * (checked 2026-12-24)
 */
const bookmarksPage = ({ rows = BOOKMARK_ROWS } = {}) => `
  <div class="h-full overflow-hidden bg-background px-6 py-4">
    <div class="rounded-xl border border-border bg-card p-2">${rows
      .map(
        ([depth, kind, name, detail, open]) =>
          `<div class="flex min-h-10 items-center gap-3 rounded-lg px-2.5 ${depth ? "ml-7.5" : ""}">${kind === "folder" ? `<span class="-mr-1.5 grid size-4 shrink-0 place-items-center text-foreground/50"><i class="ph ph-caret-right text-[14px] ${open ? "rotate-90" : ""}"></i></span>` : ""}<span class="grid size-5 shrink-0 place-items-center">${kind === "folder" ? `<i class="ph ph-${name === "All Bookmarks" ? "bookmarks" : "folder-simple"} text-[16px] text-foreground/60"></i>` : kind}</span><span class="flex min-w-0 flex-1 items-center gap-3"><span class="min-w-0 shrink truncate text-sm">${name}</span><span class="min-w-0 truncate text-[13px] text-muted-foreground">${detail}</span></span></div>`,
      )
      .join("")}</div>
  </div>`;

/** The Bookmarks page's words on the tab's row: its mark and name, then ⋯. */
const BOOKMARKS_FIELD = { chip: `<i class="ph ph-bookmarks-simple text-[14px]"></i>Bookmarks`, menu: "dots-three" };

/**
 * The star's card (bookmark-star.tsx), 320px, 8px under the star with its right edge
 * at the star's: the site's mark and `title` ("Edit bookmark" for one kept, "Add
 * bookmark" for one just made), Name and Folder, Remove and Done. Placed in the
 * window's pixels.
 */
const starCard = ({ site = "intercom", title = "Edit bookmark", name = "Intercom pricing", folder = "Competitors", left = 468, top = 47, ...at } = {}) =>
  popover(
    `<div class="flex flex-col gap-4"><div class="flex items-center gap-2 text-sm font-semibold"><span class="grid size-4 place-items-center">${SITES[site].mark("size-3.5 text-[7px]")}</span>${title}</div><div class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 text-[13px]"><span class="text-muted-foreground">Name</span>${textField({ value: name, h: 8, focus: true })}<span class="text-muted-foreground">Folder</span>${selectBox(folder, { icon: "folder-simple" })}</div><div class="flex justify-end gap-2">${button("Remove", { tone: "outline", size: "sm" })}${button("Done", { tone: "brand", size: "sm" })}</div></div>`,
    { left, top, ...at, w: 320, p: 4 },
  );

/**
 * Ad blocking's card under the shield (ad-blocking-panel.tsx), 320px: the shield, Block
 * ads and trackers over the page's `site`, its switch (`on`), the hosts `blocked` on
 * the page under their count, and Ad blocking settings. Placed in the window's pixels
 * by its `left` and `top`.
 */
const adBlockCard = ({ site = "intercom.com", on = true, blocked = ["doubleclick.net", "googletagmanager.com", "facebook.net"], left = 500, top = 48, ...at } = {}) =>
  popover(
    `<div class="text-sm"><div class="flex items-center gap-3 px-4 pt-3.5 pb-3">${shieldMark(on, "size-7")}<div class="min-w-0 flex-1"><div class="font-medium">Block ads and trackers</div><div class="truncate text-xs text-muted-foreground">${site}</div></div>${toggle(on)}</div>${
      on && blocked.length
        ? `<div class="mx-3 mb-1.5 overflow-hidden rounded-lg border border-border"><div class="flex items-center justify-between px-3 pt-2.5 pb-1 text-xs text-muted-foreground"><span>Blocked on this page</span><span>${blocked.length}</span></div><div class="pb-2">${blocked.map((h) => `<div class="truncate px-3 py-0.5 text-[13px]">${h}</div>`).join("")}</div></div>`
        : !on
          ? `<div class="mx-3 mb-1.5 rounded-lg border border-border px-3 py-2.5 text-[13px] text-muted-foreground">Blocking stays on for other sites.</div>`
          : ""
    }<div class="px-1.5 pb-1.5"><div class="flex h-9 items-center gap-3 rounded-md px-2.5"><i class="ph ph-gear-six text-[16px] text-muted-foreground"></i><span class="flex-1">Ad blocking settings</span><i class="ph ph-caret-right text-[12px] text-muted-foreground/70"></i></div></div></div>`,
    { left, top, ...at, w: 320, p: 0 },
  );

/** The surface of a question over a page (dialog-surface.ts, OverPage), centered on it: `inner` in a card `w` wide at most. */
const overPage = (w, inner) =>
  `<div class="absolute inset-0 z-20 flex items-center justify-center p-6"><div class="w-full space-y-4 rounded-2xl border border-border bg-popover p-5 shadow-dialog" style="max-width:${w}px">${inner}</div></div>`;

/** The question over a page that stopped answering (browser-page-hang.tsx): This page isn’t responding, what each choice does, Reload and Wait. An `over` for pageSide. */
const pageHang = ({ site = "intercom.com" } = {}) =>
  overPage(
    340,
    `<div class="space-y-1 text-sm"><p class="font-semibold">This page isn’t responding</p><p class="text-muted-foreground">You can wait for ${site} to respond, or reload the page. Reloading loses anything you typed on it.</p></div><div class="flex justify-end gap-2">${button("Reload", { tone: "outline" })}${button("Wait", { tone: "brand" })}</div>`,
  );

/**
 * A page's own question over it (browser-page-dialog.tsx), centered: From “site”: and
 * its `message`, Cancel and OK. `leave` asks before the page goes (Stay on Page, and
 * Leave Page with `keys`, the close or quit keys that leave on a second press).
 */
const pageQuestion = ({ site = "intercom.com", message = "", leave = false, keys = "⌘W" } = {}) =>
  overPage(
    leave && keys ? 320 : 288,
    `<div class="space-y-1 text-sm"><p class="font-semibold">From “${site}”:</p><p>${leave ? "Are you sure you want to leave this page?" : message}</p></div><div class="flex gap-2 *:flex-1">${button(leave ? "Stay on Page" : "Cancel", { tone: "secondary" })}${button(`${leave ? "Leave Page" : "OK"}${leave && keys ? ` ${buttonKeys(keys)}` : ""}`, { tone: "brand" })}</div>`,
  );

/**
 * What a tab shows in place of a page it has none of (page-error-layout.tsx), as pageSide's
 * `body`: a column on the address field's left edge (`left`, from the side's edge) with an
 * icon, a heading, `line`, the error's `code`, then `actions`, the first filled. The
 * defaults are a site that refused to connect. A page that keeps crashing has the heading
 * "This page keeps crashing"; no internet has the icon "wifi-slash"; a refused certificate
 * (`warning`, the icon "warning") is red and offers Go back and Advanced.
 */
const pageProblem = ({
  heading = "This site can’t be reached",
  line = "intercom.com refused to connect.",
  code = "ERR_CONNECTION_REFUSED",
  icon = "warning-circle",
  actions = ["Reload", "Send feedback"],
  warning = false,
  left = 132,
} = {}) =>
  `<div class="absolute inset-0 bg-card"><div class="flex max-w-160 flex-col items-start pt-24 pr-6 pb-6 text-sm" style="margin-left:${left}px"><i class="ph ph-${icon} text-[32px] ${warning ? "text-destructive" : "text-muted-foreground"}"></i><h2 class="mt-4 text-xl/7 font-semibold text-foreground">${heading}</h2>${line || code ? `<div class="mt-2 space-y-2 text-muted-foreground">${line ? `<p>${line}</p>` : ""}${code ? `<p class="font-mono text-xs">${code}</p>` : ""}</div>` : ""}<div class="mt-6 flex flex-wrap items-center gap-2">${actions.map((a, i) => button(a, { size: "sm", tone: i ? "ghost-muted" : "brand" })).join("")}</div></div></div>`;

/**
 * The agent's glow over a page it is using (page-agent-overlay.tsx): a brand glow
 * inside the page's edges (amber with `waiting`, while it waits on the person), and
 * with `chip` the pill at the page's foot, Instrument is using this page, and its ×.
 * (checked 2026-12-24)
 */
const pageGlow = ({ waiting = false, chip = true } = {}) =>
  `<div class="pointer-events-none absolute inset-0 z-10" style="box-shadow: inset 0 0 56px 10px color-mix(in oklab, var(--color-${waiting ? "warning" : "brand"}-500) ${waiting ? 45 : 75}%, transparent)">${
    chip && !waiting
      ? `<div class="absolute inset-x-0 bottom-4 flex justify-center"><div class="flex h-8 items-center gap-1 rounded-full border border-border bg-background/95 pr-1 pl-3 text-[12.5px] shadow-md"><i class="ph ph-cursor-click text-[14px] text-muted-foreground"></i><span class="pr-1.5 text-foreground/80">Instrument is using this page</span><span class="h-4 w-px bg-border"></span><span class="grid size-6 place-items-center rounded-full"><i class="ph ph-x text-[14px]"></i></span></div></div>`
      : ""
  }</div>`;

/**
 * The toolbar's ⋮ menu (browser-page-menu.tsx): Open in Browser Tab (`chatPage`, a
 * chat's page), History and Bookmarks, Clear Browsing Data…, Zoom with − 100% +, then
 * the page's own commands and Open in the default browser, Extensions, View As, Hard
 * Reload and Developer Tools. `bookmarks` hangs
 * the Bookmarks submenu (bookmarks-submenu.tsx) out to its left. Placed by its `left`
 * and `top` in the window's pixels.
 */
const pageMenu = ({ left = 1042, top = 88, bookmarks = false, chatPage = true, ...at } = {}) =>
  menu(
    [
      ...(chatPage ? [{ icon: "browsers", label: "Open in Browser Tab" }, "rule"] : []),
      { icon: "clock-counter-clockwise", label: "History", sub: true },
      { icon: "bookmark-simple", label: "Bookmarks", sub: true, on: bookmarks },
      { icon: "broom", label: "Clear Browsing Data…" },
      "rule",
      { icon: "magnifying-glass-plus", label: `Zoom<span class="float-right flex items-center gap-3 text-foreground/70"><i class="ph ph-minus text-[14px]"></i>100%<i class="ph ph-plus text-[14px]"></i></span>` },
      "rule",
      { icon: "printer", label: "Print…", keys: "⌘P" },
      { icon: "magnifying-glass", label: "Find in Page", keys: "⌘F" },
      { icon: "arrow-line-down", label: "Save Page As…", keys: "⌘S" },
      { icon: "copy", label: "Copy Link" },
      { icon: "export", label: "Share…" },
      { icon: brand("safari", "size-4"), label: "Open in Safari" },
      "rule",
      { icon: "puzzle-piece", label: "Extensions", sub: true },
      "rule",
      { icon: "device-mobile", label: "View As", sub: true },
      { icon: "arrow-clockwise", label: "Hard Reload", keys: "⇧⌘R" },
      { icon: "terminal-window", label: "Developer Tools" },
    ],
    { left, top, ...at, w: 224 },
  ) +
  (bookmarks
    ? menu(
        [
          { icon: "star", label: "Bookmark This Tab…", keys: "⌘D" },
          { icon: `<span class="w-4"></span>`, label: "Bookmark All Tabs…", keys: "⇧⌘D" },
          { icon: `<span class="w-4"></span>`, label: "Show Bookmarks Bar" },
          { icon: "bookmarks", label: "Bookmark Manager", keys: "⌥⌘B" },
          "rule",
          { icon: "folder-simple", label: "Competitors", sub: true },
          ...BAR_BOOKMARKS.slice(1).map(([m, n]) => ({ icon: m, label: n })),
        ],
        { left: left - 238, top: top + 76, w: 240 },
      )
    : "");
