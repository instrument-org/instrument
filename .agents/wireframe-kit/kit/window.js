// ---- the window -----------------------------------------------------------------
// The Studio window at 1280x800 in the light theme, measured 2026-12-24 off the snapshot
// library's tab-group states (tg-three-groups, tg-project-sidebar, tg-pinned-group,
// tg-chat-alone-panel, tg-page-alone-panel, tg-new-tab, tg-panel-all-bookmarks). There is
// no bar and no rail: the sidebar (320) runs the window's height on the gray ground with
// the lights and Search in its top band, the tab group that is up fills one rounded card
// (or one card per side when the group is split), and the side panel (264) can stand at
// the right, or float over the card where it has no room. Every card is inset 8px from
// the window's edges and from the side panel. Drawn after app-window.tsx,
// window-shell.tsx, window-frame.tsx, group-sidebar.tsx, sidebar-search.tsx,
// group-row-lines.tsx, project-well-head.tsx, project-wells.tsx, side-panel.tsx,
// side-panel-fit.ts, chats-mark.tsx, inbox-toggle.tsx and studio-sidebar-rail.tsx.
//
// Off the Mac (`pc`, for Windows and Linux alike) the window keeps a 32px band of ground
// over its card, with the app's menu bar at its left and the system's minimize, maximize
// and close at its right, and Search is the sidebar's first row under that band. Read off
// the code 2026-12-17 (window-frame.tsx, inbox-toggle.tsx, app-menu-bar.tsx, menubar.tsx,
// group-sidebar.tsx, caption-buttons.ts), not measured against a running app.

// The ground a step lighter than gray-200, and the card (`--pane`) a hair below the
// background, so a row in the card's own white stands out (globals.css).
const GROUND = "bg-[light-dark(#f2f1f0,#151312)]";
const PANE = "[--color-background:light-dark(#f7f7f6,#1b1917)]";
/** The window's lights as macOS draws them over the sidebar's top left. */
const trafficLights = `<div class="flex w-20 shrink-0 items-center gap-2 pl-3"><span class="size-3 rounded-full bg-[#ff5f57]"></span><span class="size-3 rounded-full bg-[#febc2e]"></span><span class="size-3 rounded-full bg-[#28c840]"></span></div>`;

/** The app's menus in the order its window menu lists them (menus/app-window.ts). */
const APP_MENUS = ["File", "Edit", "View", "Chat", "History", "Bookmarks", "Tab", "Window", "Help"];
/** The app's menu bar off the Mac (AppMenuBar, ui/menubar.tsx), closed: each menu's name on a 24px label, 2px apart, 4px down and 6px in from the window's top left. */
const appMenuBar = () =>
  `<div class="absolute top-1 left-[6px] z-30 flex items-center gap-0.5">${APP_MENUS.map((m) => `<span class="flex h-6 items-center rounded-md px-2.5 text-[13px] text-foreground/80">${m}</span>`).join("")}</div>`;
/** The system's minimize, maximize and close at the window's top right off the Mac: 46px each, the 32px band's height, in the stone the app asks for (caption-buttons.ts). */
const captionButtons = ({ dark = false } = {}) =>
  `<div class="absolute top-0 right-0 z-30 flex h-8" style="color:${dark ? "#d6d3d1" : "#44403c"}">${["minus", "square", "x"].map((i) => `<span class="grid w-[46px] place-items-center"><i class="ph ph-${i} text-[13px]"></i></span>`).join("")}</div>`;

/** A title fading out at its end rather than ending in an ellipsis (`title-fade`), the way a group row or a page tab cuts a long name. */
const fadeEnd = `[mask-image:linear-gradient(to_right,#000_calc(100%-1.5rem),transparent_calc(100%-0.75rem))]`;

/** The filled push pin a pinned row and a pinned well wear; `cls` sizes it. */
const filledPin = (cls = "size-3.75") =>
  `<svg viewBox="0 0 256 256" class="${cls} shrink-0" fill="currentColor"><path d="M235.33,104l-53.47,53.65c4.56,12.67,6.45,33.89-13.19,60A15.93,15.93,0,0,1,157,224c-.38,0-.75,0-1.13,0a16,16,0,0,1-11.32-4.69L96.29,171,53.66,213.66a8,8,0,0,1-11.32-11.32L85,159.71l-48.3-48.3A16,16,0,0,1,38,87.63c25.42-20.51,49.75-16.48,60.4-13.14L152,20.7a16,16,0,0,1,22.63,0l60.69,60.68A16,16,0,0,1,235.33,104Z"/></svg>`;

