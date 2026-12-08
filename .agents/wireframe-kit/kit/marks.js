// ---- marks ----------------------------------------------------------------------
// The small pieces every surface draws with: brand and letter marks, file-type marks,
// a tab's mark and title, the agent's dot, grey bars for incidental text, the open-in
// pill and Ask, a shortcut's key cap (shortcut-keys.tsx, kbd.tsx, measured 2026-12-08
// from the components), and a project's tint.

const brand = (key, cls = "size-4") =>
  `<img src="${BRAND_URI[key]}" class="${cls} shrink-0" alt="">`;

/** A letter mark for a site with no brand mark in BRAND_URI. Pass finished classes. */
const letterMark = (letter, cls, size = "size-4 text-[9px]") =>
  `<span class="grid ${size} shrink-0 place-items-center rounded-[4px] font-bold text-white ${cls}">${letter}</span>`;

/** The Mac's blue folder, as Files and the omnibar draw it. */
const FOLDER_SVG = `<svg class="size-[1.1em]" viewBox="0 0 16 16"><path d="M1.5 4a1.5 1.5 0 0 1 1.5-1.5h3.2l1.4 1.4h5.4A1.5 1.5 0 0 1 14.5 5.4v6.6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 12Z" fill="#69b1f5"/><path d="M1.5 5.6h13" stroke="#4a9ff5" stroke-width=".6"/></svg>`;

/**
 * The colored file-type marks Files draws (file-system-icons.tsx's colors, file-type-glyphs.ts;
 * the web page's mark its code block, the rest Phosphor stand-ins), each in the same box
 * (1.15em, from `cls`'s size) so names line up whatever the kind. Kinds: html, md, csv,
 * pdf, img, doc, xls, txt, zip, folder, and `output` for the teal Instrument folder.
 */
const fileMark = (kind, cls = "text-[13px]") =>
  `<span class="inline-flex w-[1.15em] shrink-0 items-center justify-center ${cls}">${
    {
      html: `<svg class="size-[1em] text-[#d47628]" viewBox="0 0 16 16"><path fill="currentColor" d="M8 1q2 0 3.35.27c.91.2 1.67.54 2.26 1.13s.92 1.34 1.12 2.25Q15 6 15 8t-.27 3.35c-.2.91-.54 1.67-1.12 2.26s-1.34.92-2.26 1.12Q10 15 8 15t-3.35-.27a4.4 4.4 0 0 1-2.25-1.12 4.4 4.4 0 0 1-1.13-2.26Q1 10 1 8t.27-3.35c.2-.91.53-1.67 1.13-2.25a4.4 4.4 0 0 1 2.25-1.13Q6 1 8 1" opacity=".2"/><path fill="currentColor" d="M6.15 5.15a.5.5 0 1 1 .7.7L4.71 8l2.14 2.15a.5.5 0 1 1-.7.7l-2.5-2.5a.5.5 0 0 1 0-.7zm3 0a.5.5 0 0 1 .7 0l2.5 2.5a.5.5 0 0 1 0 .7l-2.5 2.5a.5.5 0 1 1-.7-.7L11.29 8 9.15 5.85a.5.5 0 0 1 0-.7"/></svg>`,
      md: `<span class="text-[0.72em] font-bold tracking-tighter text-[#199f43]">M↓</span>`,
      csv: `<i class="ph ph-table text-[#17a5af]"></i>`,
      pdf: `<i class="ph ph-file-pdf text-[#d52c36]"></i>`,
      video: `<i class="ph ph-film-strip text-[#a631be]"></i>`,
      audio: `<i class="ph ph-waveform text-[#693acf]"></i>`,
      captions: `<i class="ph ph-closed-captioning text-[#84848a]"></i>`,
      img: `<i class="ph ph-image text-[#d32a61]"></i>`,
      doc: `<i class="ph ph-file-doc text-[#1a85d4]"></i>`,
      xls: `<i class="ph ph-file-xls text-[#199f43]"></i>`,
      txt: `<i class="ph ph-file-text text-[#84848a]"></i>`,
      zip: `<i class="ph ph-file-zip text-[#d47628]"></i>`,
      folder: FOLDER_SVG,
      output: FOLDER_SVG.replace('fill="#69b1f5"', 'fill="#5fae9c"').replace(
        'stroke="#4a9ff5"',
        'stroke="#3f9d8a"',
      ),
    }[kind] ?? `<i class="ph ph-file text-foreground/50"></i>`
  }</span>`;

