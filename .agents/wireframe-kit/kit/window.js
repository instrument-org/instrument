// ---- the window -----------------------------------------------------------------
// The Studio window at 1280x800 in the light theme, measured off the snapshot library's
// tab-group states (tg-three-groups, tg-chat-alone-panel, tg-files-beside-chat;
// 2026-12-02). There is no bar and no rail: the sidebar (320) runs the window's height
// on the gray ground with the lights over its top, the tab group that is up fills one
// rounded card (or one card per side when the group is split), and the side panel
// (264) can stand at the right. Every card is inset 8px from the window's edges.

// The ground a step lighter than gray-200, and the card (`--pane`) a hair below the
// background, so a row in the card's own white stands out (globals.css).
const GROUND = "bg-[light-dark(#f2f1f0,#151312)]";
const PANE = "[--color-background:light-dark(#f7f7f6,#1b1917)]";
/** The window's lights as macOS draws them over the sidebar's top left. */
const trafficLights = `<div class="flex w-20 shrink-0 items-center gap-2 pl-3"><span class="size-3 rounded-full bg-[#ff5f57]"></span><span class="size-3 rounded-full bg-[#febc2e]"></span><span class="size-3 rounded-full bg-[#28c840]"></span></div>`;

/** A title fading out at its end rather than ending in an ellipsis (`title-fade`), the way a group row or a page tab cuts a long name. */
const fadeEnd = `[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent_calc(100%-0.75rem))]`;

/** A key in the app's soft-key look (⌘K, ⌘N). */
const softKey = (k) =>
  `<span class="inline-flex h-4.5 shrink-0 items-center rounded-[4px] bg-foreground/[0.04] px-1 font-sans text-[11px] font-medium text-muted-foreground ring-1 ring-foreground/[0.06]">${k}</span>`;

/** The signed-in person's mark: their initial on a tint, `size` a Tailwind size. */
const avatar = (name = "Sam", { size = "size-6", tint = "#5b8a72" } = {}) =>
  `<span class="grid ${size} shrink-0 place-items-center rounded-md text-[11px] font-semibold text-white" style="background:${tint}">${name[0]}</span>`;

/** A still of the shimmer on a lead chat's latest step. */
const groupWorkLine = (line) =>
  `<span class="bg-[linear-gradient(105deg,var(--muted-foreground)_20%,var(--foreground)_45%,var(--muted-foreground)_70%)] bg-clip-text text-transparent">${line || "Working"}</span>`;

const groupChatMark = (icon, { ask, unread, working }, { showWork, visible }) => {
  const mark = ask ? `<span class="relative grid size-3.5 shrink-0 place-items-center" data-chat-asks><i class="ph ph-chat-circle text-[14px]"></i><span class="absolute text-[8px] leading-none font-bold">?</span></span>` : icon;
  const dot = showWork && working && !ask ? "working" : unread && !visible ? "unread" : "";
  return dot
    ? `<span class="relative flex shrink-0"><span class="flex mask-[radial-gradient(circle_5.5px_at_100%_2px,transparent_5px,black)]">${mark}</span><span data-chat-mark="${dot}" class="absolute -top-0.5 -right-1 size-2 rounded-full bg-brand-500 ${dot === "working" ? "motion-safe:animate-pulse" : ""}"></span></span>`
    : mark;
};

/**
 * One tab group's row in the sidebar (tab-group-row): its first tab's mark and title on
 * the first line, the chat's latest line (or the page's host) on the second, and the
 * marks of the other tabs in it at the second line's end. The group up is a white card.
 * Under the pointer (`hover`) the row shows Pin and the × that closes the group at the
 * first line's end; a pinned row shows its pin there instead, at rest too, and no ×.
 * `g` is `{ title, line, name, tab, more, working, unread, ask, pinned }`: `tab` a tab object
 * for the mark (a chat when left out), `more` tab objects for the trailing marks.
 */
