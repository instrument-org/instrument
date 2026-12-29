import type { Toast } from "@/client/lib/toast-list";
import { Component, type RefObject } from "react";

/** How long a card takes to its next size, which is how long the cards under it take to make room (`globals.css`). */
const SIZE_MS = 280;
const SIZE_EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";
/** How long the old words take to go, and the new ones after them to come. */
const OUT_MS = 80;
const IN_MS = 160;
/** How long a spinner's ring takes to close, before its mark fills it. */
const CLOSE_MS = 140;
const BEAT_MS = 300;

/** The parts of a toast's card that stay, go or come one by one. */
const PARTS = {
  action: "[data-action]",
  cancel: "[data-cancel]",
  close: "[data-close-button]",
  description: "[data-description]",
  icon: "[data-icon]",
  line: "[data-line]",
  progress: "[role=progressbar]",
  title: "[data-title]",
};
type PartName = keyof typeof PARTS;
const PART_NAMES = [
  "action",
  "cancel",
  "close",
  "description",
  "icon",
  "line",
  "progress",
  "title",
] as const satisfies readonly PartName[];

/** What stands at the card's right edge, which never moves. */
const AT_RIGHT: ReadonlySet<PartName> = new Set(["action", "cancel", "close"]);

/** A part, and where it is in layout px: across from the card's right edge, down from its top. */
interface Part {
  height: number;
  node: HTMLElement;
  width: number;
  x: number;
  y: number;
}

interface Look {
  height: number;
  parts: Map<PartName, Part>;
  width: number;
}

function lookOf(card: HTMLElement, { copy }: { copy: boolean }): Look {
  const style = getComputedStyle(card);
  const width = Number.parseFloat(style.width);
  const at = card.getBoundingClientRect();
  // The stack scales its older cards, and the window may be zoomed.
  const scale = at.width / width || 1;
  const parts = new Map<PartName, Part>();
  for (const name of PART_NAMES) {
    const node = card.querySelector<HTMLElement>(
      `:scope > [data-face] ${PARTS[name]}`,
    );
    if (node) {
      const box = node.getBoundingClientRect();
      parts.set(name, {
        height: box.height / scale,
        // A copy is the same kind of element, which `cloneNode` doesn't say.
        node: copy ? (node.cloneNode(true) as HTMLElement) : node,
        width: box.width / scale,
        x: (box.left - at.right) / scale,
        y: (box.top - at.top) / scale,
      });
    }
  }
  return { height: Number.parseFloat(style.height), parts, width };
}

/** Whether a part says or shows what it did. A picture has no words to go by. */
function isSame(name: PartName, before: Part, after: Part) {
  return name === "icon"
    ? before.node.innerHTML === after.node.innerHTML
    : name === "progress" || before.node.textContent === after.node.textContent;
}

/**
 * Takes a toast's card from how it stood to how it stands when it is shown
 * again under its id: the card eases to its size from its right edge, the
 * words that changed cross over, and what stayed the same moves with it. Shown
 * again saying just what it said, its mark gives a small beat. How it stood is
 * read before the render that changes it, which only a class's
 * `getSnapshotBeforeUpdate` can do.
 *
 * The card is a box of its own around its face, which is laid out at the new
 * size from the first frame, so easing the card lays nothing else out again.
 */
