import { describe, expect, it } from "vitest";

import {
  copyName,
  newFolderName,
  type Os,
  OS_CONVENTIONS,
  osOf,
  windowsDriveName,
} from "./os-conventions";

const OSES: Os[] = ["mac", "windows", "linux"];

describe("OS_CONVENTIONS", () => {
  it("holds each system's words and keys", () => {
    expect(OS_CONVENTIONS).toMatchInlineSnapshot(`
      {
        "linux": {
          "adminPasteLine": "Command copied. Paste it in a terminal, then choose Done.",
          "adminPromptWait": "Waiting for the system",
          "altClick": "Alt+Click",
          "appFiles": ".config and .local/share",
          "appIconAlert": "The window asks for your attention when a chat asks you something while you’re in another app.",
          "appIconBadge": null,
          "commandKey": "ctrlKey",
          "computer": "This Computer",
          "computerKind": "computer",
          "deleteKey": "Del",
          "fileManager": "File Manager",
          "files": {
            "copyPathKey": null,
            "cutKey": {
              "alt": false,
              "key": "x",
              "shift": false,
            },
            "duplicateKey": null,
            "goesBackOnBackspace": false,
            "hiddenFilesKey": {
              "code": "KeyH",
              "shift": false,
            },
            "infoLabel": "Properties",
            "macSelection": false,
            "moveHereKey": null,
            "parentFolderKey": "altKey",
            "previewKey": null,
            "renameKey": "F2",
            "trashChord": null,
            "trashKey": {
              "key": "Delete",
              "withCommandKey": false,
            },
          },
          "folderPickerTitle": "Select Folder",
          "freeSpaceWord": "free",
          "inFileManager": "your file manager",
          "keyJoiner": "+",
          "modifierKeys": {
            "alt": "Alt",
            "command": "Super",
            "control": "Ctrl",
            "shift": "Shift",
          },
          "passwordStore": null,
          "returnKey": "Enter",
          "showInFileManager": "Show in File Manager",
          "storageSettings": null,
          "systemSettings": "Settings",
          "thisComputer": "this computer",
          "trash": "Trash",
          "trayPlace": "the system tray",
          "trayQuit": "To quit, click the Instrument icon in the system tray, then Quit Instrument.",
        },
        "mac": {
          "adminPasteLine": "Command copied. Paste it in Terminal, then choose Done.",
          "adminPromptWait": "Waiting for your password in macOS",
          "altClick": "⌥ Click",
          "appFiles": "Library",
          "appIconAlert": "The Dock icon bounces when a chat asks you something while you’re in another app.",
          "appIconBadge": "The Dock icon shows how many chats are waiting for your answer.",
          "commandKey": "metaKey",
          "computer": "This Mac",
          "computerKind": "Mac",
          "deleteKey": "⌫",
          "fileManager": "Finder",
          "files": {
            "copyPathKey": {
              "alt": true,
              "key": "c",
              "shift": false,
            },
            "cutKey": null,
            "duplicateKey": {
              "alt": false,
              "key": "d",
              "shift": false,
            },
            "goesBackOnBackspace": false,
            "hiddenFilesKey": {
              "code": "Period",
              "shift": true,
            },
            "infoLabel": "Info",
            "macSelection": true,
            "moveHereKey": {
              "alt": true,
              "key": "v",
              "shift": false,
            },
            "parentFolderKey": "metaKey",
            "previewKey": {
              "alt": false,
              "key": "y",
              "shift": false,
            },
            "renameKey": "Enter",
            "trashChord": null,
            "trashKey": {
              "key": "Backspace",
              "withCommandKey": true,
            },
          },
          "folderPickerTitle": undefined,
          "freeSpaceWord": "available",
          "inFileManager": "Finder",
          "keyJoiner": "",
          "modifierKeys": {
            "alt": "⌥",
            "command": "⌘",
            "control": "⌃",
            "shift": "⇧",
          },
          "passwordStore": "Keychain",
          "returnKey": "↩",
          "showInFileManager": "Show in Finder",
          "storageSettings": {
            "label": "Manage Storage",
            "url": "x-apple.systempreferences:com.apple.settings.Storage",
          },
          "systemSettings": "System Settings",
          "thisComputer": "this Mac",
          "trash": "Trash",
          "trayPlace": "the menu bar",
          "trayQuit": "To quit, click the Instrument icon in the menu bar, then Quit Instrument.",
        },
        "windows": {
          "adminPasteLine": "Command copied. Paste it in PowerShell as administrator, then choose Done.",
          "adminPromptWait": "Waiting for Windows",
          "altClick": "Alt+Click",
          "appFiles": "AppData",
          "appIconAlert": "The taskbar button flashes when a chat asks you something while you’re in another app.",
          "appIconBadge": "A dot shows on the taskbar button while a chat is waiting for your answer.",
          "commandKey": "ctrlKey",
          "computer": "This PC",
          "computerKind": "PC",
          "deleteKey": "Del",
          "fileManager": "File Explorer",
          "files": {
            "copyPathKey": {
              "alt": false,
              "key": "c",
              "shift": true,
            },
            "cutKey": {
              "alt": false,
              "key": "x",
              "shift": false,
            },
            "duplicateKey": null,
            "goesBackOnBackspace": true,
            "hiddenFilesKey": null,
            "infoLabel": "Properties",
            "macSelection": false,
            "moveHereKey": null,
            "parentFolderKey": "altKey",
            "previewKey": null,
            "renameKey": "F2",
            "trashChord": {
              "alt": false,
              "key": "d",
              "shift": false,
            },
            "trashKey": {
              "key": "Delete",
              "withCommandKey": false,
            },
          },
          "folderPickerTitle": undefined,
          "freeSpaceWord": "free",
          "inFileManager": "File Explorer",
          "keyJoiner": "+",
          "modifierKeys": {
            "alt": "Alt",
            "command": "Win",
            "control": "Ctrl",
            "shift": "Shift",
          },
          "passwordStore": null,
          "returnKey": "Enter",
          "showInFileManager": "Show in File Explorer",
          "storageSettings": {
            "label": "Manage Storage",
            "url": "ms-settings:storagesense",
          },
          "systemSettings": "Settings",
          "thisComputer": "this PC",
          "trash": "Recycle Bin",
          "trayPlace": "the system tray",
          "trayQuit": "To quit, right-click the Instrument icon under ^ on the taskbar, then click Quit Instrument.",
        },
      }
    `);
  });
});