/** A key in the app's soft-key look (⌘K, ⌘N). */
const softKey = (k) =>
  `<span class="inline-flex h-4.5 shrink-0 items-center rounded-[4px] bg-foreground/[0.04] px-1 font-sans text-[11px] font-medium text-muted-foreground ring-1 ring-foreground/[0.06]">${k}</span>`;

/** The signed-in person's mark: their initials on a tint, `size` a Tailwind size. */
const avatar = (name = "Sam Rivera", { size = "size-6", tint = "#5b8a72" } = {}) =>
  `<span class="grid ${size} shrink-0 place-items-center rounded-md text-[10px] font-semibold text-white" style="background:${tint}">${name.split(" ").map((w) => w[0]).join("").slice(0, 2)}</span>`;

/** A still of the shimmer on a lead chat's latest step. */
const groupWorkLine = (line) =>
  `<span class="bg-[linear-gradient(105deg,var(--color-muted-foreground)_20%,var(--color-foreground)_45%,var(--color-muted-foreground)_70%)] bg-clip-text text-transparent">${line || "Working"}</span>`;

/** The app's spinner (ui/spinner.tsx) as a working group's lead mark draws it: thin, at the bubble's size, in the mark's ink. */
const groupSpinner = `<span class="grid size-4 shrink-0 place-items-center" data-chat-working><span class="relative flex size-3.5"><span class="absolute inset-0 rounded-full border-[1.5px] border-current opacity-15"></span><span class="absolute inset-0 animate-spin rounded-full border-[1.5px] border-transparent border-t-current border-r-current"></span></span></span>`;

/**
 * A chat's mark in a group row (ChatMarkIcon): the green dot is for a reply unseen alone.
 * `spin` puts the spinner in its place, which only the lead tab's mark does, while any chat
 * in the group works.
 */
const groupChatMark = (icon, { ask, unread }, { spin = false, visible }) => {
  const asked = ask ? `<span class="relative grid size-3.5 shrink-0 place-items-center" data-chat-asks><i class="ph ph-chat-circle text-[14px]"></i><span class="absolute text-[8px] leading-none font-bold">?</span></span>` : icon;
  const mark = spin ? groupSpinner : asked;
  return unread && !visible
    ? `<span class="relative flex shrink-0"><span class="flex mask-[radial-gradient(circle_5.5px_at_100%_2px,transparent_5px,black)]">${mark}</span><span data-chat-mark="unread" class="absolute -top-0.5 -right-1 size-2 rounded-full bg-brand-500"></span></span>`
    : mark;
};

/**
 * One tab group's row in the sidebar (GroupRow, GroupRowLines): its first tab's mark and
 * title on the first line, the chat's latest line (or the page's host) on the second, and
 * the marks of the other tabs in it at the second line's end. The group up is a white
 * card. Under the pointer (`hover`) the row shows Pin and the × that closes the group at
 * the first line's end; a pinned row shows its pin there instead, at rest too, and no ×.
 * A group whose page plays (`sound`) wears the speaker there, which mutes it under the pointer.
 * A chat filed under a project opens its second line with the project's name in its ink
 * (projectWords), except in that project's well (`well`), which already says it.
 * `g` is `{ title, line, name, tab, more, working, unread, ask, pinned, sound, project }`: `tab` a
 * tab object for the mark (a chat when left out), `more` tab objects for the trailing
 * marks, `project` the project named (by default the project of the ROWS chat of that title, ""
 * for none).
 */
