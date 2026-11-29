// ---- Files ------------------------------------------------------------------------
// Files as a tab in a tab group (files-screen.tsx, extend/file-system.tsx), measured off
// tg-files-in-place and tg-files-beside-chat (2026-11-29). Its top row is the toolbar
// row (omnibar.js) with the Files chip and the folder's path in the address field; under
// it Files' own 44px bar: the sidebar toggle over the 175px places, then the view menu,
// sort, more and search framed at the right. A narrow side folds the bar to the toggle,
// more and search, and drops the places. Columns is the view a new tab opens on.

/** The views as Files names them, in its menu's order: [key, label, icon]. */
const FILE_VIEWS = [
  ["icons", "Grid", "grid-four"],
  ["table", "Table", "list-bullets"],
  ["columns", "Columns", "columns"],
  ["list", "List", "rows"],
];

/** A framed 32px control on Files' bar (TOOL_SURFACE), as Files draws the view menu, sort, more and search. */
const filesBtn = (inner) =>
  `<span class="flex min-w-8 shrink-0 items-center justify-center gap-1 px-1.5 ${TOOL_SURFACE}">${inner}</span>`;

/**
 * Files' own 44px bar under the toolbar row: the sidebar toggle (over the places when
 * `side`), then at the right the view menu (`view`'s icon and a caret), sort, more and
 * Search framed. `narrow` folds it to the toggle, more and search; `search` (the words,
 * or true for an empty field) draws the search pressed.
 */
const filesBar = ({ view = "columns", side = true, narrow = false, search, ph = "Search Instrument" } = {}) => {
  const icon = (FILE_VIEWS.find(([k]) => k === view) ?? FILE_VIEWS[2])[2];
  const field = `<span class="flex h-8 ${narrow ? "w-40" : "w-[170px]"} shrink-0 items-center gap-1.5 px-2.5 text-[13px] ${TOOL_SURFACE} ${search ? "ring-2 ring-foreground/25" : ""}"><i class="ph ph-magnifying-glass text-[14px] text-muted-foreground"></i><span class="min-w-0 flex-1 truncate ${search && search !== true ? "text-foreground" : "text-muted-foreground"}">${search && search !== true ? search : narrow ? "Search" : ph}</span></span>`;
  return `
  <div class="flex h-11 shrink-0 items-center gap-1.5 pr-1.5">
    <div class="flex h-full shrink-0 items-center ${side ? "w-[175px] border-r border-border" : ""} px-1.5">${bareGlyph("sidebar-simple")}</div>
    <span class="flex-1"></span>
    ${narrow ? "" : `${filesBtn(`<i class="ph ph-${icon} text-[16px]"></i><i class="ph ph-caret-down text-[10px] text-muted-foreground"></i>`)}${filesBtn(`<i class="ph ph-arrows-down-up text-[16px]"></i><i class="ph ph-caret-down text-[10px] text-muted-foreground"></i>`)}`}
    ${filesBtn(`<i class="ph ph-dots-three text-[16px]"></i>`)}${field}
  </div>`;
};

/**
 * The 175px places (favorite-places.ts): the Instrument folder in its teal, then
 * Favorites (the home folder and the folders the person pinned, `places`), then
 * Locations (This Mac, iCloud Drive, the disks). `on` is the place shown.
 */
const finderSidebar = ({
  on = "Instrument",
  places = ["mac-user", "code", "Desktop", "Documents", "Downloads", "Applications"],
  disks = ["Macintosh HD"],
} = {}) => {
  const item = (icon, name) =>
    `<div class="flex h-7 items-center gap-2 rounded-lg px-2 ${name === on ? "bg-foreground/8" : ""}">${icon}<span class="truncate">${name}</span></div>`;
  const icon = (i) => `<i class="ph ph-${i} shrink-0 text-[15px] text-muted-foreground"></i>`;
  const placeIcon = (n) => (n === "mac-user" ? icon("house") : fileMark("folder", "text-[15px]"));
  return `
  <div class="w-[175px] shrink-0 border-r border-border px-2 pt-2 text-[14px]">
    ${item(fileMark("output", "text-[15px]"), "Instrument")}
    <div class="px-2 pt-3 pb-1 text-[12px] text-muted-foreground">Favorites</div>
    ${places.map((n) => item(placeIcon(n), n)).join("")}
    <div class="px-2 pt-3 pb-1 text-[12px] text-muted-foreground">Locations</div>
    ${item(icon("desktop"), "This Mac")}
    ${item(icon("cloud"), "iCloud Drive")}
    ${disks.map((d) => item(icon("hard-drive"), d)).join("")}
  </div>`;
};

