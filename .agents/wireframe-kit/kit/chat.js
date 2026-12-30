// ---- a chat ---------------------------------------------------------------------
// A chat as one side of a tab group. The head, the composer and a new tab were measured
// 2026-12-24 off tg-chat-alone, tg-chat-new-split, tg-new-tab and chat-plus-menu, with a
// reply's words and table (prose.tsx); the rest of the transcript, its boxes and the cards over the composer 2026-12-23 beside the running app
// in both themes: a stand-in model raising each card, and the transcript, question and
// notices debug pages. The head: chat-header.tsx, chat-crumb.tsx, chat-title.tsx,
// browser-beside-button.tsx, running-work-list.tsx. The box and the line every piece of a chat
// is built on: chat-box.tsx, chat-line.tsx, globals.css, warning-mark.tsx. The
// transcript: chat-screen.tsx, transcript.tsx, row-gaps.ts, turn-view.tsx,
// chat-separator.tsx, user-message.tsx, when-done-cluster.tsx, assistant-message.tsx,
// activity-row.tsx, running-line.tsx, running-work.ts, working-mark.tsx, task-card.tsx,
// work-card.tsx, assistant-messages-footer.tsx, branch-from-reply.tsx, rate-reply.tsx,
// agent-files-block.tsx, files-grid.tsx, file-preview-card.tsx, attached-item-preview.tsx,
// markdown-table.tsx, options-block.tsx. Its cards: tool-connect-app-card.tsx,
// tool-offer-feedback.tsx, rating-card.tsx, message-card.tsx, change-card.tsx,
// setup-change-cards.tsx, message-error.tsx. A task's tab: task-page.tsx. The composer:
// composer-frame.tsx, prompt-input.tsx, dictation-controls.tsx. The cards over it:
// permission-asks.tsx, folder-row.tsx, tool-choose.tsx, question-dock.tsx. A new tab:
// new-chat-view.tsx, new-chat-project-button.tsx, set-up-apps-line.tsx.

/** The app's faint-foreground, a step under muted, for what stands beside the words: a name under a task's step, a count, a caret. The skin has no token for it. */
const FAINT_INK = "text-[light-dark(rgb(28_25_23/0.62),rgb(255_255_255/0.5))]";
/** A reply's words, and its headings, bold words and links (Tailwind Typography's body and heading colors, which prose.tsx leaves alone): slate, not the app's own ink. */
const REPLY_INK = "text-[light-dark(oklch(0.373_0.034_259.7),oklch(0.872_0.01_258.3))]";
const REPLY_HEAD_INK = "text-[light-dark(oklch(0.21_0.034_264.7),white)]";

/** The surface every box in a chat is drawn on (globals.css chat-box): white with a hairline and a soft shadow, and in the dark theme a pale wash with its top edge lit. */
const CHAT_BOX =
  "rounded-xl border border-[light-dark(rgb(28_25_23/0.1),rgb(255_255_255/0.07))] bg-background bg-linear-to-b from-[light-dark(#fff,rgb(255_255_255/0.055))] to-[light-dark(#fff,rgb(255_255_255/0.03))] shadow-[inset_0_1px_0_light-dark(transparent,rgb(255_255_255/0.05)),0_1px_2px_light-dark(rgb(28_25_23/0.05),rgb(0_0_0/0.24)),0_6px_16px_-8px_light-dark(rgb(28_25_23/0.1),rgb(0_0_0/0.5))]";

/** A line drawn on that surface: a row's edge, or the rule between two parts. The skin's own border is lost on it in the dark theme. */
const BOX_RULE = "border-[light-dark(var(--color-border),rgb(255_255_255/0.1))]";

/**
 * A box in a chat (chat-box.tsx), which every card here is: `icon` at the left (a Phosphor
 * name, or a mark's HTML at 18px), `title` beside it with `line` under it in muted 13px,
 * `end` faint at the head's right, then `body`, and a row with `start` at its left and
 * `buttons` at its right, compact ones, the filled one last; all of it lined up under the
 * title. At most 560 wide; `dock` is one over the reply box, as wide as the box and 8px
 * above it, and `cls` overrides (`max-w-115` for a narrower one). `warn` colors the icon
 * amber, `brandIcon` in the brand's ink; `center` sets the end and the icon on the
 * middle of a two-line head.
 */
const cardBox = ({ icon = "", title = "", line = "", end = "", body = "", start = "", buttons = "", dock = false, warn = false, brandIcon = false, center = false, cls = "" } = {}) =>
  `<div data-row="box" class="w-full min-w-0 ${CHAT_BOX} px-3.5 py-3 ${dock ? "mb-2" : cls.includes("max-w-") ? "" : "max-w-140"} ${cls}">${
    title || end
      ? `<div class="flex min-w-0 items-start gap-2.5">${icon ? `<span class="grid size-5 shrink-0 place-items-center ${warn ? "text-warning-700" : brandIcon ? "text-brand-700" : "text-muted-foreground"}">${icon.startsWith("<") ? icon : `<i class="ph ph-${icon} text-[18px]"></i>`}</span>` : ""}<div class="min-w-0 flex-1"><div class="text-sm leading-5 font-medium text-pretty">${title}</div>${line ? `<div class="mt-0.5 text-[13px] leading-5 text-pretty text-muted-foreground">${line}</div>` : ""}</div>${end ? `<div class="flex min-h-5 shrink-0 items-center gap-1.5 text-xs tabular-nums ${FAINT_INK} ${center ? "self-center" : ""}">${end}</div>` : ""}</div>`
      : ""
  }${body}${start || buttons ? `<div class="${title || body ? "mt-3" : ""} ${icon ? "ml-7.5" : ""} flex flex-wrap items-center gap-1.5">${start ? `<div class="flex min-w-0 items-center gap-1.5">${start}</div>` : ""}<div class="ml-auto flex flex-wrap items-center justify-end gap-1.5">${buttons}</div></div>` : ""}</div>`;

/** A small note in a chat (chat-line.tsx), such as a permission given or a card once it is answered: one gray line after a faint 16px icon, where a step's stands. `icon` is a Phosphor name or a mark's HTML. */
const chatNoteLine = (text = "You allowed “Documents” in this chat.", { icon = "folder" } = {}) =>
  `<div data-row="line" class="flex min-h-7 min-w-0 items-start gap-2 py-1 text-sm leading-5 text-muted-foreground"><span class="mt-0.5 grid size-4 shrink-0 place-items-center ${FAINT_INK}">${icon.startsWith("<") ? icon : `<i class="ph ph-${icon} text-[16px]"></i>`}</span><div class="min-w-0 flex-1">${text}</div></div>`;

/**
 * The space between a transcript's rows (row-gaps.ts), for a column that is `flex flex-col
 * gap-4`: each piece says what it is in `data-row`, and these take the 16px between two of
 * them to the app's own: 36 over a message, 24 under one, 8 after a finished turn's line
 * or between boxes, 18 between a box and anything else, 12 between words, 14 between words
 * and a line, 0 between lines. Anything without a `data-row` keeps the 16.
 */
const TRANSCRIPT_GAPS =
  "[&>:not([data-row=opening])+:is([data-row=opening],[data-row=message])]:mt-5 [&>[data-row=message]+:not([data-row=opening],[data-row=message])]:mt-2 [&>[data-row=worked]+:is([data-row=words],[data-row=line],[data-row=box])]:-mt-2 [&>[data-row=box]+[data-row=box]]:-mt-2 [&>[data-row=box]+:is([data-row=words],[data-row=line])]:mt-0.5 [&>:is([data-row=words],[data-row=line])+[data-row=box]]:mt-0.5 [&>[data-row=words]+[data-row=words]]:-mt-1 [&>[data-row=words]+[data-row=line]]:-mt-0.5 [&>[data-row=line]+[data-row=words]]:-mt-0.5 [&>[data-row=line]+[data-row=line]]:-mt-4 [&>*+[data-row=foot]]:-mt-1.5";

/** The agent at work (icons/working-mark.tsx): a green dot breathing with a faint ring going out from it, 20px over the 16px place an icon takes. */
const workingMark = `<span class="relative grid size-5 shrink-0 place-items-center"><span class="absolute size-4 rounded-full bg-[radial-gradient(circle,rgb(95_174_147/0.38),transparent_70%)]"></span><span class="absolute size-[22px] rounded-full border-[1.5px] border-[rgb(95_174_147/0.2)]"></span><span class="relative size-3 rounded-full bg-[light-dark(#1f8a6a,#2e9e79)]"></span></span>`;

/** A still of the brand's shimmer (globals.css .brand-shiny-text) on what the agent is doing in the transcript: deep green with its pale glint. */
const brandWorkLine = (line) =>
  `<span class="bg-[linear-gradient(105deg,light-dark(#17604a,#2e9e79)_20%,#55e8bb_45%,light-dark(#17604a,#2e9e79)_70%)] bg-clip-text text-transparent">${line}</span>`;

