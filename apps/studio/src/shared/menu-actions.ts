/**
 * Menu bar rows that run what the command menu offers for the chat, tab or
 * tab group in front, by the action's id there. The window says which it
 * offers now, and under what name where the name changes with the thing
 * (`takesWindowLabel`: Pin or Unpin Tab Group); the menu grays the rest
 * under the label here.
 */
export const MENU_ACTIONS = {
  "archive-chat": { label: "Archive", takesWindowLabel: true },
  "close-other-tab-groups": { label: "Close Other Tab Groups" },
  "close-other-tabs": { label: "Close Other Tabs" },
  "copy-for-agent": { label: "For an Agent" },
  "copy-work-folder-path": { label: "Work Folder Path" },
  delete: { label: "Delete Chat" },
  "duplicate-tab": { label: "Duplicate Tab" },
  "duplicate-tab-group": { label: "Duplicate Tab Group" },
  "mark-unread": { label: "Mark as Unread", takesWindowLabel: true },
  "move-tab-to-group": { label: "Move Tab to Tab Group…" },
  "move-to-other-side": { label: "Move Tab to Other Side" },
  "pin-tab-group": { label: "Pin Tab Group", takesWindowLabel: true },
  project: { label: "Add to Project…", takesWindowLabel: true },
  rename: { label: "Rename Chat…" },
  "stop-all-chats": { label: "Stop All Chats" },
  "stop-chat": { label: "Stop Chat" },
  "toggle-bookmarks-bar": {
    label: "Show Bookmarks Bar",
    takesWindowLabel: true,
  },
  "toggle-side-panel": { label: "Show Side Panel", takesWindowLabel: true },
  "toggle-sidebar": { label: "Show Sidebar", takesWindowLabel: true },
} as const satisfies Record<string, { label: string; takesWindowLabel?: true }>;

export type MenuActionId = keyof typeof MENU_ACTIONS;

// Object.keys widens to string[]; these are the record's own keys, non-empty, as z.enum takes them.
export const MENU_ACTION_IDS = Object.keys(MENU_ACTIONS) as [
  MenuActionId,
  ...MenuActionId[],
];

/** An action the window offers now, under the name it gives it. */
export type OfferedMenuAction = { id: MenuActionId; label: string };

/** A tab or tab group on the window's closed list, by its entry id, under its title, newest first. */
export type ClosedMenuEntry = { id: string; label: string };
