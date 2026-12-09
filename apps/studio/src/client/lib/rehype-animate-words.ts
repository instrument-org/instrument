/**
 * Wraps each word of rendered markdown in a span the stylesheet fades in.
 *
 * The animation is not driven from here: a span animates because it just
 * mounted, and React mounts the spans holding words that were not in the
 * previous parse. Words already on screen keep their position in the parent's
 * child list, so they keep their identity and sit still. A word mounted again
 * because the markup around it changed is marked as already shown; see
 * `rehypeAnimateWords`.
 *
 * That is also why the split is per word and not per arriving delta. Delta size
 * is the provider's business and runs from one token to forty, and a span per
 * delta makes a large one animate as a single slab.
 *
 * Whitespace stays outside the spans, as the plain text nodes it already was,
 * so line breaking is exactly what it would have been without the split. The
 * spans themselves stay inline and the stylesheet animates only their opacity,
 * which means a word occupies its final box from the first frame and never
 * nudges the words already beside it. Anything that moved the text as it
 * arrived (a transform, `display: inline-block`, an animated width) would fight
 * the reflow that appending to a paragraph already causes.
 */

// Text inside these is either not prose or is about to be parsed by something
// that needs it whole: `pre` reaches a component that reads its code as a
// string, and the math elements are what KaTeX consumes. A `code` outside a
// `pre` is a code span, plain inline markup, and its words are wrapped like any
// others; the stylesheet fades its frame in with them.
const OPAQUE_TAGS = new Set([
  "annotation",
  "math",
  "pre",
  "script",
  "style",
  "svg",
]);

// `@types/hast` is not a dependency here, and this reads three fields, so it
// describes the nodes structurally rather than pulling the tree's full types in.
interface HastNode {
  children?: HastNode[];
  properties?: Record<string, unknown>;
  tagName?: string;
  type: string;
  value?: string;
}

/** How long after a word is first drawn its fade has surely finished. */
const FADED_MS = 400;

/**
 * When the word or code span under `key` was first drawn, `now` for one never
 * drawn before.
 */
type FirstDrawn = (key: string, now: number) => number;

const drawnByScope = new Map<string, Map<string, number>>();
const SCOPES_MAX = 32;

/**
 * When each word of one block of one message was first drawn, for
 * {@link rehypeAnimateWords}. Kept outside React, so a word whose element is
 * mounted again is still known.
 */
export function firstDrawnIn(scope: string): FirstDrawn {
  let drawn = drawnByScope.get(scope);
  if (!drawn) {
    if (drawnByScope.size >= SCOPES_MAX) {
      drawnByScope.delete(drawnByScope.keys().next().value ?? "");
    }
    drawn = new Map();
    drawnByScope.set(scope, drawn);
  }
  const known = drawn;
  return (key, now) => {
    const at = known.get(key);
    if (at !== undefined) {
      return at;
    }
    known.set(key, now);
    return now;
  };
}

/**
 * Runs last in the rehype chain, so that everything working from the text of a
 * node -- raw HTML re-parsed by `rehype-raw`, formulas read by `rehype-katex`
 * -- has already had it whole.
 *
 * A word's element is mounted again whenever the markup around it changes
 * shape: a link's words drawn as plain text until its address closes, a list
 * that turns loose, a line that turns out to be a heading. Given `firstDrawn`,
 * a word drawn long enough ago to have faded in is marked `"shown"` rather than
 * `""`, so mounting it again leaves it as it is. A word is told by its text and
 * how many times the same text came before it, which the markup around it does
 * not change.
 */
export function rehypeAnimateWords(options?: { firstDrawn?: FirstDrawn }) {
  return (tree: HastNode): void => {
    const firstDrawn = options?.firstDrawn;
    const now = performance.now();
    const seen = new Map<string, number>();
    const state = (piece: string): "" | "shown" => {
      if (!firstDrawn) {
        return "";
      }
      const count = seen.get(piece) ?? 0;
      seen.set(piece, count + 1);
      return now - firstDrawn(`${count}:${piece}`, now) >= FADED_MS
        ? "shown"
        : "";
    };
    animateChildren(tree, state);
  };
}

function animateChildren(
  node: HastNode,
  state: (piece: string) => "" | "shown",
): void {
  if (!node.children) {
    return;
  }

  const next: HastNode[] = [];
  for (const child of node.children) {
    if (child.type === "text") {
      next.push(...splitIntoWords(child.value ?? "", state));
      continue;
    }
    if (child.type === "element" && !OPAQUE_TAGS.has(child.tagName ?? "")) {
      if (child.tagName === "code") {
        // A code span's frame fades with its first word, once.
        child.properties = {
          ...child.properties,
          dataStreamFrame: state("\u0000code"),
        };
      }
      animateChildren(child, state);
    }
    next.push(child);
  }
  node.children = next;
}

function splitIntoWords(
  value: string,
  state: (piece: string) => "" | "shown",
): HastNode[] {
  const nodes: HastNode[] = [];
  for (const piece of value.split(/(\s+)/)) {
    if (piece === "") {
      continue;
    }
    nodes.push(
      /^\s+$/.test(piece)
        ? { type: "text", value: piece }
        : {
            children: [{ type: "text", value: piece }],
            properties: { dataStreamWord: state(piece) },
            tagName: "span",
            type: "element",
          },
    );
  }
  return nodes;
}