/** Where a turn starts (chat-separator.tsx): the day, the time and the model, centered, small and faint, 16px over the bubble that opens the turn. */
const turnMeta = ({
  when = "Today 9:41 AM",
  model = "Auto",
  mark = "instrumentglyph",
} = {}) => {
  const [day, ...time] = when.split(" ");
  return `<div data-row="opening" class="flex items-center justify-center gap-1.5 -mb-3 pt-1.5 pb-3 text-xs text-muted-foreground opacity-50"><span><span class="font-medium">${day}</span> ${time.join(" ")}</span><span>·</span><span class="flex items-center gap-1">${brandInk(mark, "size-3.5")}<span>${model}</span></span></div>`;
};

/**
 * What the person sent (user-message.tsx): 15px words in a bubble at the right in the
 * brand's pale tint, its corner nearest the reply squared off. `hover` shows the row's
 * buttons beside it (Edit message and Copy message, or Undo send and Stop and send while queued), 22px
 * each. `queued` is a message sent with Return while the agent works, a steer the agent
 * takes at its next step (turn-view.tsx): the bubble faded until then, and "Queued"
 * under the last one waiting (`label`). A message sent to go once the agent is done is
 * `whenDone`.
 */
const you = (text, { queued = false, label = queued, hover = false } = {}) => {
  const tools = `<span class="flex shrink-0 items-center pb-2 ${hover ? "" : "opacity-0"}">${queued ? footTool("arrow-u-up-left") + footTool("arrow-up") : footTool("pencil-simple") + footTool("copy")}</span>`;
  return `<div data-row="message" class="flex flex-col gap-1"><div class="flex w-full items-end justify-end gap-1">${tools}<div class="max-w-[80%] rounded-2xl rounded-br-md bg-[light-dark(oklch(from_var(--color-brand-500)_0.85_0.05_h),oklch(from_var(--color-brand-500)_0.36_0.06_h))] px-3.5 py-2 text-[15px] leading-5.5 text-foreground ${queued ? "opacity-60" : ""}">${text}</div></div>${label ? `<p class="pr-1 text-right text-xs text-muted-foreground">Queued</p>` : ""}</div>`;
};

/** One of the 22px icon buttons beside a bubble or in a reply's footer (styles.tsx messageFooterButton): a 14px glyph in the faint ink. `icon` is a Phosphor name or an SVG. */
const footTool = (icon) =>
  `<span class="grid h-5.5 min-w-5.5 shrink-0 place-items-center rounded-sm px-1 ${FAINT_INK}">${icon.startsWith("<") ? icon : `<i class="ph ph-${icon} text-[14px]"></i>`}</span>`;

/**
 * The messages sent to go once the agent is done (when-done-cluster.tsx), at the chat's
 * end: each an unfilled bubble with a dashed brand edge and its words in the brand's teal,
 * packed together over one "Sends when done" with its clock. `hover` (an index) shows
 * that bubble's Edit, Remove and its ⋯ menu beside it.
 */
const whenDone = (messages = ["Add Help Scout too."], { hover = -1 } = {}) =>
  `<div data-row="message" class="flex flex-col">${messages
    .map(
      (m, i) =>
        `<div class="flex w-full items-end justify-end gap-1 pb-1"><span class="flex shrink-0 items-center pb-2 ${i === hover ? "" : "opacity-0"}">${footTool("pencil-simple")}${footTool("x")}${footTool("dots-three")}</span><div class="max-w-[80%] rounded-2xl ${i < messages.length - 1 ? "" : "rounded-br-md"} border-[1.5px] border-dashed border-[light-dark(oklch(from_var(--color-brand-500)_0.75_0.07_h),oklch(from_var(--color-brand-500)_0.45_0.07_h))] bg-background px-[12.5px] py-[6.5px] text-[15px] leading-5.5 text-[light-dark(var(--color-brand-500),#6ca89c)]">${m}</div></div>`,
    )
    .join("")}<p class="flex items-center justify-end gap-1.5 pt-1 pr-1 text-xs ${FAINT_INK}"><i class="ph ph-clock text-[14px]"></i>Sends when done</p></div>`;

/** A page, file or folder that went with a sent message, over its bubble (attached-item-preview.tsx in turn-view's sent row): the bubble's 36px height, 14px words and 16px corners. `t` is a tab. Several files sent together are one chip, `{ files: ["comparison", "prices"] }`: an icon for each kind among them, up to three, and "2 items" (context-chip.tsx). Pass several chips to `sentChips`. */
const sentChip = (t) => {
  const kinds = t.files ? [...new Set(t.files.map((key) => FILES[key].kind))].slice(0, 3) : [];
  const marks = t.files ? kinds.map((kind) => fileMark(kind, "text-[16px]")) : [tabMark(t, "size-4 text-[8px]")];
  return `<span class="inline-flex h-9 max-w-64 min-w-0 shrink-0 items-center gap-2 rounded-2xl bg-foreground/4 pr-3.5 pl-2.5 text-sm text-foreground ring-1 ring-border"><span class="flex shrink-0 items-center gap-1">${marks.map((mark) => `<span class="grid size-4 shrink-0 place-items-center">${mark}</span>`).join("")}</span><span class="truncate">${t.files ? `${t.files.length} items` : tabTitle(t)}</span></span>`;
};
/** The row of what went with a message, right-aligned 4px over `you()`. */
const sentChips = (tabs) => `<div data-row="opening" class="-mb-3 flex w-full flex-wrap justify-end gap-1.5">${tabs.map(sentChip).join("")}</div>`;

/** What the agent said (assistant-message.tsx): plain words the column's width, at 15px in `REPLY_INK`. */
const agent = (text) => `<div data-row="words" class="reply w-full text-[15px] leading-[1.5] ${REPLY_INK} [&_:is(strong,b,a,h1,h2,h3)]:text-[light-dark(oklch(0.21_0.034_264.7),white)]">${text}</div>`;

/** Rate this reply's two thumbs, one up and one down (rate-reply.tsx ThumbsUpDownGlyph), as the footer draws it before a rating. */
const thumbsUpDown = (() => {
  const scale = 8 / 184;
  const thumb = (x, y, down) =>
    `<g transform="translate(${x} ${y}) scale(${scale}) translate(-24 -24)${down ? " rotate(180 128 116)" : ""}"><path d="M32,104H80V208H32A8,8 0 0 1 24,200V112A8,8 0 0 1 32,104Z"/><path d="M80,104L120,24A32,32 0 0 1 152,56V80H216A16,16 0 0 1 231.87,98L219.87,194A16,16 0 0 1 204,208H80"/></g>`;
  return `<svg width="20" height="14" viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${1 / scale}">${thumb(0.5, 0.5, false)}${thumb(10.45, 5.5, true)}</svg>`;
})();

/** Under a reply once its turn is done (assistant-messages-footer.tsx): Copy, Branch and Rate this reply (`rate`: "good" or "bad" once rated), then how long it took, Sources with their favicons, the model and when, faint and split by mid-dots. The app shows it on hover, or always under the last reply. */
const replyFoot = ({ took = "1m 12s", sources = [], model = "Auto", when = "9:43 AM", rate = "" } = {}) => {
  const items = [
    took && `<span>${took}</span>`,
    sources.length && `<span class="flex items-center gap-1.5">Sources<span class="flex items-center gap-1">${sources.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span></span>`,
    model && `<span class="flex items-center gap-1">${brandInk("instrumentglyph", "size-3.5 opacity-70")}${model}</span>`,
    when && `<span>${when}</span>`,
  ].filter(Boolean);
  const rated = rate === "good" ? `<i class="ph ph-thumbs-up text-[14px] text-brand-600"></i>` : rate === "bad" ? `<i class="ph ph-thumbs-down text-[14px] text-destructive"></i>` : thumbsUpDown;
  return `<div data-row="foot" class="flex items-center gap-2"><span class="-mx-1 flex items-center">${footTool("copy")}${footTool("git-branch")}${footTool(rated)}</span><span class="flex min-w-0 items-center gap-2.5 text-xs ${FAINT_INK}">${items.join(`<span>·</span>`)}</span></div>`;
};

/**
 * One line of a turn's work (transcript/activity-row.tsx RowLine), 28px: the last call's
 * icon bare and faint in a 16px place, the label in the muted ink, the sites it reached, a
 * count or clock, and the caret that opens its calls. `live` puts the working mark in the
 * icon's place, sets the label in the brand's shimmer with the clock after it, and draws
 * `explanation` (the call going on) under it. `icon` is a Phosphor name; `failed` is the
 * amber warning of work that went wrong.
 */