const groupRow = (g, { up = false, hover = false } = {}) => {
  const leadIcon = g.tab ? tabMark(g.tab, "size-4 text-[8px]") : `<i class="ph ph-chat-circle text-[15px]"></i>`;
  const leadChat = !g.tab || g.tab.chats;
  const named = g.name !== undefined;
  const mark = leadChat
    ? groupChatMark(leadIcon, g, { showWork: named, visible: up && (g.tab?.visible ?? true) })
    : leadIcon;
  const tail = (g.more ?? []).map((t) => {
    const icon = tabMark(t, "size-3.5 text-[7px]");
    return t.chats ? groupChatMark(icon, t, { showWork: true, visible: up && t.visible }) : icon;
  }).join("");
  const line = named
    ? `<span class="min-w-0 truncate rounded-[5px] bg-foreground/8 px-1.5 pb-px text-[11px] leading-3.75 font-semibold text-foreground/70">${g.name}</span>`
    : `<span class="min-w-0 flex-1 overflow-hidden whitespace-nowrap ${fadeEnd} ${g.ask ? "text-foreground" : "text-muted-foreground"}">${g.working && !g.ask ? groupWorkLine(g.line) : (g.line || (g.ask ? "Needs you" : ""))}</span>`;
  const action = (icon) => `<span class="-my-0.5 grid size-6 shrink-0 place-items-center text-foreground/45"><i class="ph ph-${icon} text-[15px]"></i></span>`;
  const actions = g.pinned ? action("push-pin") : hover ? action("push-pin") + action("x") : "";
  return `
  <div class="relative flex shrink-0 flex-col rounded-lg px-2.5 py-1.5 ${up ? "bg-[light-dark(var(--color-card),#282524)] shadow-xs ring-1 ring-black/[0.04]" : hover ? "bg-foreground/5" : ""}">
    <div class="flex h-5 min-w-0 items-center gap-2">
      <span class="grid w-4 shrink-0 place-items-center text-foreground/65">${mark}</span>
      <span class="min-w-0 flex-1 overflow-hidden text-[13px] leading-5 whitespace-nowrap ${fadeEnd} ${g.unread ? "font-semibold text-foreground" : "font-medium text-foreground/85"}">${g.title}</span>
      ${actions ? `<span class="flex shrink-0 items-center">${actions}</span>` : ""}
    </div>
    ${
      named || g.line || g.working || g.ask || tail
        ? `<div class="flex h-5 min-w-0 items-center gap-2 pl-6 text-[12px] leading-5">${line}${tail ? `<span class="ml-auto flex shrink-0 items-center gap-1">${tail}</span>` : ""}</div>`
        : ""
    }
  </div>`;
};

/** A project's row in the sidebar's Projects: its mark and name on its tint. */
const sidebarProject = (p) => {
  const t = typeof p === "string" ? projectByName(p) : p;
  return `<div class="flex h-9 items-center gap-1.5 rounded-lg pl-1.5 text-sm font-medium text-(--project-tint-ink) bg-[light-dark(color-mix(in_oklab,var(--project-tint-surface)_45%,transparent),color-mix(in_oklab,var(--project-tint-surface)_20%,transparent))]" style="${projectTint(t.color)}"><span class="grid size-6 shrink-0 place-items-center rounded-md bg-background text-[13px] shadow-xs">${t.emoji || t.name[0]}</span><span class="min-w-0 flex-1 truncate">${t.name}</span></div>`;
};

/**
 * The 320px sidebar (tab-groups nav): Search ⌘K, Projects, a line, New ⌘N, then the
 * window's tab groups, pinned ones above a second line; at its foot the person's name
 * (Settings with a gear when `user` is "", signed out), then History and Help, with
 * Help's dot when `help` is `{ dot }` (`"problem"` red for something to act on, else the
 * brand's for something new); the window's notices toast over Help. `groups` are
 * groupRow objects, `up` the index of the group up, `pinned` how many of `groups` lead
 * as pinned. `before` and `after` put a proposal's own rows around the groups; `foot`
 * replaces the foot's name. `head` stands
 * in place of Projects, as stepping into a project does (projectHead), and `tint` washes
 * the sidebar's top in a project's color.
 */
