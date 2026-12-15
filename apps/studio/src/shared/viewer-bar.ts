import { type Os } from "@/shared/os-conventions";
import { resolveAccelerator, SHORTCUTS } from "@/shared/shortcuts";
import {
  WINDOW_MENU_SHORTCUTS,
  WINDOW_SHORTCUT_ALIASES,
  WINDOW_SHORTCUTS,
} from "@/shared/window-shortcuts";
import { z } from "zod";

/**
 * The controls a viewer puts in its bar (`instrument.bar.set`), after the
 * viewer's name the app draws at the bar's start. A viewer declares them
 * while it runs, so they can follow what it is doing (a tool picked, an
 * undo with nothing left to undo).
 *
 * A control may name a key (`key`), written with `mod` for ⌘ on a Mac and
 * Ctrl elsewhere: `"mod+z"`, `"shift+mod+z"`, `"b"`. Keys work while the
 * viewer has the keyboard. One the app or the system answers is refused: the
 * control stays, without its key, and the viewer is told in the answer to
 * its call. The person never sees a refusal.
 */

/** The most controls a bar takes; past it the call is refused. */
export const MAX_BAR_CONTROLS = 8;

/** Labels the bar's own menu uses, which a control can't take. */
const RESERVED_LABELS = new Set(["default", "details", "improve", "no viewer"]);

const KeySchema = z.string().max(32);
const LabelSchema = z.string().trim().min(1).max(24);

const ViewerBarControlSchema = z.discriminatedUnion("kind", [
  z.object({
    disabled: z.boolean().optional(),
    id: z.string().min(1).max(64),
    key: KeySchema.optional(),
    kind: z.literal("button"),
    label: LabelSchema,
  }),
  z.object({
    disabled: z.boolean().optional(),
    id: z.string().min(1).max(64),
    key: KeySchema.optional(),
    kind: z.literal("toggle"),
    label: LabelSchema,
    pressed: z.boolean(),
  }),
  z.object({
    disabled: z.boolean().optional(),
    id: z.string().min(1).max(64),
    kind: z.literal("segmented"),
    label: LabelSchema,
    options: z
      .array(
        z.object({
          key: KeySchema.optional(),
          label: LabelSchema,
          value: z.string().min(1).max(64),
        }),
      )
      .min(2)
      .max(6),
    value: z.string(),
  }),
]);

export type ViewerBarControl = z.output<typeof ViewerBarControlSchema>;

export const ViewerBarControlsSchema = z
  .array(ViewerBarControlSchema)
  .max(MAX_BAR_CONTROLS);

/** A key the bar answers while the viewer has the keyboard: a chord, and the press it stands for. */
export interface ViewerBarKey {
  chord: string;
  id: string;
  /** The segment it picks, for a segmented control's option. */
  value?: string;
}

/** What `bar.set` answers: what was refused, and the keys the viewer's frame listens for. */
export interface ViewerBarAnswer {
  keys: ViewerBarKey[];
  refused: { id: string; key?: string; reason: string }[];
}

const MODIFIER_ORDER = ["alt", "ctrl", "mod", "shift"] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];

/** Key names a viewer may use, besides one printable character. */
const NAMED_KEYS = new Set([
  "backspace",
  "delete",
  "down",
  "end",
  "enter",
  "escape",
  "home",
  "left",
  "pagedown",
  "pageup",
  "right",
  "space",
  "tab",
  "up",
  ...Array.from({ length: 12 }, (_, n) => `f${String(n + 1)}`),
]);

/** A chord written one way everywhere: the modifiers in a fixed order, then the key, lowercase. */
function chordOf(modifiers: ReadonlySet<Modifier>, key: string): string {
  return [...MODIFIER_ORDER.filter((each) => modifiers.has(each)), key].join(
    "+",
  );
}

/**
 * A viewer's key as a chord, or `undefined` for one that doesn't read. Off a
 * Mac, `ctrl` is `mod`: there is one Control key.
 */
export function viewerKeyChord(key: string, os: Os): string | undefined {
  const parts = key.toLowerCase().split("+");
  const name = parts.pop();
  if (name === undefined || (name.length !== 1 && !NAMED_KEYS.has(name))) {
    return undefined;
  }
  const modifiers = new Set<Modifier>();
  for (const part of parts) {
    const modifier = part === "option" ? "alt" : part;
    if (!(MODIFIER_ORDER as readonly string[]).includes(modifier)) {
      return undefined;
    }
    modifiers.add(
      os !== "mac" && modifier === "ctrl" ? "mod" : (modifier as Modifier),
    );
  }
  return chordOf(modifiers, name);
}

/** Electron's names for keys, as a viewer's key names them. */
const ELECTRON_KEYS: Record<string, string | undefined> = {
  esc: "escape",
  plus: "+",
  return: "enter",
};