describe("osOf", () => {
  it.each([
    ["darwin", "mac"],
    ["win32", "windows"],
    ["linux", "linux"],
    ["freebsd", "linux"],
  ])("reads %s as %s", (platform, os) => {
    expect(osOf(platform)).toBe(os);
  });
});

describe("the names the file manager gives", () => {
  it("counts new folders and copies the way each system's does", () => {
    expect(
      OSES.map(
        (os) =>
          `${os}: ${[1, 2, 3].map((n) => newFolderName(os, n)).join(", ")} | ${[
            1, 2,
          ]
            .map((n) => `${copyName(os, "notes", n)}.txt`)
            .join(", ")}`,
      ),
    ).toMatchInlineSnapshot(`
      [
        "mac: untitled folder, untitled folder 2, untitled folder 3 | notes copy.txt, notes copy 2.txt",
        "windows: New folder, New folder (2), New folder (3) | notes - Copy.txt, notes - Copy (2).txt",
        "linux: Untitled Folder, Untitled Folder 2, Untitled Folder 3 | notes (copy).txt, notes (copy 2).txt",
      ]
    `);
  });
});

describe("windowsDriveName", () => {
  it("names a drive the way File Explorer lists it", () => {
    expect([
      windowsDriveName({ kind: "fixed", label: "", letter: "C:" }),
      windowsDriveName({ kind: "fixed", label: "Data", letter: "D:" }),
      windowsDriveName({ kind: "removable", label: " ", letter: "E:" }),
      windowsDriveName({ kind: "removable", label: "KINGSTON", letter: "F:" }),
      windowsDriveName({ kind: "optical", label: "", letter: "G:" }),
      windowsDriveName({
        kind: "network",
        label: "",
        letter: "Z:",
        share: "\\\\nas\\Public",
      }),
      windowsDriveName({
        kind: "network",
        label: "",
        letter: "Y:",
        share: "\\\\nas\\media\\Movies\\",
      }),
      windowsDriveName({ kind: "network", label: "", letter: "X:" }),
    ]).toMatchInlineSnapshot(`
      [
        "Local Disk (C:)",
        "Data (D:)",
        "USB Drive (E:)",
        "KINGSTON (F:)",
        "DVD Drive (G:)",
        "Public (\\\\nas) (Z:)",
        "Movies (\\\\nas\\media) (Y:)",
        "Network Drive (X:)",
      ]
    `);
  });
});
