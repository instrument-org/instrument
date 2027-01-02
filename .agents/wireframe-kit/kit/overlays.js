// ---- overlays ---------------------------------------------------------------------
// What draws over the window: menus, popovers, tooltips, dialogs and sheets, toasts, the
// command menu and a status pill's card. Pass them as appWindow's `over`. A menu or card
// that opens from a control is placed by `anchor` (placeAt below); the rest by `left`
// and `top` in the window's pixels. The command menu (command-menu.tsx, group-row-lines.tsx,
// switch-to-tab.tsx) measured 2026-12-20 off tg-cmdk, cmdk-groups, cmdk-search and
// cmdk-switch-to-tab; the toast (toaster.tsx, undo-toast.tsx, update-check-toast.tsx,
// notices.tsx) and the dialog's dimmed ground (dialog.tsx) 2026-12-17 off
// tg-toast-archived and 2026-12-24 in the running app, as were menus, popovers and Send
// feedback (feedback-dialog.tsx).

/**
 * Marks the control an overlay opens from: `anchor("import")` goes in the control's
 * class, and `anchor: "import"` in the overlay's options. A name is one word, and each
 * frame has its own. `anchored(name, html)` wraps a kit piece you can't add a class to.
 */
const anchor = (name) => `[anchor-name:--${name}]`;
const anchored = (name, html) => `<div class="${anchor(name)}">${html}</div>`;

/** position-area for each side and alignment, and the margin that is the gap off the control. */
const ANCHOR_AREAS = {
  bottom: { start: "bottom span-right", center: "bottom", end: "bottom span-left", gap: "margin-top" },
  top: { start: "top span-right", center: "top", end: "top span-left", gap: "margin-bottom" },
  right: { start: "right span-bottom", center: "right", end: "right span-top", gap: "margin-left" },
  left: { start: "left span-bottom", center: "left", end: "left span-top", gap: "margin-right" },
};

/**
 * Where an overlay sits, as its element's attributes, `size` the rest of its style. With
 * `anchor`, `gap` px off the control marked anchor(name), on its `side` (bottom, top,
 * right, left) and lined up at that side's `align` (start, center, end), flipping to the
 * other side where it would leave the window, as Radix places the app's menus. Without
 * one, `left` and `top` in the window's pixels, for an overlay that opens at the pointer
 * or opens from nothing; `free: true` tells check.mjs it touches nothing on purpose.
 */
const placeAt = ({ left, top, anchor: name, side = "bottom", align = "start", gap = 4, free = false } = {}, size = "") => {
  if (!name) return `data-overlay="${free ? "free" : "placed"}" style="left:${left}px;top:${top}px;${size}"`;
  const area = ANCHOR_AREAS[side];
  return `data-overlay="anchored" data-anchor="${name}" style="position-anchor:--${name};position-area:${area[align]};${area.gap}:${gap}px;position-try-fallbacks:flip-block,flip-inline;${size}"`;
};

/**
 * A menu (ui/dropdown-menu.tsx and ui/context-menu.tsx): 12px corners, 4px in, rows of
 * 14px words 12px in from each side, a shortcut in 12px gray at the end. `items` are "rule" for a divider, `[icon, label, keys]` as before, or
 * `{ label, icon, keys, head, dot, check, sub, danger, on, muted }`: `head` a small label
 * over a group, `dot` the radio's dot (sort orders), `check` a check, `sub` a caret for
 * a submenu, `danger` the destructive red, `on` the row under the pointer. `icon` is
 * HTML or a Phosphor name. `w` is its width, or "fit" for as wide as its longest row, which
 * is how the app sizes a menu that names no width. Placed by `anchor` or `left` and `top` (placeAt).
 */