/** A row's fill: the picked one in brand-500 with white ink, else every other row a faint stripe. */
const rowFill = (i, pick) => (i === pick ? "bg-brand-500 text-white" : i % 2 ? "bg-foreground/[0.035]" : "");

/** Empty stripes running on down the pane under a listing, the way Table draws its rows to the foot. */
const stripes = (from, count, h = "h-6") =>
  Array.from({ length: count }, (_, j) => `<div class="mx-1 ${h} rounded-md ${(from + j) % 2 ? "bg-foreground/[0.035]" : ""}"></div>`).join("");

/**
 * Table: Name, Date Modified, Size and Kind over 24px striped rows, a folder led by its
 * disclosure caret, the stripes running to the pane's foot (`fill` rows of them).
 * Rows are [kind, name, modified, size] (FOLDER_ROWS); `pick` is the picked row, `cols`
 * false keeps only Name, for a narrow pane.
 */
const finderTable = (rows = FOLDER_ROWS, { pick = -1, cols = true, fill = 18 } = {}) => {
  const tpl = cols ? "1fr 176px 90px 140px" : "1fr";
  return `
  <div class="text-[13px]">
    <div class="grid h-7 items-center border-b border-border px-3 text-[12px] text-muted-foreground" style="grid-template-columns:${tpl}"><span class="pl-6 font-medium text-foreground">Name <i class="ph ph-caret-up text-[9px]"></i></span>${cols ? `<span class="border-l border-border pl-2">Date Modified</span><span class="border-l border-border pr-2 text-right">Size</span><span class="border-l border-border pl-2">Kind</span>` : ""}</div>
    <div class="pt-0.5">
    ${rows
      .map(([k, n, d, sz], i) => {
        const dim = i === pick ? "" : "text-muted-foreground";
        return `<div class="mx-1 grid h-6 items-center rounded-md px-2 ${rowFill(i, pick)}" style="grid-template-columns:${tpl}"><span class="flex min-w-0 items-center gap-1.5">${k === "folder" ? `<i class="ph ph-caret-right w-3 text-[10px] ${dim}"></i>` : `<span class="w-3"></span>`}${fileMark(k)}<span class="truncate">${n}</span></span>${cols ? `<span class="${dim}">${d}</span><span class="pr-2 text-right ${dim}">${sz}</span><span class="truncate pl-2 ${dim}">${KIND_TEXT[k]}</span>` : ""}</div>`;
      })
      .join("")}
    ${stripes(rows.length, fill)}
    </div>
  </div>`;
};

/** A file's picture on a small white page: the page itself where the kit has one (PAGES), else grey bars. `w` is the page's width in px, 3:4. */
const fileThumb = (name, { w = 30 } = {}) => {
  const key = Object.keys(FILES).find((k) => FILES[k].title === name);
  const h = Math.round((w * 4) / 3);
  const inner =
    key && PAGES[key]
      ? `<div class="absolute top-0 left-0 origin-top-left" style="width:400px;height:533px;transform:scale(${w / 400})">${PAGES[key]()}</div>`
      : `<div class="space-y-[2px] p-[3px]">${["70%", "45%", "60%"].map((x) => `<div class="h-px bg-gray-300" style="width:${x}"></div>`).join("")}</div>`;
  return `<span class="relative block shrink-0 overflow-hidden rounded-[2px] bg-white shadow-xs ring-1 ring-black/10" style="width:${w}px;height:${h}px">${inner}</span>`;
};

/**
 * List: a 52px row per item, a folder's big mark and name, a file's picture with its title
 * over its mark and name (a file with no title says its name over its kind), and the
 * modified time at the right, striped and rounded like Table's rows.
 */
