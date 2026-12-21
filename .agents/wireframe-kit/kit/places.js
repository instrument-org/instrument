// ---- Apps, Help, What's new, Extensions, the command menu's rows ---------------------
// Pages a tab can stand on besides a chat, a web page and Files, each a page `body` for
// pageSide under a toolbar whose field shows the page's chip, opened as a tab of the
// group: Apps (apps-home.tsx, apps-rows.tsx, app-icon.tsx), Help (help-page.tsx), What's
// new inside Help (whats-new.tsx) and Extensions (extensions-page.tsx,
// ad-blocking-extension-row.tsx). Apps and Help measured 2026-12-17 off the apps and help
// snapshots; What's new and Extensions checked against their components the same day,
// with no snapshot of either. The command menu's rows (command-menu.tsx, row-text.tsx,
// switch-to-tab.tsx, chat-message-count.tsx) measured 2026-12-20 with overlays.js.

/**
 * A row in the command menu's list (overlays.js; command-menu.tsx ResultRows): 36px, a
 * 16px icon at 60%, 13px medium words in 85% ink, a muted 12px `where` after them (a
 * chat's project or group, a page's site, a file's folder), then what the row ends with:
 * `end` as HTML (`switchToTab()` for a page or file open in another tab), else `keys`,
 * a shortcut in 12px gray or, with `time`, a chat's or page's time in 11px, a chat's
 * message `count` before it. `on` is the row picked, on a faint gray; `unread` puts the
 * green dot on the icon. `icon` is HTML or a Phosphor name, `label` may be HTML
 * (`cmdMatch` for the words a search found).
 */
const cmdRow = (icon, label, keys = "", { on = false, where = "", time = false, count = 0, unread = false, end = "" } = {}) => {
  const glyph = icon.startsWith("<") ? icon : `<i class="ph ph-${icon} text-[16px]"></i>`;
  const mark = `<span class="flex size-4 shrink-0 items-center justify-center opacity-60">${glyph}</span>`;
  const lead = unread
    ? `<span class="relative flex shrink-0"><span class="flex mask-[radial-gradient(circle_5.5px_at_100%_2px,transparent_5px,black)]">${mark}</span><span class="absolute -top-0.5 -right-1 size-2 rounded-full bg-brand-500"></span></span>`
    : mark;
  const messages = count ? `<span class="ml-auto flex shrink-0 items-center gap-0.5 text-[11px] font-normal text-muted-foreground tabular-nums"><i class="ph ph-chats text-[13px]"></i>${count}</span>` : "";
  const tail = end
    ? end
    : keys
      ? time
        ? `${messages}<span class="${messages ? "" : "ml-auto"} min-w-10 shrink-0 text-right text-[11px] font-normal text-muted-foreground tabular-nums">${keys}</span>`
        : `<span class="ml-auto shrink-0 pl-2 text-xs font-normal text-muted-foreground/80">${keys}</span>`
      : "";
  return `<div class="flex h-9 items-center gap-2 rounded-lg px-2.5 text-[13px] leading-5 font-medium ${on ? "bg-foreground/6 text-accent-foreground" : "text-foreground/85"}">${lead}<span class="flex min-w-0 flex-1 items-center gap-2"><span class="min-w-0 truncate">${label}</span>${where ? `<span class="max-w-[40%] shrink-0 truncate text-xs font-normal text-muted-foreground">${where}</span>` : ""}</span>${tail}</div>`;
};

/** `text` with the first run of `word` a search found in it set in semibold, as the command menu's rows show a match (fuzzy-highlight.tsx). */
const cmdMatch = (text, word) => {
  const at = text.toLowerCase().indexOf(word.toLowerCase());
  return at < 0 ? text : `${text.slice(0, at)}<b class="font-semibold text-foreground">${text.slice(at, at + word.length)}</b>${text.slice(at + word.length)}`;
};

