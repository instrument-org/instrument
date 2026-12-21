// ---- projects and the tab group's menu ------------------------------------------
// What the sidebar, a chat's crumb and the side panel draw a project with (project-mark.tsx,
// project-words), the menu a tab group's row opens on a right click (group-row-menu.tsx),
// with its lead tab's items (group-lead-items.tsx, chat-tab-menu.tsx), and the menu a
// project's well opens (project-menu.tsx); measured 2026-12-17 off tg-group-row-menu,
// tg-project-sidebar and the code. The sidebar, its wells and the side panel themselves are
// in window.js.

const projectByName = (name) => PROJECTS.find((t) => t.name === name) ?? { name, emoji: "", color: "#007fc3" };

/** A project's mark (project-mark.tsx): its emoji on its tint in a rounded square. `size` sm (14), md (16) or lg (44); `plain` leaves the tint out, for a mark on a tile of its own. */
const projectMark = (project, size = "md", { plain = false } = {}) => {
  const t = typeof project === "string" ? projectByName(project) : project;
  const box = { lg: "size-11 rounded-xl text-[22px]", sm: "size-3.5 rounded-sm text-[9px]", md: "size-4 rounded text-[10px]" }[size];
  return `<span class="inline-grid shrink-0 place-items-center leading-none ${box} ${plain ? "" : "bg-(--project-tint-surface)"}" style="${projectTint(t.color)}">${t.emoji || `<span class="font-semibold text-(--project-tint-ink) uppercase">${t.name[0]}</span>`}</span>`;
};

/** The project a row's chat is filed under, as its name in the project's ink (ProjectWords). */
const projectWords = (project) => {
  const t = typeof project === "string" ? projectByName(project) : project;
  return `<span class="max-w-32 shrink-0 truncate text-[12px] leading-5 font-medium text-(--project-tint-ink)" style="${projectTint(t.color)}">${t.name}</span>`;
};

/**
 * A row's mark wearing a project's mark in its lower right corner (ProjectBadge), for a
 * chat filed under a project its place in the sidebar does not show: a 10px tile reaching
 * 4px past the mark, cut out of it rather than ringed. `inner` is the mark's HTML.
 */
const projectBadge = (inner, project) => {
  const t = typeof project === "string" ? projectByName(project) : project;
  return `<span class="relative flex shrink-0"><span class="flex" style="mask-image:linear-gradient(#000 0 0),linear-gradient(#000 0 0);mask-position:0 0,100% 100%;mask-repeat:no-repeat;mask-size:100% 100%,7.5px 7.5px;mask-composite:exclude">${inner}</span><span class="absolute -right-1 -bottom-1 inline-grid size-2.5 place-items-center rounded-[2px] bg-(--project-tint-surface) text-[6px] leading-none" style="${projectTint(t.color)}">${t.emoji || `<span class="font-semibold text-(--project-tint-ink) uppercase">${t.name[0]}</span>`}</span></span>`;
};

/**
 * A tab group's menu, right-clicked on its sidebar row (group-row-menu.tsx). First the
 * row's lead tab under its title in small muted words (group-lead-items.tsx): for a
 * chat (`lead` "chat", the default) its own menu (chat-header.tsx ChatMenuItems): Mark
 * as Unread and Add to Bookmarks, Rename and Project, Export as Markdown… and Copy,
 * Send Feedback…, Archive, the red Delete Chat; `lead` an array of menu rows for a
 * page's or file's actions, or false for a row with none (a new tab, Settings, a
 * folder, a named group). `title` is the lead's title. Then the group's: Open in New
 * Window and Duplicate Tab Group; Move to Project while the sidebar shows wells
 * (`wells`) and Remove from Project for a group in one (`inWell`); Pin Tab Group (Unpin
 * when `pinned`; for a group of a project, `project`, Pin Project to Sidebar or, with
 * `pinned`, Unpin Project from Sidebar) and Name Tab Group only once the group has more
 * than one tab or a name (`named` makes it Rename); then Close Tab Group (⇧⌘W on the
 * group up, `up`), Close Other Tab Groups, and Above and Below only where there are
 * groups above or below (`above`, `below`).
 */