const finderList = (rows = FOLDER_ROWS, { pick = -1 } = {}) => `
  <div class="flex flex-col gap-0.5 p-1 text-[13px]">
    ${rows
      .map(([k, n, d, , title], i) => {
        const dim = i === pick ? "text-white/80" : "text-muted-foreground";
        const face =
          k === "folder"
            ? `<span class="grid w-[30px] shrink-0 place-items-center">${fileMark("folder", "text-[28px]")}</span><span class="min-w-0 flex-1 truncate text-[14px]">${n}</span>`
            : `${fileThumb(n)}<span class="flex min-w-0 flex-1 flex-col"><span class="truncate text-[14px]">${title || n}</span><span class="flex items-center gap-1 text-[12px] ${dim}">${fileMark(k, "text-[12px]")}<span class="truncate">${title ? n : KIND_TEXT[k]}</span></span></span>`;
        return `<div class="flex h-[50px] items-center gap-3 rounded-md px-2 ${rowFill(i, pick)}">${face}<span class="shrink-0 text-[13px] ${dim}">${d}</span></div>`;
      })
      .join("")}
  </div>`;

/** Grid: a tile per item, the folder's mark or the file's picture over its name in two lines. */
const finderGrid = (rows = FOLDER_ROWS, { pick = -1 } = {}) => `
  <div class="flex flex-wrap content-start gap-x-1 gap-y-3 p-3 text-[12px]">
    ${rows
      .map(
        ([k, n], i) =>
          `<div class="flex w-[107px] flex-col items-center gap-1.5 text-center"><span class="grid h-[68px] w-[84px] place-items-center rounded-lg ${i === pick ? "bg-foreground/8 ring-2 ring-foreground/15" : ""}">${k === "folder" ? fileMark("folder", "text-[58px]") : fileThumb(n, { w: 48 })}</span><span class="line-clamp-2 max-w-full rounded px-1 leading-4 break-words ${i === pick ? "bg-brand-500 text-white" : ""}">${n}</span></div>`,
      )
      .join("")}
  </div>`;

/**
 * Columns: a 240px column per folder along the path, 28px rows, a folder's chevron at its
 * end; `cols` are [{ rows, pick }] (rows as FOLDER_ROWS'), and `preview` puts a file's
 * picture and Information after the last column.
 */
const finderColumns = (cols = [{ rows: FOLDER_ROWS }], { preview = "" } = {}) => `
  <div class="flex h-full text-[13px]">
    ${cols
      .map(
        ({ rows, pick = -1 }) => `
      <div class="w-[240px] shrink-0 border-r border-border p-1 pt-2 text-[14px]">${rows
        .map(
          ([k, n], i) =>
            `<div class="flex h-7 items-center gap-2 rounded-md px-2 ${i === pick ? "bg-brand-500 text-white" : ""}">${fileMark(k, "text-[14px]")}<span class="min-w-0 flex-1 truncate">${n}</span>${k === "folder" ? `<i class="ph ph-caret-right text-[11px] ${i === pick ? "" : "text-muted-foreground"}"></i>` : ""}</div>`,
        )
        .join("")}</div>`,
      )
      .join("")}
    ${preview ? `<div class="flex min-w-0 flex-1 flex-col items-center px-8 pt-4 text-center">${fileThumb(preview, { w: 300 })}<div class="mt-4 text-[14px] font-medium">${preview}</div><div class="text-[12px] text-muted-foreground">${KIND_TEXT[(FOLDER_ROWS.find((r) => r[1] === preview) || ["html"])[0]]} - 40 KB</div><div class="mt-5 w-full max-w-[580px] border-t border-border pt-3 text-left text-[12px]"><div class="mb-1 font-medium">Information</div><div class="flex justify-between text-muted-foreground"><span>Created</span><span>Oct 31, 2026 at 9:52 AM</span></div><div class="flex justify-between text-muted-foreground"><span>Modified</span><span>Today at 9:58 AM</span></div></div></div>` : ""}
  </div>`;

/** The count Files shows under a listing, on a 24px foot: how many, or how many of them are picked. */
const filesFoot = (n, { picked = 0 } = {}) =>
  `<div class="flex h-6 shrink-0 items-center justify-center border-t border-border text-[11px] text-muted-foreground">${picked ? `${picked} of ${n} selected` : `${n} ${n === 1 ? "item" : "items"}`}</div>`;

