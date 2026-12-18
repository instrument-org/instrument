// ---- a chat ---------------------------------------------------------------------
// A chat as one side of a tab group. Measured 2026-12-17 off tg-chat-alone,
// tg-chat-new-split, tg-new-tab, chat-plus-menu and chat; those states' seeded chats
// stopped on their first message, so the transcript pieces, the waiting messages, the
// running line, chat tables, the task's head and the cards over the composer are
// measured from components. The head: chat-header.tsx, chat-crumb.tsx, chat-title.tsx,
// feedback-button.tsx, running-work-list.tsx. The transcript: chat-screen.tsx,
// turn-view.tsx, chat-separator.tsx, user-message.tsx, when-done-cluster.tsx,
// assistant-message.tsx, activity-row.tsx, running-line.tsx, running-work.ts,
// task-card.tsx, work-card.tsx, assistant-messages-footer.tsx, branch-from-reply.tsx,
// rate-reply.tsx, agent-files-block.tsx, attached-item-preview.tsx, markdown-table.tsx,
// options-block.tsx, globals.css. A task's tab: task-page.tsx. The composer:
// composer-frame.tsx, prompt-input.tsx, dictation-controls.tsx. The cards over it:
// permission-asks.tsx, folder-row.tsx, tool-choose.tsx, question-dock.tsx. A new tab:
// new-chat-view.tsx, new-chat-project-button.tsx, set-up-apps-line.tsx.

/** The agent at work (icons/working-mark.tsx): one green dot, 10px across, breathing in a 20px box with a faint ring. */
const workingMark = `<span class="relative grid size-5 shrink-0 place-items-center"><span class="absolute size-4 rounded-full bg-[radial-gradient(circle,rgba(95,174,147,0.38),transparent_70%)]"></span><span class="absolute size-[18px] rounded-full border-[1.5px] border-[rgba(95,174,147,0.35)]"></span><span class="relative size-2.5 rounded-full bg-[#1f8a6a]"></span></span>`;

/** A still of the brand's shimmer (globals.css .brand-shiny-text) on what the agent is doing in the transcript: deep green with its pale glint. */
const brandWorkLine = (line) =>
  `<span class="bg-[linear-gradient(105deg,light-dark(#17604a,#2e9e79)_20%,#55e8bb_45%,light-dark(#17604a,#2e9e79)_70%)] bg-clip-text text-transparent">${line}</span>`;

/** Where a turn starts (chat-separator.tsx): the day, the time and the model, centered, small and faint, 4px over the bubble that opens the turn (turn-view.tsx), its bottom margin taking back the 16px between turns (card-motion.tsx TURN_GAP). */
const turnMeta = ({
  when = "Today 9:41 AM",
  model = "Auto",
  mark = "instrumentglyph",
} = {}) => {
  const [day, ...time] = when.split(" ");
  return `<div class="flex items-center justify-center gap-1.5 -mb-3 pt-1.5 pb-3 text-xs text-muted-foreground opacity-50"><span><span class="font-medium">${day}</span> ${time.join(" ")}</span><span>·</span><span class="flex items-center gap-1">${brand(mark, "size-3.5")}<span>${model}</span></span></div>`;
};

/**
 * What the person sent (user-message.tsx): a bubble at the right in the brand's pale
 * tint, its corner nearest the reply squared off. `hover` shows the row's buttons
 * beside it (Edit message, or Undo send while queued, then Copy message), 22px each.
 * `queued` is a message sent with Return while the agent works, a steer the agent
 * takes at its next step (turn-view.tsx): the bubble faded until then, and "Delivered"
 * under the last one waiting (`label`). A message sent to go once the agent is done is
 * `whenDone`.
 */
const you = (text, { queued = false, label = queued, hover = false } = {}) => {
  const tools = `<span class="flex shrink-0 items-center pb-1.75 ${hover ? "" : "opacity-0"}">${queued ? footTool("arrow-u-up-left") : footTool("pencil-simple")}${footTool("copy")}</span>`;
  return `<div class="flex flex-col gap-1 pb-2"><div class="flex w-full items-end justify-end gap-1">${tools}<div class="max-w-[80%] rounded-2xl rounded-br-md bg-[light-dark(#b9d9cd,#1f4a41)] px-3.5 py-2 text-sm text-foreground ${queued ? "opacity-60" : ""}">${text}</div></div>${label ? `<p class="pr-1 text-right text-xs text-muted-foreground">Delivered</p>` : ""}</div>`;
};

/** One of the 22px icon buttons beside a bubble or in a reply's footer (styles.tsx messageFooterButton): a 14px glyph in the muted ink. `icon` is a Phosphor name or an SVG. */
const footTool = (icon) =>
  `<span class="grid h-5.5 min-w-5.5 shrink-0 place-items-center rounded-sm px-1 text-muted-foreground">${icon.startsWith("<") ? icon : `<i class="ph ph-${icon} text-[14px]"></i>`}</span>`;

/**
 * The messages sent to go once the agent is done (when-done-cluster.tsx), at the chat's
 * end: each an unfilled bubble with a dashed brand edge, packed together over one
 * "Sends when done" with its clock. `hover` (an index) shows that bubble's Edit, Remove
 * and its ⋯ menu beside it.
 */