const menu = (items, { w = 240, ...at } = {}) => {
  const ico = (i) => (!i ? "" : i.startsWith("<") ? i : `<i class="ph ph-${i} text-[16px] text-muted-foreground"></i>`);
  const rowHtml = (it) => {
    if (it === "rule") return `<div class="-mx-1 my-1 h-px bg-border"></div>`;
    const o = Array.isArray(it) ? { icon: it[0], label: it[1], keys: it[2] } : it;
    if (o.head) return `<div class="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">${o.head}</div>`;
    const lead = o.dot !== undefined ? `<span class="grid w-3 place-items-center">${o.dot ? `<span class="size-1.5 rounded-full bg-foreground"></span>` : ""}</span>` : o.check !== undefined ? `<span class="grid w-4 place-items-center">${o.check ? `<i class="ph ph-check text-[14px]"></i>` : ""}</span>` : ico(o.icon);
    return `<div class="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${o.on ? "bg-accent" : ""} ${o.danger ? "text-destructive" : o.muted ? "text-muted-foreground" : "text-foreground"}">${lead}<span class="min-w-0 flex-1 truncate">${o.label}</span>${o.keys ? `<span class="ml-auto text-xs text-muted-foreground">${o.keys}</span>` : ""}${o.sub ? `<i class="ph ph-caret-right ml-auto text-[16px] text-foreground/60"></i>` : ""}</div>`;
  };
  return `<div class="absolute z-50 rounded-xl bg-popover p-1 text-popover-foreground shadow-float-sm" ${placeAt(at, w === "fit" ? "width:max-content;min-width:128px" : `width:${w}px`)}>${items.map(rowHtml).join("")}</div>`;
};

/** A popover card (ui/popover.tsx, ui/hover-card.tsx): white, 12px corners, `p` padding, holding `inner`. Placed by `anchor` or `left` and `top` (placeAt). */
const popover = (inner, { w = 320, p = 4, ...at } = {}) =>
  `<div class="absolute z-50 rounded-xl bg-popover text-popover-foreground shadow-float-sm ${p === 0 ? "" : p === 1 ? "p-1" : p === 3 ? "p-3" : "p-4"}" ${placeAt(at, `width:${w}px`)}>${inner}</div>`;

/** The ground dimmed under a dialog, a sheet or the command menu (DialogOverlay). */
const scrim = (inner, { center = true } = {}) =>
  `<div class="absolute inset-0 z-40 bg-black/20 ${center ? "grid place-items-center" : ""}">${inner}</div>`;

/** A sheet over the dimmed window: a white card of `w` by `h` holding `inner`, for a proposal's own modal. */
const sheet = (inner, { w = 760, h = 620 } = {}) =>
  scrim(`<div class="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-dialog" style="width:${w}px;height:${h}px">${inner}</div>`);

/**
 * A dialog (ui/dialog.tsx) over the dimmed window: 24px corners and
 * padding, the title (18px) and `line` under it, `body`, and the footer's buttons at the
 * right (`buttons`, finished HTML from `button`, the primary one last). `close` draws
 * the × in its corner; `w` its width (512 by default).
 */
const dialog = ({ title, line = "", body = "", buttons = "", close = true, w = 512 } = {}) =>
  scrim(`
  <div class="relative flex flex-col gap-4 rounded-3xl border border-border bg-background p-6 shadow-dialog" style="width:${w}px">
    ${close ? `<span class="absolute top-4 right-4 text-foreground/60"><i class="ph ph-x text-[16px]"></i></span>` : ""}
    <div class="flex flex-col gap-2 pr-6"><div class="text-lg leading-none font-medium">${title}</div>${line ? `<p class="text-sm text-muted-foreground">${line}</p>` : ""}</div>
    ${body}
    ${buttons ? `<div class="flex justify-end gap-2">${buttons}</div>` : ""}
  </div>`);

/** A key cap inside a button (ui/kbd.tsx): gray, or a tint of the white words on a `red` one. */
const buttonKeys = (keys, { red = false } = {}) =>
  `<span class="inline-flex h-5 min-w-5 items-center justify-center rounded-sm px-1 text-xs font-medium ${red ? "bg-white/20 text-white/90" : "bg-muted text-muted-foreground"}">${keys}</span>`;