const activityRow = (label, { icon = "terminal-window", live = false, clock = "42s", count = "", sites = [], explanation = "", open = false, done = false, failed = false } = {}) => {
  const mark = live
    ? `<span class="-m-0.5 grid">${workingMark}</span>`
    : failed
      ? `<i class="ph ph-warning text-[16px] text-warning-700"></i>`
      : done
        ? ""
        : `<i class="ph ph-${icon} text-[16px]"></i>`;
  const right = [count, live && clock].filter(Boolean).map((r) => `<span>${r}</span>`).join("");
  return `<div data-row="${done ? "worked" : "line"}" class="flex min-w-0 flex-col ${done ? "-mb-1 -mt-1" : ""}"><div class="flex h-7 max-w-full min-w-0 items-center gap-2 text-sm">${mark ? `<span class="grid size-4 shrink-0 place-items-center ${FAINT_INK}">${mark}</span>` : ""}<span class="min-w-0 truncate ${live ? "font-medium" : "text-muted-foreground"}">${live ? brandWorkLine(label) : label}</span>${sites.length ? `<span class="flex shrink-0 items-center gap-0.5">${sites.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span>` : ""}${right ? `<span class="flex shrink-0 translate-y-px items-center gap-2 text-xs tabular-nums ${FAINT_INK}">${right}</span>` : ""}${live && !open ? "" : `<i class="ph ph-caret-right -ml-0.5 shrink-0 text-[12px] ${FAINT_INK} ${open ? "rotate-90" : ""}"></i>`}</div>${live && explanation ? `<span class="-mt-[3px] mb-[5px] ml-6 block h-4 truncate text-xs ${FAINT_INK}">${explanation}</span>` : ""}</div>`;
};

/** A finished turn's work folded into one line (turn-view.tsx WorkedRow): "Worked for 2m" or the turn's summary with no mark before it, the sites it reached, and the caret; `failed` gives it the amber warning. `rows` opens it onto the turn's lines and boxes, set in behind a rule. */
const workedRow = (label = "Worked for 2m", { sites = [], failed = false, rows = "" } = {}) => {
  const line = activityRow(label, { done: true, sites, failed, open: Boolean(rows) });
  return rows
    ? `<div data-row="worked" class="flex flex-col">${line}<div class="mt-2 mb-3.5 ml-px flex flex-col gap-4 border-l border-border pl-3.75 [&>[data-row=box]+[data-row=box]]:-mt-2.5 [&>[data-row=line]+[data-row=line]]:-mt-4 [&>[data-row=box]+[data-row=line]]:-mt-1.5 [&>[data-row=line]+[data-row=box]]:-mt-1.5">${rows}</div></div>`
    : line;
};

/** "Thinking" while no call runs (turn-view.tsx ThinkingRow), with its clock. */
const thinkingRow = (clock = "4s") => activityRow("Thinking", { live: true, clock });

/**
 * What still runs once the chat's own turn has ended (running-line.tsx), one line at
 * the chat's end: the working mark while a task works (a terminal window, still, for
 * commands alone), "2 tasks and a command running" (running-work.ts) and the oldest
 * one's clock. Pressing it lists each with its own Stop.
 */
const runningLine = (label = "1 task running", { clock = "2m 14s", tasks = true } = {}) =>
  tasks ? activityRow(label, { live: true, clock }) : activityRow(label, { icon: "terminal-window", count: clock });

/**
 * A task the chat started (transcript/task-card.tsx), one of the chat's boxes: the working
 * mark, its step in the shimmer with the sites it reached after it, the task's name under
 * that, and how long at the right. Finished (`working` false) it wears a check and its
 * last line in plain ink; `failed` the amber warning, `waiting` a pause, `stopped` a stop.
 * A finished task whose line is its name says it once (`title: ""`). `card` hangs the
 * task's live card under it while it works.
 */
const taskCard = ({ line = "Reading plans on zendesk.com", title = "Competitor pricing pages", span = "2m 14s", working = true, failed = false, waiting = false, stopped = false, sites = [], card = "" } = {}) => {
  const mark = working ? workingMark : failed ? `<i class="ph ph-warning text-[16px] text-warning-700"></i>` : `<i class="ph ph-${waiting ? "pause" : stopped ? "stop-circle" : "check"} text-[16px] ${FAINT_INK}"></i>`;
  const marks = sites.length ? `<span class="flex shrink-0 items-center gap-0.5">${sites.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span>` : "";
  const box = cardBox({
    icon: mark,
    title: `<span class="flex min-h-9.25 w-full min-w-0 flex-col justify-center"><span class="flex min-w-0 items-center gap-1.5"><span class="min-w-0 truncate ${working ? "" : "font-normal text-foreground"}">${working ? brandWorkLine(line) : line}</span>${marks}</span>${title ? `<span class="mt-px block h-4 truncate text-xs font-normal ${FAINT_INK}">${title}</span>` : ""}</span>`,
    end: span,
    center: true,
    cls: working || title ? "" : "[&>div]:items-center",
  });
  return card ? `<div data-row="box" class="flex flex-col gap-2">${box}${card}</div>` : box;
};

/**
 * The live card (transcript/work-card.tsx): what the work is on right now, under the
 * activity it belongs to (indented 24px, `indent`) or under a task card. A 460-wide
 * card, a 208px picture of the page, file or search over a 32px foot naming it with
 * its mark, and `meta` at the right. `current` rings it with the brand's glint while
 * the work goes on. `tab` draws the picture from a page or file; `body` replaces it.
 */
const liveCard = ({ tab = { site: "zendesk" }, body, title, mark, meta = "", current = true, indent = false } = {}) => `
  <div class="relative w-full max-w-115 rounded-2xl ${indent ? "ml-6" : ""}">
    <div class="overflow-hidden rounded-2xl border border-border bg-card">
      <div class="relative h-52 overflow-hidden bg-muted/50">${body ?? `<div class="absolute top-0 left-0 origin-top-left scale-[0.5]" style="width:200%;height:200%">${page(tab)}</div>`}</div>
      <div class="flex h-8 items-center gap-1.5 border-t border-border px-2.5 text-xs"><span class="flex size-4 shrink-0 items-center justify-center text-muted-foreground">${mark ?? (tab.site ? `<i class="ph ph-globe text-[14px]"></i>` : `<i class="ph ph-file-text text-[14px]"></i>`)}</span><span class="min-w-0 truncate text-foreground/80">${title ?? tabTitle(tab)}</span>${meta ? `<span class="ml-auto shrink-0 pl-2 text-muted-foreground tabular-nums">${meta}</span>` : ""}</div>
    </div>
    ${current ? `<span class="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-brand-500/35"></span>` : ""}
  </div>`;

/**
 * A file the agent handed over (file-preview-card.tsx FileRowCard), 68px tall and at most
 * 320 wide: a small picture of the file, its name over its kind and size, and the arrow
 * out. `missing` is one that is gone: faded, with its type's mark. Several go in
 * `fileCards`.
 */
const FILE_KINDS = { html: "Web page", csv: "CSV data", md: "Markdown", pdf: "PDF", img: "PNG image" };
const fileRow = (key, { size = "12 KB", missing = false } = {}) => {
  const file = FILES[key];
  return `
  <div data-row="box" class="flex w-full max-w-80 items-center gap-3 ${CHAT_BOX} py-2.5 pr-3.5 pl-2.5 ${missing ? "opacity-60" : ""}">${
    missing
      ? `<span class="grid h-11.5 w-9 shrink-0 place-items-center">${fileMark(file.kind, "text-[24px]")}</span>`
      : `<span class="relative h-11.5 w-9 shrink-0 overflow-hidden rounded-sm bg-white ring-1 ring-border"><span class="absolute top-0 left-0 block origin-top-left scale-[0.1]" style="width:360px;height:460px">${page({ file: key })}</span></span>`
  }<span class="flex min-w-0 flex-1 flex-col justify-center"><span class="truncate text-sm leading-5">${file.title}</span><span class="mt-px h-4 truncate text-xs ${FAINT_INK}">${missing ? "Missing" : `${FILE_KINDS[file.kind]}${size ? ` · ${size}` : ""}`}</span></span>${missing ? "" : `<i class="ph ph-arrow-up-right shrink-0 text-[14px] ${FAINT_INK}"></i>`}</div>`;
};

/** The files a reply ends on (files-grid.tsx): `fileRow` cards 8px apart, two across from a 512px column, one under it. */
const fileCards = (keys, opts = {}) =>
  `<div data-row="box" class="@container"><div class="grid grid-cols-[minmax(0,20rem)] gap-2 @lg:grid-cols-[repeat(2,minmax(0,20rem))]">${keys.map((k) => fileRow(k, opts)).join("")}</div></div>`;

/** A file the agent named in a narrow column (agent-files-block.tsx FileLine): a 32px line with the file's mark, its name, its kind and an arrow out (checked 2026-12-23). */
const fileLine = (key) =>
  `<div class="flex h-8 w-full items-center gap-2 rounded-md border border-border bg-card px-2 text-xs">${fileMark(FILES[key].kind, "text-[15px]")}<span class="min-w-0 flex-1 truncate">${FILES[key].title}</span><span class="shrink-0 text-[10px] text-muted-foreground">${KIND_TEXT[FILES[key].kind] ?? ""}</span><i class="ph ph-arrow-up-right shrink-0 text-[12px] text-muted-foreground"></i></div>`;

/** A page the agent opened, as a thin row in the transcript. */
const pageRow = (site) => `
  <div class="flex max-w-[85%] items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-[12px]">${SITES[site].mark()}<span class="truncate">${SITES[site].title}</span></div>`;

/**
 * A table in a reply (markdown-table.tsx, globals.css .markdown-table-frame): a grid in
 * a hairline frame with 6px corners, a rule between every row and column and the head
 * on a 4% tint with its names semibold at the start, at 14px with 8px around each cell, at least the prose column's width. A cell that wraps is held to a 60ch line; a short one
 * (`short`, column indexes) stays on one line. `head` is the column names, `rows` arrays
 * of cells.
 */
const chatTable = (head, rows, { short = [] } = {}) => {
  const cell = (tag, c, i, last) =>
    `<${tag} class="border-border px-2 ${tag === "th" ? `bg-foreground/4 py-2 text-left align-bottom font-semibold ${REPLY_HEAD_INK}` : "py-2 align-top"} ${i < head.length - 1 ? "border-r" : ""} ${last ? "" : "border-b"} ${short.includes(i) ? "whitespace-nowrap" : "max-w-[60ch]"}">${c}</${tag}>`;
  return `<div class="w-full overflow-hidden"><table class="min-w-full border-separate border-spacing-0 overflow-hidden rounded-md border border-border text-[14px] leading-[1.5] ${REPLY_INK}"><thead><tr>${head.map((c, i) => cell("th", c, i, false)).join("")}</tr></thead><tbody>${rows.map((r, ri) => `<tr>${r.map((c, i) => cell("td", c, i, ri === rows.length - 1)).join("")}</tr>`).join("")}</tbody></table></div>`;
};

/** The mark after an options table's pick (options-block.tsx PickTag, .reply-pick-tag): a filled star and "Pick" in muted words inside a hairline, no fill. */
const pickTag = `<span class="ml-2.5 inline-flex items-center gap-1 rounded-[7px] border border-foreground/16 px-1.5 py-px align-[0.1em] text-[0.75em] leading-[1.6] font-medium whitespace-nowrap text-muted-foreground"><svg viewBox="0 0 256 256" class="size-[0.9em] fill-current"><path d="M234.29 114.85l-45 38.83L203 211.75a16.4 16.4 0 0 1-24.5 17.82L128 198.49l-50.53 31.08A16.4 16.4 0 0 1 53 211.75l13.76-58.07-45-38.83A16.46 16.46 0 0 1 31.08 86l59-4.76 22.76-55.08a16.36 16.36 0 0 1 30.27 0l22.75 55.08 59 4.76a16.46 16.46 0 0 1 9.37 28.86z"/></svg>Pick</span>`;

/**
 * An options table in a reply (options-block.tsx): the things to choose between,
 * framed by no box: a rule under the column names in the words' ink at 24% and one
 * between rows at 6%, and the pick (`pick`, a row
 * index) marked by its tag alone. `stacked` draws it as a narrow column does (under
 * 35rem): one record per option, its name over each value beside its column's name.
 */
const optionsTable = (head, rows, { pick = -1, stacked = false } = {}) => {
  if (stacked)
    return `<div class="flex w-full flex-col text-[14px] leading-[1.5] ${REPLY_INK}">${rows
      .map(
        (r, ri) =>
          `<div class="py-[1em] ${ri ? "border-t border-foreground/6" : ""}"><div class="mb-1.5 font-medium ${REPLY_HEAD_INK}">${r[0]}${ri === pick ? pickTag : ""}</div><div class="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-[1em] gap-y-0.5">${r
            .slice(1)
            .map((c, i) => `<span class="text-muted-foreground">${head[i + 1]}</span><span>${c}</span>`)
            .join("")}</div></div>`,
      )
      .join("")}</div>`;
  return `<table class="w-full border-collapse text-left text-[14px] leading-[1.5] ${REPLY_INK}"><thead class="border-b border-foreground/24 ${REPLY_HEAD_INK}"><tr>${head.map((c) => `<th class="px-2 pb-2.5 font-medium first:pl-0 last:pr-0">${c}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (r, ri) =>
        `<tr class="${ri < rows.length - 1 ? "border-b border-foreground/6" : ""}">${r.map((c, i) => `<td class="px-2 py-2.5 align-top first:pl-0 last:pr-0">${c}${i === 0 && ri === pick ? pickTag : ""}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
};

/** The plus that opens the composer's menu ("Add to this message", composer-add-menu.tsx): a 28px round on the muted ground. */
const plusButton = `<span class="grid size-7 shrink-0 place-items-center rounded-full bg-[light-dark(var(--color-muted),rgb(255_255_255/0.08))]"><i class="ph ph-regular ph-plus text-[20px] text-foreground/60"></i></span>`;

/** The microphone at the composer's end (dictation-controls.tsx): a 32px muted ghost round with an 18px glyph. */
const micButton = `<span class="grid size-8 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-microphone text-[18px]"></i></span>`;

/** The mic and Send at the composer's end: Send a 32px brand round with its 20px arrow. */
const replyEnds = `${micButton}<span class="grid size-8 shrink-0 place-items-center rounded-full bg-brand-600"><i class="ph ph-arrow-up text-[20px] text-white"></i></span>`;

/** The × that closes a box with nothing else to turn it down. */
const boxClose = `<span class="-my-0.5 -mr-1.5 grid size-6 place-items-center text-muted-foreground"><i class="ph ph-x text-[14px]"></i></span>`;

/** The number a choice goes by (tool-choose.tsx NumberKey): an 18px key with 5px corners, filled in the brand's teal once `picked`. `n` is a number or a glyph's HTML. */
const numberKey = (n, picked = false) =>
  `<span class="mt-px grid size-4.5 shrink-0 place-items-center rounded-[5px] text-[11px] leading-none font-medium tabular-nums ${picked ? "bg-brand-600 text-white" : "bg-foreground/5 text-muted-foreground inset-ring inset-ring-foreground/10"}">${n}</span>`;

/**
 * A permission card over the reply box (permission-asks.tsx): "Can Instrument use this
 * folder?" (`kind` folder | app | location), the agent's `reason` under it, and what it
 * asks for in an outlined row (folder-row.tsx): its icon, its `name`, and under it the
 * `path` down to it, or where a location's estimate comes from. `files` shows the
 * folder row's Limit access…, as under the pointer. Then the box that
 * keeps the answer at the left (Remember for every chat, or Don’t ask again for a
 * location), with `allowedIn` other chats beside it, and Don’t allow and Allow at the
 * right. `more` draws the cards waiting behind it, with "1 of n" and Don’t allow any.
 */
const permissionCard = ({ kind = "folder", name, path = "mac-user", reason = "", more = 0, files = false, allowedIn = "" } = {}) => {
  const what = { folder: "this folder", app: "this app", location: "your location" }[kind];
  const label = name ?? { folder: "Documents", app: "Gmail", location: "Near Austin, Texas" }[kind];
  const trail = path.split(/\s*[›▸/]\s*/).filter(Boolean);
  if (trail.at(-1) !== label) trail.push(label);
  const line = { folder: trail.join(pathSeparator), app: "", location: "Estimated from your internet address. Nothing is saved on Instrument’s servers." }[kind];
  const mark = { folder: fileMark("folder", "text-[22px]"), app: brand("gmail", "size-6"), location: `<i class="ph ph-map-pin text-[22px] text-muted-foreground"></i>` }[kind];
  const row = `<div class="flex min-h-12.5 min-w-0 items-center gap-2.5 rounded-lg border ${BOX_RULE} py-1.5 pr-3 pl-2"><span class="grid size-7 shrink-0 place-items-center">${mark}</span><span class="flex min-w-0 flex-1 flex-col"><span class="text-sm leading-5">${label}</span>${line ? `<span class="${kind === "folder" ? "truncate" : ""} text-xs text-muted-foreground">${line}</span>` : ""}</span>${files ? `<span class="shrink-0 text-xs ${FAINT_INK}">Limit access…</span>` : ""}</div>`;
  const card = cardBox({
    dock: true,
    title: `Can Instrument use ${what}?`,
    line: reason,
    end: more ? `1 of ${more + 1}${button("Don’t allow any", { tone: "ghost-muted", size: "compact", cls: "-my-1 -mr-1.5" })}` : "",
    body: `<div class="mt-3 min-w-0">${row}</div>`,
    start: `<span class="flex items-center gap-2 text-[13px] whitespace-nowrap">${checkbox(false)}${kind === "location" ? "Don’t ask again" : "Remember for every chat"}${allowedIn ? `<span class="ml-1 text-muted-foreground">Allowed in ${allowedIn} other chats</span>` : ""}</span>`,
    buttons: button("Don’t allow", { tone: "secondary", size: "compact" }) + button("Allow", { tone: "brand", size: "compact" }),
    cls: more ? "relative mb-0!" : "",
  });
  return more
    ? `<div class="relative mb-2 pb-2">${more > 1 ? `<div class="absolute inset-x-6 bottom-0 h-6 opacity-70 ${CHAT_BOX}"></div>` : ""}<div class="absolute inset-x-3 bottom-1 h-6 ${CHAT_BOX}"></div>${card}</div>`
    : card;
};

/**
 * The card over the reply box while the agent waits on the person in one of the chat's
 * pages (permission-asks.tsx PageWaitCard): what it asks and why. While the page is out
 * of sight (`away`) its picture stands at the left and Show page is the filled button,
 * after Skip and Done; with the page in view, the page's mark leads the title and Done is
 * filled. In a chat narrower than 384px the picture stands beside the words alone.
 */
const pageWaitCard = ({ site = "zendesk", title = "Sign in to Zendesk", reason = "Sign in so I can read your plan’s seat count.", away = true } = {}) =>
  away
    ? `<div class="@container mb-2"><div class="grid w-full min-w-0 grid-cols-[auto_minmax(0,1fr)] grid-rows-[1fr_auto] gap-x-3.5 gap-y-2 ${CHAT_BOX} px-3.5 py-3"><span class="relative row-span-2 h-23 w-33 overflow-hidden rounded-lg border ${BOX_RULE} bg-background @max-sm:row-span-1"><span class="absolute top-0 left-0 block origin-top-left scale-[0.25]" style="width:528px;height:368px">${page({ site })}</span></span><div class="flex flex-col gap-y-0.5 self-start leading-5"><span class="text-sm font-medium">${title}</span>${reason ? `<span class="text-[13px] text-muted-foreground">${reason}</span>` : ""}</div><div class="flex flex-wrap items-center justify-end gap-1.5 @max-sm:col-span-2">${button("Skip", { tone: "ghost-muted", size: "compact", cls: "mr-auto -ml-2.5 @max-sm:ml-0" })}${button("Done", { tone: "secondary", size: "compact" })}${button("Show page", { tone: "brand", size: "compact" })}</div></div></div>`
    : cardBox({
        dock: true,
        icon: SITES[site].mark("size-4.5 text-[9px]"),
        title,
        line: reason,
        buttons: button("Skip", { tone: "ghost-muted", size: "compact" }) + button("Done", { tone: "brand", size: "compact" }),
      });

/**
 * The question card the agent's choose call draws over the reply box
 * (message-part/tool-choose.tsx QuestionCard, question-dock.tsx): the question with its ×,
 * its choices as rows under their numbers (a choice is a label or [label, line]), a last
 * row to write your own ("Something else…" by a pencil), then Skip and Send. `pick` is the
 * chosen index, or a list of them with `many`, which puts a checkbox at each row's end;
 * `own` is what the person typed. `steps` (one label per question) draws several
 * questions' "2 of 4" between carets beside the ×, `step` the one up, and Next until the
 * last. `place` is the foot's "1 of 2" while more cards wait. Send waits, faded, for an
 * answer, and Skip goes once there is one; one question with one answer sends on the
 * press. Under it the reply box folds to one line (replyBox `folded`).
 */
const questionCard = ({ question = "Which team size should I compare prices at?", choices = [["10 agents", "Where most of your customers are"], ["25 agents", "Where Zendesk’s tiers change"], "50 agents"], pick = -1, own = "", many = false, steps = [], step = 0, place = "" } = {}) => {
  const picked = Array.isArray(pick) ? pick : pick >= 0 ? [pick] : [];
  const answered = picked.length > 0 || own !== "";
  const ghost = (icon, dim = false) => `<span class="grid size-6 place-items-center rounded-md ${dim ? "text-muted-foreground/40" : "text-muted-foreground"}"><i class="ph ph-${icon} text-[14px]"></i></span>`;
  const row = (on, key, words, end = "") => `<div class="flex w-full items-start gap-2.5 rounded-lg px-2 py-1.5 text-[13px] leading-5 ${on ? "bg-foreground/6 text-foreground" : "text-muted-foreground"}">${key}<span class="flex min-w-0 flex-1 flex-col">${words}</span>${end}</div>`;
  const count = many && picked.length ? `${picked.length} picked` : place;
  return cardBox({
    dock: true,
    icon: "question",
    title: question,
    end: `${steps.length > 1 ? `<span class="-my-0.5 flex items-center gap-0.5">${ghost("caret-left", step === 0)}${step + 1} of ${steps.length}${ghost("caret-right", step === steps.length - 1)}</span>` : ""}${boxClose}`,
    body: `<div class="mt-2.5 ml-7.5 min-w-0"><div class="-mx-2 flex flex-col gap-0.5">${choices
      .map((c, i) => {
        const [label, line] = Array.isArray(c) ? c : [c, ""];
        const on = picked.includes(i);
        return row(on, numberKey(i + 1, on), `<span>${label}</span>${line ? `<span class="text-xs ${FAINT_INK}">${line}</span>` : ""}`, many ? `<span class="mt-0.5 grid size-3.5 shrink-0 place-items-center rounded-[4px] ${on ? "bg-brand-600 text-white" : "border border-input"}">${on ? `<i class="ph ph-check text-[10px]"></i>` : ""}</span>` : "");
      })
      .join("")}${row(own !== "", numberKey(`<i class="ph ph-pencil-simple text-[12px]"></i>`, own !== ""), own || `<span class="${FAINT_INK}">Something else…</span>`)}</div></div>`,
    start: count ? `<span class="text-xs tabular-nums ${FAINT_INK}">${count}</span>` : "",
    buttons: button("Skip", { tone: "ghost-muted", size: "compact", cls: answered ? "invisible" : "" }) + button(steps.length > 1 && step < steps.length - 1 ? "Next" : "Send", { tone: "brand", size: "compact", cls: answered ? "" : "opacity-50" }),
  });
};

/**
 * A question card once it is no longer open (tool-choose.tsx AnsweredCard), where it was
 * asked: each question whole, with every choice under its number, the picked ones' keys
 * filled, and words the person typed in a row of their own under a pencil. `rows` are
 * [question, answer, choices]: `answer` is a choice's label, a list of them, typed words
 * (quotes around them are dropped), or "Skipped" or "No answer", said beside the
 * question; `choices` as questionCard's, and without them an answer stands as typed
 * words. `inReply` is a card a message in the chat answered, `note` words the person
 * added.
 */
const answeredCard = (rows = [["Which team size should I compare prices at?", "10 agents", [["10 agents", "Where most of your customers are"], "25 agents", "50 agents"]]], { inReply = false, note = "" } = {}) => {
  const line = (key, words) => `<li class="flex items-start gap-2.5 py-1 text-[13px] leading-5">${key}<span class="flex min-w-0 flex-1 flex-col">${words}</span></li>`;
  const asked = ([question, answer, choices = []], i) => {
    const unanswered = answer === "Skipped" || answer === "No answer" || !answer;
    const answers = unanswered ? [] : Array.isArray(answer) ? answer : [answer];
    const labels = choices.map((c) => (Array.isArray(c) ? c[0] : c));
    const listed = choices.map((c, n) => {
      const [label, words] = Array.isArray(c) ? c : [c, ""];
      return answers.includes(label)
        ? line(numberKey(n + 1, true), `<span>${label}</span>${words ? `<span class="text-xs ${FAINT_INK}">${words}</span>` : ""}`)
        : line(`<span class="mt-px grid size-4.5 shrink-0 place-items-center text-[11px] leading-none tabular-nums ${FAINT_INK}">${n + 1}</span>`, `<span class="text-muted-foreground">${label}</span>`);
    });
    const typed = answers.filter((a) => !labels.includes(a)).map((a) => line(numberKey(`<i class="ph ph-pencil-simple text-[12px]"></i>`, true), `<span>${a.replace(/^“(.*)”$/, "$1")}</span>`));
    const rowsUnder = [...listed, ...typed].join("");
    return `<div class="${i ? `border-t ${BOX_RULE} pt-3` : ""}"><div class="flex min-w-0 items-start gap-2.5"><span class="grid size-5 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-question text-[18px]"></i></span><p class="min-w-0 flex-1 text-sm leading-5 font-medium">${question}</p>${unanswered && answer && !inReply ? `<span class="flex min-h-5 shrink-0 items-center text-xs ${FAINT_INK}">${answer}</span>` : ""}</div>${rowsUnder ? `<ul class="mt-1 ml-7.5 flex flex-col">${rowsUnder}</ul>` : ""}</div>`;
  };
  return cardBox({
    body: `<div class="flex flex-col gap-3">${rows.map(asked).join("")}${inReply ? `<p class="ml-7.5 text-[13px] leading-5 text-muted-foreground">Answered in your reply</p>` : ""}${note ? `<p class="ml-7.5 border-l-2 ${BOX_RULE} pl-2.5 text-[13px] leading-5 text-muted-foreground">${note}</p>` : ""}</div>`,
  });
};

/**
 * The card that asks to connect apps (tool-connect-app-card.tsx). `apps` are [name, mark's
 * HTML]: one is headed by its own mark, with Not now and Sign in (its caret copies the
 * link instead); several head the card "Connect Notion and Linear", or "Connect 3 apps",
 * with a row for each and its own Skip and Sign in, the first one's filled. `web` is an
 * app that is a site the person signs in to in a tab, so Sign in has no caret;
 * `waiting` is that sign-in under way.
 */
const connectAppCard = ({ apps = [["Notion", SITES.notion.mark("size-4.5 text-[9px]")]], reason = "So I can add the table to your pricing page.", web = false, waiting = false } = {}) => {
  const signIn = (lit) => button("Sign in", { tone: lit ? "brand" : "secondary", size: "compact", caret: !web });
  const notNow = button("Not now", { tone: "ghost-muted", size: "compact" });
  if (apps.length === 1)
    return cardBox({
      icon: apps[0][1],
      title: `Connect ${apps[0][0]}`,
      line: `${reason}${waiting ? `<span class="mt-1.5 block">Waiting for you</span>` : ""}`,
      buttons: notNow + (waiting ? button("Show page", { tone: "secondary", size: "compact" }) + button("Done signing in", { tone: "secondary", size: "compact" }) : signIn(true)),
    });
  return cardBox({
    icon: "plugs-connected",
    title: apps.length === 2 ? `Connect ${apps[0][0]} and ${apps[1][0]}` : `Connect ${apps.length} apps`,
    line: reason,
    body: `<div class="mt-1.5 flex flex-col">${apps.map(([name, mark], i) => `<div class="flex items-center gap-2.5 py-2.5 ${i ? `border-t ${BOX_RULE}` : ""}"><span class="grid size-5 shrink-0 place-items-center">${mark}</span><span class="min-w-0 flex-1 truncate text-[13px] leading-5 font-medium">${name}</span><span class="flex shrink-0 items-center gap-1.5">${button("Skip", { tone: "ghost-muted", size: "compact" })}${signIn(i === 0)}</span></div>`).join("")}</div><div class="mt-1.5 flex justify-end">${notNow}</div>`,
  });
};

/** What a connect card leaves once every app on it is answered (tool-connect-app-card.tsx ConnectedLine): one line for each connected app, its icon and "Connected Notion", which a press opens. A skipped app leaves nothing. */
const connectedLine = ({ name = "Notion", mark = SITES.notion.mark("size-4 text-[8px]") } = {}) => chatNoteLine(`Connected ${name}`, { icon: mark });

/** What a card leaves once the person has sent what it asked for (tool-offer-feedback.tsx SentLine): a check and one line. */
const sentNoteLine = (text = "Sent to the Instrument team") => chatNoteLine(text, { icon: "check" });

/** The agent's offer to report something (tool-offer-feedback.tsx): what went wrong and why it matters, then Don’t offer again, Not now and Review and send. `sent` is the line it leaves; one turned down leaves nothing. */
const feedbackOffer = ({ title = "The pricing page closed three times while I was reading it", reason = "Other sites loaded fine.", sent = false } = {}) =>
  sent
    ? sentNoteLine()
    : cardBox({
        icon: "chat-teardrop-text",
        title,
        line: `${reason} Want to send the Instrument team what happened?`,
        start: button("Don’t offer again", { tone: "ghost-muted", size: "compact", cls: "-ml-2.5" }),
        buttons: button("Not now", { tone: "ghost-muted", size: "compact" }) + button("Review and send", { tone: "secondary", size: "compact" }),
      });

/** The offer to suggest an app the directory lacks (tool-offer-feedback.tsx SuggestApp), and with `sent` the line that thanks the person for it. */
const suggestAppCard = ({ name = "Help Scout", sent = false } = {}) =>
  sent
    ? sentNoteLine(`Thanks for suggesting ${name}.`)
    : cardBox({ icon: "chat-teardrop-text", title: `Should we add ${name} to the Instrument app directory?`, end: boxClose, buttons: button(`Suggest ${name}`, { tone: "secondary", size: "compact" }) });

/** The card that asks how a chat went, under a reply's footer (rating-card.tsx), and with `sent` the line it leaves. */
const rateChatCard = ({ sent = false } = {}) =>
  sent
    ? sentNoteLine()
    : cardBox({
        icon: "chat-teardrop-text",
        title: "How did Instrument do here?",
        line: "The Instrument team reads every note you send.",
        end: boxClose,
        buttons: buttonGroup([["Good", "smiley"], ["Fine", "smiley-meh"], ["Bad", "smiley-sad"]], { size: "compact" }),
      });

/**
 * A message the agent wrote for the person to send (message-card.tsx), as wide as the
 * column: who it goes to (`to`, with `address` underlined), the `subject` and the `body`,
 * then Edit, Copy and Send, whose caret sends it another way. `sent` is the time it went,
 * with Copy and a way to open it (`open`, [label, mark's HTML]). `kind: "prompt"` is words
 * for a new chat, whose Send starts it.
 */
const messageToSend = ({ kind = "email", to = "Dana", address = "dana@example.com", subject = "Zendesk and Intercom prices", body = "Hi Dana,\n\nThe comparison is ready. Zendesk’s Suite Team is $55 an agent, and Intercom’s Essential is $29.\n\nThanks,\nSam", sent = "", open } = {}) => {
  const prompt = kind === "prompt";
  const who = prompt ? "a new chat" : `${to}${address ? ` &lt;<span class="underline decoration-foreground/30 decoration-dotted underline-offset-3">${address}</span>&gt;` : ""}`;
  const [openLabel, openMark] = open ?? (prompt ? ["Open chat", "chat-circle"] : ["Open in Gmail", brand("gmail", "size-3.5")]);
  const quiet = (label, icon) => button(label, { tone: "secondary", size: "compact", icon });
  return cardBox({
    icon: prompt ? "chat-circle" : "envelope-simple",
    title: `<span class="block text-[13px] font-normal text-muted-foreground">${prompt ? "Message for" : "Email to"} <span class="font-medium text-foreground">${who}</span></span>`,
    body: `${prompt || !subject ? "" : `<p class="mt-2 ml-7.5 text-sm/5.5"><span class="mr-1 text-muted-foreground">Subject</span><span class="font-medium">${subject}</span></p>`}<p class="mt-2 ml-7.5 text-sm/5.5 whitespace-pre-wrap">${body}</p>`,
    start: sent ? `<span class="text-xs ${FAINT_INK}">Sent ${sent}</span>` : "",
    buttons: sent ? quiet("Copy", "copy") + quiet(openLabel, openMark) : quiet("Edit", "pencil-simple") + quiet("Copy", "copy") + button("Send", { tone: "brand", size: "compact", caret: !prompt }),
    cls: "max-w-none",
  });
};

/** What the agent changed that the person can take back (change-card.tsx, setup-change-cards.tsx), 460 wide: "Saved a memory" (or "Saved 2 memories") with Undo, and each change's name over what it says. `rows` are [name, line], `more` how many wait under Show more, `undone` once taken back. */
const changesCard = ({ title = "Saved a memory", icon = "fingerprint", rows = [["Quote annual prices", "Saved: “Quote annual prices, not monthly ones.”"]], more = 0, undone = false } = {}) =>
  cardBox({
    icon,
    title: undone ? `<span class="text-muted-foreground">${title}</span>` : title,
    end: undone ? `<i class="ph ph-check text-[12px]"></i>Undone` : button("Undo", { tone: "ghost-muted", size: "xs", icon: "arrow-counter-clockwise", cls: "-my-0.5 -mr-1.5" }),
    body: `<ul class="mt-2 ml-7.5 flex flex-col gap-2">${rows.map(([name, line]) => `<li class="flex min-w-0 flex-col"><span class="text-[13px] leading-5">${name}</span>${line ? `<span class="text-xs leading-4 ${FAINT_INK}">${line}</span>` : ""}</li>`).join("")}</ul>${more ? `<p class="mt-1 -mb-1 py-1 pl-7.5 text-xs text-muted-foreground">Show ${more} more</p>` : ""}`,
    cls: "max-w-115",
  });

/** Where the reply stands at a question while its card is over the reply box (tool-choose.tsx): the question on one gray line. */
const askedLine = (question = "Which team size should I compare prices at?") => chatNoteLine(`${question} <span class="${FAINT_INK}">You can answer below.</span>`, { icon: "question" });

/** A turn that failed (message-error.tsx): the amber warning, what went wrong and what to do, then at the left Send a report (Details for a model on the person's own key, `details`), and at the right the ways on, the first one filled and last. */
const replyError = ({ title = "Provider problem", line = "The model provider had a temporary problem. Try again.", actions = ["Try again", "Change model"], details = false, report = !details } = {}) =>
  cardBox({
    icon: "warning",
    warn: true,
    title,
    line,
    start: details ? button("Details", { tone: "ghost-muted", size: "compact", icon: "caret-right", cls: "-ml-2.5" }) : report ? button("Send a report", { tone: "ghost-muted", size: "compact", cls: "-ml-2.5" }) : "",
    buttons: actions.map((label, i) => button(label, { tone: i ? "secondary" : "brand", size: "compact" })).toReversed().join(""),
  });

/** The sidebar toggle at a side's head when the sidebar is shown (sidebar-toggle): a 28px ghost button. */
const sidebarToggle = `<span class="grid size-7 shrink-0 place-items-center text-muted-foreground/70"><i class="ph ph-sidebar-simple text-[16px]"></i></span>`;

/** Show Side Panel at a side's head end while the panel is hidden: the sidebar glyph turned to the right. */
const panelToggle = `<span class="grid size-7 shrink-0 place-items-center text-foreground/55"><i class="ph ph-sidebar-simple -scale-x-100 text-[17px]"></i></span>`;

/** A 28px ghost glyph in a side's head (New Tab's +, a split side's ×, back and forward). `dim` greys it out. */
const headGlyph = (icon, { dim = false } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-lg ${dim ? "text-foreground/30" : "text-foreground/60"}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** Browser at the end of a chat's or a task's head while its group has one side (browser-beside-button.tsx): the one word button there, 28px, outlined. */
const browserButton = `<span class="mr-0.5 flex @max-xl/head:hidden h-7 shrink-0 items-center gap-1.5 rounded-lg pr-2.5 pl-2 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset"><i class="ph ph-globe text-[14px] text-muted-foreground"></i>Browser</span>`;

/**
 * A chat's 40px head (chat-header.tsx, chat-crumb.tsx): the sidebar toggle (`toggle`),
 * the crumb (the project's mark and name in its ink, or with no `project` the chats mark
 * and "Chats" in muted ink; a press shows those chats in the side panel), then "/", which
 * turns into a caret under the pointer and changes the project (`crumbHover` draws that,
 * both halves lit), the title with its caret (the chat's menu), the two held to 384px
 * so a long title truncates, then at the right
 * `right` (a proposal's own controls), Browser (`browser`, none on a side of a split group), New Tab's +, and then the
 * gripper and × when `close` (a side of a split group) or else Show Side Panel, which `panel` (the
 * panel shown) hides. `branched` puts the branch mark before the title of a chat
 * branched from another's reply.
 */
const chatHead = (title = PRICING_TITLE, { project = "Pricing", right = "", browser = true, close = false, toggle = true, panel = false, crumbHover = false, branched = false } = {}) => {
  const t = project ? projectByName(project) : null;
  const fill = crumbHover ? "bg-foreground/5" : "";
  const crumb = `<span class="mr-1.5 -ml-1.5 flex h-8 max-w-1/2 min-w-0 shrink-0 items-center"><span class="flex h-8 min-w-0 items-center gap-1.5 rounded-l-lg pr-1 pl-1.5 text-sm ${fill} ${t ? "text-(--project-tint-ink)" : "text-muted-foreground"}" ${t ? `style="${projectTint(t.color)}"` : ""}>${t ? projectMark(t, "md") : `<i class="ph ph-chats-circle shrink-0 text-[16px]"></i>`}<span class="max-w-40 min-w-0 truncate @max-[26rem]/head:hidden">${t ? t.name : "Chats"}</span></span><span class="flex h-8 w-5 shrink-0 items-center justify-center rounded-r-lg ${fill}">${crumbHover ? `<i class="ph ph-caret-down text-[12px] text-muted-foreground"></i>` : `<span class="text-sm text-foreground/30">/</span>`}</span></span>`;
  return `
  <div class="@container/head flex h-10 w-full min-w-0 shrink-0 items-center gap-x-2 bg-background pr-1.5 pl-1.5">
    ${toggle ? `<span class="flex shrink-0 items-center pr-1">${sidebarToggle}</span>` : `<span class="w-2.5"></span>`}
    <div class="flex h-8 min-w-0 flex-1 items-center">${crumb}<span class="flex h-8 max-w-96 min-w-0 items-center text-sm font-medium">${branched ? `<i class="ph ph-git-branch mr-1 shrink-0 text-[14px] text-muted-foreground"></i>` : ""}<span class="min-w-0 truncate pr-0.5">${title}</span><span class="grid h-8 shrink-0 place-items-center px-1"><i class="ph ph-caret-down text-[12px] text-muted-foreground"></i></span></span></div>
    <div class="flex shrink-0 items-center gap-1">${right}${browser && !close ? browserButton : ""}</div>
    <div class="flex shrink-0 items-center gap-0.5">${headGlyph("plus")}${close ? sideGripper + headGlyph("x") : panel ? "" : panelToggle}</div>
  </div>`;
};

/**
 * A task opened in its own tab (task-page.tsx): headed like its chat, with the chat's
 * project crumb, the chat's title in muted ink (a press brings up the chat's tab), "/",
 * the task's check-square and title, then Browser, + and Show Side Panel (or × with
 * `close`, and no Browser). `status` is the centered line over the task's messages (taskStatusLine).
 */
const taskHead = (title = "Competitor pricing pages", { chat = PRICING_TITLE, project = "Pricing", close = false, toggle = true, panel = false } = {}) => {
  const t = project ? projectByName(project) : null;
  const crumb = `<span class="mr-1.5 -ml-1.5 flex h-8 shrink-0 items-center"><span class="flex h-8 items-center gap-1.5 pr-1 pl-1.5 text-sm ${t ? "text-(--project-tint-ink)" : "text-muted-foreground"}" ${t ? `style="${projectTint(t.color)}"` : ""}>${t ? projectMark(t, "md") : `<i class="ph ph-chats-circle shrink-0 text-[16px]"></i>`}<span class="max-w-40 truncate @max-[34rem]/head:hidden">${t ? t.name : "Chats"}</span></span><span class="w-5 text-center text-sm text-foreground/30">/</span></span>`;
  return `
  <div class="@container/head flex h-10 w-full min-w-0 shrink-0 items-center gap-x-1 bg-background pr-2 pl-1.5">
    ${toggle ? `<span class="flex shrink-0 items-center pr-2">${sidebarToggle}</span>` : `<span class="w-2.5"></span>`}
    <div class="flex h-8 min-w-0 flex-1 items-center text-sm">${crumb}<span class="-ml-1.5 max-w-56 min-w-0 shrink truncate px-1.5 text-muted-foreground">${chat}</span><span class="w-5 shrink-0 text-center text-foreground/30">/</span><span class="flex min-w-0 items-center gap-1.5"><i class="ph ph-check-square shrink-0 text-[14px] text-muted-foreground"></i><span class="min-w-0 truncate font-medium">${title}</span></span></div>
    <div class="flex shrink-0 items-center gap-1">${close ? "" : browserButton}</div>
    <div class="flex shrink-0 items-center gap-0.5">${headGlyph("plus")}${close ? sideGripper + headGlyph("x") : panel ? "" : panelToggle}</div>
  </div>`;
};

/** The line over a task's messages (task-page.tsx TaskStatusLine), centered and faint: when it started, "Done in" once done, or an outlined Stop with how long it has run while it works. (checked 2026-12-24) */
const taskStatusLine = ({ when = "Today 9:42 AM", done = "", working = "" } = {}) => {
  const [day, ...time] = when.split(" ");
  return `<div class="flex items-center justify-center gap-1.5 pt-1.5 pb-1 text-xs text-muted-foreground tabular-nums"><span class="flex items-center gap-1.5 opacity-50"><span><span class="font-medium">${day}</span> ${time.join(" ")}</span>${done ? `<span>·</span><span>Done in ${done}</span>` : ""}</span>${working ? `<span class="inline-flex h-6 items-center gap-1 rounded-lg border border-[light-dark(#0000000d,#ffffff1a)] px-2 font-medium"><span class="size-2.5 rounded-[2px] bg-current"></span>Stop · ${working}</span>` : ""}</div>`;
};

/**
 * The composer (composer-frame.tsx): a white card, 18px corners, the words (or `ph`) on
 * top over at least 48px, `chips` over the words, then + (and the Project chip on a new
 * tab, `project`: true for "Project", or a project's name), and at the right the model
 * (`model`, with its mark; "" for none; `modelEl` replaces it, as modelTrigger), the mic and Send. What proposals add: `above`
 * inside the box over the words, `start` in place of the + and Project chip, `end` in place
 * of the mic and Send, `working` for Stop, the caret on `focus`, `w` in pixels and `cls` on
 * the box. `folded` is the box under a question card while it has neither the keyboard
 * nor words: one line, "Or reply here", with no row of controls.
 */
const replyBox = ({ folded = false, ph = folded ? "Or reply here" : "Talk to Instrument", text = "", chips = "", model = "Claude", mark = "claude", modelEl = "", project = false, above = "", start, end, working = false, focus = false, w, cls = "" } = {}) => {
  const p = project === true ? null : project ? projectByName(project) : null;
  const projectChip = project
    ? p
      ? `<span class="inline-flex h-7 min-w-0 items-center rounded-full bg-(--project-tint-surface) text-xs font-medium text-(--project-tint-ink)" style="${projectTint(p.color)}"><span class="flex min-w-0 items-center gap-1.5 pr-1 pl-2.5">${projectMark(p, "md", { plain: true })}<span class="truncate">${p.name}</span></span><span class="mr-1 grid size-5 shrink-0 place-items-center rounded-full"><i class="ph ph-x text-[12px]"></i></span></span>`
      : `<span class="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground ring-1 ring-foreground/10 @max-sm/composer:w-7 @max-sm/composer:shrink-0 @max-sm/composer:justify-center @max-sm/composer:px-0"><i class="ph ph-cards-three text-[14px]"></i><span class="@max-sm/composer:hidden">Project</span><i class="ph ph-caret-down text-[10px] @max-sm/composer:hidden"></i></span>`
    : "";
  const caret = focus ? `<span class="inline-block h-4 w-px translate-y-0.5 bg-foreground"></span>` : "";
  const stop = `${micButton}<span class="grid size-8 shrink-0 place-items-center rounded-full bg-brand-600"><span class="size-[11px] rounded-[1px] bg-white"></span></span>`;
  const modelControl = model
    ? modelTrigger(model, { mark })
    : "";
  return `
  <div class="flex flex-col rounded-[18px] bg-[light-dark(var(--color-card),#282524)] px-3 pt-3 ${folded ? "pb-3" : "pb-2"} shadow-[0_1px_2px_rgb(0_0_0/0.05),0_4px_12px_-4px_rgb(0_0_0/0.08)] ring-1 ring-black/6${cls ? ` ${cls}` : ""}"${w ? ` style="width:${w}px"` : ""}>
    ${above ? `<div class="pb-2">${above}</div>` : ""}
    ${chips ? `<div class="flex flex-wrap items-center gap-1.5 pb-2">${chips}</div>` : ""}
    <div class="${folded ? "min-h-6" : "min-h-12"} text-sm leading-6 ${text ? "" : "text-muted-foreground"}">${text ? `${text}${caret}` : `${caret}${ph}`}</div>
    <div class="@container/composer ${folded ? "hidden" : "flex"} items-end justify-between gap-2 pt-2">
      <div class="flex min-w-0 items-center gap-1.5">${start ?? `${plusButton}${projectChip}`}</div>
      <div class="flex min-w-0 items-center gap-4">${modelEl || modelControl}<span class="flex items-center gap-1.5">${end ?? (working ? stop : replyEnds)}</span></div>
    </div>
  </div>`;
};

/**
 * What fills a chat's side card: the head (chatHead, or `head`), the transcript (`body`)
 * in its 768px column, its rows spaced as the app spaces them (TRANSCRIPT_GAPS; `stick:
 * "bottom"` sits a long one on the composer), a live activity row naming `working` at its end, `foot` (a card or a note
 * over the composer) and the composer (replyBox with `reply`, or `replyEl`). `panel`
 * says the side panel is shown, which takes the head's Show Side Panel away.
 */
const chatSide = ({
  title = PRICING_TITLE,
  project = "Pricing",
  body = pricing(2),
  working = "",
  foot = "",
  reply = {},
  replyEl = "",
  head = "",
  close = false,
  toggle = true,
  panel = false,
  stick = "top",
} = {}) => `
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    ${head || chatHead(title, { project, close, toggle, panel })}
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden ${stick === "bottom" ? "justify-end" : ""}"><div class="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 pb-8 ${TRANSCRIPT_GAPS}">${body}${working ? activityRow(working, { live: true, explanation: "" }) : ""}</div></div>
    ${reply === false ? "" : `<div class="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3">${foot}${replyEl || replyBox(reply)}</div>`}
  </div>`;

/**
 * The list under a new tab's box while something is typed (new-tab-page-list.tsx,
 * result-row.tsx), shown only in a group's tab: Start a chat, then `rows` (each
 * [mark HTML, name, where]), and at its foot the line that searches the web. `lit` is
 * the row Return takes, with ↩ at its end; `held` draws the command key down, which
 * lights the search line and draws its ⌘ pressed in ⌘↩.
 * (checked 2026-12-24)
 */
const newTabList = ({ rows = [[SITES.zendesk.mark("size-4 text-[8px]"), "Suite plans · Zendesk", "zendesk.com/pricing"]], lit = 0, held = false, engine = "Google" } = {}) => {
  const all = [[`<span class="grid size-4 place-items-center rounded-full bg-brand-600 text-white"><i class="ph ph-arrow-up text-[10px]"></i></span>`, "Start a chat", ""], ...rows];
  const searchLit = held || lit === all.length;
  return `<div class="flex flex-col rounded-xl bg-card p-1 shadow-xs ring-1 ring-foreground/6">${all
    .map(([mark, name, where], i) => `<div class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm ${i === lit && !held ? "bg-accent" : ""}"><span class="grid size-4 shrink-0 place-items-center text-muted-foreground">${mark}</span><span class="flex min-w-0 flex-1 items-center gap-2"><span class="min-w-0 truncate">${name}</span>${where ? `<span class="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">${where}</span>` : ""}</span>${i === lit && !held ? kbd("↩") : ""}</div>`)
    .join("")}<div class="-mx-1 mt-1 border-t border-foreground/6 px-1 pt-1"><div class="flex h-7 items-center gap-2 rounded-lg px-2.5 text-[13px] ${searchLit ? "bg-accent text-foreground" : "text-muted-foreground"}"><span class="grid size-4 place-items-center"><i class="ph ph-magnifying-glass text-[14px]"></i></span><span class="flex-1">Search ${engine}</span>${searchLit && !held ? kbd("↩") : kbd("⌘↩", { held })}</div></div></div>`;
};

/** The quiet line under an empty new tab's box (set-up-apps-line.tsx): the services left to set up, their marks gray and their names, with a caret, centered. */
const setUpAppsLine = ({ apps = ["slack", "notion"], words = "Set up Slack and Notion" } = {}) =>
  `<div class="flex justify-center"><span class="flex h-8 items-center gap-2 rounded-full pr-3 pl-3 text-[13px] text-muted-foreground opacity-85 grayscale"><span class="flex shrink-0 items-center gap-1">${apps.map((a) => brand(a, "size-4")).join("")}</span><span class="truncate">${words}</span><i class="ph ph-caret-right text-[12px] opacity-60"></i></span></div>`;

/**
 * A new tab (new-chat-view.tsx): back, forward and reload at the top after the sidebar
 * toggle, + at the right, then the faint Instrument mark over "How can I help?" in the
 * serif, and the composer, 648 wide, with the Project chip. A picked project (`project`
 * its name) shows on that chip alone, in its tint with its × (new-chat-project-button.tsx).
 * Under the empty box, the line offering the apps left to set up (`setUp`, on while
 * nothing is typed); `close` ends the row on the gripper and × of a side in a split; `list` hangs newTabList() there while `text` is typed.
 */
const newTabSide = ({ text = "", project = true, model = "Auto", modelEl = "", toggle = true, close = false, foot = "", list = "", setUp = !text && !list } = {}) => `
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-1.5">${toggle ? `<span class="pr-2">${sidebarToggle}</span>` : ""}${headGlyph("arrow-left", { dim: true })}${headGlyph("arrow-right", { dim: true })}${headGlyph("arrow-clockwise", { dim: true })}<span class="flex-1"></span>${headGlyph("plus")}${close ? sideGripper + headGlyph("x") : ""}</div>
    <div class="@container flex min-h-0 flex-1 flex-col items-center">
      <div class="flex min-h-fit flex-1 flex-col items-center justify-end gap-y-5 pb-12">
        <span class="grid size-18 place-items-center p-2.5 text-[light-dark(rgb(232_227_218/0.34),rgb(86_69_56/0.34))]">${brandInk("instrumentglyph", "size-full")}</span>
        <h1 class="font-serif text-2xl leading-none tracking-[-0.03em] whitespace-nowrap @xl:text-3xl @3xl:text-4xl">How can I help?</h1>
      </div>
      <div class="relative w-full max-w-2xl shrink-0 px-3">${foot}${replyBox({ text, project, model, modelEl, mark: "instrumentglyph" })}${list ? `<div class="absolute inset-x-3 top-full mt-2">${list}</div>` : setUp ? `<div class="absolute inset-x-3 top-full mt-2">${setUpAppsLine()}</div>` : ""}</div>
      <div class="min-h-0 flex-1"></div>
    </div>
  </div>`;