/** A command row's Switch to tab button (switch-to-tab.tsx), for `cmdRow`'s `end`: a window with its tab filled, on a gray pill. */
const switchToTab = () =>
  `<span class="flex shrink-0 items-center gap-1 rounded-md bg-foreground/6 px-2 py-0.5 text-xs font-normal text-foreground/80"><svg class="size-3" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"><rect height="160" rx="16" width="192" x="32" y="48"/><path d="M128 48h80a16 16 0 0 1 16 16v40h-96z" fill="currentColor" stroke="none"/></svg>Switch to tab</span>`;

/** The tab group mark (tab-group-icon.tsx) New Tab Group wears: a window whose top is a strip of three tabs. */
const TAB_GROUP_ICON = `<svg class="size-4" viewBox="0 0 256 256" fill="none" stroke="currentColor" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"><rect height="160" rx="16" width="192" x="32" y="48"/><path d="M96 48v48M160 48v48M96 96h128"/></svg>`;

/** An app's icon on its 40px plate (app-icon.tsx with `plate`): `mark` is HTML, a brand at size-6 or a letterMark. */
const appPlate = (mark) =>
  `<span class="grid size-10 shrink-0 place-items-center overflow-hidden rounded-[28%] bg-card shadow-[inset_0_0_0_0.5px_rgb(0_0_0/0.14)]">${mark}</span>`;

/** A row's pill at its end (RowPill): Open for an app the person has, Set up for one ready to be. */
const rowPill = (label) =>
  `<span class="inline-flex h-7 shrink-0 items-center rounded-full bg-card px-3 text-[13px] font-medium text-card-foreground shadow-sm">${label}</span>`;

/**
 * One app as a row (AppRow): its plate, its name over a quiet 12.5px line, `end` at the
 * right, a hairline under the words but for the last of its column (`last`). 60px tall.
 */
const appRow = (mark, name, line, { end = "", last = false } = {}) => {
  const edge = `h-full border-b ${last ? "border-transparent" : "border-border"}`;
  return `<div class="-mx-2 flex h-15 items-center px-2"><span class="flex h-full min-w-0 flex-1 items-center gap-3"><span class="shrink-0">${mark}</span><span class="flex min-w-0 flex-1 flex-col justify-center ${edge}"><span class="truncate text-sm leading-5 font-medium">${name}</span><span class="truncate text-[12.5px] leading-4.5 text-muted-foreground">${line}</span></span></span>${end ? `<span class="flex shrink-0 items-center gap-1 pl-3 ${edge}">${end}</span>` : ""}</div>`;
};

/**
 * Rows filled down each of `columns` columns in turn (RowColumns), 32px between columns;
 * `across` lays them a line at a time instead, as Ready to set up does, the last line's
 * rows taking no hairline.
 */
const appColumns = (rows, columns = 2, { across = false } = {}) => {
  if (across) {
    const lastLine = Math.floor((rows.length - 1) / columns);
    return `<div class="grid gap-x-8 ${columns === 3 ? "grid-cols-3" : columns === 2 ? "grid-cols-2" : ""}">${rows.map((r, i) => `<div class="min-w-0">${r(Math.floor(i / columns) === lastLine)}</div>`).join("")}</div>`;
  }
  const per = Math.ceil(rows.length / columns);
  const cols = Array.from({ length: columns }, (_, c) => rows.slice(c * per, (c + 1) * per));
  return `<div class="grid gap-x-8 ${columns === 3 ? "grid-cols-3" : columns === 2 ? "grid-cols-2" : ""}">${cols.map((col) => `<div class="min-w-0">${col.map((r) => r(col.indexOf(r) === col.length - 1)).join("")}</div>`).join("")}</div>`;
};

/** A list's heading on the Apps page (ShelfHead), with "All n ›" at its end when `all` is a count. */
const shelfHead = (label, all = 0) =>
  `<div class="flex items-baseline justify-between gap-3"><h2 class="text-[15px] leading-6 font-medium text-foreground/75">${label}</h2>${all ? `<span class="inline-flex shrink-0 items-center gap-0.5 text-[13px] text-muted-foreground">All ${all}<i class="ph ph-caret-right text-[12px] opacity-60"></i></span>` : ""}</div>`;

