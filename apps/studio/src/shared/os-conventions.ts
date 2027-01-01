/**
 * Every word and convention in the app that belongs to the operating system it
 * runs on: what the system's own tools and places are called, how a key is
 * written, which key does what in Files, and how the file manager names what
 * it makes. One table, read by the main process (menus, the folder picker, a
 * problem report, new folders and copies) and by every screen, so a screen
 * never names another system's file manager because it wrote the name itself.
 *
 * A word or a key that depends on the system is defined here and read from
 * here. The chords themselves are the shortcut tables' (`shortcuts.ts`,
 * `window-shortcuts.ts`); how their keys are written is this table's.
 */

/** An operating system Instrument runs on. */
export type Os = "linux" | "mac" | "windows";

/**
 * The system a Node or Electron platform name stands for. Anything that is
 * neither macOS nor Windows is read as Linux, the only other system
 * Instrument is built for.
 */
export function osOf(platform: string): Os {
  if (platform === "darwin") {
    return "mac";
  }
  return platform === "win32" ? "windows" : "linux";
}

/** A modifier key, by what it is for rather than what it is called. */
type Modifier = "alt" | "command" | "control" | "shift";

/** A letter held with `commandKey`, and with Alt or Shift where the file manager adds one. */
type CommandChord = { alt: boolean; key: string; shift: boolean };

export interface OsConventions {
  /**
   * A click with the Option or Alt key held alone, as a menu row's shortcut
   * column writes it: what opens a link or a file outside the app.
   */
  altClick: string;
  /**
   * What an admin card says once I'll run it myself copied its command: where
   * to paste it, which is somewhere it runs as an administrator.
   */
  adminPasteLine: string;
  /** What a card says while the system's own prompt to run a command as an administrator is up. */
  adminPromptWait: string;
  /**
   * What the app icon does when a chat asks something while the person is
   * in another app, as the line under that setting.
   */
  appIconAlert: string;
  /**
   * What the app icon's badge shows while chats wait on the person, as the
   * line under that setting, or null where the system draws no badge the
   * app can reach.
   */
  appIconBadge: null | string;
  /**
   * The folders other apps keep their own files in, as the line under that
   * place in Settings.
   */
  appFiles: string;
  /**
   * The modifier that runs the app's own commands (⌘ on a Mac, Ctrl
   * elsewhere), as the flag a key or pointer event sets for it.
   */
  commandKey: "ctrlKey" | "metaKey";
  /** The computer, the way its own file manager heads its sidebar. */
  computer: string;
  /** The kind of computer, in "Places on your Mac". */
  computerKind: string;
  /**
   * The key that deletes what is selected, as a hint writes it: the Mac's ⌫,
   * the Delete key elsewhere.
   */
  deleteKey: string;
  /** Files' keys, where the system's file manager decides them. */
  files: {
    /** The chord that copies the path of what is selected, or null where the file manager has none. */
    copyPathKey: CommandChord | null;
    /** The chord that marks what is selected to move at the next paste, or null where the file manager has none. */
    cutKey: CommandChord | null;
    /** The chord that duplicates what is selected, or null where the file manager has none. */
    duplicateKey: CommandChord | null;
    /** Whether Backspace goes back a folder. */
    goesBackOnBackspace: boolean;
    /** The chord, by the key's place, that shows and hides hidden files, or null where the file manager has none. */
    hiddenFilesKey: { code: string; shift: boolean } | null;
    /**
     * Whether selecting follows the Mac's rules: an arrow in the icons goes by
     * where tiles stand, Shift in the icons adds one tile rather than a range,
     * ⌘A leaves the keyboard on the last row (the first tile in the icons), a
     * Shift-click with nothing selected reaches from the top, and Up with
     * nothing selected takes the last row.
     */
    macSelection: boolean;
    /** The chord that moves what the clipboard has into the folder, or null where the file manager has none. */
    moveHereKey: CommandChord | null;
    /** A chord that previews what is selected as Space does, or null where the file manager has none. */
    previewKey: CommandChord | null;
    /** A chord that moves what is selected to the trash beside `trashKey`, or null where the file manager has none. */
    trashChord: CommandChord | null;
    /** The menu row that shows what is known about a file: the Finder's Get Info, shortened as Quick Look is to Preview, and the others' Properties. */
    infoLabel: string;
    /** The modifier held with ↑ to go to the folder above: ⌘ in the Finder, Alt elsewhere. */
    parentFolderKey: "altKey" | "metaKey";
    /**
     * The key that renames what is selected. Where it is Return, Return
     * opens what cannot be renamed; where it is F2, Enter opens.
     */
    renameKey: "Enter" | "F2";
    /** The key that moves what is selected to the trash, and whether it is held with `commandKey`. */
    trashKey: { key: "Backspace" | "Delete"; withCommandKey: boolean };
  };
  /** The system's file manager, as a row naming it in a list of apps. */
  fileManager: string;
  /**
   * The word after a disk's free space in the status bar: the Finder's
   * "38.55 GB available", "free" in File Explorer and the Linux file managers.
   */
  freeSpaceWord: string;
  /**
   * The title the system's folder picker is given where its own default
   * would not say it picks a folder.
   */
  folderPickerTitle: string | undefined;
  /** The file manager in running text, after "in": "Couldn't show it in Finder". */
  inFileManager: string;
  /** What goes between keys written as text: ⇧⌘T runs together, Ctrl+Shift+T takes a plus. */
  keyJoiner: "" | "+";
  /** How each modifier is written on a key, in the shortcut guide and in tooltips. */
  modifierKeys: Record<Modifier, string>;
  /**
   * The system's own store of passwords where it is a place apart that the
   * app keeps closed, or null where there is none.
   */
  passwordStore: null | string;
  /** The Return or Enter key as a hint writes it: the symbol on a Mac's key, the word elsewhere. */
  returnKey: string;
  /** The menu row that selects a file or folder in the system's file manager. */
  showInFileManager: string;
  /** The computer in running text: "runs on this Mac". */
  thisComputer: string;
  /** The app that holds the system's own settings. */
  systemSettings: string;
  /**
   * The button that opens the page of the system's settings that frees up
   * disk space, or null where the system has no one page for it.
   */
  storageSettings: { label: string; url: string } | null;
  /** Where a deleted file waits, in running text: "Moved it to the Trash". */
  trash: string;
  /** Where the app's own icon waits while it runs with no window, in running text: "Keep running in the menu bar". */
  trayPlace: string;
  /** Where that icon is and how to quit from it. */
  trayQuit: string;
}

