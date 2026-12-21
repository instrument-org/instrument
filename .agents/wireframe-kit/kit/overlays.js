// ---- overlays ---------------------------------------------------------------------
// What draws over the window: menus, popovers, tooltips, dialogs and sheets, toasts, the
// command menu and a status pill's card. Pass them as appWindow's `over`. A menu or card
// that opens from a control is placed by `anchor` (placeAt below); the rest by `left`
// and `top` in the window's pixels. The command menu (command-menu.tsx, group-row-lines.tsx,
// switch-to-tab.tsx) measured 2026-12-20 off tg-cmdk, cmdk-groups, cmdk-search and
// cmdk-switch-to-tab; the toast (toaster.tsx, undo-toast.tsx, update-check-toast.tsx,
// notices.tsx) and the dialog's dimmed ground (dialog.tsx) 2026-12-17 off
// tg-toast-archived; menus, popovers and Send feedback (feedback-dialog) last measured
// 2026-10-31.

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
 * HTML or a Phosphor name. Placed by `anchor` or `left` and `top` (placeAt).
 */
const menu = (items, { w = 240, ...at } = {}) => {
  const ico = (i) => (!i ? "" : i.startsWith("<") ? i : `<i class="ph ph-${i} text-[16px] text-muted-foreground"></i>`);
  const rowHtml = (it) => {
    if (it === "rule") return `<div class="-mx-1 my-1 h-px bg-border"></div>`;
    const o = Array.isArray(it) ? { icon: it[0], label: it[1], keys: it[2] } : it;
    if (o.head) return `<div class="px-3 pt-1.5 pb-1 text-[12px] text-muted-foreground">${o.head}</div>`;
    const lead = o.dot !== undefined ? `<span class="grid w-3 place-items-center">${o.dot ? `<span class="size-1.5 rounded-full bg-foreground"></span>` : ""}</span>` : o.check !== undefined ? `<span class="grid w-4 place-items-center">${o.check ? `<i class="ph ph-check text-[14px]"></i>` : ""}</span>` : ico(o.icon);
    return `<div class="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm ${o.on ? "bg-accent" : ""} ${o.danger ? "text-destructive" : o.muted ? "text-muted-foreground" : "text-foreground"}">${lead}<span class="min-w-0 flex-1 truncate">${o.label}</span>${o.keys ? `<span class="ml-auto text-xs text-muted-foreground">${o.keys}</span>` : ""}${o.sub ? `<i class="ph ph-caret-right ml-auto text-[16px] text-foreground/60"></i>` : ""}</div>`;
  };
  return `<div class="absolute z-50 rounded-xl bg-popover p-1 text-popover-foreground shadow-xl ring-1 ring-black/8" ${placeAt(at, `width:${w}px`)}>${items.map(rowHtml).join("")}</div>`;
};

/** A popover card (ui/popover.tsx, ui/hover-card.tsx): white, 12px corners, `p` padding, holding `inner`. Placed by `anchor` or `left` and `top` (placeAt). */
const popover = (inner, { w = 320, p = 4, ...at } = {}) =>
  `<div class="absolute z-50 rounded-xl bg-popover text-popover-foreground shadow-xl ring-1 ring-black/8 ${p === 0 ? "" : p === 3 ? "p-3" : "p-4"}" ${placeAt(at, `width:${w}px`)}>${inner}</div>`;

/** The ground dimmed under a dialog, a sheet or the command menu (DialogOverlay). */
const scrim = (inner, { center = true } = {}) =>
  `<div class="absolute inset-0 z-40 bg-black/20 ${center ? "grid place-items-center" : ""}">${inner}</div>`;

/** A sheet over the dimmed window: a white card of `w` by `h` holding `inner`, for a proposal's own modal. */
const sheet = (inner, { w = 760, h = 620 } = {}) =>
  scrim(`<div class="flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl" style="width:${w}px;height:${h}px">${inner}</div>`);

/**
 * A dialog (ui/dialog.tsx and alert-dialog.tsx) over the dimmed window: 24px corners and
 * padding, the title (18px) and `line` under it, `body`, and the footer's buttons at the
 * right (`buttons`, finished HTML from `button`, the primary one last). `close` draws
 * the × in its corner; `w` its width (512 by default).
 */
