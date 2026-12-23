// Pieces in Studio's look for what rounds kept redrawing by hand: the window with its slots
// moved or swapped, the chat's cards, and the reply box with what proposals add. They load
// after the skill's neutral pieces (box, bar, chip, pill, crop) and replace its win, card
// and composer. Each takes what goes inside it first and its options second; a part may
// define a piece of the same name, and its own wins. Only a part of frames loads this
// file: a JS part pastes the kit into one scope, where these names would collide.
// The window checked 2026-12-08 against appWindow and window.js's sidebar and side panel,
// the card 2026-12-23 against chat.js's cardBox (chat-box.tsx).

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
 * A card as the chat draws its own (chat.js cardBox): `title` and an `icon` head it with
 * `end` at the head's right, a `line` under the title, `children` under that and `foot`
 * for its buttons, which go at the right with the filled one last. `w` in pixels; `tint`
 * for a proposal's card in the brand's pale tint.
 */
const card = (children = "", { title = "", line = "", icon = "", end = "", foot = "", w, tint = false, cls = "" } = {}) => {
  const box = cardBox({ icon, title, line: title || end ? line : "", end, body: `${!(title || end) && line ? `<p class="text-[13px] leading-5 text-muted-foreground">${line}</p>` : ""}${children ? `<div class="${title || line ? "mt-3" : ""} ${title && icon ? "ml-7.5" : ""} min-w-0">${children}</div>` : ""}`, buttons: foot, cls: `${tint ? "from-brand-50! to-brand-50!" : ""} max-w-none ${cls}` });
  return w ? `<div class="max-w-full" style="width:${w}px">${box}</div>` : box;
};

/**
 * The composer as a proposal draws it: replyBox with, unless given, the model at "Auto"
 * and no Project chip. Every replyBox option passes through.
 */
const composer = (opts = {}) => replyBox({ model: "Auto", mark: "", ...opts });
