// ---- a chat ---------------------------------------------------------------------
// A chat as one side of a tab group. Measured 2026-12-08 off tg-chat-alone,
// tg-chat-new-split, tg-new-tab and chat; those states' seeded chats stopped on their
// first message, so the transcript pieces, the queued message, the running line, chat
// tables, the task's head and the cards over the composer are measured from components.
// The head: chat-header.tsx, chat-crumb.tsx, chat-title.tsx, feedback-button.tsx,
// running-work-list.tsx. The transcript: chat-screen.tsx, turn-view.tsx,
// chat-separator.tsx, user-message.tsx, assistant-message.tsx, activity-row.tsx,
// running-line.tsx, running-work.ts, task-card.tsx, work-card.tsx,
// assistant-messages-footer.tsx, agent-files-block.tsx, attached-item-preview.tsx,
// markdown-table.tsx, options-block.tsx, globals.css. A task's tab: task-page.tsx.
// The composer: composer-frame.tsx, prompt-input.tsx. The cards over it:
// permission-asks.tsx, tool-choose.tsx, question-dock.tsx. A new tab: new-chat-view.tsx.

/** The agent at work (icons/working-mark.tsx): one green dot, 10px across, breathing in a 20px box with a faint ring. */
const workingMark = `<span class="relative grid size-5 shrink-0 place-items-center"><span class="absolute size-4 rounded-full bg-[radial-gradient(circle,rgba(95,174,147,0.38),transparent_70%)]"></span><span class="absolute size-[18px] rounded-full border-[1.5px] border-[rgba(95,174,147,0.35)]"></span><span class="relative size-2.5 rounded-full bg-[#1f8a6a]"></span></span>`;

/** Where a turn starts (chat-separator.tsx): the day, the time and the model, centered, small and faint. */
const turnMeta = ({
  when = "Today 9:41 AM",
  model = "Auto",
  mark = "instrumentglyph",
} = {}) => {
  const [day, ...time] = when.split(" ");
  return `<div class="flex items-center justify-center gap-1.5 pt-1.5 pb-1 text-xs text-muted-foreground opacity-50"><span><span class="font-medium">${day}</span> ${time.join(" ")}</span><span>·</span><span class="flex items-center gap-1">${brand(mark, "size-3.5")}<span>${model}</span></span></div>`;
};

/**
 * What the person sent (user-message.tsx): a bubble at the right in the brand's pale
 * tint, its corner nearest the reply squared off. `hover` shows the row's buttons
 * beside it (Edit message, or Undo send while queued, then Copy message). `queued` is a
 * message sent while the agent works, waiting under the work (turn-view.tsx): the bubble
 * faded until the agent reads it, and "Queued" under the last one waiting (`label`).
 */
const you = (text, { queued = false, label = queued, hover = false } = {}) => {
  const tool = (icon) => `<span class="grid size-6 place-items-center rounded-md text-muted-foreground"><i class="ph ph-${icon} text-[14px]"></i></span>`;
  const tools = `<span class="flex shrink-0 items-center pb-1.75 ${hover ? "" : "opacity-0"}">${queued ? tool("arrow-u-up-left") : tool("pencil-simple")}${tool("copy")}</span>`;
  return `<div class="flex flex-col gap-1 pb-2"><div class="flex w-full items-end justify-end gap-1">${tools}<div class="max-w-[80%] rounded-2xl rounded-br-md bg-[light-dark(#b9d9cd,#1f4a41)] px-3.5 py-2 text-sm text-foreground ${queued ? "opacity-60" : ""}">${text}</div></div>${label ? `<p class="pr-1 text-right text-xs text-muted-foreground">Queued</p>` : ""}</div>`;
};

/** A page, file or folder that went with a sent message, over its bubble (attached-item-preview.tsx in turn-view's sent row): the bubble's 36px height, 14px words and 16px corners. `t` is a tab. Pass several to `sentChips`. */
const sentChip = (t) =>
  `<span class="inline-flex h-9 max-w-64 min-w-0 shrink-0 items-center gap-2 rounded-2xl bg-foreground/4 pr-3.5 pl-2.5 text-sm text-foreground ring-1 ring-border"><span class="grid size-4 shrink-0 place-items-center">${tabMark(t, "size-4 text-[8px]")}</span><span class="truncate">${tabTitle(t)}</span></span>`;