const groupRow = (g, { up = false, hover = false, well = false } = {}) => {
  const leadIcon = g.tab ? tabMark(g.tab, "size-4 text-[8px]") : `<i class="ph ph-chat-circle text-[15px]"></i>`;
  const leadChat = !g.tab || g.tab.chats;
  const named = g.name !== undefined;
  // One spinner for the group, in its lead mark, while any chat in it works.
  const spin = Boolean((leadChat && g.working && !g.ask) || (g.more ?? []).some((t) => t.chats && t.working && !t.ask));
  const mark = leadChat
    ? groupChatMark(leadIcon, g, { spin, visible: up && (g.tab?.visible ?? true) })
    : spin ? groupSpinner : leadIcon;
  const project = well ? "" : (g.project ?? (leadChat ? ROWS.find((r) => r.title === g.title)?.project : "") ?? "");
  const tail = (g.more ?? []).map((t) => {
    const icon = tabMark(t, "size-3.5 text-[7px]");
    return t.chats ? groupChatMark(icon, t, { visible: up && t.visible }) : icon;
  }).join("");
  const line = named
    ? `<span class="min-w-0 truncate rounded-[5px] bg-foreground/8 px-1.5 pb-px text-[11px] leading-3.75 font-semibold text-foreground/70">${g.name}</span>`
    : `<span class="min-w-0 flex-1 overflow-hidden whitespace-nowrap ${fadeEnd} ${g.ask ? "text-foreground" : "text-muted-foreground"}">${g.working && !g.ask ? groupWorkLine(g.line) : (g.line || (g.ask ? "Needs you" : ""))}</span>`;
  const action = (icon) => `<span class="-my-0.5 grid size-6 shrink-0 place-items-center text-foreground/45">${icon === "pinned" ? filledPin("size-4") : `<i class="ph ph-${icon} text-[15px]"></i>`}</span>`;
  const actions = (g.sound ? action("speaker-high") : "") + (g.pinned ? action("pinned") : hover ? action("push-pin") + action("x") : "");
  // In a well, the card up and the row under the pointer take the well's hue.
  const raised = "bg-[color-mix(in_oklab,var(--project-tint-surface)_35%,var(--color-card))]";
  const tone = up
    ? `${well ? raised : "bg-[light-dark(var(--color-card),#282524)]"} shadow-xs ring-1 ring-black/[0.04]`
    : hover
      ? well ? `${raised} opacity-90` : "bg-foreground/[0.04]"
      : "";
  return `
  <div class="relative flex shrink-0 flex-col rounded-lg px-2.5 py-1.5 ${tone}">
    <div class="flex h-5 min-w-0 items-center gap-2">
      <span class="grid w-4 shrink-0 place-items-center text-foreground/65">${mark}</span>
      <span class="min-w-0 flex-1 overflow-hidden text-[13px] leading-5 whitespace-nowrap ${fadeEnd} ${g.unread ? "font-semibold text-foreground" : "font-medium text-foreground/85"}">${g.title}</span>
      ${actions ? `<span class="flex shrink-0 items-center">${actions}</span>` : ""}
    </div>
    ${
      project || named || g.line || g.working || g.ask || tail
        ? `<div class="flex h-5 min-w-0 items-center gap-2 pl-6 text-[12px] leading-5">${project ? projectWords(project) : ""}${line}${tail ? `<span class="ml-auto flex shrink-0 items-center gap-1 pr-1.25">${tail}</span>` : ""}</div>`
        : ""
    }
  </div>`;
};

/**
 * An empty place in the sidebar outlined in short round dashes (EmptySlot): "Drop here
 * to pin" under Pinned while a group is held with none pinned.
 */
const sidebarSlot = (label, { cls = "" } = {}) =>
  `<div class="relative flex h-10 items-center gap-2 rounded-lg px-2.5 text-xs text-foreground/25 ${cls}"><svg class="pointer-events-none absolute inset-0 size-full overflow-visible"><rect class="fill-none stroke-foreground/12" rx="8" stroke-dasharray="3 4" stroke-linecap="round" style="height:calc(100% - 1px);width:calc(100% - 1px)" x="0.5" y="0.5"></rect></svg><i class="ph ph-push-pin text-[15px]"></i>${label}</div>`;

/** The Projects row heading the wells (ProjectsHeading), lit as a card while `up` (the Projects page up). With no well pinned nothing stands under it. */
const projectsHeading = ({ up = false } = {}) =>
  `<section class="pt-1"><div class="flex h-9 items-center rounded-lg pr-1.5 ${up ? "bg-card text-foreground shadow-xs ring-1 ring-black/[0.04]" : "text-foreground/70"}"><span class="flex flex-1 items-center gap-2 pl-2.5 text-[13px] font-medium"><i class="ph ph-cards-three text-[16px]"></i>Projects</span></div></section>`;

/**
 * A project's well in the sidebar (project-wells.tsx, WellHead): the project's tint
 * behind its head and its groups. The head is the mark on a tile a step deeper, the name
 * in the project's ink, a caret while it has groups (turned, with their count, when
 * `folded`) and the pin at its end. A pinned well sits under Projects (sidebar's
 * `wells`); one unpinned while its groups are open is dashed and lighter, its pin
 * unfilled, and sits among the groups under New (pass it in sidebar's `before` or
 * `after`). `groups` are groupRow objects, `up` and `hover` indexes into them; `head`
 * puts New Chat's + on the head, as the pointer over it does.
 * (checked 2026-12-24)
 */
