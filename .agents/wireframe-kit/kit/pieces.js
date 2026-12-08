// Pieces in Studio's look for what rounds kept redrawing by hand: the window with its slots
// moved or swapped, the chat's cards, and the reply box with what proposals add. They load
// after the skill's neutral pieces (box, bar, chip, pill, crop) and replace its win, card
// and composer. Each takes what goes inside it first and its options second; a part may
// define a piece of the same name, and its own wins. Only a part of frames loads this
// file: a JS part pastes the kit into one scope, where these names would collide.
// Checked 2026-12-08 against appWindow and window.js's sidebar and side panel.

/**
 * The window as appWindow draws it, with every slot open: `side` in place of the sidebar
 * (sidebar() unless given, "" for none), `top` across the card over `children`, `panel`
 * at the right (sidePanel(), "" for none), `over` on a layer over everything and `peek`
 * for the sidebar laid over the card.
 * `win(body, opts)` or `win({ body, ...opts })`.
 */
const win = (children, opts = {}) => {
  const o = typeof children === "object" && children !== null ? children : { ...opts, body: children };
  const { side, top = "", panel = "", over = "", peek = false, dark = false } = o;
  const body = o.body ?? chatSide();
  return appWindow({
    sidebar: side === "" ? false : (side ?? sidebar()),
    body: `${top}<div class="relative flex min-h-0 flex-1 flex-col">${body}</div>`,
    panel,
    over,
    peek,
    dark,
  });
};

/** Grey bars for incidental text, one per width: `bars("100%", "62%")`, wrapped in `space-y-2.5`. */
const bars = (...widths) => widths.map((w) => `<div class="h-2.5 rounded-full bg-gray-300" style="width:${w}"></div>`).join("");

/**
 * A card as the chat draws its own (the permission and question cards): `title` and an
 * `icon` head it with `end` at the head's right, a `line` under the title, `children`
 * under that and `foot` for its buttons. `w` in pixels; `tint` for a card at work.
 */
const card = (children = "", { title = "", line = "", icon = "", end = "", foot = "", w, tint = false, cls = "" } = {}) =>
  `<div class="rounded-2xl border border-border ${tint ? "bg-brand-50/60" : "bg-card"} p-3 shadow-xs ${cls}"${w ? ` style="width:${w}px"` : ""}>${
    title || end
      ? `<div class="flex items-start justify-between gap-3"><p class="flex min-w-0 items-center gap-2 text-sm font-medium">${icon ? `<i class="ph ph-${icon} text-[16px] text-muted-foreground"></i>` : ""}<span class="truncate">${title}</span></p>${end}</div>`
      : ""
  }${line ? `<p class="mt-1 text-xs leading-5 text-muted-foreground">${line}</p>` : ""}${children ? `<div class="${title || line ? "mt-2.5" : ""}">${children}</div>` : ""}${foot ? `<div class="mt-3 flex items-center gap-2">${foot}</div>` : ""}</div>`;

/**
 * The composer as a proposal draws it: replyBox with, unless given, the model at "Auto"
 * and no Project chip. Every replyBox option passes through.
 */
const composer = (opts = {}) => replyBox({ model: "Auto", mark: "", ...opts });