/** The row of what went with a message, right-aligned over `you()`. */
const sentChips = (tabs) => `<div class="-mb-1 flex w-full flex-wrap justify-end gap-1.5">${tabs.map(sentChip).join("")}</div>`;

/** What the agent said (assistant-message.tsx): plain words the column's width, at 15px. */
const agent = (text) => `<div class="reply w-full text-[15px] leading-[1.5]">${text}</div>`;

/** Under a reply once its turn is done (assistant-messages-footer.tsx): copy, then how long it took, Sources with their favicons, the model and when, split by mid-dots. The app shows it on hover, or always under the last reply. */
const replyFoot = ({ took = "1m 12s", sources = [], model = "Auto", when = "9:43 AM" } = {}) => {
  const items = [
    took && `<span>${took}</span>`,
    sources.length && `<span class="flex items-center gap-1.5">Sources<span class="flex items-center gap-1">${sources.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span></span>`,
    model && `<span class="flex items-center gap-1">${brand("instrumentglyph", "size-3.5 opacity-70")}${model}</span>`,
    when && `<span>${when}</span>`,
  ].filter(Boolean);
  return `<div class="mt-2 flex items-center gap-2"><span class="grid size-6 place-items-center text-muted-foreground"><i class="ph ph-copy text-[14px]"></i></span><span class="flex min-w-0 items-center gap-2.5 text-xs text-muted-foreground">${items.join(`<span>·</span>`)}</span></div>`;
};

/**
 * One line of a turn's work (transcript/activity-row.tsx RowLine), 28px: a 20px mark,
 * the label in the muted ink, the sites it reached, a count or clock, and the caret that
 * opens its calls. `live` swaps the mark for the working dot, sets the label in the
 * brand's shimmer, puts the clock after it, and draws `explanation` (the call going on)
 * under it. `icon` is a Phosphor name for the last call's tool.
 */
const activityRow = (label, { icon = "terminal-window", live = false, clock = "0:42", count = "", sites = [], explanation = "", open = false, done = false } = {}) => {
  const mark = live
    ? workingMark
    : `<span class="grid size-5 shrink-0 place-items-center rounded-lg bg-black/5"><i class="ph ph-${done ? "check" : icon} text-[12px] text-foreground/70"></i></span>`;
  const right = [count && `<span class="text-foreground/70">${count}</span>`, live && clock && `· ${clock}`].filter(Boolean).join(" ");
  return `<div class="flex min-w-0 flex-col"><div class="flex h-7 max-w-full min-w-0 items-center gap-2 text-sm">${mark}<span class="min-w-0 truncate ${live ? "text-brand-600" : "text-muted-foreground"}">${label}</span>${sites.length ? `<span class="flex shrink-0 items-center gap-0.5">${sites.map((s) => SITES[s].mark("size-3.5 text-[7px]")).join("")}</span>` : ""}${right ? `<span class="flex shrink-0 items-center text-xs text-muted-foreground tabular-nums">${right}</span>` : ""}${live && !open ? "" : `<i class="ph ph-caret-right shrink-0 text-[12px] text-muted-foreground ${open ? "rotate-90" : ""}"></i>`}</div>${live && explanation ? `<span class="ml-7 block truncate text-xs text-muted-foreground">${explanation}</span>` : ""}</div>`;
};

/** A finished turn's work folded into one line (turn-view.tsx WorkedRow): a check in the mark's box, "Worked for 2m" or the turn's summary, the sites it reached, and the caret. */
const workedRow = (label = "Worked for 2m", { sites = [] } = {}) => activityRow(label, { done: true, sites });

/** "Thinking" while no call runs (turn-view.tsx ThinkingRow), with its clock. */
const thinkingRow = (clock = "0:04") =>
  `<div class="flex h-7 items-center gap-2 text-sm">${workingMark}<span class="text-brand-600">Thinking</span><span class="text-xs text-muted-foreground tabular-nums">· ${clock}</span></div>`;

/**
 * What still runs once the chat's own turn has ended (running-line.tsx), one line at
 * the chat's end: the working dot while a task works (a terminal window, still, for
 * commands alone), "2 tasks and a command running" (running-work.ts) and the oldest
 * one's clock. Pressing it lists each with its own Stop.
 */
const runningLine = (label = "1 task running", { clock = "2:14", tasks = true } = {}) =>
  `<div class="flex h-7 items-center gap-2 self-start text-sm">${tasks ? workingMark : `<span class="grid size-5 place-items-center"><i class="ph ph-terminal-window text-[16px] text-muted-foreground"></i></span>`}<span class="${tasks ? "text-brand-600" : "text-muted-foreground"}">${label}</span><span class="flex items-center text-xs text-muted-foreground tabular-nums"><span class="mr-1 size-0.5 rounded-full bg-current"></span>${clock}</span></div>`;