/**
 * A question before something that can't be undone (ui/alert-dialog.tsx): no ×, the
 * window dimmed by half, `title` and `line` at the right of the 48px picture of what it
 * asks about (`lead`, as a toast's; "" for none), and Cancel (esc) beside the answer (↩),
 * `action` in `tone`. Deleting a chat at rest asks nothing: it goes, with Undo in a toast.
 */
const alertDialog = ({ title, line = "", lead = "", body = "", action = "Delete", tone = "destructive", w = 512 } = {}) => {
  const words = `<div class="text-lg font-medium">${title}</div>${line ? `<p class="text-sm text-muted-foreground">${line}</p>` : ""}`;
  return `<div class="absolute inset-0 z-40 grid place-items-center bg-black/50">
  <div class="flex flex-col gap-4 rounded-3xl border border-border bg-background p-6 shadow-dialog" style="width:${w}px">
    ${lead ? `<div class="flex gap-4"><span class="grid size-12 shrink-0 place-items-center ${line ? "mt-1" : ""}">${leadPicture(lead, { inDialog: true })}</span><div class="flex min-h-12 min-w-0 flex-1 flex-col justify-center gap-2">${words}</div></div>` : `<div class="flex flex-col gap-2">${words}</div>`}
    ${body}
    <div class="flex justify-end gap-2">${button(`Cancel${buttonKeys("esc")}`, { tone: "outline" })}${button(`${action}${buttonKeys("↩", { red: tone === "destructive" })}`, { tone })}</div>
  </div></div>`;
};

/**
 * The picture of what a toast or a question is about (toast-leads.tsx): a file's kind
 * (a FILE_GLYPHS key), `folder`, a Phosphor name such as "chat-circle", or finished HTML
 * (an app's icon, a project's mark), 36px on a toast's tint and 48px in a dialog.
 */
const leadPicture = (lead, { inDialog = false } = {}) => {
  if (lead.startsWith("<")) return lead;
  if (lead === "folder" && inDialog) return fileMark("folder", "text-[47px]");
  const mark = FILE_GLYPHS[lead] || lead === "folder" ? fileMark(lead, inDialog ? "text-[22px]" : "text-[19px]") : `<i class="ph ph-${lead} ${inDialog ? "text-[26px]" : "text-[20px]"} text-[var(--toast-muted,var(--color-muted-foreground))]"></i>`;
  return `<span class="grid ${inDialog ? "size-12 rounded-xl bg-foreground/6" : "size-9 rounded-lg bg-(--toast-tile)"} shrink-0 place-items-center overflow-hidden">${mark}</span>`;
};

/** A floating surface's lift (`shadow-float-md`): a soft shadow and a faint 1px edge. */
const FLOAT_MD = "shadow-float-md";

/**
 * Toasts (ui/toaster.tsx) in their one stack in the top right corner of the window's card,
 * 16px in from the window's right edge and over the tab row (`top` 16 on macOS, 40 with
 * `pc`), floating over splits, a dialog and the side panel alike. Each is the theme's inverse, dark glass with white
 * words in light mode and light glass in dark (`.toast-hud`), 12px corners, 13px words.
 * A title alone is one 40px row as wide as its words, and so is a title with a `line`
 * beside it under `row`, as Copied names its file. Anything more is a card up to 380px:
 * a 36px picture of what it is about (`lead`, as leadPicture's) or the kind's mark, the
 * title over its `line` (what it happened to, no quotes, one line; `after` follows it, as
 * "and 13 more") and its `description` (a sentence), then its buttons at the right on the
 * same row: `action` on a tint, `cancel` plain. Under a description the buttons go under
 * the words, except Undo. `keys` stand gray after the action's word, as Undo shows ⌘Z.
 * `progress` (0 to 100) draws a bar under the words. `icon` is a kind ("success" a green
 * check, "error" a red mark, "info", "warning", "loading" a spinner with no ×), a Phosphor
 * name, or HTML. `older` stands earlier toasts under it, newest first, as [title, options]
 * pairs, each 8px below the last and 5% smaller; the stack keeps three at most.
 */