/** Four icons in a 2×2 pile on one plate (IconPile), standing for the rest of a list. */
const iconPile = (marks) =>
  `<span class="grid size-10 grid-cols-2 gap-0.75 rounded-[28%] bg-foreground/7 p-1.5">${marks.map((m) => `<span class="grid size-full place-items-center overflow-hidden rounded-[23%]">${m}</span>`).join("")}</span>`;

/** The Ready to set up card's ground (READY_CARD_GROUND): a faint blue and green wash from its top left, the same colors on its edge there. */
const READY_GROUND =
  "background:radial-gradient(58% 120% at 0% 0%, light-dark(color-mix(in srgb, #C5D8E8 22%, transparent), color-mix(in srgb, #173963 20%, transparent)) 0%, transparent 72%) padding-box, radial-gradient(76% 158% at 38% -35%, light-dark(color-mix(in srgb, #C8FAE5 17%, transparent), color-mix(in srgb, #117859 13%, transparent)) 0%, transparent 72%) padding-box, linear-gradient(var(--color-background), var(--color-background)) padding-box, linear-gradient(170deg, light-dark(color-mix(in srgb, #6F9AC0 26%, var(--color-border)), color-mix(in srgb, #1FC58E 34%, var(--color-border))) 0%, light-dark(color-mix(in srgb, #5EE3B5 26%, var(--color-border)), color-mix(in srgb, #3D74AE 55%, var(--color-border))) 14%, var(--color-border) 38%) border-box;box-shadow:0 1px 2px rgb(0 0 0 / 0.03), 0 3px 10px -6px rgb(0 0 0 / 0.06)";

/** What the Apps page lists as found on this Mac and not set up: [mark, name]. */
const APPS_READY = [
  [brand("slack", "size-6"), "Slack"],
  [brand("openai", "size-6"), "ChatGPT"],
  [brand("claude", "size-6"), "Claude"],
];

/** The Apps page's first group of shelves, as the directory has it: [group, [[shelf, count, [[mark, name, tagline]]]]]. */
const APPS_SHELVES = [
  "Work & productivity",
  [
    [
      "Mail & messages",
      25,
      [
        [brand("gmail", "size-6"), "Gmail", "Mail, threads, labels, and drafts."],
        [brand("slack", "size-6"), "Slack", "Read, search, and send messages where your team already works."],
        [letterMark("O", "bg-[#0a64c8]", "size-6 text-[11px]"), "Outlook", "Mail and calendar on Microsoft 365."],
        [letterMark("W", "bg-[#25d366]", "size-6 text-[11px]"), "WhatsApp", "Chats, groups, and calls."],
        [letterMark("Y", "bg-[#6001d2]", "size-6 text-[11px]"), "Yahoo", "Mail, finance, and fantasy sports."],
        [letterMark("M", "bg-[#0a7cff]", "size-6 text-[11px]"), "Messenger", "Facebook chats and group conversations."],
      ],
    ],
    [
      "Calendar & meetings",
      18,
      [
        [brand("googlecalendar", "size-6"), "Google Calendar", "Events, invites, and availability."],
        [letterMark("C", "bg-[#006bff]", "size-6 text-[11px]"), "Calendly", "Event types, scheduled events, and availability."],
        [letterMark("Z", "bg-[#0b5cff]", "size-6 text-[11px]"), "Zoom", "Meetings, recordings, and summaries."],
        [letterMark("M", "bg-[#00897b]", "size-6 text-[11px]"), "Google Meet", "Video meetings and meeting links."],
        [letterMark("G", "bg-[#2b2b2b]", "size-6 text-[11px]"), "Granola", "Meeting notes, searchable."],
        [letterMark("W", "bg-[#07c160]", "size-6 text-[11px]"), "Webex", "Meetings, recordings, and messages."],
      ],
    ],
  ],
];