/** The words Files' Kind column and List view say for a kind. */
const KIND_TEXT = {
  folder: "Folder",
  output: "Folder",
  html: "HTML Document",
  md: "Markdown Document",
  csv: "CSV Document",
  pdf: "PDF Document",
  img: "PNG Image",
  doc: "Word Document",
  xls: "Excel Workbook",
  txt: "Plain Text",
  zip: "ZIP Archive",
};

/**
 * A tab is one of: `{ chats: true, title }` (Chat, on a chat when `title` names one),
 * `{ site }` (a SITES key), `{ file }` (a FILES key), `{ folder: name }` (Files on a
 * folder), `{ browser: true }` (Browser with no page), `{ apps: true, title }`,
 * `{ newtab: true }`, `{ notes: true }` (release notes) or `{ title, icon }` for
 * anything else. `agent: true` marks one a task is driving.
 */
const tabMark = (t, size) =>
  t.icon
    ? t.icon
    : t.chats
      ? `<i class="ph ph-chat-circle shrink-0 text-[15px]"></i>`
      : t.site
        ? SITES[t.site].mark(size)
        : t.file
          ? fileMark(FILES[t.file].kind)
          : t.folder
            ? fileMark("folder", "text-[15px]")
            : t.browser
              ? `<i class="ph ph-globe shrink-0 text-[15px]"></i>`
              : t.apps
                ? `<i class="ph ph-shapes shrink-0 text-[15px]"></i>`
                : t.notes
                  ? `<i class="ph ph-file-text shrink-0 text-[15px]"></i>`
                  : // A new tab's faint app glyph (screen-presentation.tsx NewTabGlyph).
                    brand("instrumentglyph", "size-3.5 opacity-30 grayscale");
const tabTitle = (t) =>
  t.chats
    ? t.title || "Chats"
    : t.site
      ? SITES[t.site].title
      : t.file
        ? // A page or note's tab goes by the title Files' List shows, as the app's tabs do
          // (file-tab-titles.ts); a file with none goes by its name.
          FOLDER_ROWS.find((r) => r[1] === FILES[t.file].title)?.[4] || FILES[t.file].title
        : t.folder ||
          t.title ||
          (t.browser
            ? "Browser"
            : t.apps
              ? "Apps"
              : t.notes
                ? "Release notes"
                : "New tab");

const pulse = `<span class="size-1.5 shrink-0 animate-pulse rounded-full bg-brand-500"></span>`;

/** The agent at work (planning-dot.tsx): a 10px brand sphere with its ring traveling out, in a 20px box. */
const planningDot = `<span class="relative grid size-5 shrink-0 place-items-center"><span class="absolute size-3.5 rounded-full border-2 border-brand-400/40"></span><span class="size-2.5 rounded-full bg-gradient-to-br from-brand-400 to-brand-700"></span></span>`;

/** Grey bars standing for incidental text, at the widths given. */
const bars2 = (...ws) =>
  ws
    .map(
      (w) =>
        `<div class="h-[7px] rounded-full bg-gray-300" style="width:${w}"></div>`,
    )
    .join("");