const TOAST_KINDS = {
  success: ["check-circle", "text-(--toast-success)"],
  error: ["warning-circle", "text-(--toast-error)"],
  info: ["info", "text-(--toast-muted)"],
  warning: ["warning", "text-(--toast-muted)"],
};
// The opposite scheme's own colors, so what sits on the glass draws as it does on a page of that shade.
const TOAST_GLASS =
  "rounded-xl text-[13px] [color-scheme:dark] in-data-[scheme=dark]:[color-scheme:light] [--toast-success:light-dark(#176229,#7dcb87)] [--toast-error:light-dark(#b4324f,#ef6b82)] [--toast-fg:light-dark(#1c1a19,rgb(255_255_255/0.96))] [--toast-muted:light-dark(rgb(28_26_25/0.72),rgb(255_255_255/0.72))] [--toast-fill:light-dark(rgb(0_0_0/0.09),rgb(255_255_255/0.16))] [--toast-tile:light-dark(rgb(0_0_0/0.07),rgb(255_255_255/0.12))] [--toast-edge:light-dark(rgb(0_0_0/0.16),rgb(255_255_255/0.16))] bg-[light-dark(rgb(250_249_247/0.96),rgb(28_28_32/0.92))] text-(--toast-fg) backdrop-blur-[30px] backdrop-saturate-[1.6] shadow-[inset_0_0_0_1px_var(--toast-edge),0_1px_2px_rgb(0_0_0/0.18),0_4px_14px_rgb(0_0_0/0.18)]";
