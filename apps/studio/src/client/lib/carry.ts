/** How long a thing takes to get from where it was to where it goes. */
export const CARRY_MS = 360;
/** The curve the transcript's motion moves on: quick to answer, slow to land. */
export const CARRY_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
/** How long what left waits for what takes its place, before that just shows. */
const WAIT_MS = 1500;
/** A message taller than this is too much to follow across the screen. */
const TALLEST_PX = 160;

interface Spot {
  left: number;
  top: number;
}

/** Where a message's words, and each file or folder sent with them by its name, stood in the box. */
export interface SentFrom extends Spot {
  chips?: ReadonlyMap<string, Spot>;
}

/**
 * Moves an element to where it stands from where the thing it was stood, so
 * the two read as one: the words in the box and the message they become, the
 * question answered over the box and the same one in the chat. It is the
 * element itself that moves, by a transform, so nothing is copied and there
 * is nothing to take away when it is done or cut short.
 */
export function carry(element: HTMLElement, from: Spot): Animation | undefined {
  const to = element.getBoundingClientRect();
  if (
    to.width === 0 ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return undefined;
  }
  const x = from.left - to.left;
  const y = from.top - to.top;
  return element.animate(
    { transform: [`translate(${String(x)}px, ${String(y)}px)`, "none"] },
    { duration: CARRY_MS, easing: CARRY_EASING },
  );
}

/** Where the words in the reply box under `root` stand. */
export function wordsSpot(root: HTMLElement | null): Spot | undefined {
  const words = root?.querySelector(
    '[data-slot="composer-frame"] [contenteditable] > :first-child',
  );
  const rect = words?.getBoundingClientRect();
  return rect && { left: rect.left, top: rect.top };
}

/** The chips of the files and folders under `root`, by the names they show. */
function chipsIn(root: Element | null | undefined) {
  return [
    ...(root?.querySelectorAll<HTMLElement>("[data-chip-name]") ?? []),
  ].map((chip) => ({ chip, name: chip.dataset.chipName ?? "" }));
}

/** Where what the reply box under `root` holds stands: its words, and the files over them. */
export function sentSpots(root: HTMLElement | null): SentFrom | undefined {
  const words = wordsSpot(root);
  const box = root?.querySelector('[data-slot="composer-attachments"]');
  return (
    words && {
      ...words,
      chips: new Map(
        chipsIn(box).map(({ chip, name }) => {
          const { left, top } = chip.getBoundingClientRect();
          return [name, { left, top }];
        }),
      ),
    }
  );
}

/** Carries each file over the message under `root` from where it stood in the box. */
export function carryChips(
  root: HTMLElement,
  from: ReadonlyMap<string, Spot>,
): void {
  const over = root.querySelector('[data-slot="sent-with-message"]');
  for (const { chip, name } of chipsIn(over)) {
    const spot = from.get(name);
    if (spot) {
      carry(chip, spot);
    }
  }
}

/**
 * Carries the message under `root` from where its words stood in the box, and
 * shows the label under it only once it has landed, so it never passes over
 * it. A long message is left to come up with the rest.
 */
export function carryWords(
  root: HTMLElement,
  words: Spot,
): Animation | undefined {
  const bubble = root.querySelector<HTMLElement>("[data-sent-bubble]");
  const said = bubble?.querySelector('[data-slot="user-message-content"]');
  if (!bubble || !said) {
    return undefined;
  }
  const at = bubble.getBoundingClientRect();
  if (at.height > TALLEST_PX) {
    return undefined;
  }
  const inside = said.getBoundingClientRect();
  const moving = carry(bubble, {
    left: words.left - (inside.left - at.left),
    top: words.top - (inside.top - at.top),
  });
  if (moving) {
    root
      .querySelector("[data-message-label]")
      ?.animate(
        { offset: [0, 0.75, 1], opacity: [0, 0, 1] },
        { duration: CARRY_MS / 0.75 },
      );
  }
  return moving;
}

const left = new Map<
  string,
  { at: number; onTaken?: () => void; spots: Record<string, Spot> }
>();

/**
 * Notes where things stand as they go, for what takes their place to come from
 * (`takeLeft`). `onTaken` is called as it does, for what is still up to go.
 */
export function noteLeft(
  key: string,
  spots: Record<string, Spot | undefined>,
  onTaken?: () => void,
): void {
  const known = Object.entries(spots).flatMap(([name, spot]) =>
    spot ? [[name, { left: spot.left, top: spot.top }] as const] : [],
  );
  left.set(key, {
    at: performance.now(),
    onTaken,
    spots: Object.fromEntries(known),
  });
}

/** Where what left under `key` stood, once, and only while it has just gone. */
export function takeLeft(key: string): Record<string, Spot> | undefined {
  const found = left.get(key);
  left.delete(key);
  if (!found || performance.now() - found.at >= WAIT_MS) {
    return undefined;
  }
  found.onTaken?.();
  return found.spots;
}