/**
 * Files as a side of a tab group, inside its card: the toolbar row (the address field on
 * `crumbs`, the folder last), Files' bar, then the places (`side`) beside the folder in
 * `view` (columns | table | list | icons), and the count at the foot. `rows` another
 * folder's rows; `pick` a row picked; `search` presses the bar's search. `toggle` draws
 * the sidebar toggle before the toolbar (the side is the group's first); `end` closes
 * the row: "panel" (+ and the side panel toggle), "close" (+ and ×, beside a chat) or
 * HTML. `narrow` folds the bar, drops the places and folds the crumbs, as a side beside
 * a chat draws them. `body` replaces the folder's view.
 */
const filesSide = ({
  crumbs = ["mac-user", "Instrument"],
  rows = FOLDER_ROWS,
  view = "columns",
  pick = -1,
  side,
  search,
  toggle = false,
  end = "panel",
  narrow = false,
  body,
  field = {},
} = {}) => {
  const hasSide = side ?? !narrow;
  const trail = `${bareGlyph("plus")}${end === "panel" ? bareGlyph("sidebar-simple", { cls: "-scale-x-100" }) : end === "close" ? bareGlyph("x") : end}`;
  const shown =
    body ??
    (view === "list"
      ? finderList(rows, { pick })
      : view === "icons"
        ? finderGrid(rows, { pick })
        : view === "table"
          ? finderTable(rows, { pick })
          : finderColumns([{ rows, pick }]));
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${toolbarRow({ folder: crumbs[crumbs.length - 1] }, { lead: toggle ? bareGlyph("sidebar-simple") : "", trail, field: { crumbs, fold: narrow ? crumbs.length - 1 : 0, chat: !narrow, openWith: narrow ? "" : undefined, ...field } })}
    ${filesBar({ view, side: hasSide, narrow, search })}
    <div class="flex min-h-0 flex-1">
      ${hasSide ? finderSidebar({ on: crumbs[crumbs.length - 1] }) : ""}
      <div class="relative flex min-w-0 flex-1 flex-col"><div class="relative min-h-0 flex-1 overflow-hidden">${shown}</div>${filesFoot(rows.length, { picked: pick >= 0 ? 1 : 0 })}</div>
    </div>
  </div>`;
};

/** The sort menu (Sort by, Group by, Show hidden files), hung from the sort button. */
const sortMenu = ({ sort = "Name", group = "None", left = 282, top = 88 } = {}) =>
  menu(
    [
      { head: "Sort by" },
      ...["Name", "Kind", "Date created", "Date modified", "Size"].map((l) => ({ label: l, dot: l === sort })),
      "rule",
      { head: "Group by" },
      ...["None", "Kind", "Date modified", "Date created", "Size"].map((l) => ({ label: l, dot: l === group })),
      "rule",
      { label: "Show hidden files" },
    ],
    { left, top, w: 176 },
  );

/** The search's Show only menu: the kinds the folder has, each with its mark. */
const kindMenu = ({ kinds = ["folder", "html", "md", "csv"], left = 256, top = 88 } = {}) =>
  menu([{ head: "Show only" }, ...kinds.map((k) => ({ icon: fileMark(k, "text-[14px]"), label: k === "folder" ? "Folder" : KIND_TEXT[k] }))], { left, top, w: 226 });

/**
 * A file alone in its tab (file-screen.tsx), inside its card: the toolbar row with the
 * file's path (`crumbs`, the file last) in the address field, a 44px bar with Files'
 * sidebar toggle and the framed ⋮, then the file itself (`body`, its page from PAGES
 * by default). `file` is a FILES key; `toggle` and `end` as filesSide's.
 */
const fileSide = ({ file = "board", crumbs, body, toggle = false, end = "panel", field = {} } = {}) => {
  const path = crumbs ?? ["Instrument", FILES[file].title];
  const trail = `${bareGlyph("plus")}${end === "panel" ? bareGlyph("sidebar-simple", { cls: "-scale-x-100" }) : end === "close" ? bareGlyph("x") : end}`;
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${toolbarRow({ file }, { lead: toggle ? bareGlyph("sidebar-simple") : "", trail, field: { crumbs: path, ...field } })}
    <div class="flex h-11 shrink-0 items-center px-1.5 border-b border-border">${bareGlyph("sidebar-simple")}<span class="flex-1"></span>${toolIcon("dots-three-vertical")}</div>
    <div class="relative min-h-0 flex-1 overflow-hidden bg-white">${body ?? page({ file })}</div>
  </div>`;
};