const sidebar = ({
  projects = PROJECTS,
  groups = GROUPS,
  up = 0,
  hover = -1,
  pinned = 0,
  open = true,
  before = "",
  after = "",
  head = "",
  tint = "",
  user = "Sam",
  help = {},
  foot = "",
} = {}) => {
  const rows = groups.map((g, i) => groupRow(i < pinned ? { ...g, pinned: true } : g, { up: i === up, hover: i === hover }));
  return `
  <nav class="relative flex h-full w-80 shrink-0 flex-col">
    ${tint ? `<div class="pointer-events-none absolute inset-x-0 top-0 h-40 bg-linear-to-b from-(--project-tint-surface) to-transparent" style="${projectTint(tint)}"></div>` : ""}
    <div class="h-12 shrink-0"></div>
    <div class="relative shrink-0 pr-1 pb-1.5 pl-2">
      <div class="flex h-9 items-center gap-2 rounded-lg bg-foreground/4 pr-2 pl-3 text-[13px] text-muted-foreground"><i class="ph ph-magnifying-glass text-[14px]"></i><span class="flex-1">Search</span>${softKey("⌘K")}</div>
    </div>
    <div class="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden pr-1 pb-2 pl-2">
      ${head}
      ${
        !head && projects.length
          ? `<div class="pb-1"><div class="flex h-8 items-center pl-2.5"><span class="flex items-center gap-1 text-xs font-medium text-muted-foreground">Projects<i class="ph ph-caret-down text-[11px] ${open ? "" : "-rotate-90"}"></i></span></div>${open ? `<div class="flex flex-col gap-1">${projects.map(sidebarProject).join("")}</div>` : ""}</div>
      <div class="mx-2.5 my-1.5 h-px bg-border"></div>`
          : ""
      }
      <div class="flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] font-medium text-foreground/70"><i class="ph ph-plus text-[16px]"></i><span class="flex-1">New</span>${softKey("⌘N")}</div>
      ${before}
      ${pinned ? rows.slice(0, pinned).join("") + `<div class="mx-2.5 my-1.5 h-px bg-border"></div>` : ""}
      ${rows.slice(pinned).join("")}
      ${after}
    </div>
    <div class="flex h-11 shrink-0 items-center gap-1 border-t border-border/60 pl-2">
      ${foot || `<span class="flex h-9 min-w-0 flex-1 items-center gap-1.5 px-1.5">${user ? avatar(user) : `<span class="grid size-6 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-gear-six text-[16px]"></i></span>`}<span class="truncate text-[13px] font-medium">${user || "Settings"}</span></span>`}
      <span class="grid size-7 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-clock-counter-clockwise text-[16px]"></i></span>
      <span class="relative grid size-7 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-question text-[16px]"></i>${help.dot ? `<span class="absolute top-1 right-1 size-2 rounded-full ring-2 ring-[light-dark(#f2f1f0,#151312)] ${help.dot === "problem" ? "bg-destructive" : "bg-brand-600"}"></span>` : ""}</span>
    </div>
  </nav>`;
};

/**
 * The head the sidebar showed in place of Projects when it stepped into one, which the
 * app no longer has: a project is a well in the sidebar (project-wells.tsx) and its page
 * a new tab (project-page.tsx). Kept for pages drawn before: Back, the start of its
 * instructions, then Edit and Show in Files. Pass it as sidebar's `head` with the
 * project's color as `tint`. `extra` goes over the buttons.
 */
const projectHead = (project, { extra = "", buttons = ["Edit", "Show in Files"], instructions = false } = {}) => {
  const t = typeof project === "string" ? projectByName(project) : project;
  return `<div class="flex h-9 items-center gap-2.5 px-2.5 text-[13px] font-medium text-foreground/80"><i class="ph ph-caret-left text-[15px]"></i>Back</div>
    <div class="flex flex-col items-start gap-3 px-3 pt-1 pb-5">${instructions && t.instructions ? `<p class="line-clamp-3 text-[13px] leading-5 text-foreground/65">${t.instructions}</p>` : ""}${extra}<div class="flex gap-1.5">${buttons.map((b) => `<span class="flex h-7 items-center rounded-md bg-foreground/6 px-2.5 text-[13px] text-foreground/80">${b}</span>`).join("")}</div></div>`;
};