export class ToastChange extends Component<{
  card: RefObject<HTMLElement | null>;
  toast: Toast;
}> {
  private leaving: HTMLDivElement | null = null;
  /** What is on its way to how the card stands. */
  private moving: Animation[] = [];

  override getSnapshotBeforeUpdate({ toast }: { toast: Toast }): Look | null {
    const card = this.props.card.current;
    return card &&
      toast.showings !== this.props.toast.showings &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? lookOf(card, { copy: true })
      : null;
  }

  override componentDidUpdate(
    { toast: was }: { toast: Toast },
    _state: unknown,
    before: Look | null,
  ) {
    const card = this.props.card.current;
    if (!card || !before) {
      return;
    }
    // Cut short, so what is measured is where things come to rest.
    for (const each of this.moving) {
      each.cancel();
    }
    this.moving = [];
    const after = lookOf(card, { copy: false });
    this.resize(card, before, after);
    this.changeParts(before, after, was);
  }

  override render() {
    return (
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        ref={(node) => {
          this.leaving = node;
        }}
      />
    );
  }

  private changeParts(before: Look, after: Look, was: Toast) {
    const { toast } = this.props;
    const has = (name: PartName) => {
      const [old, next] = [before.parts.get(name), after.parts.get(name)];
      return old && next ? isSame(name, old, next) : old === next;
    };
    const isNextStep = was.kind !== toast.kind || !has("title");
    if (!isNextStep && toast.kind !== "loading" && PART_NAMES.every(has)) {
      this.beat(after);
      return;
    }
    const edge = after.width - before.width;
    for (const name of PART_NAMES) {
      const old = before.parts.get(name);
      const next = after.parts.get(name);
      const ring = next?.node.querySelector<SVGElement>("[data-ring]");
      if (name === "icon" && old && next && ring && isSpinner(was)) {
        this.slide(
          next.node,
          old.x + old.width / 2 - (next.x + next.width / 2),
          old.y + old.height / 2 - (next.y + next.height / 2),
        );
        closeRing(ring);
        continue;
      }
      // A count going up on the same step changes where it is.
      if (old && next && (!isNextStep || isSame(name, old, next))) {
        this.slide(next.node, old.x - next.x, old.y - next.y);
        continue;
      }
      if (old) {
        this.fadeOut(name, old, before.width);
      }
      if (next) {
        this.slide(next.node, AT_RIGHT.has(name) ? 0 : edge, 0);
        this.moving.push(
          next.node.animate(
            { opacity: [0, 1] },
            {
              delay: OUT_MS,
              duration: IN_MS,
              easing: "ease-out",
              fill: "backwards",
            },
          ),
        );
      }
    }
  }

  private beat({ parts }: Look) {
    const mark = parts.get("icon");
    const node = mark?.node ?? this.props.card.current;
    node?.animate(
      [
        { easing: "ease-out", scale: 1 },
        {
          easing: "cubic-bezier(0.34, 1.56, 0.64, 1)",
          offset: 0.32,
          scale: mark ? 1.28 : 1.03,
        },
        { scale: 1 },
      ],
      BEAT_MS,
    );
  }

  /** Leaves a copy of a part where it stood, which fades and is gone. */
  private fadeOut(name: PartName, part: Part, cardWidth: number) {
    const { height, node, width, x, y } = part;
    Object.assign(node.style, {
      height: `${String(height)}px`,
      margin: "0",
      position: "absolute",
      top: `${String(y)}px`,
      width: `${String(Math.ceil(width))}px`,
      // The words go with the card's left edge, as it moves.
      ...(AT_RIGHT.has(name)
        ? { right: `${String(-x - width)}px` }
        : { left: `${String(cardWidth + x)}px` }),
    });
    this.leaving?.append(node);
    const fade = node.animate(
      { opacity: [1, 0] },
      { duration: OUT_MS, easing: "ease-out", fill: "forwards" },
    );
    const gone = () => {
      node.remove();
    };
    fade.addEventListener("finish", gone);
    fade.addEventListener("cancel", gone);
  }

  private resize(card: HTMLElement, before: Look, after: Look) {
    if (before.width === after.width && before.height === after.height) {
      return;
    }
    this.moving.push(
      card.animate(
        {
          height: [`${String(before.height)}px`, `${String(after.height)}px`],
          // No word hangs out of the card while it is on its way.
          overflow: ["clip", "clip"],
          width: [`${String(before.width)}px`, `${String(after.width)}px`],
        },
        { duration: SIZE_MS, easing: SIZE_EASING },
      ),
    );
  }

  /** Brings a part to where it stands from as far off as it was. */
  private slide(node: HTMLElement, x: number, y: number) {
    if (Math.abs(x) >= 0.5 || Math.abs(y) >= 0.5) {
      this.moving.push(
        node.animate(
          { transform: [`translate(${String(x)}px, ${String(y)}px)`, "none"] },
          { duration: SIZE_MS, easing: SIZE_EASING },
        ),
      );
    }
  }
}

const isSpinner = ({ icon, kind, lead }: Toast) =>
  kind === "loading" && icon === undefined && !lead;

/** Closes a mark's ring from a spinner's open one, turning from its color to the mark's, and fills it with the mark. */
function closeRing(ring: SVGElement) {
  ring.animate(
    {
      color: ["var(--toast-fg)", getComputedStyle(ring).color],
      opacity: [1, 1, 0],
      strokeDasharray: ["60 100", "100 100", "100 100"],
      transform: ["rotate(0deg)", "rotate(200deg)", "rotate(270deg)"],
    },
    { duration: CLOSE_MS + 2 * OUT_MS, easing: "ease-out" },
  );
  ring.nextElementSibling?.animate(
    { opacity: [0, 1] },
    { delay: CLOSE_MS, duration: OUT_MS, fill: "backwards" },
  );
}
