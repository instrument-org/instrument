import { type Os } from "@/shared/os-conventions";
import { z } from "zod";

/**
 * The controls a viewer puts in its bar (`instrument.bar.set`), after the
 * viewer's name the app draws at the bar's start. A viewer declares them
 * while it runs, so they can follow what it is doing (a tool picked, an
 * undo with nothing left to undo).
 *
 * A control may name a key (`key`), written with `mod` for ⌘ on a Mac and
 * Ctrl elsewhere: `"mod+z"`, `"shift+mod+z"`, `"b"`. The key is a hint its
 * tooltip shows; the viewer answers its own keys while it has the keyboard,
 * and a key the app binds reaches the app first.
 */

/** The most controls a bar takes; past it the call is refused. */
const MAX_BAR_CONTROLS = 8;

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
function viewerKeyChord(key: string, os: Os): string | undefined {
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

/**
 * A viewer's key as an Electron accelerator, for the control's tooltip to
 * write, or `undefined` for one that doesn't read.
 */
export function viewerKeyAccelerator(key: string, os: Os): string | undefined {
  const chord = viewerKeyChord(key, os);
  if (chord === undefined) {
    return undefined;
  }
  const parts = chord.split("+");
  const name = parts.pop() ?? "";
  const names: Record<Modifier, string> = {
    alt: "Alt",
    ctrl: "Control",
    mod: "CmdOrCtrl",
    shift: "Shift",
  };
  const keyName =
    { pagedown: "PageDown", pageup: "PageUp" }[name] ??
    name.charAt(0).toUpperCase() + name.slice(1);
  return [
    // The chord's own modifiers, which `viewerKeyChord` wrote.
    ...parts.map((part) => names[part as Modifier]),
    keyName,
  ].join("+");
}
