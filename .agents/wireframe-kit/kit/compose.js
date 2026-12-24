// ---- composing ------------------------------------------------------------------
// The pieces around the composer (chat.js replyBox). Measured 2026-12-24 off
// chat-plus-menu, and the notes over the box 2026-12-23 beside the notices debug page. The
// model control (model-chip.tsx, model-notice.tsx), the note over the box
// (reply-note.tsx, chat-box.tsx, billing/chat-note.tsx), a chip over its words (context-chip.tsx,
// attached-item-preview.tsx) and the + menu (composer-add-menu.tsx).
// A draft is written in a new tab's composer (chat.js newTabSide).

/** The model control's own gray, a step under the faint ink (gray-400, gray-500 in dark). */
const FAINTER_INK = "text-[light-dark(#a9a29d,#79716b)]";

/** The model control (model-picker.tsx's trigger): the provider's mark and the model's name, gray, with a caret. `warn` is the amber of a model with a problem; `empty` is "Add a provider" in the brand's ink while none is connected. */
const modelTrigger = (name, { mark = "instrumentglyph", warn = false, empty = false } = {}) =>
  empty
    ? `<span class="flex h-6 items-center gap-1.5 rounded-lg px-1.5 text-xs font-medium text-brand-700"><i class="ph ph-info text-[16px]"></i>Add a provider</span>`
    : `<span class="flex h-6 min-w-0 items-center gap-2 rounded-lg px-1.5 text-xs font-medium ${warn ? "text-yellow-700" : FAINTER_INK}">${warn ? `<i class="ph ph-warning text-[16px]"></i>` : mark && brandInk(mark)}<span class="truncate">${name}</span><i class="ph ph-caret-down text-[11px]"></i></span>`;

/**
 * The note over a chat's reply box (reply-note.tsx), one of the chat's boxes as wide as
 * the reply box and 8px above it: the icon, the words with `line` under them, × at the
 * right with `dismiss`, then its buttons at the right under both. "warn", something in
 * the way of the next reply, has an amber icon; "neutral" a gray one, or `brandIcon` in
 * the brand's ink, as the offers do. `action` is one button, `emphasis` fills it,
 * `buttons` replaces the row (the filled one last). Pass it as chatSide's or newTabSide's
 * `foot`.
 */
const replyNote = (text, { line = "", action = "Add a provider", emphasis = false, buttons, tone = "warn", icon = "warning", brandIcon = false, dismiss = false } = {}) =>
  cardBox({
    dock: true,
    icon,
    warn: tone === "warn",
    brandIcon,
    title: text,
    line,
    end: dismiss ? `<span class="-my-1 -mr-1.5 grid size-7 place-items-center text-muted-foreground"><i class="ph ph-x text-[14px]"></i></span>` : "",
    buttons: buttons ?? (action ? replyNoteButton(action, { emphasis }) : ""),
  });

/** One of the note's buttons (reply-note.tsx ReplyNoteButton): gray, or the brand's fill with `emphasis` for the one way forward that leads. */
const replyNoteButton = (label, { emphasis = false } = {}) => button(label, { tone: emphasis ? "brand" : "secondary", size: "compact" });

/** The note while no AI provider is connected (model-notice.tsx, model-status.ts): the providers' cpu mark in the brand's ink, and Add a provider. */
const noProviderNote = () => replyNote("No AI provider yet", { tone: "neutral", icon: "cpu", brandIcon: true, emphasis: true });

/** The note once a trial is spent (billing.ts, billing/chat-note.tsx): amber, with Change model while another model could answer (`changeModel`), then Choose a plan filled. */
const trialEndedNote = ({ changeModel = true } = {}) =>
  replyNote("Your free trial has ended.", { buttons: (changeModel ? replyNoteButton("Change model") : "") + replyNoteButton("Choose a plan", { emphasis: true }) });

/**
 * A chip over a composer's words (attached-item-preview.tsx, context-chip.tsx): 28px,
 * the tab's mark and name on a faint ground with a hairline. `on` raises the one
 * picked; `x` draws the × that leaves it out. `t` is a tab.
 * (checked 2026-12-24)
 */
const composerChip = (t, { on = false, x = true } = {}) =>
  `<span class="inline-flex h-7 max-w-56 min-w-0 shrink-0 items-center gap-1.5 rounded-[9px] pl-1.5 text-[12.5px] text-foreground ring-1 ${x ? "pr-1" : "pr-2"} ${on ? "bg-foreground/[0.09] font-medium ring-foreground/20" : "bg-foreground/4 ring-border"}"><span class="grid size-4 shrink-0 place-items-center">${tabMark(t, "size-4 text-[8px]")}</span><span class="truncate">${tabTitle(t)}</span>${x ? `<span class="grid size-5 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-x text-[12px]"></i></span>` : ""}</span>`;

/** The reply box's plus menu (composer-add-menu.tsx), 288 wide from the composer's left edge: Browser and This Mac, the attach actions, then Apps and Skills with the keys that name one without the menu. */
const plusMenu = ({ w = 288, computer = "This Mac", ...at } = {}) =>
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
    { ...at, w },
  );
