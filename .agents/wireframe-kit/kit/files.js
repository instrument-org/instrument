// ---- Files ------------------------------------------------------------------------
// Files as a tab in a tab group (files-screen.tsx, computer-page.tsx, file-system.tsx),
// measured off tg-files-in-place, tg-files-wide, tg-files-wide-search,
// tg-files-wide-search-open, tg-files-narrow, tg-files-narrow-searched,
// tg-files-more-menu, tg-files-no-sidebar, tg-files-beside-chat, tg-files-opened,
// tg-files-this-mac, files-table, files-list, files-grid, files-info,
// files-context-menu, file-in-tab and image-fit (2026-12-24).
// Files has no bar of its own: its view, sort and search stand at the end of the tab's
// toolbar row (toolbarRow's `controls`, omnibar.js), after the path, the star and ⋯ and
// before Chat, and the row is ruled under. How many show is the row's width
// (tab-row-folds.ts): from 800px the four views as buttons in a well, below it one view
// button with a menu, below 672px the search folds to its icon, below 512px the view and
// sort go into ⋯. The 240px places (finder-places.tsx) run down the left of a side
// 576px wide or more (use-places-sidebar.ts) on Settings' sidebar shade
// (page-sidebar.ts), the folder beside them in one of four views
// (file-system-table-view.tsx, file-system-list-view.tsx, file-system-icons-view.tsx,
// file-system-columns-view.tsx), and the status bar (file-system-status-bar.tsx) says
// the count and the disk's free space. Table drops the columns its width can't fit
// (file-system-list-columns.tsx). List keeps its rows 340px beside a preview of the
// selection once the folder is 640px wide (files-preview.tsx). This Mac is
// computer-overview.tsx; the search field and its Show only list
// file-system-search-field.tsx; sort file-system-sort-menu.tsx; ⋯ folder-menu.tsx; a
// file's right-click menu use-finder-file-actions.ts; Info file-info.tsx; a picture
// image-viewer.tsx. One tab alone in its side draws no strip (group-view.tsx). An
// iCloud app's folder reads "iCloud Drive / Obsidian / Personal" in `crumbs`, and
// Downloads opens newest first.

/** An icon Files takes from Lucide (file-system-icons.tsx): `inner` in a 24 box, a 2px line, 16px. */
const lucideIcon = (inner) =>
  `<svg class="size-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

/** The views as Files names them, in its menu's order: [key, label, icon HTML]. */
const FILE_VIEWS = [
  ["icons", "Grid", lucideIcon(`<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18M3 12h18"/>`)],
  ["table", "Table", lucideIcon(`<path d="M3 5h.01M3 12h.01M3 19h.01M8 5h13M8 12h13M8 19h13"/>`)],
  ["columns", "Columns", lucideIcon(`<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M9 3v18M15 3v18"/>`)],
  ["list", "List", lucideIcon(`<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M21 9H3M21 15H3"/>`)],
];

/** The sort button's two arrows, up then down. */
const SORT_ICON = lucideIcon(`<path d="m21 16-4 4-4-4M17 20V4M3 8l4-4 4 4M7 4v16"/>`);

/** The row widths, in px, below which Files' controls fold (tab-row-folds.ts). */
const FILES_ROW_FOLDS = { buttons: 800, search: 672, controls: 512 };

/** The places' width, in px, as wide as Settings' and History's sidebars (PLACES_BOUNDS). */
const PLACES_W = 240;

const viewIcon = (view) => (FILE_VIEWS.find(([k]) => k === view) ?? FILE_VIEWS[1])[2];