/** The icon at the omnibar's round end that opens what is shown in its Mac app: the Finder for a folder, the browser for a page or an HTML file, a text editor or a spreadsheet for the rest. */
const openIn = (kind) =>
  ({
    folder: `<span class="grid size-4 shrink-0 place-items-center rounded-[4px] bg-gradient-to-b from-[#5fb4ff] to-[#1e7ae8] text-white"><i class="ph ph-smiley text-[11px]"></i></span>`,
    site: `<span class="grid size-4 shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#5fb4ff] to-[#1e7ae8] text-white"><i class="ph ph-compass text-[11px]"></i></span>`,
    html: `<span class="grid size-4 shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#5fb4ff] to-[#1e7ae8] text-white"><i class="ph ph-compass text-[11px]"></i></span>`,
    md: `<span class="grid size-4 shrink-0 place-items-center rounded-[4px] bg-white text-foreground/70 ring-1 ring-border"><i class="ph ph-note-pencil text-[10px]"></i></span>`,
    csv: `<span class="grid size-4 shrink-0 place-items-center rounded-[4px] bg-[#2f8f5b] text-white"><i class="ph ph-chart-bar text-[10px]"></i></span>`,
    video: `<span class="grid size-4 shrink-0 place-items-center rounded-[4px] bg-[#2b2b2e] text-white"><i class="ph ph-play text-[9px]"></i></span>`,
    audio: `<span class="grid size-4 shrink-0 place-items-center rounded-[4px] bg-[#fa3e5f] text-white"><i class="ph ph-music-note text-[10px]"></i></span>`,
  })[kind] ?? "";

/** Ask, which starts a chat about what is shown: the Instrument glyph, and its word where the row has room (`label`). */
const askButton = (label = true) =>
  `<span class="flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium text-foreground">${brand("instrumentglyph", "size-4")}${label ? "Ask" : ""}</span>`;

/**
 * A shortcut as one key cap (shortcut-keys.tsx, ui/kbd.tsx), its keys run together as
 * macOS menus write them: `kbd("⇧⌘T")`. `held` draws the person holding its modifiers,
 * every key but the last pressed a step darker in full ink.
 */
const kbd = (keys, { held = false } = {}) => {
  const parts = Array.from(keys);
  const nudge = { ",": "-translate-y-1", ".": "-translate-y-1", "↩": "translate-y-px" };
  return `<span class="inline-flex h-5 min-w-5 items-center justify-center rounded-sm bg-muted px-[3px] font-sans text-xs font-medium text-muted-foreground">${parts
    .map((k, i) => `<span class="flex h-4 items-center rounded-[3px] px-px ${held && i < parts.length - 1 ? "bg-foreground/14 text-foreground shadow-[inset_0_1px_1.5px_rgb(0_0_0/0.18)]" : ""}"><span class="${nudge[k] ?? ""}">${k}</span></span>`)
    .join("")}</span>`;
};

/**
 * A project's tint (project-tint.ts and the `project-tint` utility): put the returned
 * style on an element, then color it with `bg-(--project-tint-surface)`,
 * `text-(--project-tint-ink)` or `border-(--project-tint-edge)` inside it. `color` is
 * one of PROJECT_COLORS; the first eight are the pale tier.
 */
const PROJECT_COLORS = [
  "#f2a7a6",
  "#ebaf86",
  "#d4bc79",
  "#99ce9a",
  "#78d1c0",
  "#82c7f0",
  "#bcb4f4",
  "#e8a7cb",
  "#c0434c",
  "#b85300",
  "#996d00",
  "#218b30",
  "#009178",
  "#007fc3",
  "#765fca",
  "#b2468a",
];
const projectTint = (color) => {
  const pale = PROJECT_COLORS.indexOf(color) > -1 && PROJECT_COLORS.indexOf(color) < 8;
  const c = pale ? 0.09 : 0.16;
  // The utility's levels per theme, [lightness, chroma scale] light then dark (globals.css).
  const level = (light, dark) =>
    `light-dark(oklch(from ${color} ${light[0]} ${(c * light[1]).toFixed(3)} h),oklch(from ${color} ${dark[0]} ${(c * dark[1]).toFixed(3)} h))`;
  return [
    `--project-tint-surface:${level([0.93, 0.42], [0.38, 0.75])}`,
    `--project-tint-edge:${level([0.86, 0.7], [0.46, 0.9])}`,
    `--project-tint-ink:${level([0.48, 0.95], [0.84, 0.7])}`,
    `--project-tint-base:oklch(from ${color} ${pale ? 0.8 : 0.56} ${c} h)`,
  ].join(";");
};