export const OS_CONVENTIONS = {
  linux: {
    altClick: "Alt+Click",
    appIconAlert:
      "The window asks for your attention when a chat asks you something while you’re in another app.",
    appIconBadge: null,
    adminPasteLine: "Command copied. Paste it in a terminal, then choose Done.",
    adminPromptWait: "Waiting for the system",
    appFiles: ".config and .local/share",
    commandKey: "ctrlKey",
    computer: "This Computer",
    computerKind: "computer",
    deleteKey: "Del",
    // GNOME Files and Dolphin rename on F2, open on Enter and go up on Alt+↑,
    // as File Explorer does. They share no key for a copy or for a path. Ctrl+X
    // cuts and Ctrl+H shows hidden files in both.
    files: {
      copyPathKey: null,
      cutKey: { alt: false, key: "x", shift: false },
      duplicateKey: null,
      goesBackOnBackspace: false,
      hiddenFilesKey: { code: "KeyH", shift: false },
      infoLabel: "Properties",
      macSelection: false,
      moveHereKey: null,
      parentFolderKey: "altKey",
      previewKey: null,
      renameKey: "F2",
      trashChord: null,
      trashKey: { key: "Delete", withCommandKey: false },
    },
    // Which file manager a Linux desktop has varies, and "Files", GNOME's
    // name for its own, is already the name of Instrument's.
    fileManager: "File Manager",
    freeSpaceWord: "free",
    // The desktop portal titles a folder picker "Open File" unless told.
    folderPickerTitle: "Select Folder",
    inFileManager: "your file manager",
    keyJoiner: "+",
    modifierKeys: {
      alt: "Alt",
      command: "Super",
      control: "Ctrl",
      shift: "Shift",
    },
    passwordStore: null,
    returnKey: "Enter",
    showInFileManager: "Show in File Manager",
    thisComputer: "this computer",
    systemSettings: "Settings",
    storageSettings: null,
    trash: "Trash",
    trayPlace: "the system tray",
    trayQuit:
      "To quit, click the Instrument icon in the system tray, then Quit Instrument.",
  },
  mac: {
    altClick: "⌥ Click",
    appIconAlert:
      "The Dock icon bounces when a chat asks you something while you’re in another app.",
    appIconBadge:
      "The Dock icon shows how many chats are waiting for your answer.",
    adminPasteLine: "Command copied. Paste it in Terminal, then choose Done.",
    adminPromptWait: "Waiting for your password in macOS",
    appFiles: "Library",
    commandKey: "metaKey",
    computer: "This Mac",
    computerKind: "Mac",
    deleteKey: "⌫",
    // Return renames in the Finder, ⌘↑ goes to the enclosing folder, ⌘⌫ is
    // its Move to Trash, ⌘D its Duplicate and ⌥⌘C its Copy as Pathname. Files
    // are moved rather than cut: ⌘C, then ⌥⌘V where they go. ⌘Y is Quick Look's
    // too, and ⇧⌘. shows hidden files.
    files: {
      copyPathKey: { alt: true, key: "c", shift: false },
      cutKey: null,
      duplicateKey: { alt: false, key: "d", shift: false },
      goesBackOnBackspace: false,
      hiddenFilesKey: { code: "Period", shift: true },
      infoLabel: "Info",
      macSelection: true,
      moveHereKey: { alt: true, key: "v", shift: false },
      parentFolderKey: "metaKey",
      previewKey: { alt: false, key: "y", shift: false },
      renameKey: "Enter",
      trashChord: null,
      trashKey: { key: "Backspace", withCommandKey: true },
    },
    fileManager: "Finder",
    freeSpaceWord: "available",
    folderPickerTitle: undefined,
    inFileManager: "Finder",
    keyJoiner: "",
    modifierKeys: { alt: "⌥", command: "⌘", control: "⌃", shift: "⇧" },
    passwordStore: "Keychain",
    returnKey: "↩",
    showInFileManager: "Show in Finder",
    thisComputer: "this Mac",
    systemSettings: "System Settings",
    storageSettings: {
      label: "Manage Storage",
      url: "x-apple.systempreferences:com.apple.settings.Storage",
    },
    trash: "Trash",
    trayPlace: "the menu bar",
    trayQuit:
      "To quit, click the Instrument icon in the menu bar, then Quit Instrument.",
  },
  windows: {
    altClick: "Alt+Click",
    appIconAlert:
      "The taskbar button flashes when a chat asks you something while you’re in another app.",
    appIconBadge:
      "A dot shows on the taskbar button while a chat is waiting for your answer.",
    adminPasteLine:
      "Command copied. Paste it in PowerShell as administrator, then choose Done.",
    adminPromptWait: "Waiting for Windows",
    appFiles: "AppData",
    commandKey: "ctrlKey",
    computer: "This PC",
    computerKind: "PC",
    deleteKey: "Del",
    // Ctrl+Shift+C is File Explorer's Copy as path. Its Ctrl+D moves to the
    // Recycle Bin as Delete does, so nothing there duplicates.
    files: {
      copyPathKey: { alt: false, key: "c", shift: true },
      cutKey: { alt: false, key: "x", shift: false },
      duplicateKey: null,
      goesBackOnBackspace: true,
      hiddenFilesKey: null,
      infoLabel: "Properties",
      macSelection: false,
      moveHereKey: null,
      parentFolderKey: "altKey",
      previewKey: null,
      renameKey: "F2",
      trashChord: { alt: false, key: "d", shift: false },
      trashKey: { key: "Delete", withCommandKey: false },
    },
    fileManager: "File Explorer",
    freeSpaceWord: "free",
    folderPickerTitle: undefined,
    inFileManager: "File Explorer",
    keyJoiner: "+",
    modifierKeys: {
      alt: "Alt",
      command: "Win",
      control: "Ctrl",
      shift: "Shift",
    },
    passwordStore: null,
    returnKey: "Enter",
    showInFileManager: "Show in File Explorer",
    thisComputer: "this PC",
    systemSettings: "Settings",
    storageSettings: {
      label: "Manage Storage",
      url: "ms-settings:storagesense",
    },
    trash: "Recycle Bin",
    trayPlace: "the system tray",
    trayQuit:
      "To quit, right-click the Instrument icon under ^ on the taskbar, then click Quit Instrument.",
  },
} as const satisfies Record<Os, OsConventions>;