/**
 * Apps as a page in a tab (apps-home.tsx): the serif title and its line (left out once
 * the person has apps), the 44px search (`focus` as it opens, ringed in the brand's
 * green), then, 32px apart: the AI band while no AI plan is connected (`ai`), Your apps as
 * icons over names (`yours`: [mark, name]), the Ready to set up card on its washed ground
 * (`ready`: [mark, name], the first `columns * 2 - 1` shown a line at a time and the rest
 * as one "n more" pile, `more` how many that is), then each group of shelves under its
 * serif name, each shelf's first `columns * 3` rows down `columns` columns. `columns` is
 * 3 only at the column's full 1024px, 2 from 600 (a tab beside the side panel), 1 beside
 * a chat. The search counts the directory with its digits grouped. `connected`
 * names rows that end in Open. A mark is HTML: `brand(key, "size-6")` or a letterMark.
 */
const appsPlace = ({ columns = 2, ai = true, yours = [], ready = APPS_READY, more = 20, shelves = APPS_SHELVES, connected = [], focus = true } = {}) => {
  const n = columns === 1 ? 3 : columns * 2;
  const shown = ready.length + (more ? 1 : 0) > n ? ready.slice(0, n - 1) : ready;
  const readyRows = [
    ...shown.map(([m, name]) => (last) => appRow(appPlate(m), name, "On this Mac", { end: rowPill("Set up"), last })),
    ...(more ? [(last) => appRow(iconPile([brand("figma", "size-full"), brand("apple", "size-full"), letterMark("R", "bg-[#f5a623]", "size-full text-[6px]"), letterMark("C", "bg-[#ff3b30]", "size-full text-[6px]")]), `${more} more`, "Figma, Apple Notes and more", { end: `<i class="ph ph-caret-right text-[14px] text-muted-foreground"></i>`, last })] : []),
  ];
  const [group, list] = shelves;
  return `
  <div class="min-w-0 flex-1 overflow-hidden">
    <div class="mx-auto w-full max-w-5xl px-10 pt-12 pb-20">
      <header class="max-w-xl"><h1 class="font-serif text-3xl leading-tight font-normal tracking-tight">Apps</h1>${yours.length ? "" : `<p class="mt-3 text-[15px] leading-relaxed text-muted-foreground">Connect the apps you use, and Instrument can work in them for you.</p>`}</header>
      <div class="-mx-3 mt-3 px-3 pt-4 pb-3"><div class="relative flex h-11 items-center rounded-xl bg-card pl-11 text-[15px] text-muted-foreground shadow-xs ${focus ? "ring-2 ring-brand-500/30" : ""}"><i class="ph ph-magnifying-glass absolute left-4 text-[16px] ${focus ? "text-foreground" : ""}"></i>Search 1,084 apps</div></div>
      <div class="mt-4 space-y-8">
        ${ai ? `<section class="flex items-center gap-3.5 rounded-2xl bg-card px-4 py-3.5 shadow-xs"><span class="flex shrink-0 -space-x-2.5">${["openai", "claude", "grok"].map((k) => `<span class="flex size-10 items-center justify-center rounded-xl border border-border bg-card shadow-xs ring-2 ring-card">${brand(k, "size-6")}</span>`).join("")}</span><span class="min-w-0 flex-1"><span class="block text-sm leading-snug font-medium">Use ChatGPT, Claude or Grok in Instrument</span><span class="block text-xs leading-snug text-muted-foreground">Access all your chats and use your own paid AI subscription to power Instrument.</span></span>${button(`Set up<i class="ph ph-caret-down text-[14px]"></i>`, { tone: "secondary", size: "sm" })}</section>` : ""}
        ${yours.length ? `<section>${shelfHead("Your apps")}<div class="mt-3 -ml-3 flex flex-wrap gap-1">${yours.map(([m, name]) => `<div class="flex w-16.5 shrink-0 flex-col items-center gap-1.5 py-1.5">${appPlate(m)}<span class="block max-w-full truncate px-0.5 text-[11px] leading-tight text-muted-foreground">${name}</span></div>`).join("")}</div></section>` : ""}
        ${ready.length ? `<section class="-mx-5 rounded-2xl border border-transparent px-5 pt-4.5 pb-1.5" style="${READY_GROUND}"><div class="flex items-center justify-between gap-3"><h2 class="inline-flex items-center gap-1.5 text-[15px] leading-5 font-medium text-foreground/75">Ready to set up<i class="ph ph-caret-down text-[12px] text-muted-foreground"></i></h2>${more ? `<span class="inline-flex items-center gap-0.5 text-[13px] text-muted-foreground">All ${ready.length + more}<i class="ph ph-caret-right text-[12px] opacity-60"></i></span>` : ""}</div><p class="mt-0.5 text-[13px] leading-5 text-muted-foreground">Apps on your Mac. Set them up to use them in your chats.</p><div class="mt-2">${appColumns(readyRows, columns, { across: true })}</div></section>` : ""}
        <section class="pt-2"><h2 class="font-serif text-2xl leading-tight font-normal tracking-tight">${group}</h2><div class="mt-5 space-y-8">${list
          .map(
            ([shelf, count, rows], i) =>
              `<section class="${i ? "border-t border-border pt-7" : ""}">${shelfHead(shelf, count > columns * 3 ? count : 0)}<div class="mt-2.5">${appColumns(
                rows.slice(0, columns * 3).map(([m, name, line]) => (last) => appRow(appPlate(m), name, line, { end: connected.includes(name) ? rowPill("Open") : "", last })),
                columns,
              )}</div></section>`,
          )
          .join("")}</div></section>
      </div>
    </div>
  </div>`;
};