const projectWell = ({ project, groups = [], up = -1, hover = -1, folded = false, pinned = true, head = false }) => {
  const t = typeof project === "string" ? projectByName(project) : project;
  const ground = pinned
    ? "bg-[light-dark(color-mix(in_oklab,var(--project-tint-surface)_40%,transparent),color-mix(in_oklab,var(--project-tint-surface)_20%,transparent))]"
    : "bg-[light-dark(color-mix(in_oklab,var(--project-tint-surface)_20%,transparent),color-mix(in_oklab,var(--project-tint-surface)_10%,transparent))]";
  const dashes = pinned
    ? ""
    : `<svg class="pointer-events-none absolute inset-0 size-full overflow-visible"><rect class="fill-none stroke-(--project-tint-edge)" rx="12" stroke-dasharray="4 3" stroke-linecap="round" style="height:calc(100% - 1px);width:calc(100% - 1px)" x="0.5" y="0.5"></rect></svg>`;
  const face = `<span class="inline-grid size-4 place-items-center text-[13px] leading-none">${t.emoji || `<span class="font-semibold uppercase">${t.name[0]}</span>`}</span>`;
  const button = (icon, dim) => `<span class="grid size-6 place-items-center rounded-md text-(--project-tint-ink) ${dim}">${icon === "pinned" ? filledPin("size-3.5") : `<i class="ph ph-${icon} text-[14px]"></i>`}</span>`;
  return `<div class="relative flex flex-col gap-0.5 rounded-xl p-1" style="${projectTint(t.color)}">
    <div class="absolute inset-0 rounded-xl ${ground}">${dashes}</div>
    <div class="relative flex h-8 items-center rounded-lg pr-1.5">
      <span class="flex h-full min-w-0 flex-1 items-center gap-2 pl-1 text-[13px] font-semibold text-(--project-tint-ink)"><span class="grid size-6 shrink-0 place-items-center rounded-md bg-[color-mix(in_oklab,var(--project-tint-edge)_60%,transparent)]">${face}</span><span class="truncate">${t.name}</span>${groups.length ? `<i class="ph ph-caret-down -ml-1 shrink-0 text-[12px] opacity-45 ${folded ? "-rotate-90" : ""}"></i>` : ""}${folded && groups.length ? `<span class="shrink-0 text-xs font-medium tabular-nums opacity-55">${groups.length}</span>` : ""}</span>
      <span class="flex shrink-0 items-center">${head ? button("plus", "opacity-80") : ""}${pinned ? button("pinned", "opacity-80") : button("push-pin", "opacity-50")}</span>
    </div>
    ${folded ? "" : groups.map((g, i) => `<div class="relative">${groupRow(g, { up: i === up, hover: i === hover, well: true })}</div>`).join("")}
  </div>`;
};

/**
 * The 320px sidebar (group-sidebar.tsx): its top band (MacSidebarTop) with room for the
 * lights, then Search ⌘K (28px) to the band's end; then in the list the Projects row
 * with the pinned `wells` under it (projectWell objects; nothing with none), the Pinned
 * heading over the first `pinned` of `groups`,
 * a line, New ⌘N, then the rest of the window's groups. At its foot the person's name
 * (Settings with a gear when `user` is "", signed out), then Feedback, History and Help, with
 * Help's dot when `help` is `{ dot }` (`"problem"` red for something to act on, else the
 * brand's for something new). `groups` are
 * groupRow objects, `up` the index of the group up, `hover` the one under the pointer,
 * `projectsUp` lights the Projects row. `before` and `after` put a proposal's own rows
 * (or an unpinned projectWell) around the groups under New; `foot` replaces the foot's
 * name. `pc` draws it off the Mac: the 32px band the menu bar stands in, then Search,
 * 28px tall with 4px under it, and Ctrl+ in place of ⌘.
 * (checked 2026-12-24)
 */
