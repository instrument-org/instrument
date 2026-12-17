// ---- composing ------------------------------------------------------------------
// The pieces around the composer (chat.js replyBox). Measured 2026-12-17 off
// chat-plus-menu; the notes over the box and the problem row are from components. The
// model control (model-chip.tsx, model-notice.tsx), the note over the box
// (reply-note.tsx, billing/chat-note.tsx), a chip over its words (context-chip.tsx,
// attached-item-preview.tsx) and the + menu (composer-add-menu.tsx).
// A draft is written in a new tab's composer (chat.js newTabSide).

/** The model control (model-picker.tsx's trigger): the provider's mark and the model's name, gray, with a caret. `warn` is the amber of a model with a problem; `empty` is "Add a provider" in the brand's ink while none is connected. */
const modelTrigger = (name, { mark = "instrumentglyph", warn = false, empty = false } = {}) =>
  empty
    ? `<span class="flex h-6 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-brand-700"><i class="ph ph-info text-[16px]"></i>Add a provider</span>`
    : `<span class="flex h-6 min-w-0 items-center gap-2 rounded-lg px-1.5 text-xs font-medium ${warn ? "text-yellow-700" : "text-gray-400"}">${warn ? `<i class="ph ph-warning text-[16px]"></i>` : brand(mark, "size-4 grayscale opacity-60")}<span class="truncate">${name}</span><i class="ph ph-caret-down text-[11px]"></i></span>`;

/**
 * The note over a chat's reply box (reply-note.tsx), as wide as the box, 18px corners,
 * 8px above it: the icon, the words with `line` under them, then its buttons in a row
 * under both. "warn" is the yellow of something in the way of the next reply; "neutral"
 * is white with its icon held back (`brandIcon` tints it, as the offers do). `action` is
 * one 28px light button, `emphasis` makes it the brand's, `buttons` replaces the row,
 * `dismiss` adds the × at the top right. Pass it as chatSide's or newTabSide's `foot`.
 */
const replyNote = (text, { line = "", action = "Add a provider", emphasis = false, buttons, tone = "warn", icon = "warning", brandIcon = false, dismiss = false } = {}) => {
  const warn = tone === "warn";
  const row = buttons ?? (action ? replyNoteButton(action, { emphasis }) : "");
  return `<div class="mb-2 min-w-0 rounded-[18px] py-3 pr-2 pl-3.5 text-[13px] leading-5 shadow-xs ring-1 ring-inset ${warn ? "bg-yellow-50 text-yellow-900 ring-yellow-300" : "bg-white text-foreground/70 ring-black/[0.06]"}"><div class="flex items-start gap-2.5"><i class="ph ph-${icon} mt-0.5 text-[16px] ${warn ? "text-yellow-700" : brandIcon ? "text-brand-700" : "text-foreground/45"}"></i><div class="min-w-0 flex-1 pr-1.5"><p>${text}</p>${line ? `<p class="opacity-75">${line}</p>` : ""}${row ? `<div class="mt-2.5 flex flex-wrap items-center gap-2">${row}</div>` : ""}</div>${dismiss ? `<span class="-my-1 grid size-7 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-x text-[14px]"></i></span>` : ""}</div></div>`;
};

/** One of the note's buttons (reply-note.tsx ReplyNoteButton): 28px, white with a hairline, or the brand's fill with `emphasis`. */
const replyNoteButton = (label, { emphasis = false } = {}) =>
  `<span class="inline-flex h-7 shrink-0 items-center rounded-lg px-3 font-medium shadow-xs ${emphasis ? "bg-brand-600 text-white" : "bg-white text-foreground ring-1 ring-black/10"}">${label}</span>`;

/** The note while no AI provider is connected (model-notice.tsx, model-status.ts): quiet, the providers' cpu mark in the brand's ink, and Add a provider. */
const noProviderNote = () => replyNote("No AI provider yet", { tone: "neutral", icon: "cpu", brandIcon: true });

/** The note once a trial is spent (billing.ts, billing/chat-note.tsx): yellow, with Change model while another model could answer (`changeModel`), then Choose a plan in the brand's fill. */
const trialEndedNote = ({ changeModel = true } = {}) =>
  replyNote("Your free trial has ended.", { buttons: (changeModel ? replyNoteButton("Change model") : "") + replyNoteButton("Choose a plan", { emphasis: true }) });

/**
 * A chip over a composer's words (attached-item-preview.tsx, context-chip.tsx): 28px,
 * the tab's mark and name on a faint ground with a hairline. `on` raises the one
 * picked; `x` draws the × that leaves it out. `t` is a tab.
 */
const composerChip = (t, { on = false, x = true } = {}) =>
  `<span class="inline-flex h-7 max-w-56 min-w-0 shrink-0 items-center gap-1.5 rounded-[9px] pl-1.5 text-[12.5px] text-foreground ring-1 ${x ? "pr-1" : "pr-2"} ${on ? "bg-foreground/[0.09] font-medium ring-foreground/20" : "bg-foreground/4 ring-border"}"><span class="grid size-4 shrink-0 place-items-center">${tabMark(t, "size-4 text-[8px]")}</span><span class="truncate">${tabTitle(t)}</span>${x ? `<span class="grid size-5 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-x text-[12px]"></i></span>` : ""}</span>`;

/** The reply box's plus menu (composer-add-menu.tsx), 288 wide from the composer's left edge: Browser and This Mac, the attach actions, then Apps and Skills with the keys that name one without the menu. */
const plusMenu = ({ left, top, w = 288, computer = "This Mac" } = {}) =>
  menu(
    [
      [`<i class="ph ph-globe text-[15px]"></i>`, "Browser"],
      [`<i class="ph ph-desktop text-[15px]"></i>`, computer],
      "rule",
      [`<i class="ph ph-paperclip text-[15px]"></i>`, "Attach files"],
      [`<i class="ph ph-image text-[15px]"></i>`, "Attach photos"],
      [`<i class="ph ph-folder text-[15px]"></i>`, "Add a folder"],
      "rule",
      [`<i class="ph ph-shapes text-[15px]"></i>`, "Apps", kbd("@")],
      [`<i class="ph ph-cube text-[15px]"></i>`, "Skills", kbd("/")],
    ],
    { left, top, w },
  );