/** A side's own card (`data-group-side`): rounded 10px (`--pane-radius`, nesting in the Mac window's corner), the pane's white, holding `inner`. `w` fixes its width; left out it grows. */
const sideCard = (inner, { w, ring = false } = {}) =>
  `<div class="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] bg-background shadow-xs ring-1 ${ring ? "ring-foreground/25" : "ring-black/[0.06]"} ${w ? "shrink-0" : "flex-1"}" ${w ? `style="width:${w}px"` : ""}>${inner}</div>`;

/** A side panel section's heading: its word and a caret that drills in. */
const panelHeading = (word) =>
  `<div class="mt-2 flex h-6 items-center px-2 text-xs font-medium text-muted-foreground first:mt-0">${word}<i class="ph ph-caret-right ml-0.5 text-[12px] opacity-60"></i></div>`;

/**
 * A side panel row that adds something (`AddAppRow`, and `EMPTY_SLOT` standing in for an
 * empty section): a plain 28px row in muted words with a plus, no outline or fill. The
 * panel's Apps draws "Add an app" this way with no apps, and at the end of its drill-in.
 */
const panelAddRow = (label, { icon = "plus" } = {}) =>
  `<div class="flex h-7 items-center gap-2 rounded-lg px-2 text-[13px] text-muted-foreground"><i class="ph ph-${icon} text-[16px]"></i>${label}</div>`;

/** A chat's row in the side panel: its mark, its title, its project folded to the project's mark (the panel is too narrow for the name), and its date. `r` is a ROWS row. */
const panelChatRow = (r) =>
  `<div class="flex h-7 items-center gap-2 rounded-lg px-2 text-[13px]"><span class="relative shrink-0 text-foreground/65"><i class="ph ph-chat-circle text-[14px]"></i>${r.unread ? `<span class="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand-600"></span>` : ""}</span><span class="min-w-0 flex-1 truncate ${r.unread ? "font-semibold" : "font-medium text-foreground/85"}">${r.title}</span>${r.project ? projectMark(r.project, "sm") : ""}<span class="shrink-0 text-[11px] text-muted-foreground tabular-nums">${r.day ?? "Nov 17"}</span></div>`;

/** A place in the side panel's Files or Bookmarks: a mark (HTML) and a name, `end` at the right. */
const panelPlaceRow = (mark, name, { on = false, end = "" } = {}) =>
  `<div class="flex h-7 items-center gap-2 rounded-lg px-2 text-[13px] text-foreground/85 ${on ? "bg-foreground/6" : ""}"><span class="flex size-4 shrink-0 items-center justify-center">${mark}</span><span class="min-w-0 flex-1 truncate">${name}</span>${end ? `<span class="text-[12px] text-muted-foreground">${end}</span>` : ""}</div>`;

/** The side panel's head: × at the right, or `back` with a section's name for a drill-in. */
const panelHead = (back = "") =>
  `<div class="flex h-10 shrink-0 items-center gap-0.5 pl-0.5">${back ? `<i class="ph ph-caret-left grid size-7 place-items-center text-[15px] text-foreground/60"></i><span class="flex-1 text-sm font-medium">${back}</span>` : `<span class="flex-1"></span>`}<span class="grid size-7 place-items-center rounded-lg text-foreground/60"><i class="ph ph-x text-[15px]"></i></span></div>`;

/**
 * The side panel (side-panel.tsx), 264px at the window's right: Apps, Chats, Files (its
 * first four places, then All files) and Bookmarks (left out with `bookmarks: false`,
 * as the app hides it with none), each heading drilling into the whole list. `body`
 * replaces the sections for a drill-in or a proposal's own; `back` names a drill-in in
 * the head.
 */