/** A plain 28px glyph on the tab's bar (TOOLBAR_ICON_BUTTON_CLASSNAME), `on` while its menu is open. */
const filesGlyph = (icon, { on = false } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-md ${on ? "bg-foreground/8 text-foreground" : "text-foreground/60"}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** An icon (HTML) and its small caret, a button with a menu (TOOLBAR_SELECT_TRIGGER_CLASSNAME): the view menu and sort. */
const filesMenuButton = (icon, { on = false } = {}) =>
  `<span class="flex h-7 shrink-0 items-center gap-1 rounded-md px-1.5 ${on ? "bg-foreground/8 text-foreground" : "text-foreground/60"}">${icon}<i class="ph ph-caret-down text-[10px] opacity-50"></i></span>`;

/** The four views as buttons in a 28px well, the one shown raised white. */
const filesViewButtons = (view) =>
  `<span class="flex h-7 shrink-0 items-center rounded-lg bg-foreground/8 p-0.5">${FILE_VIEWS.map(([k, , icon]) => `<span class="grid h-6 place-items-center rounded-md px-2.5 ${k === view ? "bg-card text-foreground shadow-xs" : "text-muted-foreground"}">${icon}</span>`).join("")}</span>`;

/**
 * The search field on the bar (FileSystemSearchField), 160px: the glass, then `words`
 * with × at the end, or "Search" and ⌘F when nothing is typed. `focus` draws it white
 * with a firmer ring, as while it has the caret.
 */
const filesSearchField = (words = "", { focus = false } = {}) =>
  `<span class="flex h-7 w-40 shrink-0 items-center gap-1 rounded-lg pr-1.5 pl-2 text-[13px] ring-1 ring-inset ${focus ? "bg-card ring-foreground/25" : "bg-[color-mix(in_oklab,var(--color-foreground)_4.5%,var(--color-background))] ring-foreground/[0.07]"}"><i class="ph ph-magnifying-glass text-[14px] text-muted-foreground"></i><span class="min-w-0 flex-1 truncate ${words ? "text-foreground" : "text-muted-foreground"}">${words || "Search"}</span>${words ? `<i class="ph ph-x text-[12px] text-muted-foreground"></i>` : focus ? "" : `<span class="text-[11px] text-muted-foreground/70">⌘F</span>`}</span>`;

/** A search folded back to a button that names it (`searchedLabel`), tinted while its results stay. */
const filesSearchedChip = (words) =>
  `<span class="flex h-7 max-w-32 min-w-0 shrink items-center gap-1.5 rounded-lg bg-primary/10 px-2 text-[13px] text-primary"><i class="ph ph-magnifying-glass text-[14px]"></i><span class="truncate">${words}</span></span>`;

/**
 * Files' controls for the end of the tab's toolbar row: the view (four buttons, or one
 * with a menu), sort, then the search, as a row `row` px wide has room for. `search` is
 * a search with the caret (true for an empty one, or the words typed); `searched` the
 * words of one the caret has left, which a row too narrow for the field folds into a
 * named button. Below 672px a search with the caret takes the view's and sort's place.
 * `open` names the control whose menu is down: "view" or "sort".
 */
const filesControls = ({ view = "table", row = 680, search, searched = "", open = "" } = {}) => {
  const field = row >= FILES_ROW_FOLDS.search;
  const typing = search !== undefined && search !== false;
  const words = typing ? (search === true ? "" : search) : searched;
  const over = !field && typing;
  const views =
    over || row < FILES_ROW_FOLDS.controls
      ? ""
      : `${row >= FILES_ROW_FOLDS.buttons ? filesViewButtons(view) : filesMenuButton(viewIcon(view), { on: open === "view" })}${filesMenuButton(SORT_ICON, { on: open === "sort" })}`;
  const find =
    field || typing ? filesSearchField(words, { focus: typing }) : words ? filesSearchedChip(words) : filesGlyph("magnifying-glass");
  return `<span class="flex shrink-0 items-center gap-1.5">${views}${find}</span>`;
};

/**
 * The 240px places (finder-places.tsx) on a page sidebar's shade, a shade darker than
 * the folder with a hairline at its edge (PAGE_SIDEBAR_CLASS): the Instrument folder in
 * its teal, then Favorites (the home folder and the folders the person keeps there,
 * `places`), then Locations (This Mac, iCloud Drive, the disks). `on` is the place shown.
 */
const finderSidebar = ({
  on = "Instrument",
  places = ["mac-user", "code", "Documents", "Desktop", "Applications", "Downloads"],
  disks = ["Macintosh HD"],
} = {}) => {
  const item = (icon, name) =>
    `<div class="flex h-7 items-center gap-2 rounded-md px-2 ${name === on ? "bg-foreground/8" : ""}"><span class="flex size-4 shrink-0 items-center justify-center">${icon}</span><span class="truncate">${name}</span></div>`;
  const icon = (i) => `<i class="ph ph-${i} text-[16px] text-muted-foreground"></i>`;
  const placeIcon = (n) => (n === "mac-user" ? icon("house") : `<span class="grid w-4.5 shrink-0 place-items-center">${fileMark("folder", "text-[14.5px]")}</span>`);
  const heading = (word) => `<p class="px-2 pb-1 text-xs font-medium text-muted-foreground">${word}</p>`;
  const list = (rows) => `<div class="flex flex-col gap-px">${rows.join("")}</div>`;
  return `
  <div class="flex w-60 shrink-0 flex-col gap-4 border-r border-foreground/7 bg-foreground/2.5 px-2 py-2 text-sm">
    ${list([item(`<span class="grid w-4.5 shrink-0 place-items-center">${fileMark("output", "text-[14.5px]")}</span>`, "Instrument")])}
    <div>${heading("Favorites")}${list(places.map((n) => item(placeIcon(n), n)))}</div>
    <div>${heading("Locations")}${list([item(icon("desktop"), "This Mac"), item(icon("cloud"), "iCloud Drive"), ...disks.map((d) => item(icon("hard-drive"), d))])}</div>
  </div>`;
};

/** Whether row `i` is picked: `pick` is an index, or an array of them. */
const isPicked = (i, pick) => (Array.isArray(pick) ? pick.includes(i) : i === pick);

/** A row's fill: the picked one in brand-500 with white ink, else every other row a faint stripe. */
const rowFill = (i, pick) => (isPicked(i, pick) ? "bg-brand-500 text-white" : i % 2 ? "bg-foreground/[0.035]" : "");

/** Empty stripes running on down the pane under a listing, the way Table draws its rows to the foot. */
const stripes = (from, count, h = "h-6") =>
  Array.from({ length: count }, (_, j) => `<div class="${h} ${(from + j) % 2 ? "bg-foreground/[0.035]" : ""}"></div>`).join("");

/** Table's columns after Name, in order: [key, label, width]; Folder stands alone in search results. */
const TABLE_COLUMNS = [
  ["modified", "Date Modified", 176],
  ["size", "Size", 88],
  ["kind", "Kind", 136],
];

/** What leads a row in Files at 16px (file-system-row-glyph.tsx): a picture itself in small, else its kind's mark. */
const rowMark = (kind) => (kind === "img" ? filePicture("size-4") : fileMark(kind, "text-[14px]"));

/**
 * A name in any Files view with what stands beside it (file-system-view.tsx): the filled
 * star of a bookmarked one (`starred`, a list of names) before it, and the cloud of a file
 * not downloaded (`cloud`, a list of names) after it.
 */
const fileName = (name, { starred = [], cloud = [], shown = name, size = "text-[14px]" } = {}) =>
  `${starred.includes(name) ? `<i class="ph ph-fill ph-star mr-1 shrink-0 self-center text-[12px] text-warning-500"></i>` : ""}<span class="min-w-0 truncate">${shown}</span>${cloud.includes(name) ? `<i class="ph ph-cloud-arrow-down ml-1.5 shrink-0 self-center ${size} text-muted-foreground"></i>` : ""}`;

/** The folders search results came from, as [kind, name, folder] (`--` for the folder searched). */
const SEARCH_ROWS = [
  ["img", "beacon-pricing.png", "Screenshots"],
  ["img", "harbor-desk-pricing.png", "Screenshots"],
  ["folder", "Help desk pricing", "Research"],
  ["md", "old-pricing-2025.md", "Archive/2025"],
  ["html", "pricing-comparison.html", "--"],
  ["md", "pricing-email-draft.md", "Research/Help desk pricing"],
  ["md", "pricing-page-faq.md", "--"],
  ["md", "pricing-tiers.md", "Research/Help desk pricing"],
];

/**
 * Table: Name and the columns a folder `w` px wide fits after Name's 200px (Date
 * Modified, Size, Kind), over 24px striped rows, a folder led by its disclosure caret,
 * the stripes running to the pane's foot (`fill` rows of them). Rows are
 * [kind, name, modified, size] (FOLDER_ROWS); `pick` is the picked row. `results` draws
 * search results instead: rows as SEARCH_ROWS, Name and Folder. `starred` and `cloud` name
 * the rows wearing a star or a cloud (fileName), as in every view here.
 */
const finderTable = (rows, { pick = -1, w = 505, fill = 26, results = false, starred, cloud } = {}) => {
  const data = rows ?? (results ? SEARCH_ROWS : FOLDER_ROWS);
  let room = w - 24 - 200;
  const cols = (results ? [["folder", "Folder", 176]] : TABLE_COLUMNS).filter(([, , cw]) => (room -= cw) >= 0);
  const tpl = ["minmax(200px,1fr)", ...cols.map(([, , cw]) => `${cw}px`)].join(" ");
  const cell = (key, [k, , d, sz], dim) =>
    key === "size"
      ? `<span class="pr-2 text-right ${dim}">${sz}</span>`
      : `<span class="truncate pl-2 ${key === "folder" ? `text-[12px] ${dim}` : dim}">${key === "modified" ? d : key === "kind" ? KIND_TEXT[k] : d}</span>`;
  return `
  <div class="text-[13px]">
    <div class="grid h-7 items-center border-b border-border px-1.5 text-[12px] text-muted-foreground" style="grid-template-columns:${tpl}"><span class="pl-6 font-medium text-foreground">Name <i class="ph ph-caret-up text-[9px]"></i></span>${cols.map(([key, label]) => `<span class="h-full border-l border-border pt-1.5 ${key === "size" ? "pr-2 text-right" : "pl-2"}">${label}</span>`).join("")}</div>
    ${data
      .map((r, i) => {
        const [k, n] = r;
        const dim = isPicked(i, pick) ? "text-white/85" : "text-muted-foreground";
        return `<div class="grid h-6 items-center ${isPicked(i, pick) ? "mx-1.5 rounded-md bg-brand-500 text-white" : `px-1.5 ${i % 2 ? "bg-foreground/[0.035]" : ""}`}" style="grid-template-columns:${tpl}"><span class="flex min-w-0 items-center gap-1.5">${k === "folder" && !results ? `<i class="ph ph-caret-right w-4 text-center text-[11px] ${dim}"></i>` : `<span class="w-4"></span>`}${rowMark(k)}<span class="flex min-w-0">${fileName(n, { starred, cloud })}</span></span>${cols.map(([key]) => cell(key, results ? [k, n, r[2]] : r, dim)).join("")}</div>`;
      })
      .join("")}
    ${stripes(data.length, fill)}
  </div>`;
};

/** A file's picture on a small white page: the page itself where the kit has one (PAGES), else grey bars. `w` is the page's width in px, 3:4. */
const fileThumb = (name, { w = 30, h = Math.round((w * 4) / 3) } = {}) => {
  const key = Object.keys(FILES).find((k) => FILES[k].title === name);
  const inner =
    key && PAGES[key]
      ? `<div class="absolute top-0 left-0 origin-top-left" style="width:400px;height:533px;transform:scale(${w / 400})">${PAGES[key]()}</div>`
      : `<div class="space-y-[2px] p-[3px]">${["70%", "45%", "60%"].map((x) => `<div class="h-px bg-gray-300" style="width:${x}"></div>`).join("")}</div>`;
  return `<span class="relative block shrink-0 overflow-hidden rounded-[2px] bg-white shadow-xs ring-1 ring-black/10" style="width:${w}px;height:${h}px">${inner}</span>`;
};

/**
 * List (file-system-list-view.tsx): a 52px row per item, 6px in from the pane's sides,
 * striped and rounded. A file shows its picture, its title in 14px medium over a 12px
 * line of its mark, its name (its kind when it has no title) and the modified time at
 * the line's end; a folder its big mark and name in one line with the time at the right.
 */
const finderList = (rows = FOLDER_ROWS, { pick = -1, starred, cloud } = {}) => `
  <div class="flex flex-col px-1.5 py-1">
    ${rows
      .map(([k, n, d, , title], i) => {
        const dim = isPicked(i, pick) ? "text-white/80" : "text-muted-foreground";
        const glyph = `<span class="flex h-10 w-8 shrink-0 items-center justify-center">${k === "folder" ? fileMark("folder", "text-[30px]") : fileThumb(n)}</span>`;
        const words =
          k === "folder"
            ? `<span class="flex min-w-0 flex-1 items-center gap-2"><span class="flex min-w-0 flex-1 text-sm leading-5 font-medium">${fileName(n, { starred, cloud })}</span><span class="shrink-0 text-xs tabular-nums ${dim}">${d}</span></span>`
            : `<span class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="flex min-w-0 text-sm leading-5 font-medium">${fileName(n, { starred, cloud, shown: title || n })}</span><span class="flex min-w-0 items-center gap-1.5 text-xs leading-4 ${dim}"><span class="flex size-3.5 shrink-0 items-center justify-center">${fileMark(k, "text-[14px]")}</span><span class="min-w-0 flex-1 truncate">${title ? n : KIND_TEXT[k]}</span><span class="shrink-0 tabular-nums">${d}</span></span></span>`;
        return `<div class="flex h-13 items-center gap-2.5 rounded-md pr-2 pl-1.5 ${rowFill(i, pick)}">${glyph}${words}</div>`;
      })
      .join("")}
  </div>`;

/**
 * Grid (file-system-icons-view.tsx): tiles at least 104px wide filling the pane's width
 * 12px in, each an 80×64 box with the folder's mark or the file's picture (lit gray
 * when picked) over its name in two 12px lines (on the brand's green when picked).
 */
const finderGrid = (rows = FOLDER_ROWS, { pick = -1, starred = [], cloud = [] } = {}) => `
  <div class="grid gap-x-1 gap-y-3 p-3" style="grid-template-columns:repeat(auto-fill,minmax(6.5rem,1fr))">
    ${rows
      .map(
        ([k, n], i) =>
          `<div class="flex h-[6.375rem] flex-col items-center gap-1.5"><span class="flex h-16 w-20 shrink-0 items-center justify-center rounded-lg p-1 ${isPicked(i, pick) ? "bg-accent" : ""}">${k === "folder" ? fileMark("folder", "text-[60px]") : fileThumb(n, { w: 48 })}</span><span class="line-clamp-2 max-w-full rounded-sm px-1.5 py-px text-center text-xs leading-tight break-words ${isPicked(i, pick) ? "bg-brand-500 text-white" : ""}">${starred.includes(n) ? `<i class="ph ph-fill ph-star mr-1 text-[12px] text-warning-500"></i>` : ""}${n}${cloud.includes(n) ? `<i class="ph ph-cloud-arrow-down ml-1 text-[12px] ${isPicked(i, pick) ? "" : "text-muted-foreground"}"></i>` : ""}</span></div>`,
      )
      .join("")}
  </div>`;

/**
 * Columns: a 240px column per folder along the path, 28px rows, a folder's chevron at its
 * end; `cols` are [{ rows, pick }] (rows as FOLDER_ROWS'), and `preview` puts a file's
 * picture and Information after the last column.
 */
const finderColumns = (cols = [{ rows: FOLDER_ROWS }], { preview = "", starred, cloud } = {}) => `
  <div class="flex h-full text-[13px]">
    ${cols
      .map(
        ({ rows, pick = -1 }) => `
      <div class="w-[240px] shrink-0 border-r border-border p-1 pt-2 text-[14px]">${rows
        .map(
          ([k, n], i) =>
            `<div class="flex h-7 items-center gap-2 rounded-md px-2 ${isPicked(i, pick) ? "bg-brand-500 text-white" : ""}">${rowMark(k)}<span class="flex min-w-0 flex-1">${fileName(n, { starred, cloud })}</span>${k === "folder" ? `<i class="ph ph-caret-right text-[11px] ${isPicked(i, pick) ? "" : "text-muted-foreground"}"></i>` : ""}</div>`,
        )
        .join("")}</div>`,
      )
      .join("")}
    ${preview ? `<div class="flex min-w-0 flex-1 flex-col items-center px-8 pt-4 text-center">${fileThumb(preview, { w: 300 })}<div class="mt-4 text-[14px] font-medium">${preview}</div><div class="text-[12px] text-muted-foreground">${KIND_TEXT[(FOLDER_ROWS.find((r) => r[1] === preview) || ["html"])[0]]} - 40 KB</div><div class="mt-5 w-full max-w-[580px] border-t border-border pt-3 text-left text-[12px]"><div class="mb-1 font-medium">Information</div><div class="flex justify-between text-muted-foreground"><span>Created</span><span>Oct 31, 2026 at 9:52 AM</span></div><div class="flex justify-between text-muted-foreground"><span>Modified</span><span>Today at 9:58 AM</span></div></div></div>` : ""}
  </div>`;

/**
 * Several files and folders as a stack of what they are (file-stack.tsx), `w` wide: the
 * first upright in front, up to two turned behind it. `files` are names; one with no dot
 * is a folder.
 */
const fileStack = (files, { w = 320 } = {}) => {
  const shown = files.slice(0, 3);
  const poses = shown.length === 2 ? [[0, 8, 5], [-9, -9, -5]] : [[0, 0, 7], [9, 12, -3.5], [-9, -13, -7]];
  const side = w / 1.62;
  return `<span class="relative isolate block shrink-0" style="width:${w}px;height:${side * 1.42}px">${shown
    .map(
      (name, i) =>
        `<span class="absolute inset-0 grid place-items-center" style="transform:translate(${poses[i][1]}%,${poses[i][2]}%) rotate(${poses[i][0]}deg)">${name.includes(".") ? fileThumb(name, { w: Math.round(side * 0.88) }) : `<img class="h-auto" style="width:${Math.round(side * 1.27)}px" src="${FOLDER_URI.folder}" alt="">`}</span>`,
    )
    .reverse()
    .join("")}</span>`;
};

/**
 * The List's preview of the selection (files-preview.tsx), beside rows kept 340px: one
 * 40px row on the bar's ground with the file's mark and name and Open outlined at its
 * end, then the file flush with the pane's edges (`body`, its page from PAGES by
 * default). `file` is a FILES key. Several picked (`several`, their names) are a stack over
 * their count and `size`, with no row above.
 */
const filesPreview = ({ file = "comparison", body, several, size = "120 KB in all" } = {}) => several ? `
  <div class="flex min-w-0 flex-1 flex-col items-center justify-center gap-5 border-l border-border px-6 text-center">${fileStack(several, { w: 420 })}<div class="space-y-1"><div class="text-base font-semibold">${several.length} items</div>${size ? `<div class="text-sm text-muted-foreground">${size}</div>` : ""}</div></div>` : `
  <div class="flex min-w-0 flex-1 flex-col border-l border-border">
    <div class="flex h-10 shrink-0 items-center gap-2 px-3 text-[13px]">${fileMark(FILES[file].kind, "text-[14px]")}<span class="min-w-0 flex-1 truncate font-medium">${FILES[file].title}</span><span class="flex h-7 shrink-0 items-center rounded-lg px-2.5 font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset">Open</span></div>
    <div class="relative min-h-0 flex-1 overflow-hidden bg-white">${body ?? page({ file })}</div>
  </div>`;

/**
 * The status bar under a listing (file-system-status-bar.tsx), 24px: how many, or how
 * many of them are picked, then the disk's free space (`free`; false for search
 * results, which can span disks).
 */
const filesFoot = (n, { picked = 0, free = "36.55 GB" } = {}) =>
  `<div class="flex h-6 shrink-0 items-center justify-center border-t border-border px-3 text-xs text-muted-foreground tabular-nums">${picked ? `${picked} of ${n} selected` : `${n} ${n === 1 ? "item" : "items"}`}${free ? `, ${free} available` : ""}</div>`;

/** This Mac's drives, as [name, free, total, used share]. */
const MAC_DRIVES = [
  ["Macintosh HD", "36.6 GB", "494 GB", 0.93],
  ["External", "1.34 TB", "2 TB", 0.33],
];

/**
 * This Mac (computer-overview.tsx), where the side panel's Browse files lands: Folders
 * (the home folder's house, then Desktop, Documents and Downloads), Drives each with a
 * bar of the space used (red once nearly full) and what is free, then Cloud storage.
 */
const thisMacView = ({ folders = ["Desktop", "Documents", "Downloads"], drives = MAC_DRIVES, clouds = ["iCloud Drive"] } = {}) => {
  const tile = (mark, name, detail = "") =>
    `<div class="flex items-center gap-3 rounded-lg px-3 py-2.5"><span class="grid size-10 shrink-0 place-items-center">${mark}</span><span class="flex min-w-0 flex-1 flex-col gap-1"><span class="truncate text-sm font-medium">${name}</span>${detail}</span></div>`;
  const group = (label, tiles) =>
    `<section class="flex flex-col gap-1.5"><h2 class="px-3 text-xs font-medium text-muted-foreground">${label}</h2><div class="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-2 gap-y-1">${tiles.join("")}</div></section>`;
  const glyph = (i) => `<i class="ph ph-${i} text-[36px] text-muted-foreground"></i>`;
  return `
  <div class="flex flex-col gap-6 p-4">
    ${group("Folders", [tile(glyph("house"), "mac-user"), ...folders.map((f) => tile(fileMark("folder", "text-[36px]"), f))])}
    ${group(
      "Drives",
      drives.map(([name, free, total, used]) =>
        tile(glyph("hard-drive"), name, `<span class="h-1.5 overflow-hidden rounded-full bg-foreground/10"><span class="block h-full rounded-full ${used >= 0.9 ? "bg-destructive" : "bg-primary"}" style="width:${used * 100}%"></span></span><span class="truncate text-xs text-muted-foreground">${free} free of ${total}</span>`),
      ),
    )}
    ${group("Cloud storage", clouds.map((c) => tile(glyph("cloud"), c)))}
  </div>`;
};

/** A side's top: the strip when it has more than one tab, else the sidebar toggle leading the row and + and `end` (sideEnd's) closing it (group-view.tsx). */
const sideTop = ({ tabs, active, toggle, end }) => {
  const lone = tabs.length === 1;
  return {
    strip: lone ? "" : tabStrip({ tabs, active, toggle, end }),
    lead: lone && toggle ? sidebarToggle : "",
    trail: lone ? `${bareGlyph("plus")}${sideEnd(end)}` : "",
  };
};

/**
 * Files as a side of a tab group, inside its card, `w` px wide (680, Files alone beside
 * the side panel in a 1280px window): the toolbar row on `crumbs` (from the place, the
 * Instrument folder by default, to the folder last) with
 * Files' controls at its end and a rule under it, then the places (`places` false hides
 * them, as ⋯'s Hide Sidebar does; a side under 576px keeps them put away,
 * use-places-sidebar.ts) beside the folder in `view` (columns | table | list |
 * icons), and the status bar. `rows` another folder's rows; `pick` a row picked;
 * `search` and `searched` as filesControls' (a search lists `results`, SEARCH_ROWS by
 * default, in Table); `open` a control whose menu is down. `preview` (a FILES key, or an array of
 * names for several picked) puts the List's preview beside its rows where the folder is 640px wide. `tabs` the side's
 * tabs with `active` up; one alone draws no strip, so `toggle` (the sidebar toggle) leads
 * the row and + and `end` close it, as sideEnd's (browser.js). `chat` false leaves Chat
 * off, as beside a chat; `controls` false leaves Files' controls off, as This Mac has
 * none; `starred` and `cloud` name the rows with a star or a not-downloaded cloud
 * (fileName); `row` passes more of toolbarRow's options. `body` replaces the folder's view
 * (thisMacView for This Mac), `foot` the status bar.
 */
const filesSide = ({
  crumbs = ["Instrument"],
  rows = FOLDER_ROWS,
  view = "table",
  pick = -1,
  places,
  search,
  searched = "",
  results,
  open = "",
  preview = "",
  w = 680,
  tabs,
  active = 0,
  toggle = false,
  end = "panel",
  body,
  foot,
  chat = true,
  controls = true,
  starred,
  cloud,
  field = {},
  row = {},
} = {}) => {
  const folder = crumbs[crumbs.length - 1];
  const t = { folder, title: folder };
  const top = sideTop({ tabs: tabs ?? [t], active, toggle, end });
  const hasPlaces = places ?? w >= 576;
  const room = w - (hasPlaces ? PLACES_W : 0);
  const searching = Boolean((search && search !== true) || searched);
  const list = searching ? (results ?? SEARCH_ROWS) : rows;
  const withPreview = view === "list" && preview && room >= 640;
  const shown =
    body ??
    (searching
      ? finderTable(list, { pick, w: room, results: true, starred, cloud })
      : view === "list"
        ? withPreview
          ? `<div class="flex h-full"><div class="w-[340px] shrink-0">${finderList(rows, { pick, starred, cloud })}</div>${filesPreview(Array.isArray(preview) ? { several: preview } : { file: preview })}</div>`
          : finderList(rows, { pick, starred, cloud })
        : view === "icons"
          ? finderGrid(rows, { pick, starred, cloud })
          : view === "table"
            ? finderTable(rows, { pick, w: room, starred, cloud })
            : finderColumns([{ rows, pick }], { starred, cloud }));
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${top.strip}
    ${toolbarRow(t, { lead: top.lead, trail: top.trail, chat, field: { crumbs, ...field }, controls: controls ? filesControls({ view, row: top.strip ? w - 12 : w, search, searched, open }) : "", ...row })}
    <div class="flex min-h-0 flex-1">
      ${hasPlaces ? finderSidebar({ on: folder }) : ""}
      <div class="relative flex min-w-0 flex-1 flex-col"><div class="relative min-h-0 flex-1 overflow-hidden">${shown}</div>${foot ?? filesFoot(list.length, { picked: [pick].flat().filter((i) => i >= 0).length, free: searching ? false : undefined })}</div>
    </div>
  </div>`;
};

/** The sort menu (FileSystemSortMenu): Sort By with the order in force checked and its arrow, Group By, Show Hidden Files. */
const sortMenu = ({ sort = "Name", up = true, group = "None", left = 806, top = 84, ...at } = {}) =>
  menu(
    [
      { head: "Sort By" },
      ...["Name", "Kind", "Date Created", "Date Modified", "Size"].map((l) => ({ label: l, dot: l === sort, keys: l === sort ? `<i class="ph ph-arrow-${up ? "up" : "down"} text-[14px]"></i>` : "" })),
      "rule",
      { head: "Group By" },
      ...["None", "Kind", "Date Modified", "Date Created", "Size"].map((l) => ({ label: l, dot: l === group })),
      "rule",
      { label: "Show Hidden Files", check: false },
    ],
    { left, top, ...at, w: 176 },
  );

/** The search's Show only list (file-system-search-field.tsx), hung under the field at least 224px wide: the kinds the folder and those in it have, each with its mark on a 28px row; `on` is the row the arrows are on. */
const kindMenu = ({ kinds = ["folder", "html", "md", "csv", "txt", "pdf", "img", "video", "audio", "ppt", "xls", "zip"], on = -1, left = 763, top = 88, ...at } = {}) => {
  const words = { folder: "Folders", html: "HTML Documents", md: "Markdown Documents", csv: "CSV Documents", txt: "Documents", pdf: "PDF Documents", img: "Images", video: "Videos", audio: "Audio Files", ppt: "Presentations", xls: "Spreadsheets", zip: "Archives" };
  return popover(
    `<div class="px-2 pt-1 pb-1 text-xs text-muted-foreground">Show only</div>${kinds.map((k, i) => `<div class="flex h-7 items-center gap-2 rounded-md px-2 text-sm ${i === on ? "bg-accent" : ""}">${fileMark(k, "text-[14px]")}${words[k] ?? KIND_TEXT[k]}</div>`).join("")}`,
    { left, top, ...at, w: 224, p: 1 },
  );
};

/** Files' ⋯ with nothing selected (folder-menu.tsx): New Folder, Open in Finder, Open With, then Hide or Show Sidebar. */
const folderMenu = ({ places = true, left = 552, top = 86, ...at } = {}) =>
  menu(
    [
      { icon: "folder-plus", label: "New Folder", keys: "⇧⌘N" },
      "rule",
      { icon: finderIcon(), label: "Open in Finder" },
      { icon: "arrow-square-out", label: "Open With", sub: true },
      "rule",
      { icon: "sidebar-simple", label: places ? "Hide Sidebar" : "Show Sidebar" },
    ],
    { left, top, ...at, w: 192 },
  );

/** The app a web file opens in, at a menu's 16px. */
const SAFARI_ICON = brand("safari", "size-4");

/** A file's right-click menu in a listing (use-finder-file-actions.ts): the ways to open it, Trash, the edits, Bookmarks, Copy Path and Share. `app` is the Mac app it opens in. */
const fileMenu = ({ app = "Safari", left = 758, top = 228, ...at } = {}) =>
  menu(
    [
      { icon: "folder-open", label: "Open", keys: "⌘O" },
      { icon: NEW_TAB_ICON, label: "Open in New Tab" },
      { icon: "app-window", label: "Open in New Window" },
      { icon: "square-split-horizontal", label: "Open in Split" },
      { icon: TAB_GROUP_ICON, label: "Open in New Tab Group" },
      "rule",
      { icon: SAFARI_ICON, label: `Open in ${app}` },
      { icon: "arrow-square-out", label: "Open With", sub: true },
      "rule",
      { icon: `<i class="ph ph-trash text-[16px] text-destructive"></i>`, label: "Move to Trash", keys: "⌘⌫", danger: true },
      "rule",
      { icon: "pencil-simple", label: "Rename", keys: "↩" },
      { icon: "copy", label: "Copy", keys: "⌘C" },
      { icon: DUPLICATE_ICON, label: "Duplicate", keys: "⌘D" },
      { icon: "eye", label: "Preview", keys: "Space" },
      { icon: "info", label: "Info", keys: "⌘I" },
      "rule",
      { icon: "star", label: "Add to Bookmarks" },
      { icon: "copy", label: "Copy Path", keys: "⌥⌘C" },
      { icon: "export", label: "Share..." },
    ],
    { left, top, ...at, w: 215 },
  );

/** The Info card (file-info.tsx) over a listing: the file's picture, name and kind with ×, then Title, Size, Where, Created, Modified and Opens with. `file` is a FILES key. Several (`several`, their names) show as a stack, "3 items" and the folder they share, then Size, `kinds`, Where and Modified. */
const fileInfoCard = ({ file = "comparison", title = "Our plans against three competitors", size = "40 KB", where = ["mac-user", "Instrument"], app = "Safari", several, kinds = "2 HTML Documents, 1 CSV Document", left = 700, top = 136, ...at } = {}) => {
  const f = FILES[file];
  const row = (k, v) => `<div class="flex gap-2 py-1 text-[13px] leading-[18px]"><span class="w-21 shrink-0 text-muted-foreground">${k}</span><span class="min-w-0 flex-1">${v}</span></div>`;
  const path = where.map((c, i) => `${i === 0 ? `<i class="ph ph-house text-[12px]"></i> ` : ""}${c}`).join(pathSeparator);
  const dates = "Dec 8, 2026 at 1:25 PM";
  if (several)
    return popover(
      `<div class="flex items-center gap-3 border-b border-border p-3">${fileStack(several, { w: 44 })}<div class="min-w-0 flex-1"><div class="text-sm font-medium">${several.length} items</div><div class="truncate text-xs text-muted-foreground">In ${where.at(-1)}</div></div><i class="ph ph-x self-start text-[14px] text-muted-foreground"></i></div><div class="px-3 py-2">${row("Size", size)}${row("Kinds", kinds)}${row("Where", path)}${row("Modified", dates)}</div>`,
      { left, top, ...at, w: 296, p: 0 },
    );
  return popover(
    `<div class="flex items-center gap-3 border-b border-border p-3">${fileThumb(f.title, { w: 44, h: 57 })}<div class="min-w-0 flex-1"><div class="truncate text-sm font-medium">${f.title}</div><div class="text-xs text-muted-foreground">${KIND_TEXT[f.kind]}</div></div><i class="ph ph-x self-start text-[14px] text-muted-foreground"></i></div><div class="px-3 py-2">${row("Title", title)}${row("Size", size)}${row("Where", path)}${row("Created", dates)}${row("Modified", dates)}${row("Opens with", `<span class="mr-1 inline-block align-[-2px]">${brand("safari", "size-3.5")}</span>${app}`)}</div>`,
    { left, top, ...at, w: 296, p: 0 },
  );
};

/**
 * A picture open in its tab (image-viewer.tsx): fitted on a faint ground, and the 40px
 * foot with its size, zoom out, the slider, zoom in and the zoom's percentage with its
 * menu. `body` is the picture (a site's page by default, as a screenshot).
 */
const imageView = ({ body = PAGES.zendesk(), size = "2400 × 1500 · 144 KB", zoom = "26%", at = 0 } = {}) => `
  <div class="flex h-full flex-col bg-foreground/6">
    <div class="grid min-h-0 flex-1 place-items-center p-6"><div class="aspect-[8/5] w-full overflow-hidden bg-white shadow-xs ring-1 ring-black/10">${body}</div></div>
    <div class="flex h-10 shrink-0 items-center gap-2 border-t border-border/60 bg-background px-3">
      <span class="min-w-0 truncate text-xs text-muted-foreground tabular-nums">${size}</span>
      <div class="ml-auto flex shrink-0 items-center gap-1 text-muted-foreground">
        <span class="grid size-7 place-items-center ${at ? "" : "opacity-50"}"><i class="ph ph-magnifying-glass-minus text-[16px]"></i></span>
        <span class="relative mx-1 flex h-5 w-32 items-center"><span class="h-1 w-full rounded-full bg-foreground/12"></span><span class="absolute left-0 h-1 rounded-full bg-foreground/45" style="width:${at * 100}%"></span><span class="absolute size-3.5 rounded-full bg-white shadow-sm ring-1 ring-foreground/20" style="left:calc(${at * 100}% - 7px)"></span></span>
        <span class="grid size-7 place-items-center"><i class="ph ph-magnifying-glass-plus text-[16px]"></i></span>
        <span class="ml-1 flex h-7 min-w-14 items-center justify-center gap-0.5 rounded-md px-1.5 text-xs text-foreground tabular-nums">${zoom}<i class="ph ph-caret-down text-[10px] opacity-60"></i></span>
      </div>
    </div>
  </div>`;

/** The picture's zoom menu (image-viewer.tsx), opening up from its percentage: Fit, the levels, Zoom in and Zoom out. */
const imageZoomMenu = ({ fit = true, left = 816, top = 520, ...at } = {}) =>
  menu(
    [
      { label: "Fit", check: fit, keys: "⌘0" },
      ...["50%", "Actual Size", "200%", "400%"].map((l) => ({ label: l, check: false })),
      "rule",
      { icon: "magnifying-glass-plus", label: "Zoom in", keys: "⌘+" },
      { icon: "magnifying-glass-minus", label: "Zoom out", keys: "⌘-" },
    ],
    { left, top, ...at, w: 192 },
  );

/**
 * A file in its own tab (files-screen.tsx), inside its card: the toolbar row with the
 * file's path (`crumbs`, the file last), then the file itself (`body`, its page from
 * PAGES by default, imageView for a picture), with no bar between. `file` is a FILES
 * key; `tabs`, `active`, `toggle`, `end`, `chat` and `row` as filesSide's (a
 * web file's row leads with reload too: `row: { reload: true }`).
 */
const fileSide = ({ file = "board", crumbs, body, tabs, active = 0, toggle = false, end = "panel", chat = true, field = {}, row = {} } = {}) => {
  const t = { file, title: FILES[file].title };
  const top = sideTop({ tabs: tabs ?? [t], active, toggle, end });
  const path = crumbs ?? ["Instrument", FILES[file].title];
  return `
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col">
    ${top.strip}
    ${toolbarRow(t, { lead: top.lead, trail: top.trail, chat, field: { crumbs: path, ...field }, ...row })}
    <div class="relative min-h-0 flex-1 overflow-hidden bg-white">${body ?? page({ file })}</div>
  </div>`;
};