const whenDone = (messages = ["Add Help Scout too."], { hover = -1 } = {}) =>
  `<div class="flex flex-col pb-2">${messages
    .map(
      (m, i) =>
        `<div class="flex w-full items-end justify-end gap-1 pb-0.5"><span class="flex shrink-0 items-center pb-1.75 ${i === hover ? "" : "opacity-0"}">${footTool("pencil-simple")}${footTool("x")}${footTool("dots-three")}</span><div class="max-w-[80%] rounded-2xl rounded-br-md border-[1.5px] border-dashed border-[oklch(from_var(--color-brand-500)_0.75_0.07_h)] bg-background px-3.5 py-2 text-sm text-foreground/75">${m}</div></div>`,
    )
    .join("")}<p class="flex items-center justify-end gap-1.5 pt-1.5 pr-1 text-xs text-muted-foreground"><i class="ph ph-clock text-[14px]"></i>Sends when done</p></div>`;

/** A page, file or folder that went with a sent message, over its bubble (attached-item-preview.tsx in turn-view's sent row): the bubble's 36px height, 14px words and 16px corners. `t` is a tab. Pass several to `sentChips`. */
const sentChip = (t) =>
  `<span class="inline-flex h-9 max-w-64 min-w-0 shrink-0 items-center gap-2 rounded-2xl bg-foreground/4 pr-3.5 pl-2.5 text-sm text-foreground ring-1 ring-border"><span class="grid size-4 shrink-0 place-items-center">${tabMark(t, "size-4 text-[8px]")}</span><span class="truncate">${tabTitle(t)}</span></span>`;
/** The row of what went with a message, right-aligned over `you()`. */
const sentChips = (tabs) => `<div class="-mb-1 flex w-full flex-wrap justify-end gap-1.5">${tabs.map(sentChip).join("")}</div>`;

/** What the agent said (assistant-message.tsx): plain words the column's width, at 15px. */
const agent = (text) => `<div class="reply w-full text-[15px] leading-[1.5]">${text}</div>`;

/** Rate this reply's two thumbs, one up and one down (rate-reply.tsx ThumbsUpDownGlyph), as the footer draws it before a rating. */
const thumbsUpDown = (() => {
  const scale = 8 / 184;
  const thumb = (x, y, down) =>
    `<g transform="translate(${x} ${y}) scale(${scale}) translate(-24 -24)${down ? " rotate(180 128 116)" : ""}"><path d="M32,104H80V208H32A8,8 0 0 1 24,200V112A8,8 0 0 1 32,104Z"/><path d="M80,104L120,24A32,32 0 0 1 152,56V80H216A16,16 0 0 1 231.87,98L219.87,194A16,16 0 0 1 204,208H80"/></g>`;
  return `<svg width="20" height="14" viewBox="0 0 20 14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="${1 / scale}">${thumb(0.5, 0.5, false)}${thumb(10.45, 5.5, true)}</svg>`;
})();

/** Under a reply once its turn is done (assistant-messages-footer.tsx): Copy, Branch and Rate this reply (`rate`: "good" or "bad" once rated), then how long it took, Sources with their favicons, the model and when, split by mid-dots. The app shows it on hover, or always under the last reply. */
const replyFoot = ({ took = "1m 12s", sources = [], model = "Auto", when = "9:43 AM", rate = "" } = {}) => {
  const items = [
    took && `<span>${took}</span>`,
    sources.length && `<span class="flex items-center gap-1.5">Sources<span class="flex items-center gap-1">${sources.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span></span>`,
    model && `<span class="flex items-center gap-1">${brand("instrumentglyph", "size-3.5 opacity-70")}${model}</span>`,
    when && `<span>${when}</span>`,
  ].filter(Boolean);
  const rated = rate === "good" ? `<i class="ph ph-thumbs-up text-[14px] text-brand-600"></i>` : rate === "bad" ? `<i class="ph ph-thumbs-down text-[14px] text-destructive"></i>` : thumbsUpDown;
  return `<div class="mt-2 flex items-center gap-2"><span class="-mx-1 flex items-center">${footTool("copy")}${footTool("git-branch")}${footTool(rated)}</span><span class="flex min-w-0 items-center gap-2.5 text-xs text-muted-foreground">${items.join(`<span>·</span>`)}</span></div>`;
};

/**
 * One line of a turn's work (transcript/activity-row.tsx RowLine), 28px: a 20px mark,
 * the label in the muted ink, the sites it reached, a count or clock, and the caret that
 * opens its calls. `live` swaps the mark for the working dot, sets the label in the
 * brand's shimmer, puts the clock after it, and draws `explanation` (the call going on)
 * under it. `icon` is a Phosphor name for the last call's tool.
 */