const toastCard = (title, { line = "", after = "", description = "", action = "", keys = "", cancel = "", icon = "", lead = "", progress, row, w = 380 } = {}) => {
  const hasButtons = Boolean(action || cancel);
  const isRow = row ?? (!lead && !line && !description && progress === undefined && !(hasButtons && icon));
  const isUnder = !isRow && hasButtons && Boolean(description) && action !== "Undo";
  const isFull = !isRow && (isUnder || progress !== undefined || (hasButtons && Boolean(line || description)));
  const kind = TOAST_KINDS[icon];
  const mark = !icon
    ? ""
    : icon.startsWith("<")
      ? icon
      : icon === "loading"
        ? spinner("text-[16px] text-(--toast-muted)")
        : kind
          ? `<i class="ph ph-fill ph-${kind[0]} ${kind[1]} ${isRow ? "text-[18px]" : "text-[22px]"}"></i>`
          : `<i class="ph ph-${icon} ${isRow ? "text-[18px]" : "text-[22px]"} text-(--toast-muted)"></i>`;
  const picture = !isRow && lead ? leadPicture(lead) : mark ? `<span class="grid shrink-0 place-items-center ${isRow ? "" : "min-h-4.5 w-9"} ${isUnder ? "-mt-0.5" : ""}">${mark}</span>` : "";
  const press = (label, cls) => `<span class="inline-flex ${isRow ? "h-6" : "h-7"} shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ${cls}">${label}</span>`;
  const buttons = (action ? press(`${action}${keys ? `<span class="font-normal text-(--toast-muted)">${keys}</span>` : ""}`, "bg-(--toast-fill)") : "") + (cancel ? press(cancel, "text-(--toast-muted)") : "");
  const named = line ? `<div class="flex min-w-0 text-(--toast-muted) ${isRow ? "leading-5" : "mt-px leading-4.5"}"><span class="truncate">${line}</span>${after ? `<span class="shrink-0 whitespace-pre"> ${after}</span>` : ""}</div>` : "";
  const box = isRow ? `items-center gap-2.5 py-2 ${mark ? "pl-3" : "pl-4"} ${icon === "loading" ? "pr-4" : "pr-2"}` : `gap-3 p-2.5 ${isUnder ? "items-start py-3" : "items-center"} ${picture ? "" : "pl-4"}`;
  const x = icon === "loading" || progress !== undefined ? "" : `<span class="grid size-6 shrink-0 place-items-center rounded-md text-(--toast-muted) ${isRow ? "" : isUnder ? "-mt-0.5" : "-ml-1"}"><i class="ph ph-x text-[12px]"></i></span>`;
  return `<div class="flex ${TOAST_GLASS} ${box} ${isFull ? "" : "w-fit"}" style="${isFull ? "" : "max-"}width:${w}px">${picture}<div class="min-w-0 flex-1 ${isRow ? "flex items-center gap-1.5" : isFull ? "" : "pr-1"}"><div class="font-medium ${isRow ? "leading-5" : "leading-4.5"} ${isRow && line ? "shrink-0" : ""}">${title}</div>${named}${description ? `<div class="${line ? "mt-1" : "mt-px"} leading-4.5 text-(--toast-muted)">${description}</div>` : ""}${progress === undefined ? "" : `<div class="mt-2 mb-0.5 h-1 overflow-hidden rounded-full bg-(--toast-fill)"><div class="h-full rounded-full bg-(--toast-fg) opacity-85" style="width:${progress}%"></div></div>`}${isUnder ? `<div class="mt-2.5 flex gap-1.5">${buttons}</div>` : ""}</div>${isUnder ? "" : buttons}${x}</div>`;
};
/** A toast's height in layout px, guessed from its words, to stand the older ones under it. */
const toastHeight = (title, { line = "", description = "", action = "", lead = "", icon = "", progress, row, w = 380 } = {}) => {
  if (row || (!line && !description && !lead && progress === undefined && !(action && icon))) return 40;
  const lines = (t) => Math.max(1, Math.ceil(String(t).replace(/<[^>]*>/g, "").length / Math.floor((w - 100) / 6.4)));
  const words = 18 * lines(title) + (line ? 19 : 0) + (description ? (line ? 4 : 1) + 18 * lines(description) : 0) + (progress === undefined ? 0 : 14);
  return Math.max(36, words) + 20 + (description && action && action !== "Undo" ? 42 : 0);
};
const toast = (title, { right = 16, top = 16, older = [], ...opts } = {}) => {
  const all = [[title, opts], ...older.slice(0, 2)];
  let below = 0;
  const cards = all.map(([t, o = {}], i) => {
    const at = below;
    below += toastHeight(t, o) * (1 - i * 0.05) + 8;
    return `<div class="absolute top-0 right-0 flex w-95 origin-top-right justify-end" style="transform:translateY(${at}px) scale(${1 - i * 0.05});z-index:${all.length - i}">${toastCard(t, o)}</div>`;
  });
  return `<div class="absolute z-50" style="right:${right}px;top:${top}px;width:380px">${cards.join("")}</div>`;
};

/**
 * The command menu (command-menu.tsx), ⌘K from anywhere: 640px over the dimmed window,
 * held 12% from the top (`top`), its 52px field over a list cut off at 480px. With
 * nothing typed, the first row lit: under Open tabs the window's other tab groups as
 * their sidebar rows (`groups`, GROUPS-style objects, at most three, drawn with no pin
 * and no project badge) and All Tabs; Recent chats (the chats no group has open, each
 * with its project, muted, its message count and time at the right) and All chats; what
 * the tab up offers ("This chat"); and under a line New Tab Group, New Tab and Settings.
 * `q` types into the field; `rows` replaces the list with [icon, label, keys, { where,
 * time, count, unread, end, on }] rows (cmdRow), `{ group, on }` for a tab group's row,
 * `{ head }` for a section's heading and "rule" for a line. The first row is lit unless
 * one says `on`.
 */