const sidebar = ({
  groups = GROUPS,
  up = 0,
  hover = -1,
  pinned = 0,
  wells = [],
  projectsUp = false,
  before = "",
  after = "",
  user = "Sam Rivera",
  help = {},
  foot = "",
  pc = false,
} = {}) => {
  const rows = groups.map((g, i) => groupRow(i < pinned ? { ...g, pinned: true } : g, { up: i === up, hover: i === hover }));
  const top = pc
    ? `<div class="h-8 shrink-0"></div>
    <div class="flex shrink-0 items-center pr-1 pb-1 pl-2">
      <div class="relative flex h-7 flex-1 items-center gap-2 rounded-lg bg-foreground/4 pr-2 pl-8 text-[13px] text-muted-foreground"><i class="ph ph-magnifying-glass absolute left-3 text-[14px]"></i><span class="flex-1">Search</span>${softKey("Ctrl+K")}</div>
    </div>`
    : `<div class="relative flex h-12 shrink-0 items-center gap-1.5 pt-2 pr-1 pl-20">
      <div class="relative flex h-7 min-w-7 flex-1 items-center gap-2 rounded-lg bg-foreground/4 pr-2 pl-8 text-[13px] text-muted-foreground"><i class="ph ph-magnifying-glass absolute left-3 text-[14px]"></i><span class="min-w-0 flex-1 truncate">Search</span>${softKey("⌘K")}</div>
    </div>`;
  return `
  <nav class="relative flex h-full w-80 shrink-0 flex-col">
    ${top}
    <div class="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden pr-1 pb-2 pl-2">
      ${projectsHeading({ up: projectsUp })}
      ${wells.map(projectWell).join("")}
      ${pinned ? `<h2 class="flex h-7 shrink-0 items-end pl-2.5 text-xs font-medium text-muted-foreground">Pinned</h2>${rows.slice(0, pinned).join("")}` : ""}
      <div class="shrink-0 py-1.5"><div class="mx-2.5 h-px bg-border"></div></div>
      <div class="flex h-9 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13px] font-medium text-foreground/70"><i class="ph ph-plus text-[16px]"></i><span class="flex-1">New</span>${softKey(pc ? "Ctrl+N" : "⌘N")}</div>
      ${before}
      ${rows.slice(pinned).join("")}
      ${after}
    </div>
    <div class="flex h-11 shrink-0 items-center gap-1 border-t border-border/60 pl-2">
      ${foot || `<span class="flex h-9 min-w-0 flex-1 items-center gap-1.5 px-1.5">${user ? avatar(user) : `<span class="grid size-6 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-gear-six text-[16px]"></i></span>`}<span class="truncate text-[13px] font-medium">${user || "Settings"}</span></span>`}
      <span class="mr-1 flex h-7 shrink-0 items-center rounded-lg px-2.5 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset">Feedback</span>
      <span class="grid size-7 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-clock-counter-clockwise text-[16px]"></i></span>
      <span class="relative grid size-7 shrink-0 place-items-center text-muted-foreground"><i class="ph ph-question text-[16px]"></i>${help.dot ? `<span class="absolute top-1 right-1 size-2 rounded-full ring-2 ring-[light-dark(#f2f1f0,#151312)] ${help.dot === "problem" ? "bg-destructive" : "bg-brand-600"}"></span>` : ""}</span>
    </div>
  </nav>`;
};

/**
 * A group row's picture (GroupRowPicture), the shared tooltip beside a row the pointer
 * rests on: 320px wide, from the row's `top`, holding `inner` (a gray stand-in for the
 * whole of what picking the group would put up when left out). It slides from row to
 * row as the pointer moves down the list; the group up has none.
 */
const groupPicture = ({ top = 96, inner = "" } = {}) =>
  `<div class="absolute z-50 w-80 overflow-hidden rounded-lg bg-popover shadow-float-lg" style="left:324px;top:${top}px">${inner || `<div class="aspect-[16/10] bg-[light-dark(#f2f1f0,#151312)] p-1.5"><div class="size-full rounded-[5px] bg-background ring-1 ring-black/[0.06]"></div></div>`}</div>`;

/** A side's own card (`data-group-side`): rounded 10px (`--pane-radius`, nesting in the Mac window's corner), the pane's white, holding `inner`. `w` fixes its width; left out it grows. */
const sideCard = (inner, { w, focused = false } = {}) =>
  `<div class="relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[10px] bg-background shadow-xs ${focused ? "outline-2 outline-ring/75" : ""} ${w ? "shrink-0" : "flex-1"}" ${w ? `style="width:${w}px"` : ""}>${inner}</div>`;

/** A side panel section's heading (Heading): its word and a caret that drills in, and `count`, how many it has in all, at its end while the section shows only some. */
const panelHeading = (word, { count } = {}) =>
  `<div class="mt-2 flex h-6 shrink-0 items-center text-xs font-medium text-muted-foreground first:mt-0"><span class="flex items-center gap-0.5 px-2">${word}<i class="ph ph-caret-right text-[12px] opacity-60"></i></span>${count === undefined ? "" : `<span class="ml-auto pr-2 text-[11px] font-normal tabular-nums">${count}</span>`}</div>`;

/**
 * A side panel row that adds something (`AddAppRow`, and `EMPTY_SLOT` standing in for an
 * empty section): a plain 28px row in muted words with a plus, no outline or fill. The
 * panel's Apps draws "Add an app" this way with no apps, and at the end of its drill-in.
 */
const panelAddRow = (label, { icon = "plus" } = {}) =>
  `<div class="flex h-7 shrink-0 items-center gap-2 rounded-lg px-2 text-[13px] text-muted-foreground"><i class="ph ph-${icon} text-[16px]"></i>${label}</div>`;