/**
 * A task the chat started (transcript/task-card.tsx), at most 460 wide: its step, a dot
 * trail or the check, and the sites it reached on the first line; "Task · <title> · <how
 * long>" under it. `working` tints it with a brand edge and sets the step in the
 * shimmer; finished it sits flat on the muted ground. `failed` swaps the check for the
 * amber warning. `card` hangs the task's live card under it while it works.
 */
const taskCard = ({ line = "Reading plans on zendesk.com", title = "Competitor pricing pages", span = "2 min", working = true, failed = false, sites = [], card = "" } = {}) => `
  <div class="flex max-w-115 flex-col gap-2">
    <div class="flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 ${working ? "border-brand-600/40 bg-brand-500/10" : "border-transparent bg-muted/60"}">
      <span class="min-w-0 flex-1">
        <span class="flex min-w-0 items-center gap-1.5"><span class="min-w-0 truncate text-sm ${working ? "text-brand-600" : "text-foreground"}">${line}</span>${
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
 * on a 4% tint, at 14px, at least the prose column's width. A cell that wraps is held to a 60ch line; a short one
 * (`short`, column indexes) stays on one line. `head` is the column names, `rows` arrays
 * of cells.
 */
const chatTable = (head, rows, { short = [] } = {}) => {
  const cell = (tag, c, i, last) =>
    `<${tag} class="border-border px-2 ${tag === "th" ? "bg-foreground/4 pt-2 pb-1.5 text-center font-medium" : "py-1.5 align-top"} ${i < head.length - 1 ? "border-r" : ""} ${last ? "" : "border-b"} ${short.includes(i) ? "whitespace-nowrap" : "max-w-[60ch]"}">${c}</${tag}>`;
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

/** The plus that opens the composer's menu ("Add to this prompt"): a 28px round on a faint ground. */
const plusButton = `<span class="grid size-7 shrink-0 place-items-center rounded-full bg-foreground/5"><i class="ph ph-plus text-[17px] text-foreground/55"></i></span>`;

/** The mic and Send at the composer's end: the mic a 28px ghost, Send a 32px brand round with its arrow. */
const replyEnds = `<span class="grid size-7 shrink-0 place-items-center text-foreground/60"><i class="ph ph-microphone text-[18px]"></i></span><span class="grid size-8 shrink-0 place-items-center rounded-full bg-brand-600"><i class="ph ph-arrow-up text-[18px] text-white"></i></span>`;

/**
 * A permission card over the reply box (permission-asks.tsx): "Can Instrument use this
 * folder?" (`kind` folder | app), the agent's `reason` under it, what it asks for in a
 * muted well (`name`, `path`), then Allow, Don't allow and the Remember for every chat
 * box. `more` draws the cards waiting behind it, with "1 of n" and Don't allow any.
 */
const permissionCard = ({ kind = "folder", name = "Documents", path = "mac-user › Documents", reason = "", more = 0 } = {}) => `
  <div class="relative mb-2 ${more ? "pb-2" : ""}">
    ${more > 1 ? `<div class="absolute inset-x-6 bottom-0 h-6 rounded-b-2xl border border-border bg-card/70"></div>` : ""}${more ? `<div class="absolute inset-x-3 bottom-1 h-6 rounded-b-2xl border border-border bg-card shadow-xs"></div>` : ""}
    <div class="relative rounded-2xl border border-border bg-card p-3 shadow-xs">
      <div class="flex items-start justify-between gap-3"><p class="text-sm font-medium">Can Instrument use this ${kind}?</p>${more ? `<span class="-mt-1 -mr-1 flex items-center gap-1 text-xs text-muted-foreground">1 of ${more + 1}${button("Don’t allow any", { tone: "ghost", size: "sm", cls: "-my-1.5 text-muted-foreground" })}</span>` : ""}</div>
      ${reason ? `<p class="mt-0.5 text-[13px] text-muted-foreground">${reason}</p>` : ""}
      <div class="mt-2.5 flex items-center gap-3 rounded-xl bg-muted/50 px-3 py-2"><span class="grid size-8 shrink-0 place-items-center">${kind === "folder" ? fileMark("folder", "text-[22px]") : brand("gmail", "size-5")}</span><span class="flex min-w-0 flex-1 flex-col"><span class="truncate text-sm">${name}</span>${path ? `<span class="truncate text-xs text-muted-foreground">${path}</span>` : ""}</span></div>
      <div class="mt-3 flex items-center gap-2">${button("Allow", { tone: "brand", size: "sm" }) + button("Don’t allow", { tone: "ghost", size: "sm", cls: "text-muted-foreground" }) + `<span class="ml-auto flex items-center gap-2 text-[13px]">${checkbox(false)}Remember for every chat</span>`}</div>
    </div>
  </div>`;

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
 * The question card the agent's choose call draws (message-part/tool-choose.tsx): the
 * question, its choices as radio rows (a choice is a label or [label, line]), "Something
 * else..." to write your own, then Add a note, Skip and Send. `pick` is the chosen
 * index; `steps` (labels) draws the tabs of several questions over it, `step` the one up.
 */
const questionCard = ({ question = "Which team size should I compare prices at?", choices = [["10 agents", "Where most of your customers are"], ["25 agents", "Where Zendesk's tiers change"], "50 agents"], pick = -1, steps = [], step = 0 } = {}) => `
  <div class="mb-2 rounded-2xl bg-card p-4 shadow-xs ring-1 ring-border">
    ${steps.length ? `<div class="-mx-2 -mt-2 mb-3 flex items-center gap-1 border-b border-border pb-2 text-[13px]">${steps.map((l, i) => `<span class="rounded-md px-2 py-1 ${i === step ? "bg-foreground/6 font-medium" : "text-muted-foreground"}">${l === "Review" ? "" : `<span class="mr-1.5 text-muted-foreground">${i + 1}</span>`}${l}</span>`).join("")}</div>` : ""}
    <p class="mb-2 text-sm font-medium">${question}</p>
    ${choices
      .map((c, i) => {
        const [label, line] = Array.isArray(c) ? c : [c, ""];
        return `<div class="flex items-start gap-3 py-1.5">${radio(i === pick)}<span class="-mt-0.5 flex flex-col"><span class="text-sm">${label}</span>${line ? `<span class="text-xs text-muted-foreground">${line}</span>` : ""}</span></div>`;
      })
      .join("")}
    <div class="flex items-start gap-3 py-1.5">${radio(false)}<span class="-mt-0.5 text-sm text-muted-foreground">Something else...</span></div>
    <div class="mt-2 flex items-center gap-2 text-[13px]"><span class="flex-1 text-muted-foreground">Add a note</span><span class="text-muted-foreground">Skip</span><span class="flex h-7 items-center gap-1 rounded-lg px-2.5 font-medium text-white ${pick >= 0 ? "bg-brand-600" : "bg-brand-600/45"}">Send<i class="ph ph-arrow-up text-[12px]"></i></span></div>
  </div>`;

/** A question card once answered (tool-choose.tsx AnsweredCard): each question's answer in full, words typed by the person in quotes, and the caret that opens every choice. */
const answeredCard = (rows = [["Team size", "10 agents"]]) => `
  <div class="rounded-[20px] bg-card ring-1 ring-border">
    <div class="flex flex-col gap-1 p-3.5 text-[13px]">${rows
      .map(([q, a], i) => `<span class="flex w-full items-start gap-2"><i class="ph ph-check mt-0.5 text-[14px] text-brand-600"></i><span class="w-28 shrink-0 truncate text-muted-foreground">${q}</span><span class="min-w-0 flex-1 font-medium">${a}</span>${i === 0 ? `<i class="ph ph-caret-down ml-auto self-center text-[12px] text-muted-foreground"></i>` : ""}</span>`)
      .join("")}</div>
  </div>`;


/** The sidebar toggle at a side's head when the sidebar is shown (sidebar-toggle): a 28px ghost button. */
const sidebarToggle = `<span class="grid size-7 shrink-0 place-items-center text-foreground/55"><i class="ph ph-sidebar-simple text-[17px]"></i></span>`;

/** Show Side Panel at a side's head end while the panel is hidden: the sidebar glyph turned to the right. */
const panelToggle = `<span class="grid size-7 shrink-0 place-items-center text-foreground/55"><i class="ph ph-sidebar-simple -scale-x-100 text-[17px]"></i></span>`;

/** A 28px ghost glyph in a side's head (New Tab's +, a split side's ×, back and forward). `dim` greys it out. */
const headGlyph = (icon, { dim = false } = {}) =>
  `<span class="grid size-7 shrink-0 place-items-center rounded-lg ${dim ? "text-foreground/30" : "text-foreground/60"}"><i class="ph ph-${icon} text-[16px]"></i></span>`;

/** Feedback at the end of a chat's or a task's head (feedback-button.tsx): the one word button there, 28px, outlined. */
const feedbackButton = `<span class="mr-1 flex h-7 shrink-0 items-center rounded-lg px-2.5 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset">Feedback</span>`;

/** What the chat and its tasks left running, as the head's badge (running-work-list.tsx RunningWorkBadge): a task's check-square, or a terminal window for commands alone, and "2 tasks and a command running". */
const runningBadge = (label = "1 task running", { tasks = true } = {}) =>
  `<span class="flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2 text-xs whitespace-nowrap text-muted-foreground"><i class="ph ph-${tasks ? "check-square" : "terminal-window"} text-[16px]"></i>${label}</span>`;

/**
 * A chat's 40px head (chat-header.tsx, chat-crumb.tsx): the sidebar toggle (`toggle`),
 * the crumb (the project's mark and name in its ink, or with no `project` the chats mark
 * and "Chats" in muted ink; a press shows those chats in the side panel), then "/", which
 * turns into a caret under the pointer and changes the project (`crumbHover` draws that,
 * both halves lit), the title with its caret (the chat's menu), then at the right
 * `running` (the badge's words while tasks or commands run), `right` (a proposal's own
 * controls), Feedback (`feedback`), New Tab's +, and then × when `close` (a side of a
 * split group) or else Show Side Panel, which `panel` (the panel shown) hides.
 */
const chatHead = (title = PRICING_TITLE, { project = "Pricing", right = "", running = "", feedback = true, close = false, toggle = true, panel = false, crumbHover = false } = {}) => {
  const t = project ? projectByName(project) : null;
  const fill = crumbHover ? "bg-foreground/5" : "";
  const crumb = `<span class="mr-1.5 -ml-1.5 flex h-8 max-w-1/2 min-w-0 shrink-0 items-center"><span class="flex h-8 min-w-0 items-center gap-1.5 rounded-l-lg pr-1 pl-1.5 text-sm ${fill} ${t ? "text-(--project-tint-ink)" : "text-muted-foreground"}" ${t ? `style="${projectTint(t.color)}"` : ""}>${t ? projectMark(t, "md") : `<i class="ph ph-chats-circle shrink-0 text-[16px]"></i>`}<span class="max-w-40 min-w-0 truncate">${t ? t.name : "Chats"}</span></span><span class="flex h-8 w-5 shrink-0 items-center justify-center rounded-r-lg ${fill}">${crumbHover ? `<i class="ph ph-caret-down text-[12px] text-muted-foreground"></i>` : `<span class="text-sm text-foreground/30">/</span>`}</span></span>`;
  return `
  <div class="flex h-10 w-full min-w-0 shrink-0 items-center gap-x-1 bg-background pr-2 pl-1.5">
    ${toggle ? `<span class="flex shrink-0 items-center pr-2">${sidebarToggle}</span>` : `<span class="w-2.5"></span>`}
    <div class="flex h-8 min-w-0 flex-1 items-center">${crumb}<span class="flex h-8 min-w-0 items-center text-sm font-medium"><span class="min-w-0 truncate pr-0.5">${title}</span><span class="grid h-8 shrink-0 place-items-center px-1"><i class="ph ph-caret-down text-[12px] text-muted-foreground"></i></span></span></div>
    <div class="flex shrink-0 items-center gap-1">${running ? runningBadge(running) : ""}${right}${feedback ? feedbackButton : ""}</div>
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
 * the box.
 */
