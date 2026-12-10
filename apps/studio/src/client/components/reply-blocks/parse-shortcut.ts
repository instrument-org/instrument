/**
 * Modifiers as a reply writes them, as Electron names them. A Mac's command
 * key is `CmdOrCtrl`, so a shortcut written for a Mac reads as Ctrl on
 * Windows and Linux, as the app's own shortcuts do.
 */
const MODIFIERS: Record<string, string | undefined> = {
  alt: "Alt",
  cmd: "CmdOrCtrl",
  command: "CmdOrCtrl",
  control: "Control",
  ctrl: "Control",
  opt: "Alt",
  option: "Alt",
  shift: "Shift",
  super: "Super",
  win: "Super",
  "⇧": "Shift",
  "⌃": "Control",
  "⌘": "CmdOrCtrl",
  "⌥": "Alt",
};

/** Keys with a name, as a reply writes them, as Electron names them. */
const NAMED_KEYS: Record<string, string | undefined> = {
  backspace: "Backspace",
  del: "Delete",
  delete: "Delete",
  down: "Down",
  end: "End",
  enter: "Return",
  esc: "Esc",
  escape: "Esc",
  home: "Home",
  left: "Left",
  pagedown: "PageDown",
  pageup: "PageUp",
  return: "Return",
  right: "Right",
  space: "Space",
  tab: "Tab",
  up: "Up",
  "←": "Left",
  "↑": "Up",
  "→": "Right",
  "↓": "Down",
  "↩": "Return",
  "⌫": "Backspace",
  "⎋": "Esc",
};

/**
 * Keys that are a shortcut written alone. Delete and the arrows are left
 * out: alone in code they are as often a button's label or a word.
 */
const ALONE = new Set(["Esc", "Return", "Space", "Tab"]);

const keyOf = (written: string): string | undefined => {
  const named = NAMED_KEYS[written.toLowerCase()];
  if (named) {
    return named;
  }
  if (/^f(?:[1-9]|1\d|2[0-4])$/i.test(written)) {
    return written.toUpperCase();
  }
  // One character: a letter, a digit or punctuation, never a space.
  return /^\S$/u.test(written) ? written.toUpperCase() : undefined;
};

/**
 * The Electron accelerator a code span's words write, when they are a
 * shortcut and nothing else: modifiers joined by `+` (`Cmd+Shift+4`,
 * `Ctrl + C`) or run together as symbols (`⇧⌘4`), then one key; or one of a
 * few keys written alone (`Esc`). Undefined for anything else, so `Shift`,
 * `Z` or `a+b` stay code.
 */
export function shortcutAccelerator(text: string): string | undefined {
  const written = text.trim();
  if (written === "" || written.length > 40) {
    return undefined;
  }
  let parts: string[];
  if (written.includes("+") && written !== "+") {
    parts = written.split(/\s*\+\s*/);
    // `Cmd++` names the plus key.
    if (parts.at(-1) === "" && parts.at(-2) === "") {
      parts = [...parts.slice(0, -2), "+"];
    }
  } else {
    const symbols = /^([⌘⇧⌥⌃]*)(.+)$/u.exec(written);
    // The modifier symbols are one UTF-16 unit each.
    parts = [...(symbols?.[1] ?? "").split(""), symbols?.[2] ?? ""];
  }

  const modifiers: string[] = [];
  for (const part of parts.slice(0, -1)) {
    const modifier = MODIFIERS[part.toLowerCase()];
    if (!modifier) {
      return undefined;
    }
    if (!modifiers.includes(modifier)) {
      modifiers.push(modifier);
    }
  }
  const key = keyOf(parts.at(-1) ?? "");
  if (!key || (modifiers.length === 0 && !ALONE.has(key))) {
    return undefined;
  }
  return [...modifiers, key === "+" ? "Plus" : key].join("+");
}