/** A chat's row in the side panel (RecentChatRow): its mark, its title, its project folded to the project's mark (the panel is too narrow for the name), and how long ago. `r` is a ROWS row; `day` overrides the time. */
const panelChatRow = (r) =>
  `<div class="flex h-7 shrink-0 items-center gap-2 rounded-lg px-2 text-[13px]"><span class="relative shrink-0 text-foreground/65"><i class="ph ph-chat-circle text-[14px]"></i>${r.unread ? `<span class="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-brand-600"></span>` : ""}</span><span class="min-w-0 flex-1 truncate ${r.unread ? "font-semibold" : "font-medium text-foreground/85"}">${r.title}</span>${r.project ? projectMark(r.project, "sm") : ""}<span class="shrink-0 text-[11px] text-muted-foreground tabular-nums ${r.unread ? "font-semibold text-foreground" : ""}">${r.day ?? "22m"}</span></div>`;

/** A place in the side panel's Files or Bookmarks: a mark (HTML) and a name, `end` at the right (a file's time, a folder's count). */
const panelPlaceRow = (mark, name, { on = false, end = "", depth = 0 } = {}) =>
  `<div class="flex h-7 shrink-0 items-center gap-2 rounded-lg pr-2 text-[13px] text-foreground/85 ${on ? "bg-foreground/6" : ""}" style="padding-left:${8 + depth * 16}px"><span class="flex size-4 shrink-0 items-center justify-center">${mark}</span><span class="min-w-0 flex-1 truncate">${name}</span>${end ? `<span class="shrink-0 text-[11px] text-muted-foreground tabular-nums">${end}</span>` : ""}</div>`;

/** The side panel's head (PanelHead): × at the right, and in a drill-in, Back and the list's name before it. */
const panelHead = (back = "") =>
  `<div class="flex h-10 shrink-0 items-center gap-0.5 pl-0.5">${back ? `<span class="grid size-7 place-items-center text-foreground/60"><i class="ph ph-caret-left text-[14px]"></i></span><span class="min-w-0 flex-1 truncate text-[13px] font-medium">${back}</span>` : `<span class="flex-1"></span>`}<span class="grid size-7 place-items-center rounded-lg text-foreground/60"><i class="ph ph-x text-[16px]"></i></span></div>`;

/** The side panel's Files after Browse files: the files opened lately, newest first, with how long ago, then the home folder's places, as [mark HTML, name, end]. */
const PANEL_FILE_ROWS = [
  [fileMark("html", "text-[14px]"), "pricing-comparison.html", "3m"],
  [fileMark("md", "text-[14px]"), "q3-board-update.md", "5m"],
  [filePicture("size-3.5"), "harbor-desk-pricing.png", "6m"],
  [fileMark("folder", "text-[14px]"), "Downloads"],
  [fileMark("folder", "text-[14px]"), "Documents"],
  [fileMark("folder", "text-[14px]"), "Desktop"],
];

/** A row of the side panel's Web after Browse the web: a site visited often, its name and its host muted after it. `key` is a SITES key. */
const panelSiteRow = (key) => {
  const s = SITES[key];
  return `<div class="flex h-7 shrink-0 items-center gap-2 rounded-lg px-2 text-[13px] text-foreground/85"><span class="flex size-4 shrink-0 items-center justify-center">${s.mark("size-4 text-[7px]")}</span><span class="min-w-0 shrink-0 truncate">${s.title.split(" · ").at(-1)}</span><span class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">${s.host}</span></div>`;
};

/** A section's way in (Files' Browse files, Web's Browse the web): its glyph, its words, and a caret. */
const panelBrowseRow = (icon, label) =>
  `<div class="flex h-7 shrink-0 items-center gap-2 rounded-lg px-2 text-[13px] font-medium text-foreground/85"><span class="flex size-4 shrink-0 items-center justify-center"><i class="ph ph-${icon} text-[16px] text-muted-foreground"></i></span><span class="min-w-0 flex-1 truncate">${label}</span><i class="ph ph-caret-right shrink-0 text-[12px] text-muted-foreground"></i></div>`;

/**
 * The rows past its first each panel section gets (side-panel-fit.ts, dealRows): one at a
 * time to each section in turn while one still fits in `room` px, 28px a row.
 */
const panelDeal = (room, wants) => {
  const dealt = wants.map(() => 0);
  let rows = Math.max(0, Math.floor(room / 28));
  while (rows > 0 && dealt.some((n, i) => n < wants[i]))
    for (const i of dealt.keys())
      if (rows > 0 && dealt[i] < wants[i]) {
        dealt[i] += 1;
        rows -= 1;
      }
  return dealt;
};

/** The bookmarks kept off the bar, as the side panel lists them under the bar's folder: [mark HTML, name]. */
const PANEL_BOOKMARKS = BOOKMARK_ROWS.filter(([depth]) => depth === 1).map(([, mark, name]) => [mark, name]);

