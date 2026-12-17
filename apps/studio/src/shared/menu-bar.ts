/**
 * A row of the window's menu as the menu bar a window draws for itself (on
 * Windows and Linux) shows it, read from the menu main built, so the two
 * never differ. `id` is the row's Electron command id, which a press sends
 * back. A label keeps its access key's `&`.
 */
export type MenuBarRow =
  | { type: "separator" }
  | {
      accelerator?: string;
      checked?: boolean;
      enabled: boolean;
      id: number;
      label: string;
      submenu?: MenuBarRow[];
      type: "checkbox" | "normal" | "radio" | "submenu";
    };