const commandMenu = ({ q = "", rows, groups = [], top = 96 } = {}) => {
  // The chats no group open has a tab on, the pricing chat's being up, with a message count each.
  const open = new Set([PRICING_TITLE, ...groups.map((g) => g.title)]);
  const recent = ROWS.map((r, i) => ({ ...r, count: [12, 6, 4, 8, 3][i] }))
    .filter((r) => !open.has(r.title))
    .slice(0, 3);
  const list =
    rows ??
    [
      { head: "Open tabs" },
      ...groups.slice(0, 3).map((group) => ({ group })),
      ["tabs", "All Tabs", "⇧⌘K"],
      ...(recent.length ? [{ head: "Recent chats" }] : []),
      ...recent.map((r) => ["chat-circle", r.title, r.time, { time: true, count: r.count, unread: r.unread, where: r.project }]),
      ...(recent.length ? [] : ["rule"]),
      ["chats-circle", "All chats", ""],
      { head: "This chat" },
      ["square-split-horizontal", "New Tab in Split", "⌥⌘N"],
      ["pencil-simple", "Rename", ""],
      ["star", "Add to Bookmarks", ""],
      ["cards-three", "Change Project…", ""],
      ["archive", "Archive", "⌃⌘A"],
      "rule",
      [TAB_GROUP_ICON, "New Tab Group", "⌘N"],
      ["plus", "New Tab", "⌘T"],
      ["gear-six", "Settings", "⌘,"],
    ];
  const optsOf = (r) => (Array.isArray(r) ? (r[3] ?? {}) : r);
  const named = list.some((r) => r !== "rule" && !r.head && optsOf(r).on !== undefined);
  let first = !named;
  let headed = false;
  // A list taller than its box fades at the foot.
  const runsOn = list.reduce((h, r) => h + (r === "rule" ? 17 : r.head ? 36 : r.group ? 52 : 36), 0) > 480;
  const body = list
    .map((r) => {
      if (r === "rule") return `<div class="px-2.5 py-2"><div class="h-px border-t-[0.5px] border-border"></div></div>`;
      if (r.head) {
        const pad = headed ? "pt-5" : "pt-2";
        headed = true;
        return `<div class="px-2.5 pb-1 text-xs leading-4 font-medium text-muted-foreground ${pad}">${r.head}</div>`;
      }
      headed = true;
      const on = named ? Boolean(optsOf(r).on) : first;
      first = false;
      if (r.group) return `<div class="rounded-lg ${on ? "bg-foreground/6" : ""}">${groupRow({ ...r.group, project: "", pinned: false })}</div>`;
      return cmdRow(r[0], r[1], r[2] || "", { ...r[3], on });
    })
    .join("");
  const field = q
    ? `<span class="text-[15px]">${q}</span><span class="-ml-2 h-4.5 w-px bg-foreground"></span>`
    : `<span class="text-[15px] text-muted-foreground/70">Search or type an address</span>`;
  return `<div class="absolute inset-0 z-40 bg-black/20"><div data-overlay="free" class="absolute left-1/2 w-[640px] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-dialog" style="top:${top}px"><div class="flex h-13 items-center gap-2 px-4.5"><i class="ph ph-magnifying-glass text-[16px] text-muted-foreground"></i>${field}</div><div class="max-h-[480px] overflow-hidden p-2 ${runsOn ? "[mask-image:linear-gradient(#000_calc(100%-1.75rem),transparent)]" : ""}">${body}</div></div></div>`;
};

/** The card a warning pill opens (network-status-pill.tsx): what is out and what still works. */
const statusCard = (title, line, { right = 44, top = 38, extra = "" } = {}) =>
  `<div data-overlay="free" class="absolute z-50 w-80 rounded-xl bg-popover p-4 shadow-float-sm" style="right:${right}px;top:${top}px"><p class="text-sm font-semibold">${title}</p><p class="mt-1 text-sm text-muted-foreground">${line}</p>${extra}</div>`;

