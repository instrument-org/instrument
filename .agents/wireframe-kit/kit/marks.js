// ---- marks ----------------------------------------------------------------------
// The small pieces every surface draws with: brand and letter marks, file-type marks,
// a tab's mark and title, the agent's dot, grey bars for incidental text, a
// shortcut's key cap (shortcut-keys.tsx, kbd.tsx, measured 2026-12-08 from the
// components), and a project's tint.

const brand = (key, cls = "size-4") =>
  `<img src="${BRAND_URI[key]}" class="${cls} shrink-0" alt="">`;

/** A brand's mark in the text's color, as AIProviderIcon draws a provider's beside a model's name. */
const brandInk = (key, cls = "size-4") =>
  `<span class="${cls} inline-block shrink-0 bg-current" style="mask:url(${BRAND_URI[key]}) center/contain no-repeat"></span>`;

/** The Instrument glyph as a line icon in the text's color (LineBrandIconGlyph); `brand("instrumentline")` is it in the brand's teal. */
const lineGlyph = (cls = "size-3.5") =>
  `<svg class="${cls} shrink-0" viewBox="12 12 232 232" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="22"><path d="M32 128a96 96 0 1 0 192 0a96 96 0 1 0-192 0ZM36 100H220M36 156H220M128 100V156"/></svg>`;

/** The small triangle between the folders of a path (folder-trail.tsx PathSeparator). */
const pathSeparator = `<svg class="mx-1 inline-block h-[0.5em] w-[0.36em] shrink-0 align-middle text-muted-foreground/70" viewBox="0 0 5 7" fill="currentColor"><path d="M0.5 0.4 L4.6 3.5 L0.5 6.6 Z"/></svg>`;

/** A letter mark for a site with no brand mark in BRAND_URI. Pass finished classes. */
const letterMark = (letter, cls, size = "size-4 text-[9px]") =>
  `<span class="grid ${size} shrink-0 place-items-center rounded-[4px] font-bold text-white ${cls}">${letter}</span>`;

/** The Mac's blue folder and Instrument's teal one with its mark pressed in, as Files, tabs and the omnibar draw them (folder-glyph.tsx). */
const FOLDER_URI = {
  folder: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA1MCIgd2lkdGg9IjY0IiBoZWlnaHQ9IjUwIj48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9ImJhY2siIHgxPSIwIiB4Mj0iMCIgeTE9IjAiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiMzZGFiZjUiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMxZDg0ZGQiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0iZnJvbnQiIHgxPSIwIiB4Mj0iMCIgeTE9IjAiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiM3YWNjZmIiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMzN2EwZWYiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48cGF0aCBkPSJNNSAxMGMwLTMuMzEgMi42OS02IDYtNmgxMC45YzEuNiAwIDMuMTMuNyA0LjE4IDEuOWwxLjUgMS43M2EzLjUgMy41IDAgMCAwIDIuNjQgMS4yMkg1NGMyLjc2IDAgNSAyLjI0IDUgNVY0MGMwIDMuODctMy4xMyA3LTcgN0gxMmMtMy44NyAwLTctMy4xMy03LTdWMTBaIiBmaWxsPSJ1cmwoI2JhY2spIi8+PHBhdGggZD0iTTUgMTUuNWg1NFY0MGMwIDMuODctMy4xMyA3LTcgN0gxMmMtMy44NyAwLTctMy4xMy03LTdWMTUuNVoiIGZpbGw9InVybCgjZnJvbnQpIi8+PC9zdmc+",
  output: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA1MCIgd2lkdGg9IjY0IiBoZWlnaHQ9IjUwIj48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9ImJhY2siIHgxPSIwIiB4Mj0iMCIgeTE9IjAiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiMyZWIzYTgiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMxMzhhODAiLz48L2xpbmVhckdyYWRpZW50PjxsaW5lYXJHcmFkaWVudCBpZD0iZnJvbnQiIHgxPSIwIiB4Mj0iMCIgeTE9IjAiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiM2ZmQ4Y2IiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMyYWE3OWMiLz48L2xpbmVhckdyYWRpZW50PjxwYXRoIGlkPSJtYXJrIiBkPSJNLTQ3LTE3QTUwIDUwIDAgMCAxIDQ3LTE3WiBNLTQ5LTEwSC0xNEExMCAxMCAwIDAgMS0xNCAxMEgtNDlBNTAgNTAgMCAwIDEtNDktMTBaIE00OS0xMEgxNEExMCAxMCAwIDAgMCAxNCAxMEg0OUE1MCA1MCAwIDAgMCA0OS0xMFogTS00NyAxN0g0N0E1MCA1MCAwIDAgMS00NyAxN1oiLz48L2RlZnM+PHBhdGggZD0iTTUgMTBjMC0zLjMxIDIuNjktNiA2LTZoMTAuOWMxLjYgMCAzLjEzLjcgNC4xOCAxLjlsMS41IDEuNzNhMy41IDMuNSAwIDAgMCAyLjY0IDEuMjJINTRjMi43NiAwIDUgMi4yNCA1IDVWNDBjMCAzLjg3LTMuMTMgNy03IDdIMTJjLTMuODcgMC03LTMuMTMtNy03VjEwWiIgZmlsbD0idXJsKCNiYWNrKSIvPjxwYXRoIGQ9Ik01IDE1LjVoNTRWNDBjMCAzLjg3LTMuMTMgNy03IDdIMTJjLTMuODcgMC03LTMuMTMtNy03VjE1LjVaIiBmaWxsPSJ1cmwoI2Zyb250KSIvPjx1c2UgaHJlZj0iI21hcmsiIHRyYW5zZm9ybT0idHJhbnNsYXRlKDMyIDMxLjc1KSBzY2FsZSgwLjExNSkiIGZpbGw9IiNmZmZmZmYiIG9wYWNpdHk9IjAuMzUiLz48dXNlIGhyZWY9IiNtYXJrIiB0cmFuc2Zvcm09InRyYW5zbGF0ZSgzMiAzMS41KSBzY2FsZSgwLjExNSkiIGZpbGw9IiMwZjdhNzEiIG9wYWNpdHk9IjAuNyIvPjwvc3ZnPg==",
};