const groupMenu = ({
  left = 164,
  top = 142,
  lead = "chat",
  title = ROWS[1].title,
  pinned = false,
  project = false,
  named = false,
  tabs = 1,
  wells = true,
  inWell = false,
  up = false,
  above = true,
  below = true,
  ...at
} = {}) => {
  const leadRows =
    lead === "chat"
      ? [
          { icon: "notification", label: "Mark as Unread" },
          { icon: "star", label: "Add to Bookmarks" },
          "rule",
          { icon: "pencil-simple", label: "Rename" },
          { icon: "cards-three", label: "Project", sub: true },
          "rule",
          { icon: "file-arrow-down", label: "Export as Markdown…" },
          { icon: "copy", label: "Copy", sub: true },
          "rule",
          { icon: "chat-teardrop-text", label: "Send Feedback…" },
          "rule",
          { icon: "archive", label: "Archive" },
          "rule",
          { icon: `<i class="ph ph-trash text-[16px]"></i>`, label: "Delete Chat", danger: true },
        ]
      : lead || [];
  return menu(
    [
      ...(leadRows.length ? [{ head: `<span class="block truncate">${title}</span>` }, ...leadRows, "rule"] : []),
      { icon: "app-window", label: "Open in New Window" },
      { icon: "copy", label: "Duplicate Tab Group" },
      "rule",
      ...(wells ? [{ icon: "cards-three", label: "Move to Project", sub: true }] : []),
      ...(inWell ? [{ icon: "minus-circle", label: "Remove from Project" }] : []),
      {
        icon: pinned ? "push-pin-slash" : "push-pin",
        label: project ? (pinned ? "Unpin Project from Sidebar" : "Pin Project to Sidebar") : pinned ? "Unpin Tab Group" : "Pin Tab Group",
      },
      ...(named || tabs > 1 ? [{ icon: "pencil-simple", label: named ? "Rename Tab Group" : "Name Tab Group" }] : []),
      "rule",
      { icon: "x", label: "Close Tab Group", keys: up ? "⇧⌘W" : "" },
      { icon: "x-square", label: "Close Other Tab Groups" },
      ...(above ? [{ icon: "arrow-line-up", label: "Close Tab Groups Above" }] : []),
      ...(below ? [{ icon: "arrow-line-down", label: "Close Tab Groups Below" }] : []),
    ],
    { left, top, ...at, w: leadRows.length ? 288 : 240 },
  );
};

/**
 * A project's menu, right-clicked on its well's head (project-menu.tsx, the same rows as
 * its page's ⋯): New Chat and Collapse (Expand when `folded`) while it has `groups` open,
 * Edit Project…, Edit Instructions, Show in Files, Unpin from Sidebar (Pin to Sidebar
 * unless `pinned`), then Close Tab Group (Close Tab Groups for more than one) and the red
 * Delete Project….
 */
const projectMenu = ({ left = 164, top = 150, pinned = true, folded = false, groups = 1, ...at } = {}) =>
  menu(
    [
      { icon: "plus", label: "New Chat" },
      ...(groups ? [{ icon: folded ? "arrows-out-line-vertical" : "arrows-in-line-vertical", label: folded ? "Expand" : "Collapse" }] : []),
      "rule",
      { icon: "pencil-simple", label: "Edit Project…" },
      { icon: "file-text", label: "Edit Instructions" },
      { icon: "folder-open", label: "Show in Files" },
      { icon: pinned ? "push-pin-slash" : "push-pin", label: pinned ? "Unpin from Sidebar" : "Pin to Sidebar" },
      "rule",
      ...(groups ? [{ icon: "x", label: groups === 1 ? "Close Tab Group" : "Close Tab Groups" }] : []),
      { icon: `<i class="ph ph-trash text-[16px]"></i>`, label: "Delete Project…", danger: true },
    ],
    { left, top, ...at, w: 220 },
  );
