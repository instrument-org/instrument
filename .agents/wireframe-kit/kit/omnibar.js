// ---- the address field and the toolbar row -----------------------------------------
// The 40px row over a page or a folder in a tab group (tab-location-row.tsx), measured
// off tg-page-alone, tg-pages-strip-no-sidebar and tg-files-in-place (2026-12-02).
// Back, forward and reload share one frame; the address field (a 32px well a shade
// darker than the card, white with a firmer ring while typing) runs the rest of the row,
// leads with the page's site information, and carries Chat, the Mac app it opens in and
// the bookmark star at its end; a page's extensions share a second frame, then the framed ⋮. A page says its host quiet and the rest
// loud; a folder leads with the Files chip and walks its path as crumbs. Every control
// around the field is framed the same way (toolbar-control.ts).

/** The frame every control around the field stands on (TOOLBAR_SURFACE_CLASSNAME). */
const TOOL_SURFACE = "h-8 rounded-lg bg-card text-foreground/70 shadow-[0_1px_2px_rgb(0_0_0/0.04)] ring-1 ring-border";

/** A bare 28px glyph inside a shared frame (TabRowControl); `dim` for one that can't be pressed. */
const toolGlyph = (icon, { dim = false } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-lg ${dim ? "text-foreground/25" : "text-foreground/60"}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** Several controls framed as one (TOOLBAR_GROUP_CLASSNAME): back, forward and reload, or the extensions' buttons. `inner` is finished HTML, usually toolGlyphs. */
const toolGroup = (inner) => `<span class="flex shrink-0 items-center gap-0.5 px-0.5 ${TOOL_SURFACE}">${inner}</span>`;

/** A framed 32px icon button (TOOLBAR_ICON_BUTTON_CLASSNAME): Files' ⋯ and its menus. */
const toolIcon = (icon) => `<span class="grid size-8 shrink-0 place-items-center ${TOOL_SURFACE}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** A bare 28px button on a card's own ground (the sidebar and side panel toggles, + and ×). */
const bareGlyph = (icon, { cls = "" } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-lg text-foreground/60 ${cls}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** The browser's extensions (browser-extension-buttons.tsx): the pinned ones' marks (HTML), ad blocking's shield and the puzzle piece, in one frame. */
const extensionsPill = (marks = []) =>
  toolGroup(`${marks.map((m) => `<span class="grid size-7 shrink-0 place-items-center">${m}</span>`).join("")}${toolGlyph("shield-check")}${toolGlyph("puzzle-piece")}`);

/** Chat inside the field's end (address-chat-button.tsx): the brand's bubble and its word, on a white chip. */
const chatChip = `<span class="flex h-6 shrink-0 items-center gap-1.5 rounded-lg bg-card pr-2 pl-1.5 text-[13px] font-medium text-foreground/80 ring-1 ring-foreground/8"><i class="ph ph-chat-circle text-[14px] text-brand-400"></i>Chat</span>`;

/** The star at the field's end (bookmark-star.tsx), amber once the page is bookmarked. */
const starButton = (on = false) =>
  `<span class="-mr-1 grid size-6 shrink-0 place-items-center rounded-md ${on ? "text-[#f5a524]" : "text-foreground/45"}"><i class="ph ph-star text-[16px]"></i></span>`;

/** A chip at the field's start (FIELD_CHIP): flush with the field's top, start and bottom, its end a hairline. `inner` is a mark and a word (HTML). */
const fieldChip = (inner) =>
  `<span class="-ml-3 flex shrink-0 items-center gap-1.5 self-stretch rounded-l-lg border-r border-foreground/8 px-2.5 text-[13px] font-medium text-foreground/80">${inner}</span>`;

/** The Files chip leading a folder's or file's address (data-app-chip="files"). */
const filesChip = fieldChip(`${fileMark("folder", "text-[13px]")}Files`);

/** A page's site information at the field's start (site-info.tsx), for a site that is no app: the sliders in a round 24px button. */
const siteInfoGlyph = `<span class="-ml-1.5 grid size-6 shrink-0 place-items-center rounded-full text-foreground/60"><i class="ph ph-sliders-horizontal text-[14px]"></i></span>`;

/**
 * The address field (address-field.tsx). `t` is what it stands on: a tab (see tabMark)
 * for a page, a file or a folder, or null (and `{ browser: true }`) for an empty one.
 * `url` overrides a page's address as "host/path"; `crumbs` the path a folder or file
 * walks (the place last), with `fold` folding the crumbs before that index into their
 * marks alone. `focus` selects the whole address; `typed` draws words being typed with
 * the caret after them (its menu is omniMenu). `chat` false leaves Chat out, `star`
 * true fills the star, `openWith` a mark (HTML) for the Mac app it opens in, and `end`
 * replaces everything at the field's end. `chip` (a mark and a word, HTML) draws an
 * app page's chip alone, as Apps, Bookmarks and What's new show theirs. A page leads
 * with its site information: the sliders, or with `app` (a mark and the app's name,
 * HTML) the chip of the app whose site it is.
 */
const addressField = (t, { url, chip, app, crumbs, fold = 0, focus = false, typed = "", ph = "Search or enter address", chat = true, star = false, openWith, end } = {}) => {
  const box = `flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 pr-2 text-[13px] ring-1 ${focus || typed ? "bg-card ring-foreground/20" : "bg-[color-mix(in_oklab,var(--color-foreground)_4.5%,var(--color-background))] ring-foreground/[0.06]"}`;
  const isPage = Boolean(t?.site || url);
  const tail =
    end ??
    `${chat ? chatChip : ""}${openWith ?? (isPage ? `<span class="grid size-5.5 shrink-0 place-items-center"><span class="size-3 rounded-full bg-[conic-gradient(#1e88e5,#64b5f6,#1e88e5)]"></span></span>` : `<span class="grid size-5.5 shrink-0 place-items-center"><i class="ph ph-finder-logo text-[14px] text-[#1e88e5]"></i></span>`)}${starButton(star)}`;
  if (typed)
    return `<div class="${box}"><span class="min-w-0 truncate text-foreground">${typed}</span><span class="-ml-2 h-3.5 w-px shrink-0 bg-foreground"></span><span class="flex-1"></span>${tail}</div>`;
  if (chip)
    return `<div class="${box}">${fieldChip(chip)}<span class="flex-1"></span>${starButton(star)}</div>`;
  if (!t || t.browser || t.newtab)
    return `<div class="${box}"><span class="min-w-0 flex-1 truncate text-muted-foreground">${ph}</span></div>`;
  if (isPage) {
    const full = url ?? `${SITES[t.site].host}/pricing`;
    const host = full.split("/")[0];
    return `<div class="${box}">${focus ? "" : app ? fieldChip(app) : siteInfoGlyph}<span class="min-w-0 flex-1 truncate ${focus ? "bg-[#b4d5fe]" : ""}"><span class="text-muted-foreground">${host}</span><span class="text-foreground">${full.slice(host.length)}</span></span>${tail}</div>`;
  }
  const path = crumbs ?? (t.file ? ["mac-user", "Instrument", FILES[t.file].title] : ["mac-user", t.folder]);
  const sep = `<i class="ph ph-caret-right shrink-0 text-[11px] text-muted-foreground/50"></i>`;
  const crumbMark = (c, i) => (i === 0 && c === "mac-user" ? `<i class="ph ph-house text-[14px] text-muted-foreground"></i>` : fileMark(c === "Instrument" ? "output" : "folder", "text-[13px]"));
  const parts = path.map((c, i) =>
    i === path.length - 1
      ? `<span class="flex shrink-0 items-center gap-1 px-1 text-foreground">${t.file && i === path.length - 1 ? fileMark(FILES[t.file].kind, "text-[13px]") : crumbMark(c, i)}${c}</span>`
      : `<span class="flex min-w-0 shrink-0 items-center gap-1 px-1 text-muted-foreground">${crumbMark(c, i)}${i < fold ? "" : `<span class="truncate">${c}</span>`}</span>`,
  );
  return `<div class="${box}">${filesChip}<span class="-mx-1 flex min-w-0 flex-1 items-center overflow-hidden">${parts.join(sep)}</span>${tail}</div>`;
};

/**
 * What the field offers under it as you type (address-suggestions.tsx): a white panel as
 * wide as the field, 36px rows, the first ("Search the web for …") lit with ↵ at its
 * end. `rows` are [mark, words, hint] (a mark is HTML: `searchMark`, a site's mark, the
 * chat bubble); `on` lights another row as the pointer does. Place it with `left`, `top`
 * and `w` in the window's pixels.
 */
const searchMark = `<i class="ph ph-magnifying-glass text-[15px] text-muted-foreground"></i>`;
const omniMenu = (rows, { left, top, w = 620, on = -1 } = {}) => `
  <div class="absolute z-30 overflow-hidden rounded-xl bg-popover p-1 shadow-lg ring-1 ring-black/8" style="left:${left}px;top:${top}px;width:${w}px">
    ${rows
      .map(
        ([m, words, hint = ""], i) =>
          `<div class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm ${i === 0 ? "bg-foreground/8" : i === on ? "bg-foreground/5" : ""}"><span class="grid w-4 shrink-0 place-items-center">${m}</span><span class="min-w-0 truncate">${words}</span>${hint ? `<span class="min-w-0 truncate text-[12px] text-muted-foreground">${hint}</span>` : ""}<span class="flex-1"></span>${i === 0 ? `<span class="rounded bg-foreground/6 px-1 text-[11px] text-muted-foreground">↵</span>` : ""}</div>`,
      )
      .join("")}
  </div>`;

/**
 * The 40px toolbar row over a page or a folder (tab-location-row.tsx): `lead` (the
 * sidebar toggle when the row is the side's top), back and forward framed with reload
 * for a page, the address field (`field` passes addressField's options), then for a
 * page its extensions (`extensions`, their marks) and the ⋮; `trail` goes last (+ and
 * the side panel toggle when the row is the side's top).
 */
const toolbarRow = (t, { lead = "", trail = "", field = {}, extensions = [], border = false } = {}) => {
  const isPage = Boolean(t?.site);
  const isEmpty = !t || t.browser || t.newtab;
  const back = !isEmpty;
  return `
  <div class="flex h-10 shrink-0 items-center gap-1.5 bg-background px-1.5 ${border ? "border-b border-border" : ""}">
    ${lead}${toolGroup(toolGlyph("arrow-left", { dim: !back }) + toolGlyph("arrow-right", { dim: true }) + (t?.folder || t?.file ? "" : toolGlyph("arrow-clockwise")))}
    ${addressField(t, field)}
    ${isPage || isEmpty ? extensionsPill(extensions) + toolIcon("dots-three-vertical") : ""}${trail}
  </div>`;
};