/**
 * Help as a page in a tab (help-page.tsx), 768px wide: the serif title with the version
 * line at its right ("Instrument 3.1.4", then ` · ${status}` when `status` says Up to
 * date, Update ready or Downloading update), the ask box (`ask`, focused, no +), the
 * starter questions under it (`questions`, STARTER_QUESTIONS; [] for none), the round links (Send feedback, Support, Keyboard shortcuts with its keys), `cards` (a
 * proposal's own HTML for what needs the person), then What's new: a rule with See all ›
 * at its end over three release cards (`versions`: [label, date, summary, mark], `mark`
 * "This version" or "Update ready"; the newest three of RELEASES by default).
 */
const helpPlace = ({
  version = "3.1.4",
  status = "",
  ask = "",
  questions = ["What can Instrument do for me?", "How do I connect my apps?", "How do I bring in what another AI knows about me?"],
  cards = "",
  versions = RELEASES.slice(0, 3).map((r, i) => [r.version.replace(/^Version /, "version "), r.date, r.summary, i === 0 ? "This version" : ""]),
} = {}) => {
  const link = (inner) => `<span class="inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[13px] text-foreground/80 ring-1 ring-foreground/10 ring-inset">${inner}</span>`;
  const glyph = (name) => `<i class="ph ph-${name} text-[14px] text-muted-foreground"></i>`;
  return `
  <div class="min-w-0 flex-1 overflow-hidden">
    <div class="mx-auto w-full max-w-3xl px-6 pt-10 pb-12">
      <div class="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 pb-5"><h1 class="font-serif text-3xl leading-10 font-normal">Help</h1><span class="text-xs text-muted-foreground">Instrument ${version}${status ? ` · ${status}` : ""}</span></div>
      ${replyBox({ ph: "Ask about Instrument", text: ask, start: "", model: "Auto", mark: "", focus: true })}
      ${questions.length ? `<div class="flex flex-col items-start pt-2">${questions.map((q) => `<span class="-mx-1 flex h-7 max-w-full items-center gap-1 text-[13px] text-muted-foreground"><span class="shrink-0 p-1 text-muted-foreground/60"><i class="ph ph-arrow-bend-down-right text-[14px]"></i></span><span class="min-w-0 truncate px-1.5 py-0.5">${q}</span></span>`).join("")}</div>` : ""}
      <div class="flex flex-wrap gap-2 pt-3">${link(`${glyph("chat-teardrop-text")}Send feedback`)}${link(`${glyph("lifebuoy")}Support${glyph("arrow-square-out")}`)}${link(`${glyph("keyboard")}Keyboard shortcuts<span class="text-xs text-muted-foreground">⌘/</span>`)}</div>
      ${cards ? `<div class="flex flex-col gap-2.5 pt-7">${cards}</div>` : ""}
      <div class="flex items-center gap-3 pt-9 pb-3.5 text-xs text-muted-foreground"><h2>What’s new</h2><span class="h-px flex-1 bg-border"></span>See all ›</div>
      <div class="grid grid-cols-3 gap-2.5">${versions
        .map(
          ([label, date, summary, mark]) =>
            `<div class="flex min-w-0 flex-col items-start gap-1 rounded-xl bg-foreground/4 px-4 py-3.5"><span class="flex w-full items-baseline gap-2"><span class="min-w-0 truncate text-sm leading-5 font-semibold">${label}</span><span class="ml-auto shrink-0 text-xs text-muted-foreground">${date}</span></span>${mark ? `<span class="rounded-full px-2 py-px text-[11px] font-medium ${mark === "Update ready" ? "bg-brand-500/15 text-brand-700" : "bg-foreground/8 text-foreground/70"}">${mark}</span>` : ""}<span class="line-clamp-3 text-[13px] leading-5 text-foreground/80">${summary}</span></div>`,
        )
        .join("")}</div>
    </div>
  </div>`;
};