const replyBox = ({ ph = "Talk to Instrument", text = "", chips = "", model = "Claude", mark = "claude", modelEl = "", project = false, above = "", start, end, working = false, focus = false, w, cls = "" } = {}) => {
  const p = project === true ? null : project ? projectByName(project) : null;
  const projectChip = project
    ? p
      ? `<span class="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-(--project-tint-ink) ring-1 ring-black/10" style="${projectTint(p.color)}">${projectMark(p, "sm")}${p.name}<i class="ph ph-caret-down text-[11px]"></i></span>`
      : `<span class="inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground ring-1 ring-foreground/10"><i class="ph ph-cards-three text-[14px]"></i>Project<i class="ph ph-caret-down text-[10px]"></i></span>`
    : "";
  const caret = focus ? `<span class="inline-block h-4 w-px translate-y-0.5 bg-foreground"></span>` : "";
  const stop = `<span class="grid size-7 shrink-0 place-items-center text-foreground/60"><i class="ph ph-microphone text-[18px]"></i></span><span class="grid size-8 shrink-0 place-items-center rounded-full bg-brand-600"><span class="size-3 rounded-[2px] bg-white"></span></span>`;
  const modelControl = model
    ? `<span class="flex min-w-0 items-center gap-2 text-xs font-medium text-muted-foreground">${BRAND_URI[mark] ? brand(mark, "size-4 opacity-60 grayscale") : `<i class="ph ph-sparkle text-[15px]"></i>`}<span class="truncate">${model}</span><i class="ph ph-caret-down text-[11px]"></i></span>`
    : "";
  return `
  <div class="flex flex-col rounded-[18px] bg-[light-dark(var(--color-card),#282524)] px-3 pt-3 pb-2 shadow-[0_1px_2px_rgb(0_0_0/0.05),0_4px_12px_-4px_rgb(0_0_0/0.08)] ring-1 ring-black/6${cls ? ` ${cls}` : ""}"${w ? ` style="width:${w}px"` : ""}>
    ${above ? `<div class="pb-2">${above}</div>` : ""}
    ${chips ? `<div class="flex flex-wrap items-center gap-1.5 pb-2">${chips}</div>` : ""}
    <div class="min-h-12 text-sm leading-6 ${text ? "" : "text-muted-foreground"}">${text ? `${text}${caret}` : `${caret}${ph}`}</div>
    <div class="flex items-end justify-between gap-2 pt-2">
      <div class="flex min-w-0 items-center gap-1.5">${start ?? `${plusButton}${projectChip}`}</div>
      <div class="flex min-w-0 items-center gap-4">${modelEl || modelControl}<span class="flex items-center gap-1.5">${end ?? (working ? stop : replyEnds)}</span></div>
    </div>
  </div>`;
};