/** The chords an Electron accelerator stands for on `os`: one, or one per key of a range (`1…9`). */
function acceleratorChords(accelerator: string, os: Os): string[] {
  const parts = accelerator.split("+");
  const name = parts.pop()?.toLowerCase() ?? "";
  const modifiers = new Set<Modifier>();
  for (const part of parts) {
    switch (part) {
      case "Alt":
      case "Option": {
        modifiers.add("alt");
        break;
      }
      case "Cmd":
      case "CmdOrCtrl":
      case "Command":
      case "Meta":
      case "Super": {
        modifiers.add(part === "CmdOrCtrl" || os === "mac" ? "mod" : "ctrl");
        break;
      }
      case "Control":
      case "Ctrl": {
        modifiers.add(os === "mac" ? "ctrl" : "mod");
        break;
      }
      case "Shift": {
        modifiers.add("shift");
        break;
      }
    }
  }
  const range = /^(\d)…(\d)$/.exec(name);
  const keys = range
    ? Array.from({ length: Number(range[2]) - Number(range[1]) + 1 }, (_, n) =>
        String(Number(range[1]) + n),
      )
    : [ELECTRON_KEYS[name] ?? name];
  return keys.map((key) => chordOf(modifiers, key));
}

/** Keys the system answers whatever app is in front. */
const SYSTEM_KEYS: Record<Os, string[]> = {
  linux: ["Alt+F4", "Alt+Tab", "Super+L"],
  mac: [
    "Command+Q",
    "Command+H",
    "Alt+Command+H",
    "Command+M",
    "Command+Tab",
    "Command+Space",
    "Command+`",
    "Command+=",
    "Control+Command+Q",
  ],
  windows: ["Alt+F4", "Alt+Tab", "Super+L"],
};

/** Every chord the app or the system keeps on `os`, which no viewer may take. */
export function reservedChords(os: Os): Set<string> {
  const isMac = os === "mac";
  const accelerators = [
    ...Object.values(SHORTCUTS).map((each) => each.accelerator),
    ...Object.values(WINDOW_SHORTCUTS).map((each) => each.accelerator),
    ...Object.values(WINDOW_MENU_SHORTCUTS).map((each) => each.accelerator),
  ].map((accelerator) => resolveAccelerator(accelerator, { isMac }));
  for (const alias of WINDOW_SHORTCUT_ALIASES) {
    const accelerator = isMac
      ? alias.accelerator.darwin
      : alias.accelerator.default;
    if (accelerator !== undefined) {
      accelerators.push(accelerator);
    }
  }
  return new Set(
    [...accelerators, ...SYSTEM_KEYS[os]].flatMap((accelerator) =>
      acceleratorChords(accelerator, os),
    ),
  );
}

/**
 * Checks a viewer's bar: a control whose label the bar's own menu uses is
 * left out, and a key that doesn't read, that the app or system keeps, or
 * that an earlier control took, is dropped from its control. Answers the
 * controls to draw and what the viewer is told.
 */
export function checkBarControls(
  controls: ViewerBarControl[],
  os: Os,
): ViewerBarAnswer & { controls: ViewerBarControl[] } {
  const reserved = reservedChords(os);
  const taken = new Set<string>();
  const refused: ViewerBarAnswer["refused"] = [];
  const keys: ViewerBarKey[] = [];
  const claim = (id: string, key: string, value?: string) => {
    const chord = viewerKeyChord(key, os);
    const reason =
      chord === undefined
        ? "unreadable key"
        : reserved.has(chord)
          ? "key kept by the app or system"
          : taken.has(chord)
            ? "key already taken"
            : undefined;
    if (reason !== undefined || chord === undefined) {
      refused.push({ id, key, reason: reason ?? "unreadable key" });
      return false;
    }
    taken.add(chord);
    keys.push({ chord, id, ...(value === undefined ? {} : { value }) });
    return true;
  };
  const kept = controls.flatMap((control): ViewerBarControl[] => {
    if (RESERVED_LABELS.has(control.label.toLowerCase())) {
      refused.push({ id: control.id, reason: "label used by the bar" });
      return [];
    }
    if (control.kind === "segmented") {
      return [
        {
          ...control,
          options: control.options.map((option) => {
            if (option.key === undefined) {
              return option;
            }
            if (claim(control.id, option.key, option.value)) {
              return option;
            }
            const { key: _key, ...rest } = option;
            return rest;
          }),
        },
      ];
    }
    if (control.key === undefined || claim(control.id, control.key)) {
      return [control];
    }
    const { key: _key, ...rest } = control;
    return [rest];
  });
  return { controls: kept, keys, refused };
}

/** A viewer's key as an Electron accelerator, for the app's tooltips to write. */
export function viewerKeyAccelerator(chord: string): string {
  const parts = chord.split("+");
  const key = parts.pop() ?? "";
  const names: Record<Modifier, string> = {
    alt: "Alt",
    ctrl: "Control",
    mod: "CmdOrCtrl",
    shift: "Shift",
  };
  const keyName =
    { pagedown: "PageDown", pageup: "PageUp" }[key] ??
    key.charAt(0).toUpperCase() + key.slice(1);
  return [
    // The chord's own modifiers, which `viewerKeyChord` wrote.
    ...parts.map((part) => names[part as Modifier]),
    keyName,
  ].join("+");
}
