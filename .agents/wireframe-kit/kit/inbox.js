// ---- projects and the tab group's menu ------------------------------------------
// What the sidebar, a chat's crumb and the side panel draw a project with (project-mark.tsx,
// project-words), and the menu a tab group's row opens
// on a right click (group-row-menu.tsx). The sidebar and the side panel themselves are in
// window.js; Chat's old list of chats is gone from the app.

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
 * A tab group's menu, right-clicked on its sidebar row (group-row-menu.tsx), as built:
 * Open in New Window and Duplicate Tab Group, then Pin (Unpin when `pinned`) and Name
 * Tab Group (Rename when `named`), then the four Close rows (Above and Below only where
 * there are groups above or below: `above`, `below`).
 */
const groupMenu = ({ left = 164, top = 337, pinned = false, named = false, above = true, below = true } = {}) =>
  menu(
    [
      { icon: "app-window", label: "Open in New Window" },
      { icon: "copy", label: "Duplicate Tab Group" },
      "rule",
      { icon: pinned ? "push-pin-slash" : "push-pin", label: pinned ? "Unpin" : "Pin" },
      { icon: "pencil-simple", label: named ? "Rename Tab Group" : "Name Tab Group" },
      "rule",
      { icon: "x", label: "Close Tab Group" },
      { icon: "x-square", label: "Close Other Tab Groups" },
      ...(above ? [{ icon: "arrow-line-up", label: "Close Tab Groups Above" }] : []),
      ...(below ? [{ icon: "arrow-line-down", label: "Close Tab Groups Below" }] : []),
    ],
    { left, top, w: 220 },
  );