/**
 * The app's own file glyphs (file-type-glyphs.ts, and @pierre/trees' set for the rest) on a
 * 16 grid, as [light, dark, markup].
 */
const FILE_GLYPHS = {
  html: ["#d47628", "#ffa359", `<path fill="currentColor" fill-rule="evenodd" d="M8 1q1.99-.02 3.35.27c.91.2 1.67.54 2.26 1.130s.92 1.34 1.12 2.25Q15.01 6.01 15 8a13 13 0 0 1-.27 3.35c-.2.91-.54 1.67-1.12 2.26s-1.34.92-2.26 1.12Q9.99 15.01 8 15a13 13 0 0 1-3.35-.27 4.4 4.4 0 0 1-2.25-1.12 4.4 4.4 0 0 1-1.13-2.26Q.99 9.99 1 8c.01-1.99.07-2.44.27-3.350S1.8 2.98 2.4 2.4a4.4 4.4 0 0 1 2.25-1.13Q6.01.99 8 1" clip-rule="evenodd" opacity=".2"/><path fill="currentColor" d="M6.15 5.15a.5.5 0 1 1 .7.7L4.71 8l2.14 2.15a.5.5 0 1 1-.7.7l-2.5-2.5a.5.5 0 0 1 0-.7zm3 0a.5.5 0 0 1 .7 0l2.5 2.5a.5.5 0 0 1 0 .7l-2.5 2.5a.5.5 0 1 1-.7-.7L11.29 8 9.15 5.850a.5.5 0 0 1 0-.7"/>`],
  md: ["#199f43", "#5ecc71", `<path fill="currentColor" d="M1 12V4h2l2 2.5L7 4h2v8H7V7.5l-2 2-2-2V12zm9-3 3 3.5L16 9h-2V4h-2v5z"/>`],
  csv: ["#17a5af", "#64d1db", `<path fill="currentColor" d="M8 4a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1H8z" opacity=".4"/><path fill="currentColor" d="M11.5 8a.5.5 0 0 1 .5.5v4a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-4a.5.5 0 0 1 .5-.5zM5 12h2.5v-1H5zm3.5 0H11v-1H8.5zM5 10h2.5V9H5zm3.5 0H11V9H8.5zm1-9a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/>`],
  pdf: ["#d52c36", "#ff6762", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/><path fill="currentColor" d="M4.5 8h4a.5.5 0 0 1 0 1h-4a.5.5 0 0 1 0-1m0 2h7a.5.5 0 0 1 .5.5v2a.5.5 0 0 1-.5.5h-7a.5.5 0 0 1-.5-.5v-2a.5.5 0 0 1 .5-.5"/>`],
  video: ["#a631be", "#d568ea", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/><path fill="currentColor" d="M6 8.38v3.74a.5.5 0 0 0 .76.43l3.1-1.87a.5.5 0 0 0 0-.86l-3.1-1.87A.5.5 0 0 0 6 8.38"/>`],
  audio: ["#693acf", "#9d6afb", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/><path fill="currentColor" d="M8.25 12.5V8.1a.5.5 0 0 1 .68-.47l2.5.94a.5.5 0 0 1 .32.47v.9a.5.5 0 0 1-.68.47l-1.82-.68v2.77z"/><circle cx="7.5" cy="12.25" r="1.75" fill="currentColor"/>`],
  captions: ["#84848a", "#adadb1", `<path fill="currentColor" fill-rule="evenodd" d="M8 4a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1H8z" clip-rule="evenodd" opacity=".4"/><path fill="currentColor" d="M8.5 11a.5.5 0 0 1 0 1h-3a.5.5 0 0 1 0-1zm2-2a.5.5 0 0 1 0 1h-5a.5.5 0 0 1 0-1zm-1-8a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/>`],
  img: ["#d32a61", "#ff678d", `<path fill="currentColor" d="M12.5 2A2.5 2.5 0 0 1 15 4.5v4.67l-4.05-3.54-4.08 4.08-3-2L1 10.6V4.5A2.5 2.5 0 0 1 3.5 2z" opacity=".3"/><path fill="currentColor" d="M15 10.5v1a2.5 2.5 0 0 1-2.5 2.5h-9a2.5 2.5 0 0 1-2.46-2.04L4 9l3 2 4-4zm-7-5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0"/>`],
  doc: ["#1a85d4", "#69b1ff", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/><path fill="currentColor" d="M4.5 8h4a.5.5 0 0 1 0 1h-4a.5.5 0 0 1 0-1m0 2h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1 0-1m0 2h7a.5.5 0 0 1 0 1h-7a.5.5 0 0 1 0-1"/>`],
  xls: ["#199f43", "#5ecc71", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/><path fill="currentColor" d="M4.5 7.5h7a.5.5 0 0 1 .5.5v1H4V8a.5.5 0 0 1 .5-.5"/><path fill="currentColor" d="M4 9.5h2.25V11H4zm2.75 0h2.5V11h-2.5zm3 0H12V11H9.75zM4 11.5h2.25V13H4.5a.5.5 0 0 1-.5-.5zm2.75 0h2.5V13h-2.5zm3 0H12v1a.5.5 0 0 1-.5.5H9.75z" opacity=".75"/>`],
  txt: ["#84848a", "#adadb1", `<path fill="currentColor" fill-rule="evenodd" d="M8 4a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1H8z" clip-rule="evenodd" opacity=".4"/><path fill="currentColor" d="M8.5 11a.5.5 0 0 1 0 1h-3a.5.5 0 0 1 0-1zm2-2a.5.5 0 0 1 0 1h-5a.5.5 0 0 1 0-1zm-1-8a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/>`],
  ppt: ["#d47628", "#ffa359", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/><path fill="currentColor" fill-rule="evenodd" d="M4.5 8h7a.5.5 0 0 1 .5.5V12a.5.5 0 0 1-.5.5h-7A.5.5 0 0 1 4 12V8.5a.5.5 0 0 1 .5-.5M5.5 11.25h1v-1h-1zm2 0h1v-2h-1zm2 0h1V9.75h-1z"/>`],
  zip: ["#d47628", "#ffa359", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M7 9s.5 1.017.5 1.9c0 .884-.672 1.6-1.5 1.6s-1.5-.716-1.5-1.6c0-.883.5-1.9.5-1.9h1V8h1zM6 8H5V7h1zm1-1H6V6h1zM6 6H5V5h1zm3.5-5a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1zM7 5H6V4h1zM6 4H5V3h1zm1-1H6V2h1zM6 2H5V1h1z"/>`],
  other: ["#84848a", "#adadb1", `<path fill="currentColor" d="M8 1v3a3 3 0 0 0 3 3h3v5.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 2 12.5v-9A2.5 2.5 0 0 1 4.5 1z" opacity=".4"/><path fill="currentColor" d="M9.5 1a.5.5 0 0 1 .354.146l4 4A.5.5 0 0 1 14 5.5V6h-3a2 2 0 0 1-2-2V1z"/>`],
};

/**
 * The mark Files draws for a file or folder, each in the same box (1.15em, from `cls`'s
 * size) so names line up whatever the kind. Kinds: html, md, csv, pdf, img, video, audio,
 * captions, doc, xls, ppt, txt, zip, folder, and `output` for the teal Instrument folder.
 */
const fileMark = (kind, cls = "text-[13px]") => {
  const [light, dark, markup] = FILE_GLYPHS[kind] ?? FILE_GLYPHS.other;
  return `<span class="inline-flex w-[1.15em] shrink-0 items-center justify-center ${cls}">${
    FOLDER_URI[kind]
      ? `<img class="h-auto w-[1.08em] max-w-none" src="${FOLDER_URI[kind]}" alt="">`
      : `<svg class="size-[1.15em] shrink-0" viewBox="0 0 16 16" style="color:light-dark(${light},${dark})">${markup}</svg>`
  }</span>`;
};

/**
 * A picture file as itself, small (file-picture.tsx), where a tab or a list names one: a
 * gray stand-in for a wide screenshot in the box a type's mark takes.
 */
const filePicture = (cls = "size-4") =>
  `<span class="flex shrink-0 items-center justify-center ${cls}"><span class="flex aspect-[16/10] w-full flex-col gap-[1px] rounded-[1.5px] bg-white p-[2px] shadow-[0_0_0_0.5px_color-mix(in_oklab,var(--color-foreground)_35%,transparent)]"><span class="h-[1.5px] w-1/2 bg-stone-400"></span><span class="h-[1px] w-full bg-stone-300"></span><span class="h-[1px] w-3/4 bg-stone-300"></span></span></span>`;

/** An open file's mark on its tab and before its name in a path: its kind's glyph, or for a picture the picture itself in small. */
const openFileMark = (kind, size) => (kind === "img" ? filePicture("size-3.5") : fileMark(kind, size));

/** The Finder's icon, which Open in Finder wears: the Mac's own app icon, drawn here as its two-blue face. */
const finderIcon = (cls = "size-4") =>
  `<svg class="${cls} shrink-0" viewBox="0 0 64 64"><rect x="5" y="5" width="54" height="54" rx="13" fill="#e4eefb"/><path d="M18 5h18c-4 9-6 18-6 28h7c0 9 1 18 3 26H18A13 13 0 0 1 5 46V18A13 13 0 0 1 18 5Z" fill="#1d8cf5"/><path d="M20 20v6M44 20v6M17 42c9 7 21 7 30 0" fill="none" stroke="#123a66" stroke-width="3.2" stroke-linecap="round"/></svg>`;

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
          ? openFileMark(FILES[t.file].kind)
          : t.folder
            ? fileMark("folder", "text-[15px]")
            : t.browser
              ? `<i class="ph ph-globe shrink-0 text-[15px]"></i>`
              : t.apps
                ? `<i class="ph ph-shapes shrink-0 text-[15px]"></i>`
                : t.notes
                  ? `<i class="ph ph-file-text shrink-0 text-[15px]"></i>`
                  : // A new tab's faint app glyph (screen-presentation.tsx).
                    lineGlyph("size-3.5 text-foreground/25");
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

/** Grey bars standing for incidental text, at the widths given. */
const bars2 = (...ws) =>
  ws
    .map(
      (w) =>
        `<div class="h-[7px] rounded-full bg-gray-300" style="width:${w}"></div>`,
    )
    .join("");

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

/** An icon the app draws itself, stroked as Phosphor's bold are: `inner` in a 256 box, 16px and muted unless `cls` says otherwise. */
const strokeIcon = (inner, cls = "size-4 text-muted-foreground") =>
  `<svg class="shrink-0 ${cls}" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="24" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

/** The tab group mark (tab-group-icon.tsx) New Tab Group wears: a window whose top is a strip of three tabs. */
const TAB_GROUP_ICON = strokeIcon(`<rect height="160" rx="16" width="192" x="32" y="48"/><path d="M96 48v48M160 48v48M96 96h128"/>`);

/** Open in New Tab's mark (new-tab-icon.tsx): a square with a plus, over the corner of another. */
const NEW_TAB_ICON = strokeIcon(`<path d="M168 60V56a24 24 0 0 0-24-24H56a24 24 0 0 0-24 24v88a24 24 0 0 0 24 24h4"/><rect height="136" rx="24" width="136" x="88" y="88"/><path d="M156 124v64M124 156h64"/>`);

/** Duplicate's mark (duplicate-icon.tsx): a square with a plus, over the corner of another at its upper right. */
const DUPLICATE_ICON = strokeIcon(`<path d="M88 88V48a8 8 0 0 1 8-8h112a8 8 0 0 1 8 8v112a8 8 0 0 1-8 8h-40"/><rect height="128" rx="8" width="128" x="40" y="88"/><path d="M104 124v56M76 152h56"/>`);