/** The conventions of the system a Node or Electron platform name stands for. */
export function osConventionsFor(platform: string): OsConventions {
  return OS_CONVENTIONS[osOf(platform)];
}

/**
 * What the file manager calls the `n`th new folder in one place, counting
 * from 1: the Finder's "untitled folder 2", File Explorer's "New folder (2)",
 * GNOME Files' "Untitled Folder 2".
 */
export function newFolderName(os: Os, n: number): string {
  switch (os) {
    case "linux": {
      return n === 1 ? "Untitled Folder" : `Untitled Folder ${n}`;
    }
    case "mac": {
      return n === 1 ? "untitled folder" : `untitled folder ${n}`;
    }
    case "windows": {
      return n === 1 ? "New folder" : `New folder (${n})`;
    }
  }
}

/**
 * What the file manager calls the `n`th copy of `stem` made beside it,
 * counting from 1, before the extension goes back on: the Finder's
 * "notes copy 2", File Explorer's "notes - Copy (2)", GNOME Files'
 * "notes (copy 2)".
 */
export function copyName(os: Os, stem: string, n: number): string {
  switch (os) {
    case "linux": {
      return n === 1 ? `${stem} (copy)` : `${stem} (copy ${n})`;
    }
    case "mac": {
      return n === 1 ? `${stem} copy` : `${stem} copy ${n}`;
    }
    case "windows": {
      return n === 1 ? `${stem} - Copy` : `${stem} - Copy (${n})`;
    }
  }
}