/** The Bookmarks bar as the side panel's folder row: its mark, name and count. */
const panelBarRow = (count = BAR_BOOKMARKS.length) =>
  panelPlaceRow(`<i class="ph ph-bookmarks text-[16px] text-foreground/70"></i>`, "Bookmarks bar", { end: String(count) });

/**
 * The side panel (side-panel.tsx), 264px at the window's right: Apps ("Add an app" with
 * none, else `apps`, mark HTML, as a row of icons), Chats (`chats`, "No chats yet" with
 * none), Files (Browse files, then `files`: the files opened lately and the home folder's
 * places), Web (Browse the web, then `web`, SITES keys of the sites visited most), and
 * Bookmarks (the bar's folder, then `bookmarks`, the ones kept off it; `false` or [] for
 * "No bookmarks yet"), each heading drilling into the whole list. Every section shows its
 * heading and first row, and the room left (`h`, the panel's height under its head) is
 * dealt a row at a time to each section in turn; a section cut short says how many it
 * has on its heading. `body` replaces the sections for a drill-in or a proposal's own;
 * `back` names a drill-in in the head. `rest` (the default) draws it gray and a little
 * faint, as it stands until the pointer or the keyboard comes onto it; `rest: false`
 * draws it in color, as with the pointer on it. `float` draws it floating over the card's
 * far edge, as a window with no room beside the group shows it: pass that as appWindow's
 * `over`, not its `panel`.
 * (checked 2026-12-24)
 */
const sidePanel = ({ body, back = "", apps = [], chats = ROWS.slice(0, 4), files = PANEL_FILE_ROWS, web = [], bookmarks = PANEL_BOOKMARKS, rest = true, float = false, h = float ? 652 : 744 } = {}) => {
  const marks = bookmarks || [];
  const barRows = bookmarks !== false && BAR_BOOKMARKS.length ? 1 : 0;
  const appsH = 24 + (apps.length ? 32 * Math.ceil(apps.length / 7) : 28);
  // The scroll's foot (16) and every section's heading and first row (32 + 28) come first.
  const [chatsMore, filesMore, webMore, marksMore] = panelDeal(h - 16 - appsH - 4 * 60, [
    Math.max(0, chats.length - 1),
    files.length,
    web.length,
    Math.max(0, barRows + marks.length - 1),
  ]);
  const chatsShown = 1 + chatsMore;
  const marksShown = 1 + marksMore - barRows;
  const empty = (icon, label) =>
    `<div class="flex min-h-7 shrink-0 items-center gap-2 rounded-lg px-2 py-1 text-[13px] text-muted-foreground"><i class="ph ph-${icon} text-[16px]"></i>${label}</div>`;
  const sections =
    body ??
    `${panelHeading("Apps")}${apps.length ? `<div class="flex flex-wrap gap-0.5 px-0.5">${apps.map((m) => `<span class="grid size-8 place-items-center rounded-lg">${m}</span>`).join("")}</div>` : panelAddRow("Add an app")}
      ${panelHeading("Chats", { count: chats.length > chatsShown ? chats.length : undefined })}${chats.length ? chats.slice(0, chatsShown).map(panelChatRow).join("") : empty("chats-circle", "No chats yet")}
      ${panelHeading("Files")}${panelBrowseRow("folder-open", "Browse files")}${files.slice(0, filesMore).map(([mark, name, end]) => panelPlaceRow(mark, name, { end })).join("")}
      ${panelHeading("Web")}${panelBrowseRow("globe", "Browse the web")}${web.slice(0, webMore).map(panelSiteRow).join("")}
      ${panelHeading("Bookmarks", { count: marks.length > marksShown ? barRows ? BAR_BOOKMARKS.length + marks.length : marks.length : undefined })}${barRows || marks.length ? `${barRows ? panelBarRow() : ""}${marks.slice(0, marksShown).map(([mark, name]) => panelPlaceRow(mark, name)).join("")}` : empty("bookmarks", "No bookmarks yet")}`;
  const inner = `<div class="flex min-h-0 flex-1 flex-col ${rest ? "opacity-85 grayscale" : ""}">${panelHead(back)}<div class="flex min-h-0 flex-1 flex-col overflow-hidden pb-2">${sections}</div></div>`;
  return float
    ? `<aside class="absolute top-3 right-3 bottom-3 z-30 flex w-[264px] flex-col rounded-xl bg-background pr-1 pb-1 pl-1 shadow-xl">${inner}</aside>`
    : `<aside class="flex h-full w-[264px] shrink-0 flex-col pt-2 pr-2 pb-2 pl-1">${inner}</aside>`;
};