/**
 * What's new, a page inside Help's tab (whats-new.tsx), 768px wide: the serif title with
 * Check for updates at its right; a downloaded update's card first (`ready`: the version,
 * its summary under it, Restart to update) in place of Check for updates; each version in
 * full on a 152px column of its name and date (the running one, `yours`, says "Your
 * version"), a rule saying "Before this update" when the app just updated (`fresh`),
 * older versions folded to their first line, and All release notes at the foot. `versions`
 * are { version, date, summary, points: [...], folded } (RELEASES, in scenario.js).
 */
const releaseNotes = ({ versions = RELEASES, yours = 0, ready = "", fresh = false } = {}) => `
  <div class="min-w-0 flex-1 overflow-hidden">
    <div class="mx-auto w-full max-w-3xl px-6 pt-10">
      <div class="flex items-center justify-between gap-6 pb-10"><h1 class="font-serif text-3xl leading-10 font-normal">What’s new</h1>${ready ? "" : button("Check for updates", { tone: "ghost", size: "sm", cls: "text-muted-foreground" })}</div>
      ${ready ? `<div class="mb-10 flex items-start gap-3 rounded-xl bg-brand-500/7 p-5"><span class="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-500/15 text-brand-700"><i class="ph ph-arrows-clockwise text-[18px]"></i></span><div class="min-w-0 flex-1"><div class="text-sm font-semibold">${ready} is ready to install</div><div class="mt-1 text-[13px] leading-5 text-foreground/80">${versions[0]?.summary ?? ""}</div></div>${button("Restart to update", { tone: "brand", size: "sm" })}</div>` : ""}
      ${versions
        .map((v, i) =>
          v.folded
            ? `${fresh && !versions[i - 1]?.folded ? `<div class="flex items-center gap-3 pb-4 text-xs text-muted-foreground">Before this update<span class="h-px flex-1 bg-border"></span></div>` : ""}<div class="-mx-3 grid grid-cols-[9.5rem_1fr_auto] items-baseline gap-6 rounded-lg px-3 py-2.5"><span class="flex items-baseline gap-2"><span class="text-sm font-medium whitespace-nowrap">${v.version}</span><span class="text-[13px] whitespace-nowrap text-muted-foreground">${v.date}</span></span><span class="truncate text-[13px] text-foreground/75">${v.summary}</span><i class="ph ph-caret-down text-[13px] text-muted-foreground"></i></div>`
            : `<section class="grid grid-cols-[9.5rem_1fr] gap-x-6 gap-y-2 ${i ? "border-t border-border/60 pt-6" : ""} pb-10"><div><h2 class="text-base font-semibold">${v.version}</h2><div class="text-[13px] text-muted-foreground">${v.date}${i === yours ? " · Your version" : ""}</div></div><div class="min-w-0"><p class="text-[15px] leading-6">${v.summary}</p>${v.points ? `<ul class="mt-2 list-disc space-y-1 pl-5 text-sm leading-6 text-foreground/85">${v.points.map((p) => `<li>${p}</li>`).join("")}</ul>` : ""}</div></section>`,
        )
        .join("")}
      <div class="flex justify-center pt-8">${button(`All release notes<i class="ph ph-arrow-square-out text-[14px]"></i>`, { tone: "ghost", size: "sm" })}</div>
    </div>
  </div>`;