const activityRow = (label, { icon = "terminal-window", live = false, clock = "42s", count = "", sites = [], explanation = "", open = false, done = false } = {}) => {
  const mark = live
    ? workingMark
    : `<span class="grid size-5 shrink-0 place-items-center rounded-lg bg-black/5"><i class="ph ph-${done ? "check" : icon} text-[12px] text-foreground/70"></i></span>`;
  const right = [count && `<span class="text-foreground/70">${count}</span>`, live && clock && `· ${clock}`].filter(Boolean).join(" ");
  return `<div class="flex min-w-0 flex-col"><div class="flex h-7 max-w-full min-w-0 items-center gap-2 text-sm">${mark}<span class="min-w-0 truncate ${live ? "" : "text-muted-foreground"}">${live ? brandWorkLine(label) : label}</span>${sites.length ? `<span class="flex shrink-0 items-center gap-0.5">${sites.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span>` : ""}${right ? `<span class="flex shrink-0 items-center text-xs text-muted-foreground tabular-nums">${right}</span>` : ""}${live && !open ? "" : `<i class="ph ph-caret-right shrink-0 text-[12px] text-muted-foreground ${open ? "rotate-90" : ""}"></i>`}</div>${live && explanation ? `<span class="ml-7 block truncate text-xs text-muted-foreground">${explanation}</span>` : ""}</div>`;
};

/** A finished turn's work folded into one line (turn-view.tsx WorkedRow): a check in the mark's box, "Worked for 2m" or the turn's summary, the sites it reached, and the caret. */
const workedRow = (label = "Worked for 2m", { sites = [] } = {}) => activityRow(label, { done: true, sites });

/** "Thinking" while no call runs (turn-view.tsx ThinkingRow), with its clock. */
const thinkingRow = (clock = "4s") =>
  `<div class="flex h-7 items-center gap-2 text-sm">${workingMark}<span>${brandWorkLine("Thinking")}</span><span class="text-xs text-muted-foreground tabular-nums">· ${clock}</span></div>`;

/**
 * What still runs once the chat's own turn has ended (running-line.tsx), one line at
 * the chat's end: the working dot while a task works (a terminal window, still, for
 * commands alone), "2 tasks and a command running" (running-work.ts) and the oldest
 * one's clock. Pressing it lists each with its own Stop.
 */
const runningLine = (label = "1 task running", { clock = "2m 14s", tasks = true } = {}) =>
  `<div class="flex h-7 items-center gap-2 self-start text-sm">${tasks ? workingMark : `<span class="grid size-5 place-items-center"><i class="ph ph-terminal-window text-[16px] text-muted-foreground"></i></span>`}<span class="${tasks ? "" : "text-muted-foreground"}">${tasks ? brandWorkLine(label) : label}</span><span class="flex items-center text-xs text-muted-foreground tabular-nums"><span class="mr-1 size-0.5 rounded-full bg-current"></span>${clock}</span></div>`;

/**
 * A task the chat started (transcript/task-card.tsx), at most 460 wide: its step, a dot
 * trail or the check, and the sites it reached on the first line; "Task · <title> · <how
 * long>" under it. `working` tints it with a brand edge and sets the step in the
 * shimmer; finished it sits flat on the muted ground. `failed` swaps the check for the
 * amber warning. `card` hangs the task's live card under it while it works.
 */
const taskCard = ({ line = "Reading plans on zendesk.com", title = "Competitor pricing pages", span = "2m 14s", working = true, failed = false, sites = [], card = "" } = {}) => `
  <div class="flex max-w-115 flex-col gap-2">
    <div class="flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 ${working ? "border-brand-600/40 bg-brand-500/10" : "border-transparent bg-muted/60"}">
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 items-center gap-1.5"><span class="min-w-0 truncate text-sm ${working ? "" : "text-foreground"}">${working ? brandWorkLine(line) : line}</span>${
          working
            ? `<span class="flex shrink-0 items-center gap-0.5 text-brand-600">${`<span class="size-1 rounded-full bg-current"></span>`.repeat(3)}</span>`
            : failed
              ? `<i class="ph ph-warning shrink-0 text-[14px] text-warning-600"></i>`
              : `<i class="ph ph-check shrink-0 text-[14px] text-muted-foreground"></i>`
        }${sites.length ? `<span class="flex shrink-0 items-center gap-0.5">${sites.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span>` : ""}</span>
        <span class="block truncate text-xs text-muted-foreground tabular-nums">Task · ${title}${span ? ` · ${span}` : ""}</span>
      </span>
    </div>
    ${card}
  </div>`;

/**
 * The live card (transcript/work-card.tsx): what the work is on right now, under the
 * activity it belongs to (indented 28px, `indent`) or under a task card. A 460-wide
 * card, a 208px picture of the page, file or search over a 32px foot naming it with
 * its mark, and `meta` at the right. `current` rings it with the brand's glint while
 * the work goes on. `tab` draws the picture from a page or file; `body` replaces it.
 */
const liveCard = ({ tab = { site: "zendesk" }, body, title, mark, meta = "", current = true, indent = false } = {}) => `
  <div class="relative w-full max-w-115 rounded-2xl ${indent ? "ml-7" : ""}">
    <div class="overflow-hidden rounded-2xl border border-border bg-card">
      <div class="relative h-52 overflow-hidden bg-muted/50">${body ?? `<div class="absolute top-0 left-0 origin-top-left scale-[0.5]" style="width:200%;height:200%">${page(tab)}</div>`}</div>
      <div class="flex h-8 items-center gap-1.5 border-t border-border px-2.5 text-xs"><span class="flex size-4 shrink-0 items-center justify-center text-muted-foreground">${mark ?? (tab.site ? `<i class="ph ph-globe text-[14px]"></i>` : `<i class="ph ph-file-text text-[14px]"></i>`)}</span><span class="min-w-0 truncate text-foreground/80">${title ?? tabTitle(tab)}</span>${meta ? `<span class="ml-auto shrink-0 pl-2 text-muted-foreground tabular-nums">${meta}</span>` : ""}</div>
    </div>
    ${current ? `<span class="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-brand-500/35"></span>` : ""}
  </div>`;

/** A file the agent linked, as the transcript's file card: its picture on a small page, the name, and its kind under it. */
const FILE_KINDS = { html: "HTML", csv: "CSV", md: "Markdown", pdf: "PDF" };
const fileRow = (key) => `
  <div class="flex w-90 max-w-[85%] items-center gap-3 rounded-2xl border border-border bg-card px-3 py-2.5"><span class="grid h-12 w-9 shrink-0 place-items-center rounded-sm bg-white shadow-xs ring-1 ring-border">${fileMark(FILES[key].kind)}</span><span class="flex min-w-0 flex-col"><span class="truncate text-sm">${FILES[key].title}</span><span class="text-[12px] text-muted-foreground">${FILE_KINDS[FILES[key].kind]}</span></span></div>`;

/** A file the agent named in a narrow column (agent-files-block.tsx FileLine): a 32px line with the file's mark, its name, its kind and an arrow out. */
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
    `<${tag} class="border-border px-2 ${tag === "th" ? "bg-foreground/4 py-2 text-left align-bottom font-semibold" : "py-2 align-top"} ${i < head.length - 1 ? "border-r" : ""} ${last ? "" : "border-b"} ${short.includes(i) ? "whitespace-nowrap" : "max-w-[60ch]"}">${c}</${tag}>`;
  return `<div class="w-full overflow-hidden"><table class="min-w-full border-separate border-spacing-0 overflow-hidden rounded-md border border-border text-[14px] leading-[1.5]"><thead><tr>${head.map((c, i) => cell("th", c, i, false)).join("")}</tr></thead><tbody>${rows.map((r, ri) => `<tr>${r.map((c, i) => cell("td", c, i, ri === rows.length - 1)).join("")}</tr>`).join("")}</tbody></table></div>`;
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
    return `<div class="flex w-full flex-col text-[14px] leading-[1.5]">${rows
      .map(
        (r, ri) =>
          `<div class="py-[1em] ${ri ? "border-t border-foreground/6" : ""}"><div class="mb-1.5 font-medium">${r[0]}${ri === pick ? pickTag : ""}</div><div class="grid grid-cols-[fit-content(45%)_minmax(0,1fr)] gap-x-[1em] gap-y-0.5">${r
            .slice(1)
            .map((c, i) => `<span class="text-muted-foreground">${head[i + 1]}</span><span>${c}</span>`)
            .join("")}</div></div>`,
      )
      .join("")}</div>`;
  return `<table class="w-full border-collapse text-left text-[14px] leading-[1.5]"><thead class="border-b border-foreground/24"><tr>${head.map((c) => `<th class="px-2 pb-2.5 font-medium first:pl-0 last:pr-0">${c}</th>`).join("")}</tr></thead><tbody>${rows
    .map(
      (r, ri) =>
        `<tr class="${ri < rows.length - 1 ? "border-b border-foreground/6" : ""}">${r.map((c, i) => `<td class="px-2 py-2.5 align-top first:pl-0 last:pr-0">${c}${i === 0 && ri === pick ? pickTag : ""}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table>`;
};

/** The plus that opens the composer's menu ("Add to this prompt", composer-add-menu.tsx): a 28px round on the muted ground. */
const plusButton = `<span class="grid size-7 shrink-0 place-items-center rounded-full bg-muted"><i class="ph ph-plus text-[16px] text-foreground/60"></i></span>`;

/** The microphone at the composer's end (dictation-controls.tsx): a 32px muted ghost round with an 18px glyph. */
const micButton = `<span class="grid size-8 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-microphone text-[18px]"></i></span>`;

/** The mic and Send at the composer's end: Send a 32px brand round with its 20px arrow. */
const replyEnds = `${micButton}<span class="grid size-8 shrink-0 place-items-center rounded-full bg-brand-600"><i class="ph ph-arrow-up text-[20px] text-white"></i></span>`;

/**
 * A permission card over the reply box (permission-asks.tsx): "Can Instrument use this
 * folder?" (`kind` folder | app | location), the agent's `reason` under it, what it asks
 * for in a muted well (folder-row.tsx for a folder: its mark, `name` over the `path`,
 * and Choose files… at the end with `files`; an app's icon and `name`; for a location,
 * the place it would share, `name`, over where the estimate comes from), then Allow,
 * Don't allow and the box at the right that keeps the answer (Remember for every chat,
 * or Don’t ask again for a location). `more` draws the cards waiting behind it, with
 * "1 of n" and Don't allow any.
 */
const permissionCard = ({ kind = "folder", name, path = "mac-user › Documents", reason = "", more = 0, files = kind === "folder" } = {}) => {
  const what = { folder: "this folder", app: "this app", location: "your location" }[kind];
  const label = name ?? { folder: "Documents", app: "Gmail", location: "Near Austin, Texas" }[kind];
  const well =
    kind === "folder"
      ? `<div class="mt-2.5 flex min-w-0 items-center gap-3 rounded-xl bg-muted/50 px-3 py-2"><span class="flex w-7 shrink-0 justify-center">${fileMark("folder", "text-[22px]")}</span><span class="flex min-w-0 flex-1 flex-col gap-0.5"><span class="truncate text-sm">${label}</span>${path ? `<span class="truncate text-xs text-muted-foreground">${path}</span>` : ""}</span>${files ? button("Choose files…", { tone: "ghost", size: "sm", cls: "text-muted-foreground" }) : ""}</div>`
      : kind === "location"
        ? `<div class="mt-2.5 flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2"><span class="grid size-8 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-map-pin text-[20px]"></i></span><span class="flex min-w-0 flex-1 flex-col"><span class="truncate text-sm">${label}</span><span class="text-[13px] text-muted-foreground">Estimated from your internet address. Nothing is saved on Instrument’s servers.</span></span></div>`
        : `<div class="mt-2.5 flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2"><span class="grid size-8 shrink-0 place-items-center">${brand("gmail", "size-6")}</span><span class="min-w-0 flex-1 truncate text-sm">${label}</span></div>`;
  return `
  <div class="relative mb-2 ${more ? "pb-2" : ""}">
    ${more > 1 ? `<div class="absolute inset-x-6 bottom-0 h-6 rounded-b-2xl border border-border bg-card/70"></div>` : ""}${more ? `<div class="absolute inset-x-3 bottom-1 h-6 rounded-b-2xl border border-border bg-card shadow-xs"></div>` : ""}
    <div class="relative rounded-2xl border border-border bg-card p-3 shadow-xs">
      <div class="flex items-start justify-between gap-3"><p class="text-sm font-medium">Can Instrument use ${what}?</p>${more ? `<span class="-mt-1 -mr-1 flex shrink-0 items-center gap-1 text-xs text-muted-foreground">1 of ${more + 1}${button("Don’t allow any", { tone: "ghost", size: "sm", cls: "-my-1.5 text-muted-foreground" })}</span>` : ""}</div>
      ${reason ? `<p class="mt-0.5 text-[13px] text-muted-foreground">${reason}</p>` : ""}
      ${well}
      <div class="mt-3 flex items-center gap-2">${button("Allow", { tone: "brand", size: "sm" }) + button("Don’t allow", { tone: "ghost", size: "sm", cls: "text-muted-foreground" }) + `<span class="ml-auto flex items-center gap-2 text-[13px] whitespace-nowrap">${checkbox(false)}${kind === "location" ? "Don’t ask again" : "Remember for every chat"}</span>`}</div>
    </div>
  </div>`;
};

/**
 * The card over the reply box while the agent waits on the person in one of the chat's
 * pages (permission-asks.tsx PageWaitCard): the page's mark in a 36px tile, what the
 * agent asks and why, then at the right Skip and Done, with Show Page at the left while
 * the page is out of sight (`away`).
 */
const pageWaitCard = ({ site = "zendesk", title = "Sign in to Zendesk", reason = "Sign in so I can read your plan’s seat count.", away = true } = {}) => `
  <div class="relative mb-2 rounded-2xl border border-border bg-card p-3 shadow-xs">
    <div class="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5"><span class="row-span-2 grid size-9 place-items-center rounded-lg border border-border bg-background">${SITES[site].mark("size-5 text-[9px]")}</span><span class="text-sm font-medium">${title}</span>${reason ? `<span class="text-[13px] text-muted-foreground">${reason}</span>` : ""}</div>
    <div class="mt-3 flex items-center justify-end gap-2 pl-12">${away ? button("Show Page", { tone: "ghost", size: "sm", cls: "mr-auto text-muted-foreground" }) : ""}${button("Skip", { tone: "ghost", size: "sm", cls: "text-muted-foreground" })}${button("Done", { tone: "brand", size: "sm" })}</div>
  </div>`;

/**
 * The question card the agent's choose call draws over the reply box
 * (message-part/tool-choose.tsx QuestionCard, question-dock.tsx): the question and its ×
 * at the top, its choices as menu rows each with its number in a 24px round (a choice
 * is a label or [label, line]), the row to write your own ("Something else…" by a
 * dashed pencil round), and under a rule Skip and the round brand arrow that sends.
 * `pick` is the chosen index, which tints its row and fills its number. `steps` (one
 * label per question) draws several questions' "2 of 4" between carets beside the ×,
 * `step` the one up. `place` is the foot's "1 of 2" while more cards wait. Under it
 * the reply box folds to one line (replyBox `folded`).
 */
const questionCard = ({ question = "Which team size should I compare prices at?", choices = [["10 agents", "Where most of your customers are"], ["25 agents", "Where Zendesk's tiers change"], "50 agents"], pick = -1, steps = [], step = 0, place = "" } = {}) => {
  const ghost = (icon, dim = false) => `<span class="grid size-6 place-items-center rounded-md ${dim ? "text-muted-foreground/40" : "text-muted-foreground"}"><i class="ph ph-${icon} text-[14px]"></i></span>`;
  const row = (on, mark, body) => `<div class="flex w-full items-start gap-3 rounded-lg px-2 py-1.5 text-sm ${on ? "bg-brand-500/10" : ""}">${mark}<span class="flex min-w-0 flex-1 flex-col pt-0.5">${body}</span></div>`;
  return `
  <div class="mb-2 overflow-hidden rounded-2xl border border-border bg-card shadow-xs">
    <div class="flex flex-col gap-2 px-3 pt-3 pb-2">
      <div class="flex items-start gap-3 px-1"><p class="min-w-0 flex-1 pt-0.5 text-sm font-medium">${question}</p><span class="flex shrink-0 items-center gap-1">${steps.length > 1 ? `<span class="flex items-center gap-0.5 text-xs text-muted-foreground tabular-nums">${ghost("caret-left", step === 0)}${step + 1} of ${steps.length}${ghost("caret-right", step === steps.length - 1)}</span>` : ""}${ghost("x")}</span></div>
      <div class="flex flex-col">${choices
        .map((c, i) => {
          const [label, line] = Array.isArray(c) ? c : [c, ""];
          return row(i === pick, `<span class="grid size-6 shrink-0 place-items-center rounded-full border text-xs font-medium tabular-nums ${i === pick ? "border-brand-600 bg-brand-600 text-white" : "border-foreground/20 text-muted-foreground"}">${i + 1}</span>`, `<span>${label}</span>${line ? `<span class="text-xs text-muted-foreground">${line}</span>` : ""}`);
        })
        .join("")}${row(false, `<span class="grid size-6 shrink-0 place-items-center rounded-full border border-dashed border-foreground/25 text-muted-foreground"><i class="ph ph-pencil-simple text-[12px]"></i></span>`, `<span class="text-muted-foreground">Something else…</span>`)}</div>
      <div class="flex items-center gap-2 border-t border-border px-1 pt-2"><span class="min-w-0 flex-1 text-xs text-muted-foreground tabular-nums">${place}</span><span class="flex h-6 items-center rounded-md px-2 text-xs font-medium text-muted-foreground">Skip</span><span class="grid size-7 place-items-center rounded-full bg-brand-600 text-white ${pick >= 0 ? "" : "opacity-50"}"><i class="ph ph-arrow-right text-[14px]"></i></span></div>
    </div>
  </div>`;
};

/** A question card once it is no longer open (tool-choose.tsx AnsweredCard), where it was asked, at most 576 wide: each question in small muted words with its answer under it (a choice's label, words the person typed in quotes, or a muted Skipped). `rows` are [question, answer]. */
const answeredCard = (rows = [["Which team size should I compare prices at?", "10 agents"]]) => `
  <div class="my-2 flex max-w-xl min-w-0 flex-col gap-3.5 rounded-2xl border border-border bg-card px-4 py-3.5">${rows
    .map(([q, a]) => `<div class="flex flex-col gap-0.5"><p class="text-[13px] text-muted-foreground">${q}</p><p class="text-sm ${a === "Skipped" ? "text-muted-foreground" : ""}">${a}</p></div>`)
    .join("")}</div>`;

/** The sidebar toggle at a side's head when the sidebar is shown (sidebar-toggle): a 28px ghost button. */
const sidebarToggle = `<span class="grid size-7 shrink-0 place-items-center text-foreground/55"><i class="ph ph-sidebar-simple text-[17px]"></i></span>`;

/** Show Side Panel at a side's head end while the panel is hidden: the sidebar glyph turned to the right. */
const panelToggle = `<span class="grid size-7 shrink-0 place-items-center text-foreground/55"><i class="ph ph-sidebar-simple -scale-x-100 text-[17px]"></i></span>`;

/** A 28px ghost glyph in a side's head (New Tab's +, a split side's ×, back and forward). `dim` greys it out. */
const headGlyph = (icon, { dim = false } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-lg ${dim ? "text-foreground/30" : "text-foreground/60"}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** Feedback at the end of a chat's or a task's head (feedback-button.tsx): the one word button there, 28px, outlined. */
const feedbackButton = `<span class="mr-1 flex h-7 shrink-0 items-center rounded-lg px-2.5 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset">Feedback</span>`;

/**
 * A chat's 40px head (chat-header.tsx, chat-crumb.tsx): the sidebar toggle (`toggle`),
 * the crumb (the project's mark and name in its ink, or with no `project` the chats mark
 * and "Chats" in muted ink; a press shows those chats in the side panel), then "/", which
 * turns into a caret under the pointer and changes the project (`crumbHover` draws that,
 * both halves lit), the title with its caret (the chat's menu), the two held to 384px
 * so a long title truncates, then at the right
 * `right` (a proposal's own controls), Feedback (`feedback`), New Tab's +, and then ×
 * when `close` (a side of a split group) or else Show Side Panel, which `panel` (the
 * panel shown) hides. `branched` puts the branch mark before the title of a chat
 * branched from another's reply.
 */
const chatHead = (title = PRICING_TITLE, { project = "Pricing", right = "", feedback = true, close = false, toggle = true, panel = false, crumbHover = false, branched = false } = {}) => {
  const t = project ? projectByName(project) : null;
  const fill = crumbHover ? "bg-foreground/5" : "";
  const crumb = `<span class="mr-1.5 -ml-1.5 flex h-8 max-w-1/2 min-w-0 shrink-0 items-center"><span class="flex h-8 min-w-0 items-center gap-1.5 rounded-l-lg pr-1 pl-1.5 text-sm ${fill} ${t ? "text-(--project-tint-ink)" : "text-muted-foreground"}" ${t ? `style="${projectTint(t.color)}"` : ""}>${t ? projectMark(t, "md") : `<i class="ph ph-chats-circle shrink-0 text-[16px]"></i>`}<span class="max-w-40 min-w-0 truncate">${t ? t.name : "Chats"}</span></span><span class="flex h-8 w-5 shrink-0 items-center justify-center rounded-r-lg ${fill}">${crumbHover ? `<i class="ph ph-caret-down text-[12px] text-muted-foreground"></i>` : `<span class="text-sm text-foreground/30">/</span>`}</span></span>`;
  return `
  <div class="flex h-10 w-full min-w-0 shrink-0 items-center gap-x-2 bg-background pr-1.5 pl-1.5">
    ${toggle ? `<span class="flex shrink-0 items-center pr-1">${sidebarToggle}</span>` : `<span class="w-2.5"></span>`}
    <div class="flex h-8 min-w-0 flex-1 items-center">${crumb}<span class="flex h-8 max-w-96 min-w-0 items-center text-sm font-medium">${branched ? `<i class="ph ph-git-branch mr-1 shrink-0 text-[14px] text-muted-foreground"></i>` : ""}<span class="min-w-0 truncate pr-0.5">${title}</span><span class="grid h-8 shrink-0 place-items-center px-1"><i class="ph ph-caret-down text-[12px] text-muted-foreground"></i></span></span></div>
    <div class="flex shrink-0 items-center gap-1">${right}${feedback ? feedbackButton : ""}</div>
    <div class="flex shrink-0 items-center gap-0.5">${headGlyph("plus")}${close ? headGlyph("x") : panel ? "" : panelToggle}</div>
  </div>`;
};

/**
 * A task opened in its own tab (task-page.tsx): headed like its chat, with the chat's
 * project crumb, the chat's title in muted ink (a press brings up the chat's tab), "/",
 * the task's check-square and title, then Feedback, + and Show Side Panel (or × with
 * `close`). `status` is the centered line over the task's messages (taskStatusLine).
 */
const taskHead = (title = "Competitor pricing pages", { chat = PRICING_TITLE, project = "Pricing", close = false, toggle = true, panel = false } = {}) => {
  const t = project ? projectByName(project) : null;
  const crumb = `<span class="mr-1.5 -ml-1.5 flex h-8 shrink-0 items-center"><span class="flex h-8 items-center gap-1.5 pr-1 pl-1.5 text-sm ${t ? "text-(--project-tint-ink)" : "text-muted-foreground"}" ${t ? `style="${projectTint(t.color)}"` : ""}>${t ? projectMark(t, "md") : `<i class="ph ph-chats-circle shrink-0 text-[16px]"></i>`}<span class="max-w-40 truncate">${t ? t.name : "Chats"}</span></span><span class="w-5 text-center text-sm text-foreground/30">/</span></span>`;
  return `
  <div class="flex h-10 w-full min-w-0 shrink-0 items-center gap-x-1 bg-background pr-2 pl-1.5">
    ${toggle ? `<span class="flex shrink-0 items-center pr-2">${sidebarToggle}</span>` : `<span class="w-2.5"></span>`}
    <div class="flex h-8 min-w-0 flex-1 items-center text-sm">${crumb}<span class="-ml-1.5 max-w-56 min-w-0 shrink truncate px-1.5 text-muted-foreground">${chat}</span><span class="w-5 shrink-0 text-center text-foreground/30">/</span><span class="flex min-w-0 items-center gap-1.5"><i class="ph ph-check-square shrink-0 text-[14px] text-muted-foreground"></i><span class="min-w-0 truncate font-medium">${title}</span></span></div>
    <div class="flex shrink-0 items-center gap-1">${feedbackButton}</div>
    <div class="flex shrink-0 items-center gap-0.5">${headGlyph("plus")}${close ? headGlyph("x") : panel ? "" : panelToggle}</div>
  </div>`;
};

/** The line over a task's messages (task-page.tsx TaskStatusLine), centered and faint: when it started, "Done in" once done, or an outlined Stop with how long it has run while it works. */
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
 * nor words: one line, with no row of controls.
 */
const replyBox = ({ ph = "Talk to Instrument", text = "", chips = "", model = "Claude", mark = "claude", modelEl = "", project = false, above = "", start, end, working = false, focus = false, folded = false, w, cls = "" } = {}) => {
  const p = project === true ? null : project ? projectByName(project) : null;
  const projectChip = project
    ? p
      ? `<span class="inline-flex h-7 min-w-0 items-center rounded-full bg-(--project-tint-surface) text-xs font-medium text-(--project-tint-ink)" style="${projectTint(p.color)}"><span class="flex min-w-0 items-center gap-1.5 pr-1 pl-2.5">${projectMark(p, "md", { plain: true })}<span class="truncate">${p.name}</span></span><span class="mr-1 grid size-5 shrink-0 place-items-center rounded-full"><i class="ph ph-x text-[12px]"></i></span></span>`
      : `<span class="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground ring-1 ring-foreground/10"><i class="ph ph-cards-three text-[14px]"></i>Project<i class="ph ph-caret-down text-[10px]"></i></span>`
    : "";
  const caret = focus ? `<span class="inline-block h-4 w-px translate-y-0.5 bg-foreground"></span>` : "";
  const stop = `${micButton}<span class="grid size-8 shrink-0 place-items-center rounded-full bg-brand-600"><span class="size-[11px] rounded-[1px] bg-white"></span></span>`;
  const modelControl = model
    ? `<span class="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">${BRAND_URI[mark] ? brand(mark, "size-4 opacity-60 grayscale") : `<i class="ph ph-sparkle text-[15px]"></i>`}<span class="truncate">${model}</span><i class="ph ph-caret-down text-[11px]"></i></span>`
    : "";
  return `
  <div class="flex flex-col rounded-[18px] bg-[light-dark(var(--color-card),#282524)] px-3 pt-3 ${folded ? "pb-3" : "pb-2"} shadow-[0_1px_2px_rgb(0_0_0/0.05),0_4px_12px_-4px_rgb(0_0_0/0.08)] ring-1 ring-black/6${cls ? ` ${cls}` : ""}"${w ? ` style="width:${w}px"` : ""}>
    ${above ? `<div class="pb-2">${above}</div>` : ""}
    ${chips ? `<div class="flex flex-wrap items-center gap-1.5 pb-2">${chips}</div>` : ""}
    <div class="${folded ? "min-h-6" : "min-h-12"} text-sm leading-6 ${text ? "" : "text-muted-foreground"}">${text ? `${text}${caret}` : `${caret}${ph}`}</div>
    <div class="${folded ? "hidden" : "flex"} items-end justify-between gap-2 pt-2">
      <div class="flex min-w-0 items-center gap-1.5">${start ?? `${plusButton}${projectChip}`}</div>
      <div class="flex min-w-0 items-center gap-4">${modelEl || modelControl}<span class="flex items-center gap-1.5">${end ?? (working ? stop : replyEnds)}</span></div>
    </div>
  </div>`;
};

/**
 * What fills a chat's side card: the head (chatHead, or `head`), the transcript (`body`)
 * in its 768px column with 16px between turns (`stick: "bottom"` sits a long one on the
 * composer), a live activity row naming `working` at its end, `foot` (a card or a note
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
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden ${stick === "bottom" ? "justify-end" : ""}"><div class="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4 pb-8">${body}${working ? activityRow(working, { live: true, explanation: "" }) : ""}</div></div>
    ${reply === false ? "" : `<div class="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3">${foot}${replyEl || replyBox(reply)}</div>`}
  </div>`;

/**
 * The list under a new tab's box while something is typed (new-tab-page-list.tsx,
 * result-row.tsx), shown only in a group's tab: Start a chat, then `rows` (each
 * [mark HTML, name, where]), and at its foot the line that searches the web. `lit` is
 * the row Return takes, with ↩ at its end; `held` draws the command key down, which
 * lights the search line and draws its ⌘ pressed in ⌘↩.
 */
const newTabList = ({ rows = [[SITES.zendesk.mark("size-4 text-[8px]"), "Suite plans · Zendesk", "zendesk.com/pricing"]], lit = 0, held = false, engine = "Google" } = {}) => {
  const all = [[`<span class="grid size-4 place-items-center rounded-full bg-brand-600 text-white"><i class="ph ph-arrow-up text-[10px]"></i></span>`, "Start a chat", ""], ...rows];
  const searchLit = held || lit === all.length;
  return `<div class="flex flex-col rounded-xl bg-card p-1 shadow-xs ring-1 ring-foreground/6">${all
    .map(([mark, name, where], i) => `<div class="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm ${i === lit && !held ? "bg-accent" : ""}"><span class="grid size-4 shrink-0 place-items-center text-muted-foreground">${mark}</span><span class="flex min-w-0 flex-1 items-center gap-2"><span class="min-w-0 truncate">${name}</span>${where ? `<span class="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground">${where}</span>` : ""}</span>${i === lit && !held ? kbd("↩") : ""}</div>`)
    .join("")}<div class="-mx-1 mt-1 border-t border-foreground/6 px-1 pt-1"><div class="flex h-7 items-center gap-2 rounded-lg px-2.5 text-[13px] ${searchLit ? "bg-accent text-foreground" : "text-muted-foreground"}"><span class="grid size-4 place-items-center"><i class="ph ph-magnifying-glass text-[14px]"></i></span><span class="flex-1">Search ${engine}</span>${searchLit && !held ? kbd("↩") : kbd("⌘↩", { held })}</div></div></div>`;
};

/** The quiet line under an empty new tab's box (set-up-apps-line.tsx): the services left to set up, their marks gray and their names, with a caret, centered. */
const setUpAppsLine = ({ apps = ["slack", "openai", "claude"], words = "Set up Slack, ChatGPT and 21 more apps you use" } = {}) =>
  `<div class="flex justify-center"><span class="flex h-8 items-center gap-2 rounded-full pr-3 pl-3 text-[13px] text-muted-foreground opacity-85 grayscale"><span class="flex shrink-0 items-center gap-1">${apps.map((a) => brand(a, "size-4")).join("")}</span><span class="truncate">${words}</span><i class="ph ph-caret-right text-[12px] opacity-60"></i></span></div>`;

/**
 * A new tab (new-chat-view.tsx): back, forward and reload at the top after the sidebar
 * toggle, + at the right, then the faint Instrument mark over "How can I help?" in the
 * serif, and the composer, 648 wide, with the Project chip. A picked project (`project`
 * its name) shows on that chip alone, in its tint with its × (new-chat-project-button.tsx).
 * Under the empty box, the line offering the apps left to set up (`setUp`, on while
 * nothing is typed); `list` hangs newTabList() there while `text` is typed.
 */
const newTabSide = ({ text = "", project = true, model = "Auto", modelEl = "", toggle = true, foot = "", list = "", setUp = !text && !list } = {}) => `
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-1.5">${toggle ? `<span class="pr-2">${sidebarToggle}</span>` : ""}${headGlyph("arrow-left", { dim: true })}${headGlyph("arrow-right", { dim: true })}${headGlyph("arrow-clockwise", { dim: true })}<span class="flex-1"></span>${headGlyph("plus")}</div>
    <div class="flex min-h-0 flex-1 flex-col items-center pt-[167px]">
      <span class="grid size-18 place-items-center">${brand("instrumentglyph", "size-18 opacity-10 grayscale")}</span>
      <h1 class="mt-5 font-serif text-3xl leading-none tracking-[-0.03em] whitespace-nowrap">How can I help?</h1>
      <div class="relative mt-14 w-full max-w-2xl px-3">${foot}${replyBox({ text, project, model, modelEl, mark: "instrumentglyph" })}${list ? `<div class="absolute inset-x-3 top-full mt-2">${list}</div>` : setUp ? `<div class="absolute inset-x-3 top-full mt-2">${setUpAppsLine()}</div>` : ""}</div>
    </div>
  </div>`;
