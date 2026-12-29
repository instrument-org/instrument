// ---- the address field and the toolbar row -----------------------------------------
// The 40px row over a page, a file or a folder in a tab group (tab-location-row.tsx,
// toolbar-control.ts, app-chip.tsx, site-info.tsx, bookmark-star.tsx,
// browser-extension-buttons.tsx, ad-blocking.tsx, ad-blocking-shield.tsx,
// folding-trail.tsx, bar-search-field.tsx, omnibar-list.tsx), measured off
// tg-page-alone, tg-page-alone-panel, tg-page-bar, tg-two-pages, tg-web-start,
// tg-omni-typed, tg-bookmarks-page, file-in-tab, tg-files-wide and tg-files-opened
// (2026-12-24).
// Every control on the row is a plain 28px glyph with no frame until hover. Back and
// forward, then a page's reload. A page or the web's start has the address
// field, the row's one filled box (28px, a shade darker than the card, white with a
// firmer ring while typing), which leads with the site's information (the sliders, or
// the chip of the app whose site it is) and ends with the tab's sound and the star;
// the extensions (ad blocking's shield, the pinned ones, the puzzle piece) and ⋮
// follow it. Files, a file and the app's own pages say where the tab is in words
// instead, with no box at rest, a path led by Files' blue folder, the star and the
// place's ⋯ or ⋮ after them. Chat, the row's one outlined word button, comes last
// before the side's corner, on the web's start too. The row is ruled at its foot.