/**
 * The side panel's Chats drill-in (AllChats): Search chats with the view button beside
 * it, Drafts and Archived (`place` lights one, and the search names it), then every chat.
 */
const panelChats = ({ rows = ROWS, search = "", place = "", float = false } = {}) => {
  const ph = { drafts: "Search drafts", archived: "Search archived chats" }[place] ?? "Search chats";
  const filter = (label) =>
    `<span class="flex h-7 shrink-0 items-center rounded-md px-2 text-[13px] ${place === label.toLowerCase() ? "bg-foreground/10 font-medium text-foreground" : "bg-foreground/4 text-foreground/65"}">${label}</span>`;
  return sidePanel({
    back: "Chats",
    float,
    body: `<div class="mb-1 flex shrink-0 items-center gap-1 pl-1"><div class="relative flex h-8 min-w-0 flex-1 items-center rounded-lg bg-foreground/4 pl-7 text-[13px] ${search ? "text-foreground" : "text-muted-foreground"}"><i class="ph ph-magnifying-glass absolute left-2.5 text-[14px] text-muted-foreground"></i>${search || ph}</div><span class="grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground"><i class="ph ph-rows text-[16px]"></i></span></div><div class="mb-1.5 flex shrink-0 items-center gap-1 pl-1">${filter("Drafts")}${filter("Archived")}</div>${rows.map(panelChatRow).join("")}`,
  });
};

/** The side panel's Bookmarks drill-in (BookmarkTree): the bar's folder open over its bookmarks, then the ones kept off it. */
const panelBookmarks = ({ bar = BAR_BOOKMARKS, rows = PANEL_BOOKMARKS, float = false } = {}) =>
  sidePanel({
    back: "Bookmarks",
    float,
    body: `${panelBarRow(bar.length)}${bar.map(([mark, name]) => panelPlaceRow(mark, name, { depth: 1, end: name === "Competitors" ? "3" : "" })).join("")}${rows.map(([mark, name]) => panelPlaceRow(mark, name)).join("")}`,
  });

/**
 * The whole window. `sidebar` (sidebar(), or false for the sidebar hidden), `body`
 * (what fills the group's card: one side, or `sides` for a split group), `sides` (an
 * array of side HTML, each drawn in its own card, `[html, { w }]` to fix a width;
 * of two, the one with the keyboard, `focused`, wears the ink line, the last unless told),
 * `panel` (sidePanel(), or "" for none), `over` (a layer over everything: menus,
 * popovers, dialogs, Settings, ⌘K, a floating side panel), `peek` (the sidebar laid
 * over the card with a shadow), `dark`. `pc` draws the window on Windows and Linux: the
 * menu bar and the system's buttons in a 32px band over the card and the side panel, and
 * the sidebar from sidebar({ pc: true }) unless one is passed.
 */
const appWindow = ({ pc = false, sidebar: side = sidebar({ pc }), body = chatSide(), sides, focused = sides?.length === 2 ? 1 : -1, panel = "", over = "", peek = false, dark = false } = {}) => {
  const cards = sides
    ? sides.map((s, i) => (Array.isArray(s) ? sideCard(s[0], { ...s[1], focused: i === focused }) : sideCard(s, { focused: i === focused }))).join("")
    : sideCard(body);
  const main = `<div class="${PANE} flex min-w-0 flex-1 gap-2 p-2">${cards}</div>
    ${panel}`;
  // Off the Mac the card's top is the band's 32px (windowCardTop): 24 here, then the card's own 8.
  const corner = pc
    ? `${appMenuBar()}${captionButtons({ dark })}`
    : `<div class="pointer-events-none absolute top-2 left-0 z-20 flex h-10 items-center">${side ? trafficLights : ""}</div>`;
  return `
  <div class="studio-window relative flex h-full overflow-hidden ${GROUND} text-foreground ${dark ? "[color-scheme:dark]" : "[color-scheme:light]"}">
    ${peek && side ? "" : side || ""}
    ${pc ? `<div class="flex min-w-0 flex-1 pt-6">${main}</div>` : main}
    ${peek && side ? `<div class="absolute inset-y-0 left-0 z-20 flex border-r border-border ${GROUND} shadow-xl">${side}</div>` : ""}
    ${corner}
    ${over}
  </div>`;
};

/** A tooltip (ui/tooltip.tsx), or a hover card with `detail` under its title, placed by `anchor` or `left` and `top` (placeAt). */
const tooltip = (title, { detail = "", w, ...at } = {}) =>
  `<div class="absolute z-50 rounded-md bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-float-md" ${placeAt(at, w ? `width:${w}px` : "")}>${detail ? `<div class="font-medium">${title}</div><div class="mt-0.5 text-muted-foreground">${detail}</div>` : title}</div>`;