const dialog = ({ title, line = "", body = "", buttons = "", close = true, w = 512 } = {}) =>
  scrim(`
  <div class="relative flex flex-col gap-4 rounded-3xl border border-border bg-background p-6 shadow-2xl" style="width:${w}px">
    ${close ? `<span class="absolute top-4 right-4 text-foreground/60"><i class="ph ph-x text-[16px]"></i></span>` : ""}
    <div class="flex flex-col gap-2 pr-6"><div class="text-lg leading-none font-medium">${title}</div>${line ? `<p class="text-sm text-muted-foreground">${line}</p>` : ""}</div>
    ${body}
    ${buttons ? `<div class="flex justify-end gap-2">${buttons}</div>` : ""}
  </div>`);

/** A floating surface's lift (`shadow-float-md`): a soft shadow and a faint 1px edge. */
const FLOAT_MD = "shadow-[0_4px_8px_-1px_rgb(10_13_18/0.05),0_2px_4px_-2px_rgb(10_13_18/0.06),0_0_0_1px_rgb(10_13_18/0.1)]";

/**
 * Toasts (ui/toaster.tsx) in their one stack at the window's top right, 16px in from its
 * right edge and 8px under the tab row (`top` 56 on macOS), floating over splits, a
 * page's toolbar and the side panel. A toast is the theme's inverse: smoked dark glass
 * with white words in light mode (`.toast-hud`), 12px corners, a 13px medium title in the
 * system face. With only a title it is a row as wide as its words, × at its end. With a
 * `line` under the title, or an `action`, it is a card 380px wide (a notice's is 340,
 * `w`): its icon at the left, × in its top right corner, and its buttons on a row under
 * the words where they start, `action` on a light tint and `cancel` plain after it.
 * `keys` stand gray after the action's word, as Undo shows ⌘Z. `icon` is a kind
 * ("success" a green check, "error" a red mark, "info", "warning", "loading" a spinner
 * with no ×), a Phosphor name drawn muted, or HTML. `older` stands earlier
 * toasts under it, newest first, as [title, options] pairs, each 8px below the last and
 * 5% smaller; the stack keeps three at most.
 */