/** What kind of disk a Windows drive letter stands for, as the system reports it. */
export type WindowsDriveKind =
  | "fixed"
  | "network"
  | "optical"
  | "ram"
  | "removable"
  | "unknown";

/**
 * A Windows drive the way File Explorer lists it: the disk's label, or what
 * Explorer calls a disk of its kind with none, then the letter, as in
 * "Local Disk (C:)". A mapped network drive is named by its share and server
 * instead. A Mac's volumes and the folders Linux mounts disks at are already
 * named by their labels, which is how the Finder and the Linux file managers
 * show them, so only Windows has a rule of its own.
 */
export function windowsDriveName({
  kind,
  label,
  letter,
  share,
}: {
  kind: WindowsDriveKind;
  label: string;
  /** The drive, as `C:`. */
  letter: string;
  /** Where a network drive leads, as `\\server\share`. */
  share?: string;
}): string {
  const named = (name: string) => `${name} (${letter})`;
  // `\\server\share\folder` is listed as "folder (\\server\share)".
  const segments = share?.replace(/\\+$/, "").split("\\") ?? [];
  const folder = segments.at(-1);
  if (
    kind === "network" &&
    share?.startsWith("\\\\") &&
    segments.length > 3 &&
    folder
  ) {
    return named(`${folder} (${segments.slice(0, -1).join("\\")})`);
  }
  const trimmed = label.trim();
  if (trimmed !== "") {
    return named(trimmed);
  }
  return named(
    {
      fixed: "Local Disk",
      network: "Network Drive",
      optical: "DVD Drive",
      ram: "RAM Disk",
      removable: "USB Drive",
      unknown: "Local Disk",
    }[kind],
  );
}
