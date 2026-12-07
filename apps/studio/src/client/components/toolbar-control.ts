import { cn } from "@/client/lib/utils";

// A control on a tab's bar: 28px tall and plain, its glyph a share of the
// ink with no fill until hover, or while its menu is open, as the chat's head
// and a new tab draw theirs. The hover is restated with `not-disabled:` so it
// replaces the one each primitive (button, select trigger) brings.
export const TOOLBAR_CONTROL_CLASSNAME =
  "shrink-0 rounded-md text-foreground/60 outline-none not-disabled:hover:bg-foreground/8 not-disabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:text-foreground/25 data-[state=open]:bg-foreground/8 data-[state=open]:text-foreground";

// The square, icon-only member of that family.
export const TOOLBAR_ICON_BUTTON_CLASSNAME = cn(
  TOOLBAR_CONTROL_CLASSNAME,
  "grid size-7 place-items-center",
);

// A field on a tab's bar, the one filled box on it: the address, or a
// search. Its fill is a solid shade of the bar's own ground, named as
// `--field-fill` so what covers words at its end paints the same color, and
// while it has the caret it takes the card's color with a firmer edge.
export const TOOLBAR_FIELD_CLASSNAME =
  "h-7 rounded-lg bg-(--field-fill) ring-1 ring-foreground/[0.07] ring-inset [--field-fill:color-mix(in_oklab,var(--foreground)_4.5%,var(--background))] focus-within:ring-foreground/25 focus-within:[--field-fill:var(--card)]";

// The one outlined word button that ends a bar (Chat, Feedback, a
// viewer's Extract, the preview's Open): a hairline ring and no fill until
// hover.
export const TOOLBAR_OUTLINED_BUTTON_CLASSNAME =
  "flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-foreground/75 ring-1 ring-foreground/12 ring-inset hover:bg-foreground/5 hover:text-foreground";

// Where you are, set in words on a tab's bar the way a chat's title is: no
// box at rest, and the field's box under the pointer, which says the words
// are one thing to press.
export const TOOLBAR_WORDS_CLASSNAME =
  "h-8 rounded-lg ring-foreground/[0.07] ring-inset [--field-fill:color-mix(in_oklab,var(--foreground)_4.5%,var(--background))] hover:bg-(--field-fill) hover:ring-1";