/**
 * Extensions as a page in a tab (extensions-page.tsx), 768px wide: the 22px title over
 * its line, Chrome Web Store at the right, then one white card of rows, Ad blocking
 * ("Built in") first. Each row is its 40px icon, name and version, its line, Details and
 * Remove, and at its right the pin (only while it is on; filled while its button is in
 * the bar) and its switch. `rows` are { mark, name, version, line, on, pinned }; with
 * none the card says nothing is installed.
 */
const extensionsPlace = ({
  rows = [
    { mark: letterMark("1", "bg-[#0572ec]", "size-10 rounded-[22%] text-[16px]"), name: "1Password", version: "8.11.4", line: "The best way to experience 1Password in your browser.", on: true, pinned: true },
    { mark: letterMark("G", "bg-[#15c39a]", "size-10 rounded-[22%] text-[16px]"), name: "Grammarly", version: "14.1210.0", line: "Write your best with Grammarly.", on: false },
  ],
  blocking = true,
} = {}) => {
  const pin = (pinned) => `<span class="grid size-7 place-items-center rounded-md ${pinned ? "text-foreground" : "text-muted-foreground"}"><i class="ph ph-push-pin text-[14px]"></i></span>`;
  const ends = (on, pinned) => `<div class="flex shrink-0 items-center gap-2">${on ? pin(pinned) : ""}${toggle(on)}</div>`;
  const row = (mark, head, line, foot, end) => `<div class="flex items-start gap-4 px-5 py-4">${mark}<div class="min-w-0 flex-1"><div class="flex items-center gap-2">${head}</div><p class="mt-0.5 text-[13px] text-muted-foreground">${line}</p>${foot}</div>${end}</div>`;
  const actions = (words) => `<div class="mt-3 flex flex-wrap items-center gap-2">${words.map((w) => button(w, { tone: "ghost", size: "xs" })).join("")}</div>`;
  return `
  <div class="min-w-0 flex-1 overflow-hidden">
    <div class="mx-auto w-full max-w-3xl px-6 pt-10 pb-8">
      <div class="flex flex-wrap items-end justify-between gap-3"><div><h1 class="text-[22px] font-semibold">Extensions</h1><p class="mt-1 text-[13px] text-muted-foreground">They run in the in-app browser, the way they do in Chrome.</p></div>${button("Chrome Web Store", { icon: "storefront" })}</div>
      <div class="mt-6 divide-y divide-border rounded-xl bg-card shadow-sm ring-1 ring-black/5">
        ${row(`<span class="grid size-10 shrink-0 place-items-center rounded-[22%] ${blocking ? "bg-brand-500/15 text-brand-700" : "bg-foreground/7 text-muted-foreground"}"><i class="ph ph-shield-check text-[20px]"></i></span>`, `<span class="truncate text-[15px] font-medium">Ad blocking</span><span class="shrink-0 rounded-md bg-foreground/6 px-1.5 py-0.5 text-[11px] text-muted-foreground">Built in</span>`, "Blocks ads and trackers with EasyList, EasyPrivacy and uBlock Origin’s lists.", "", ends(blocking, true))}
        ${
          rows.length
            ? rows.map((r) => row(r.mark, `<span class="truncate text-[15px] font-medium">${r.name}</span><span class="shrink-0 text-xs text-muted-foreground">${r.version}</span>`, r.line, actions(["Details", "Remove"]), ends(r.on, r.pinned))).join("")
            : `<p class="px-5 py-12 text-center text-[13px] text-muted-foreground">Nothing is installed yet. Anything you add from the Chrome Web Store shows up here.</p>`
        }
      </div>
    </div>
  </div>`;
};