/** A plain 28px glyph on a tab's bar (TOOLBAR_ICON_BUTTON_CLASSNAME): back, the sidebar toggle, +, ×, ⋮. `dim` for one that can't be pressed. */
const bareGlyph = (icon, { cls = "", dim = false } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-md ${dim ? "text-foreground/25" : "text-foreground/60"} ${cls}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** The four dots before a split side's × (group-view.tsx SideGripper), which drag the side and open its menu. */
const sideGripper = `<span class="grid size-7 shrink-0 place-items-center rounded-md text-foreground/60"><svg class="size-4" fill="currentColor" viewBox="0 0 16 16"><circle cx="5.5" cy="5.5" r="1.25"></circle><circle cx="10.5" cy="5.5" r="1.25"></circle><circle cx="5.5" cy="10.5" r="1.25"></circle><circle cx="10.5" cy="10.5" r="1.25"></circle></svg></span>`;

/** Ad blocking's shield (ad-blocking-shield.tsx), in color as an extension's mark is: teal with a check while it blocks, gray and struck through while off. */
const shieldMark = (on = true, cls = "size-4.5") =>
  `<svg class="shrink-0 overflow-visible drop-shadow-[0_0.5px_0.5px_rgb(0_0_0/0.4)] ${cls}" viewBox="0 0 32 32"><defs><linearGradient id="kit-shield-${on ? "on" : "off"}" x1="0" x2="0" y1="0" y2="1">${on ? `<stop offset="0" stop-color="#45b3a1"/><stop offset=".5" stop-color="#0e7869"/><stop offset="1" stop-color="#0a4a42"/>` : `<stop offset="0" stop-color="#a3a3a3"/><stop offset=".5" stop-color="#737373"/><stop offset="1" stop-color="#525252"/>`}</linearGradient></defs><path d="M14.86 2.82a2.3 2.3 0 0 1 2.28 0c3.03 1.74 6.2 2.72 9.52 3.02A1.9 1.9 0 0 1 28.4 7.73V15c0 6.6-4.36 11.72-11.5 14.56a2.4 2.4 0 0 1-1.8 0C7.96 26.72 3.6 21.6 3.6 15V7.73c0-.98.75-1.8 1.74-1.89 3.32-.3 6.49-1.28 9.52-3.02Z" fill="url(#kit-shield-${on ? "on" : "off"})"/><path d="${on ? "M10.7 15.9l3.7 3.7 7-7.3" : "M11 10.5l10 10"}" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round" stroke-width="2.8"/></svg>`;

/**
 * The browser's extensions (browser-extension-buttons.tsx), plain glyphs in a row: ad
 * blocking's shield (`shield`: true blocking, "off" struck through, false folded
 * away, as a narrow row folds it), the pinned extensions' `marks` (HTML), then the
 * puzzle piece.
 * (checked 2026-12-24)
 */
const extensionButtons = (marks = [], { shield = true } = {}) =>
  `<span class="flex shrink-0 items-center gap-0.5">${shield ? `<span class="grid size-7 shrink-0 place-items-center rounded-md">${shieldMark(shield !== "off")}</span>` : ""}${marks.map((m) => `<span class="grid size-7 shrink-0 place-items-center rounded-md">${m}</span>`).join("")}${bareGlyph("puzzle-piece")}</span>`;

/** Chat at the row's end (ChatBesideButton), its one outlined word button with a filled bubble: a new chat beside the tab. */
const chatButton = `<span class="mr-1 flex h-7 shrink-0 items-center gap-1.5 rounded-lg pr-2.5 pl-2 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset"><svg viewBox="0 0 256 256" class="size-3.5 shrink-0 text-foreground/50" fill="currentColor"><path d="M232,128A104,104,0,0,1,79.12,219.82L45.07,231.17a16,16,0,0,1-20.24-20.24l11.35-34.05A104,104,0,1,1,232,128Z"/></svg>Chat</span>`;

/** A search field on the row (BarSearchField), 224px: the glass, then `ph` and ⌘F, as the Bookmarks page and Files' wide row have it. */
const barSearchField = (ph = "Search", { w = "w-56" } = {}) =>
  `<span class="flex h-7 ${w} min-w-24 shrink items-center gap-1.5 rounded-lg pr-2 pl-2 text-[13px] ring-1 ring-inset bg-[color-mix(in_oklab,var(--color-foreground)_4.5%,var(--color-background))] ring-foreground/[0.07]"><i class="ph ph-magnifying-glass text-[14px] text-muted-foreground"></i><span class="min-w-0 flex-1 truncate text-muted-foreground">${ph}</span><span class="text-[11px] text-muted-foreground/70">⌘F</span></span>`;

/**
 * The bookmark star (bookmark-star.tsx), amber once the tab is kept: inside the address
 * field's end for a page, or a 28px glyph on the bar after words (`onBar`).
 */
const starButton = (on = false, { onBar = false } = {}) =>
  `<span class="${onBar ? "size-7 rounded-md" : "-mr-1 size-6 rounded-md"} grid shrink-0 place-items-center ${on ? "text-[#f5a524]" : onBar ? "text-foreground/60" : "text-foreground/45"}">${on ? `<svg class="size-4" viewBox="0 0 16 16"><path d="M8 1.2l2.03 4.3 4.67.6-3.43 3.24.87 4.64L8 11.7l-4.14 2.28.87-4.64L1.3 6.1l4.67-.6z" fill="currentColor" stroke="currentColor" stroke-width="1" stroke-linejoin="round"/></svg>` : `<i class="ph ph-star text-[16px]"></i>`}</span>`;

/** A chip at the field's start (FIELD_CHIP): flush with the field's top, start and bottom, its end a hairline, up to half the field. `inner` is a mark and a word (HTML). */
const fieldChip = (inner) =>
  `<span class="-ml-3 flex max-w-[50%] min-w-0 shrink-0 items-center gap-1.5 self-stretch truncate rounded-l-lg border-r border-foreground/8 px-2.5 text-[13px] font-medium text-foreground/80">${inner}</span>`;

/** A page's site information at the field's start (site-info.tsx), for a site that is no app: the sliders in a round 24px button. (checked 2026-12-24) */
const siteInfoGlyph = `<span class="-ml-1.5 grid size-6 shrink-0 place-items-center rounded-full text-foreground/60"><i class="ph ph-sliders-horizontal text-[14px]"></i></span>`;

/** The tab's sound inside the field's end (PageSoundButton): the speaker while the page plays. */
const soundGlyph = `<span class="grid size-6 shrink-0 place-items-center text-foreground/60"><i class="ph ph-speaker-high text-[16px]"></i></span>`;

/**
 * Where the tab is, set in words (tab-location-row.tsx's `Field` for Files, a file and
 * the app's own pages): no box at rest, the place's parts parted by "/", the place
 * last and heavier, then the star (`star`: true kept, false not, null none) and the
 * place's `menu` glyph, and `note` after it (a file's "4 versions"). A path is Files'
 * blue folder (13px, the press to Files' index), then `crumbs` from the place it is in
 * (the Instrument folder by default) to the folder or file, `fold` of them folded into
 * "···" from the one after the first (all but the last fold as a narrow side does), a
 * file's mark before its name; a long name gives way in its middle as the row narrows.
 * `inFiles` is kept for parts that pass it; a file on its own address reads the same.
 * `chip` (a mark and a word, HTML) is an app page's, with `crumbs` the page inside it
 * (Help / What’s new). A built-in page has no star unless `star` is given (Apps has
 * none, being on the bookmarks bar already; Help has one).
 */
const placeWords = (t, { chip, crumbs, fold = 0, inFiles = true, star = false, menu, note = "" } = {}) => {
  const sep = (i) => `<span class="mx-0.5 shrink-0 text-foreground/30" ${i === undefined ? `data-dots-sep style="display:none"` : `data-sep="${i}"`}>/</span>`;
  // A name past seven letters can be cut in its middle, down to 56px: its start ends in
  // an ellipsis and its last letters stay. fitTrails says which name, once the row is
  // too narrow for the parts it leaves unfolded.
  const name = (n) => {
    if (n.length <= 7 || n.startsWith("<")) return n;
    const keep = Math.max(3, Math.floor(n.length * 0.3));
    return `<span class="truncate whitespace-pre">${n.slice(0, n.length - keep)}</span><span class="shrink-0 whitespace-pre">${n.slice(n.length - keep)}</span>`;
  };
  const word = (w, last, mark = "", at) =>
    `<span ${at === undefined ? "" : `data-part="${at}"`} class="flex min-w-0 items-center gap-1.5 px-1 ${w.length > 7 && !w.startsWith("<") ? (last ? "min-w-14 [flex-shrink:0.001]" : "min-w-14 shrink") : "shrink-0"} ${last ? "font-medium text-foreground" : "text-muted-foreground"}">${mark}<span class="flex min-w-0">${name(w)}</span></span>`;
  const path = crumbs ?? (t?.file ? ["Instrument", FILES[t.file].title] : [t?.folder ?? "Instrument"]);
  const names = chip ? [] : path;
  const shown = fold > 0 && fold >= names.length - 1 ? ["···", ...names.slice(-1)] : fold > 0 ? [names[0], "···", ...names.slice(fold + 1)] : names;
  const dots = `<span data-dots style="display:none" class="shrink-0 px-1 text-muted-foreground">···</span>`;
  const words = chip
    ? [`<span class="flex shrink-0 items-center gap-1.5 px-1 ${crumbs?.length ? "text-muted-foreground" : "font-medium text-foreground"}">${chip}</span>`, ...(crumbs ?? []).map((c, i) => word(c, i === crumbs.length - 1))].join(sep(-1))
    : fileMark("folder", "mr-0.5 shrink-0 text-[15.4px]") +
      dots +
      sep() +
      shown.map((n, i) => `${i ? sep(i) : ""}${word(n, i === shown.length - 1, i === shown.length - 1 && t?.file ? openFileMark(FILES[t.file].kind, "text-[13px]") : "", i)}`).join("");
  const menuIcon = menu === undefined ? (t?.file ? "dots-three-outline-vertical ph-fill" : chip ? null : "dots-three") : menu;
  return `<div ${chip ? "" : "data-trail"} class="flex h-8 min-w-12 shrink items-center overflow-hidden px-1 text-sm ${chip ? "[&_i]:text-muted-foreground" : ""}">${words}</div><span class="flex shrink-0 items-center gap-0.5">${star === null ? "" : starButton(star, { onBar: true })}${menuIcon ? bareGlyph(menuIcon) : ""}${note ? `<span class="flex h-7 shrink-0 items-center px-1.5 text-[13px] whitespace-nowrap text-muted-foreground">${note}</span>` : ""}</span><span class="flex-1"></span>`;
};

/**
 * Fits every trail placeWords drew to its row, the way FoldingTrail gives way
 * (folding-trail.tsx's fitTrail): whole folders fold one at a time into one ···, from the
 * one after the first toward the file, then the first; then the parent is cut and folds;
 * and last of all the name of the place itself is cut. Runs in the page after each render.
 */
const fitTrails = (root) => {
  for (const trail of root.querySelectorAll("[data-trail]:not([data-fitted])")) {
    trail.dataset.fitted = "";
    const parts = [...trail.querySelectorAll("[data-part]")];
    const parent = parts.length - 2;
    const dots = trail.querySelector("[data-dots]");
    const dotsSep = trail.querySelector("[data-dots-sep]");
    const show = (el, on) => (el.style.display = on ? "" : "none");
    const order = [...Array.from({ length: Math.max(0, parent - 1) }, (_, i) => i + 1), ...(parent > 0 ? [0] : [])];
    const folds = order.map((_, i) => order.slice(0, i + 1));
    // What each stage folds, and the part it lets be cut.
    const stages = [
      { folded: [] },
      ...folds.map((folded) => ({ folded })),
      ...(parent >= 0 ? [{ folded: order, cut: parent }, { folded: [...order, parent] }] : []),
      { folded: parent >= 0 ? [...order, parent] : [], cut: parts.length - 1 },
    ];
    for (const { folded, cut = -1 } of stages) {
      for (const [i, part] of parts.entries()) {
        part.style.flexShrink = i === cut ? "1" : "0";
        part.style.minWidth = i === cut && i === parent ? "84px" : "";
        show(part, !folded.includes(i));
        const before = trail.querySelector(`[data-sep="${i}"]`);
        if (before) show(before, !folded.includes(i));
      }
      show(dots, folded.length > 0);
      show(dotsSep, folded.length > 0 && !folded.includes(0));
      if (folded.length) {
        trail.insertBefore(dots, trail.querySelector(`[data-sep="${Math.max(...folded) + 1}"]`));
        trail.insertBefore(dotsSep, dots);
      }
      if (trail.scrollWidth <= trail.clientWidth + 1) break;
    }
  }
};
if (typeof document !== "undefined" && typeof MutationObserver !== "undefined") {
  let queued = false;
  const run = () => {
    queued = false;
    fitTrails(document);
  };
  new MutationObserver(() => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(run);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
}

/**
 * The address field (tab-location-row.tsx), for a page or the web's start. `t` is a tab
 * (see tabMark): a page's `{ site }`, or null, `{ browser: true }` and `{ newtab:
 * true }` for an empty one. `url` overrides a page's address as "host/path". A page
 * leads with its site information: the sliders, or with `app` (HTML: the app's mark,
 * and its name where the field has room) the chip of the app whose site it is; its
 * host is quiet and its path loud. `sound` puts the tab's speaker at the end and
 * `star` (true kept, false not, null none) the star. `focus` selects the whole
 * address, `typed` draws words being typed with the caret after them (its menu is
 * omniMenu), and an empty field with `focus` takes the caret before `ph`. `end`
 * replaces everything at the field's end. Files, a file and an app page (`chip`) are
 * set in words instead (placeWords), except the browser's own Extensions page
 * (`boxed`), whose chip leads the field with the star at its end.
 * (checked 2026-12-24)
 */
const addressField = (t, { url, chip, boxed = false, app, crumbs, fold = 0, inFiles, focus = false, typed = "", ph = "Search or enter address", sound = false, star, menu, note, end } = {}) => {
  if ((chip && !boxed) || t?.folder || t?.file) return placeWords(t, { chip, crumbs, fold, inFiles, star: star === undefined ? (chip ? null : false) : star, menu, note });
  const box = `flex h-7 min-w-26 flex-1 items-center gap-2 rounded-lg px-3 text-[13px] ring-1 ring-inset ${focus || typed ? "bg-card ring-foreground/25" : "bg-[color-mix(in_oklab,var(--color-foreground)_4.5%,var(--color-background))] ring-foreground/[0.07]"}`;
  const isPage = Boolean(t?.site || url);
  const tail = end ?? `${sound ? soundGlyph : ""}${(isPage || boxed) && star !== null ? starButton(star ?? false) : ""}`;
  // The browser's own page (Extensions) keeps the field, its chip leading and the star at its end.
  if (boxed) return `<div class="${box} pr-2">${fieldChip(chip)}<span class="flex-1"></span>${tail}</div>`;
  const caret = `<span class="h-3.5 w-px shrink-0 bg-foreground"></span>`;
  if (typed) return `<div class="${box} pr-2"><span class="min-w-0 truncate text-foreground">${typed}</span><span class="-ml-2">${caret}</span><span class="flex-1"></span>${tail}</div>`;
  if (!isPage) return `<div class="${box}">${focus ? `<span class="-mr-2">${caret}</span>` : ""}<span class="min-w-0 flex-1 truncate text-muted-foreground">${ph}</span></div>`;
  const full = url ?? `${SITES[t.site].host}/pricing`;
  const host = full.split("/")[0];
  return `<div class="${box} pr-2">${focus ? "" : app ? fieldChip(app) : siteInfoGlyph}<span class="min-w-0 flex-1 truncate ${focus ? "bg-[#b4d5fe]" : ""}"><span class="text-muted-foreground">${host}</span><span class="text-foreground">${full.slice(host.length)}</span></span>${tail}</div>`;
};

/**
 * What the field offers under it as you type (omnibar-list.tsx): a panel as wide as
 * the field, 6px under it, 36px rows, the first ("Search the web for …") lit with ↵
 * at its end. `rows` are [mark, words, hint, when] (a mark is HTML: `searchMark`, a
 * site's mark, the chat bubble; `when` a visit's time at the row's end, as "< 1 minute
 * ago"); `on` lights another row as the pointer does. Open it from the field by
 * `anchor`, or place it by `left` and `top` (placeAt), with `w` the field's width.
 */
const searchMark = `<i class="ph ph-magnifying-glass text-[15px] text-muted-foreground"></i>`;
const omniMenu = (rows, { w = 620, on = -1, ...at } = {}) => `
  <div class="absolute z-30 overflow-hidden rounded-xl bg-popover p-1 ${FLOAT_MD}" ${placeAt({ gap: 6, ...at }, `width:${w}px`)}>
    ${rows
      .map(
        ([m, words, hint = "", when = ""], i) =>
          `<div class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm ${i === 0 ? "bg-foreground/8" : i === on ? "bg-foreground/5" : ""}"><span class="grid w-4 shrink-0 place-items-center">${m}</span><span class="min-w-0 truncate">${words}</span>${hint ? `<span class="min-w-0 truncate text-[12px] text-muted-foreground">${hint}</span>` : ""}<span class="flex-1"></span>${when ? `<span class="shrink-0 text-[12px] text-muted-foreground">${when}</span>` : ""}${i === 0 ? `<span class="rounded bg-foreground/6 px-1 text-[11px] text-muted-foreground">↵</span>` : ""}</div>`,
      )
      .join("")}
  </div>`;

/**
 * The 40px toolbar row over a page, a file or a folder (tab-location-row.tsx): `lead`
 * (the sidebar toggle when the row is the side's top), back and forward (`arrows`
 * false for a tab whose screen is its own route, as a file alone is; `forward` false
 * as a narrow row folds it), reload (a page's, and a web file's viewer's), the address field or
 * the words (`field` passes addressField's options), then `controls` (a screen's own,
 * such as Files' view, sort and search), a page's extensions (`extensions`: their
 * marks, null where a narrow row folds them all; `shield` as extensionButtons') and ⋮, Chat (`chat`, also read from
 * `field.chat`; on a page, the web's start, Files and a file; false for a side beside a
 * chat), and `trail` last (+ and the side panel toggle or ×
 * when the row is the side's top).
 */
const toolbarRow = (t, { lead = "", trail = "", field = {}, controls = "", extensions = [], shield = true, chat = field.chat ?? true, arrows = true, forward = true, reload = Boolean(t?.site), border = Boolean(t?.folder) } = {}) => {
  const isPage = Boolean(t?.site);
  const isEmpty = !t || t.browser || t.newtab;
  const isWords = Boolean((field.chip && !field.boxed) || t?.folder || t?.file);
  return `
  <div class="flex h-10 shrink-0 items-center gap-1.5 bg-background px-1.5 ${border ? "border-b border-border" : ""}">
    ${lead}${arrows ? `<span class="flex shrink-0 items-center gap-0.5">${bareGlyph("arrow-left", { dim: isEmpty || Boolean(field.chip) })}${forward ? bareGlyph("arrow-right", { dim: true }) : ""}${reload ? bareGlyph("arrow-clockwise") : ""}</span>` : ""}
    ${addressField(t, field)}
    ${controls}${isPage || field.boxed || (isEmpty && !isWords) ? (extensions === null ? "" : extensionButtons(extensions, { shield })) + bareGlyph("dots-three-vertical") : ""}${chat && (isPage || t?.browser || (isWords && !field.chip)) ? chatButton : ""}${trail}
  </div>`;
};
