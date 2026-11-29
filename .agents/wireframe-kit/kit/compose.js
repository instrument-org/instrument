// ---- composing ------------------------------------------------------------------
// The pieces around the composer (chat.js replyBox): the model control, the problem row
// a model can raise, the note floating over the box (reply-note.tsx), a chip over its
// words (context-chip.tsx), and the + menu (composer-add-menu.tsx). A draft is written
// in a new tab's composer (chat.js newTabSide).

/** The model control: the provider's mark and the model's name, muted, with a caret. `warn` is the amber unavailable state. */
const modelTrigger = (
  name,
  { mark = "instrumentglyph", warn = false } = {},
) => `
  <span class="flex h-6 min-w-0 items-center gap-2 rounded-lg px-1.5 text-[12px] font-medium ${warn ? "text-warning-700" : "text-gray-400"}">${warn ? `<i class="ph ph-warning text-[16px]"></i>` : brand(mark)}<span class="truncate">${name}</span><i class="ph ph-caret-down text-[11px]"></i></span>`;

/** The amber row inside a draft's composer, and over a picker's list, when the chosen model has a problem (model-notice.tsx), with the way to fix it (`action`) at its end. */
const modelProblem = (text, { action = "Add a provider" } = {}) =>
  `<span class="flex min-h-8 w-full min-w-0 items-center gap-2 rounded-lg bg-yellow-50 py-1 pr-1 pl-2.5 text-xs text-yellow-900 ring-1 ring-yellow-300 ring-inset"><i class="ph ph-warning text-[16px] text-yellow-700"></i><span class="min-w-0 flex-1 truncate">${text}</span>${action ? `<span class="flex h-6 shrink-0 items-center rounded-md bg-white px-2.5 font-medium text-foreground shadow-xs ring-1 ring-black/10">${action}</span>` : ""}</span>`;

/** The note that floats over a chat's reply box (reply-note.tsx), 8px above it: the model's problem in yellow ("warn"), or a quiet white one ("neutral"), with its one button. Pass it as chatSide's or newTabSide's `foot`. */
const replyNote = (text, { action = "Add a provider", tone = "warn", icon = "warning" } = {}) =>
  `<div class="mb-2 flex min-h-8 items-center gap-2 rounded-xl py-1 pr-1 pl-3 text-xs shadow-xs ring-1 ring-inset ${tone === "warn" ? "bg-yellow-50 text-yellow-900 ring-yellow-300" : "bg-white text-foreground/70 ring-black/[0.06]"}"><i class="ph ph-${icon} text-[16px] ${tone === "warn" ? "text-yellow-700" : "text-foreground/45"}"></i><span class="min-w-0 flex-1 py-1 leading-snug">${text}</span>${action ? `<span class="inline-flex h-6 shrink-0 items-center rounded-md bg-white px-2.5 font-medium text-foreground shadow-xs ring-1 ring-black/10">${action}</span>` : ""}</div>`;

/**
 * A chip over a composer's words (attached-item-preview.tsx, context-chip.tsx): 28px,
 * the tab's mark and name on a faint ground with a hairline. `on` raises the one
 * picked; `x` draws the × that leaves it out. `t` is a tab.
 */
const composerChip = (t, { on = false, x = true } = {}) =>
  `<span class="inline-flex h-7 max-w-56 min-w-0 shrink-0 items-center gap-1.5 rounded-[9px] pl-1.5 text-[12.5px] text-foreground ring-1 ${x ? "pr-1" : "pr-2"} ${on ? "bg-foreground/[0.09] font-medium ring-foreground/20" : "bg-foreground/4 ring-border"}"><span class="grid size-4 shrink-0 place-items-center">${tabMark(t, "size-4 text-[8px]")}</span><span class="truncate">${tabTitle(t)}</span>${x ? `<span class="grid size-5 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-x text-[12px]"></i></span>` : ""}</span>`;

/** The reply box's plus menu (composer-add-menu.tsx), 288 wide from the composer's left edge: Browser and This Mac, the attach actions, then Apps, Skills and the model row ("Choose a model" with none chosen, else "Model · <name>"; empty leaves it out, as a draft's menu does). */
const plusMenu = ({ left, top, w = 288, model = "Choose a model" } = {}) =>
  menu(
    [
      [`<i class="ph ph-globe text-[15px]"></i>`, "Browser"],
      [`<i class="ph ph-desktop text-[15px]"></i>`, "This Mac"],
      "rule",
      [`<i class="ph ph-paperclip text-[15px]"></i>`, "Attach files"],
      [`<i class="ph ph-folder text-[15px]"></i>`, "Add a folder"],
      "rule",
      [
        `<i class="ph ph-shapes text-[15px]"></i>`,
        "Apps",
        `<i class="ph ph-caret-right"></i>`,
      ],
      [
        `<i class="ph ph-cube text-[15px]"></i>`,
        "Skills",
        `<i class="ph ph-caret-right"></i>`,
      ],
      ...(model ? [[`<i class="ph ph-cpu text-[15px]"></i>`, model]] : []),
    ],
    { left, top, w },
  );