const sidePanel = ({ body, back = "", chats = ROWS.slice(0, 4), files = PANEL_FILES, bookmarks = true } = {}) =>
  `<aside class="flex h-full w-[264px] shrink-0 flex-col pr-2 pb-2 pl-1">
    ${panelHead(back)}
    <div class="flex min-h-0 flex-1 flex-col overflow-hidden pb-2">${
      body ??
      `${panelHeading("Apps")}${panelAddRow("Add an app")}
      ${panelHeading("Chats")}${chats.map(panelChatRow).join("")}
      ${panelHeading("Files")}${files.slice(0, 4).map(([mark, name]) => panelPlaceRow(mark, name)).join("")}<div class="flex h-7 items-center gap-2 rounded-lg px-2 text-[13px] text-muted-foreground"><span class="grid size-4 shrink-0 place-items-center"><i class="ph ph-arrow-right text-[14px]"></i></span>All files</div>
      ${bookmarks ? `${panelHeading("Bookmarks")}${panelPlaceRow(`<i class="ph ph-bookmarks-simple text-[15px] text-foreground/60"></i>`, "Bookmarks bar", { end: "3" })}` : ""}`
    }</div>
  </aside>`;

/** The side panel's Chats drill-in: Search chats, Drafts, Archived, the project selector, then every chat. */
const panelChats = ({ rows = ROWS, project = "All projects", search = "" } = {}) =>
  sidePanel({
    back: "Chats",
    body: `<div class="flex flex-col gap-2 px-0.5 pb-2"><div class="flex h-8 items-center gap-2 rounded-lg bg-foreground/4 px-2.5 text-[13px] ${search ? "text-foreground" : "text-muted-foreground"}"><i class="ph ph-magnifying-glass text-[14px]"></i>${search || "Search chats"}</div><div class="flex items-center gap-1 text-[13px]"><span class="rounded-md bg-foreground/5 px-2 py-1">Drafts</span><span class="rounded-md bg-foreground/5 px-2 py-1">Archived</span><span class="ml-auto flex items-center gap-1 rounded-md bg-foreground/5 px-2 py-1">${project}<i class="ph ph-caret-down text-[11px]"></i></span></div></div>${rows.map(panelChatRow).join("")}`,
  });

/**
 * The whole window. `sidebar` (sidebar(), or false for the sidebar hidden), `body`
 * (what fills the group's card: one side, or `sides` for a split group), `sides` (an
 * array of side HTML, each drawn in its own card, `[html, { w }]` to fix a width),
 * `panel` (sidePanel(), or "" for none), `over` (a layer over everything: menus,
 * popovers, dialogs, Settings, ⌘K), `dark`.
 */
const appWindow = ({ sidebar: side = sidebar(), body = chatSide(), sides, panel = "", over = "", dark = false } = {}) => {
  const cards = sides
    ? sides.map((s) => (Array.isArray(s) ? sideCard(s[0], s[1]) : sideCard(s))).join("")
    : sideCard(body);
  return `
  <div class="relative flex h-full overflow-hidden ${GROUND} text-foreground ${dark ? "[color-scheme:dark]" : "[color-scheme:light]"}">
    ${side || ""}
    <div class="${PANE} flex min-w-0 flex-1 gap-2 py-2 pl-2 ${panel ? "" : "pr-2"}">${cards}</div>
    ${panel}
    <div class="pointer-events-none absolute top-0 left-0 flex h-10 items-center">${side ? trafficLights : ""}</div>
    ${over}
  </div>`;
};

/** A tooltip (ui/tooltip.tsx), or a hover card with `detail` under its title, placed in the window's pixels. */
const tooltip = (title, { left, top, detail = "", w } = {}) =>
  `<div class="absolute z-50 rounded-md bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-lg ring-1 ring-black/5" style="left:${left}px;top:${top}px;${w ? `width:${w}px` : ""}">${detail ? `<div class="font-medium">${title}</div><div class="mt-0.5 text-muted-foreground">${detail}</div>` : title}</div>`;