/** Phosphor's filled marks as the toaster draws them, inline since pages load only the regular weight. */
const toastMark = (d, cls) => `<svg viewBox="0 0 256 256" class="size-5 ${cls}" fill="currentColor"><path d="${d}"/></svg>`;
const TOAST_KINDS = {
  success: toastMark("M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm45.66,85.66-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35a8,8,0,0,1,11.32,11.32Z", "text-[#7dcb87]"),
  error: toastMark("M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm-8,56a8,8,0,0,1,16,0v56a8,8,0,0,1-16,0Zm8,104a12,12,0,1,1,12-12A12,12,0,0,1,128,184Z", "text-[#ef6b82]"),
  info: toastMark("M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm-4,48a12,12,0,1,1-12,12A12,12,0,0,1,124,72Zm12,112a16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40a8,8,0,0,1,0,16Z", "text-white/60"),
  warning: toastMark("M236.8,188.09,149.35,36.22h0a24.76,24.76,0,0,0-42.7,0L19.2,188.09a23.51,23.51,0,0,0,0,23.72A24.35,24.35,0,0,0,40.55,224h174.9a24.35,24.35,0,0,0,21.33-12.19A23.51,23.51,0,0,0,236.8,188.09ZM120,104a8,8,0,0,1,16,0v40a8,8,0,0,1-16,0Zm8,88a12,12,0,1,1,12-12A12,12,0,0,1,128,192Z", "text-white/60"),
  loading: `<i class="ph ph-circle-notch animate-spin text-[18px] text-white/60"></i>`,
};
const toastCard = (title, { line = "", action = "", keys = "", cancel = "", icon = "", w = 380 } = {}) => {
  const ico = !icon ? "" : icon.startsWith("<") ? icon : (TOAST_KINDS[icon] ?? `<i class="ph ph-${icon} text-[20px] text-white/60"></i>`);
  const x = icon === "loading" ? "" : `<span class="grid size-6 shrink-0 place-items-center rounded-md text-white/60"><i class="ph ph-x text-[12px]"></i></span>`;
  const label = keys ? `<span class="inline-flex items-baseline gap-1.5">${action}<span class="text-xs font-normal text-white/60">${keys}</span></span>` : action;
  const buttons = (action ? `<span class="inline-flex h-6 items-center rounded-md bg-white/12 px-2 text-xs font-medium text-white/94">${label}</span>` : "") + (cancel ? `<span class="inline-flex h-6 items-center rounded-md px-2 text-xs font-medium text-white/60">${cancel}</span>` : "");
  const glass = `rounded-xl bg-[rgb(28_28_32/0.76)] backdrop-blur-[30px] backdrop-saturate-[1.6] text-[13px] text-white/94 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.1),inset_0_1px_0_rgb(255_255_255/0.08),0_1px_2px_rgb(0_0_0/0.18),0_4px_14px_rgb(0_0_0/0.18)] [font-family:ui-sans-serif,system-ui,-apple-system,sans-serif]`;
  if (!line && !action)
    return `<div style="max-width:${w}px" class="flex w-fit items-center gap-3 py-2 pr-2 pl-4 ${glass}">${ico ? `<span class="flex min-h-5 min-w-5 shrink-0 items-center justify-center">${ico}</span>` : ""}<span class="min-w-0 flex-1 leading-5 font-medium">${title}</span>${x}</div>`;
  return `<div class="flex items-start py-3.5 pr-3 pl-4 ${glass}" style="width:${w}px">${ico ? `<span class="mr-3 flex min-h-5 min-w-5 shrink-0 items-center justify-center">${ico}</span>` : ""}<div class="min-w-0 flex-1"><div class="leading-5 font-medium">${title}</div>${line ? `<div class="mt-1 line-clamp-3 leading-5 text-white/60">${line}</div>` : ""}${buttons ? `<div class="mt-2.5 flex gap-1.5">${buttons}</div>` : ""}</div>${x ? `<span class="-mt-0.5 ml-3">${x}</span>` : ""}</div>`;
};
/** A toast's height in layout px, guessed from its words, to stand the older ones under it. */
const toastHeight = (title, { line = "", action = "", w = 380 } = {}) => {
  if (!line && !action) return 40;
  const perLine = Math.floor((w - 80) / 6.6);
  const lines = (t) => Math.max(1, Math.ceil(String(t).replace(/<[^>]*>/g, "").length / perLine));
  return 28 + 20 * lines(title) + (line ? 4 + 20 * Math.min(3, lines(line)) : 0) + (action ? 34 : 0);
};
const toast = (title, { right = 16, top = 56, older = [], ...opts } = {}) => {
  const all = [[title, opts], ...older.slice(0, 2)];
  let below = 0;
  const cards = all.map(([t, o = {}], i) => {
    const at = below;
    below += toastHeight(t, o) * (1 - i * 0.05) + 8;
    return `<div class="absolute top-0 right-0 origin-top-right" style="transform:translateY(${at}px) scale(${1 - i * 0.05});z-index:${all.length - i}">${toastCard(t, o)}</div>`;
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
      ["tabs", "All Tabs", "⇧⌘A"],
      ...(recent.length ? [{ head: "Recent chats" }] : []),
      ...recent.map((r) => ["chat-circle", r.title, r.time, { time: true, count: r.count, unread: r.unread, where: r.project }]),
      ...(recent.length ? [] : ["rule"]),
      ["chats-circle", "All chats", ""],
      { head: "This chat" },
      ["square-split-horizontal", "New Tab in Split", "⌥⌘N"],
      ["pencil-simple", "Rename", ""],
      ["star", "Add to Bookmarks", ""],
      ["cards-three", "Change Project…", ""],
      ["archive", "Archive", ""],
      "rule",
      [TAB_GROUP_ICON, "New Tab Group", "⌘N"],
      ["plus", "New Tab", "⌘T"],
      ["gear-six", "Settings", "⌘,"],
    ];
  const optsOf = (r) => (Array.isArray(r) ? (r[3] ?? {}) : r);
  const named = list.some((r) => r !== "rule" && !r.head && optsOf(r).on !== undefined);
  let first = !named;
  let headed = false;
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
  return `<div class="absolute inset-0 z-40 bg-black/20"><div data-overlay="free" class="absolute left-1/2 w-[640px] -translate-x-1/2 overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl" style="top:${top}px"><div class="flex h-13 items-center gap-2 px-4.5"><i class="ph ph-magnifying-glass text-[16px] text-muted-foreground"></i>${field}</div><div class="max-h-[480px] overflow-hidden p-2">${body}</div></div></div>`;
};

/** The card a warning pill opens (network-status-pill.tsx): what is out and what still works. */
const statusCard = (title, line, { right = 44, top = 38, extra = "" } = {}) =>
  `<div data-overlay="free" class="absolute z-50 w-80 rounded-xl bg-popover p-4 shadow-xl ring-1 ring-black/8" style="right:${right}px;top:${top}px"><p class="text-sm font-semibold">${title}</p><p class="mt-1 text-sm text-muted-foreground">${line}</p>${extra}</div>`;

/**
 * Send feedback (feedback-dialog): 960x640 over the dimmed window. At the left the
 * title and its line, Comments, Add images, and the checklist of what goes with it
 * (`items`: [label, size, checked, depth]); at the right the item picked (`preview`:
 * its title, size and body, a JSON block by default); Cancel and Send at the foot.
 */
const feedbackDialog = ({
  comment = "",
  items = [["Diagnostics", "3 KB", true, 0], ["About this Mac and app", "1 KB", true, 1], ["Recent errors", "3 KB", true, 1]],
  picked = 1,
  preview = { title: "About this Mac and app", size: "1 KB", body: `<pre class="rounded-lg bg-foreground/[0.03] p-3 font-mono text-[11px] leading-[17px] text-[#2c5aa0]">{
  "app": { "version": "2.0.0-beta.119" },
  "locale": "en-US",
  "os": { "arch": "arm64", "platform": "darwin", "version": "26.6.2" }
}</pre>` },
} = {}) =>
  scrim(`
  <div class="flex h-[640px] w-[960px] flex-col overflow-hidden rounded-3xl bg-background shadow-2xl ring-1 ring-black/5">
    <div class="flex min-h-0 flex-1">
      <div class="flex w-[352px] shrink-0 flex-col gap-3 border-r border-border p-6">
        <div><div class="text-lg font-medium">Send feedback</div><p class="mt-1 text-sm text-muted-foreground">Only the Instrument team will see what you send. Pick anything below to read it first, and uncheck what you’d rather keep to yourself.</p></div>
        <div class="text-[13px] font-medium">Comments</div>
        ${textArea({ value: comment, ph: "What happened, and what did you expect?", rows: 2, focus: !comment })}
        <span>${button("Add images", { tone: "outline", size: "sm", icon: "image" })}</span>
        <div class="flex flex-col">${items
          .map(
            ([label, size, on, depth], i) =>
              `<div class="flex h-8 items-center gap-2.5 rounded-lg pr-2 ${depth ? "pl-8" : "pl-2"} text-[13px] ${i === picked ? "bg-foreground/6" : ""}">${checkbox(on)}${depth ? `<i class="ph ph-info text-[14px] text-muted-foreground"></i>` : ""}<span class="flex-1 ${depth ? "" : "font-medium"}">${label}</span><span class="text-[12px] text-muted-foreground">${size}</span></div>`,
          )
          .join("")}</div>
      </div>
      <div class="flex min-w-0 flex-1 flex-col">
        <div class="flex h-12 shrink-0 items-center border-b border-border px-4 text-sm font-medium"><span class="flex-1">${preview.title}</span><span class="text-[12px] font-normal text-muted-foreground">${preview.size}</span></div>
        <div class="min-h-0 flex-1 overflow-hidden p-3">${preview.body}</div>
      </div>
    </div>
    <div class="flex shrink-0 justify-end gap-2 border-t border-border px-6 py-3">${button("Cancel", { tone: "outline" })}${button("Send", { tone: "brand" })}</div>
  </div>`);