/**
 * What fills a chat's side card: the head (chatHead, or `head`), the transcript (`body`)
 * in its 768px column with 24px between turns (`stick: "bottom"` sits a long one on the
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
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden ${stick === "bottom" ? "justify-end" : ""}"><div class="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 pb-8">${body}${working ? activityRow(working, { live: true, explanation: "" }) : ""}</div></div>
    <div class="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3">${foot}${replyEl || replyBox(reply)}</div>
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

/**
 * A new tab (new-chat-view.tsx): back, forward and reload at the top after the sidebar
 * toggle, + at the right, then the faint Instrument mark over "How can I help?" in the
 * serif, and the composer with the Project chip. With a project picked (`project` its
 * name), the project's mark and name stand in their place in its ink. `list` hangs
 * newTabList() under the box while `text` is typed.
 */
const newTabSide = ({ text = "", project = true, model = "Auto", modelEl = "", toggle = true, foot = "", list = "" } = {}) => {
  const p = typeof project === "string" ? projectByName(project) : null;
  const headMark = p
    ? `<span class="grid size-16 place-items-center rounded-2xl bg-background text-[32px] shadow-xs ring-1 ring-border/60">${p.emoji}</span>`
    : brand("instrumentglyph", "size-18 opacity-15 grayscale");
  return `
  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <div class="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-1.5">${toggle ? `<span class="pr-2">${sidebarToggle}</span>` : ""}${headGlyph("arrow-left", { dim: true })}${headGlyph("arrow-right", { dim: true })}${headGlyph("arrow-clockwise", { dim: true })}<span class="flex-1"></span>${headGlyph("plus")}</div>
    <div class="flex min-h-0 flex-1 flex-col items-center px-4 pt-[172px]" ${p ? `style="${projectTint(p.color)}"` : ""}>
      <span class="grid size-18 place-items-center">${headMark}</span>
      <h1 class="mt-5 font-serif text-3xl leading-none tracking-[-0.03em] ${p ? "text-(--project-tint-ink)" : ""}">${p ? p.name : "How can I help?"}</h1>
      <div class="relative mt-12 w-full max-w-[650px]">${foot}${replyBox({ text, project, model, modelEl, mark: "instrumentglyph" })}${list ? `<div class="absolute inset-x-3 top-full mt-2">${list}</div>` : ""}</div>
    </div>
  </div>`;
};