/**
 * Send feedback (feedback-dialog.tsx), 608px wide over the dimmed window: the title and
 * its line with − and × in the corner, the kinds as two rows of tiles (`picked` the label
 * of one of FEEDBACK_KINDS, which takes a teal edge), then one focused field holding what
 * goes with the note as chips (`chips`: [icon, label, removable]), the note (`comment`),
 * + for images and the microphone, and Send at the foot. `reply` adds the reply field at
 * the foot, as signed out: `true` empty, or the address typed.
 */
const FEEDBACK_KINDS = [
  ["thumbs-up", "Good result"],
  ["smiley-meh", "Okay result"],
  ["thumbs-down", "Bad result"],
  ["bug", "Bug"],
  ["hourglass", "Too slow"],
  ["shooting-star", "Idea"],
  ["paint-brush", "Polish"],
  ["dots-three-circle", "Other"],
];
const feedbackDialog = ({
  comment = "",
  picked = "",
  chips = [
    ["chat-circle", "Help desk pr...m, Freshdesk", true],
    ["clock-counter-clockwise", "Recent activity", true],
    ["info", "Diagnostics", false],
  ],
  reply = false,
} = {}) =>
  scrim(`
  <div class="relative flex w-[608px] flex-col overflow-hidden rounded-3xl border border-border bg-background shadow-dialog">
    <div class="absolute top-3 right-3 flex items-center gap-0.5">${iconButton("minus", { size: 7 })}${iconButton("x", { size: 7 })}</div>
    <div class="flex flex-col gap-2 px-6 pt-5.5 pb-4.5"><div class="pr-14 text-lg leading-none font-medium">Send feedback</div><p class="text-[13px] leading-5 text-muted-foreground">We read every submission, and ship improvements daily. Only the Instrument team will see what you share.</p></div>
    <div class="flex flex-col gap-3.5 px-6">
      <div class="grid grid-cols-4 gap-1.5">${FEEDBACK_KINDS.map(([icon, k]) => `<span class="flex h-10 items-center gap-2 rounded-lg px-3 text-[13px] font-medium ${k === picked ? "bg-brand-500/10 text-foreground inset-ring inset-ring-brand-600 dark:bg-brand-500/12 dark:inset-ring-brand-400/70" : "bg-foreground/5 text-foreground/80"}"><i class="ph ph-${icon} text-[16px]"></i>${k}</span>`).join("")}</div>
      <div class="flex flex-col rounded-xl ${FIELD_SURFACE} outline-3 outline-ring/50 outline-solid">
        ${chips.length ? `<div class="flex flex-wrap gap-1.5 px-3 pt-3 pb-2">${chips.map(([icon, label, removable]) => `<span class="inline-flex h-7 items-center gap-1.5 rounded-[9px] bg-foreground/4 px-2 text-xs ring-1 ring-border ring-inset"><i class="ph ph-${icon} text-[16px]"></i>${label}${removable ? `<i class="ph ph-x ml-1 text-[12px] text-muted-foreground"></i>` : ""}</span>`).join("")}</div>` : ""}
        <div class="min-h-24 px-3.5 py-2 text-sm leading-5 ${comment ? "" : "text-muted-foreground"}">${comment || "What happened, and what did you expect?"}</div>
        <div class="flex items-center gap-2 px-2.5 pb-2 text-xs text-muted-foreground"><span class="grid size-7 place-items-center rounded-full bg-muted"><i class="ph ph-regular ph-plus text-[16px]"></i></span>Add images, or paste or drop them here<span class="ml-auto grid size-7 place-items-center"><i class="ph ph-microphone text-[16px]"></i></span></div>
      </div>
    </div>
    <div class="flex items-center gap-2 px-6 pt-4 pb-5"><div class="min-w-0 flex-1">${reply ? textField({ value: reply === true ? "" : reply, ph: "Email for a reply (optional)", cls: "max-w-80" }) : ""}</div>${button(`Send${buttonKeys("⌘↩")}`, { tone: "brand" })}</div>
  </div>`);
