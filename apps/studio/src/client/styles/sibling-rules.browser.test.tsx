import "@/client/components/markdown-editor/markdown-editor.css";

import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

// Chromium keeps, for every `+` and `~` in the stylesheets, which elements to
// restyle when a sibling comes or goes, filed under a class, id or attribute of
// the element on the left. With only a tag or `*` there it is filed under
// "any element", and with only `*`, `:not(...)` or `div` on the right it reaches
// everything. One such rule makes every insertion before a sibling, anywhere in
// the window, restyle all of its parent: a menu's focus guard at the top of the
// body restyles the whole window.

interface Compound {
  /** What each `:is()` and `:where()` in it lists, by its last compound. */
  lists: Compound[][];
  text: string;
}

/** Whether nothing in it narrows it: no class, id or attribute, nor `tag`. */
const isOpen = (compound: Compound, tag: RegExp): boolean =>
  !/[.#[&]/.test(compound.text) &&
  !tag.test(compound.text) &&
  compound.lists.every((list) => list.some((one) => isOpen(one, tag)));

const NO_TAG = /^(?!)/;
const TAG_BUT_DIV = /^(?!div\b)[a-z]/;

/** Whether a selector has a `+` or `~` from any element to every element. */
function isWide(selector: string) {
  let isFound = false;
  // Above 0 inside a `:has(+ ...)` or `:nth-child(2n + 1)`, neither of them one.
  let ignored = 0;
  const tokens =
    selector
      .replaceAll(/\\./g, "x")
      .match(
        /\[[^\]]*\]|:[\w-]+\(|\s*[>+~,]\s*|\s+|[()]|[^\s>+~,()[\]:]+|:+[\w-]+/g,
      ) ?? [];
  let at = 0;
  const readList = (): Compound[] => {
    const list: Compound[] = [];
    let compound: Compound = { lists: [], text: "" };
    let before: Compound | undefined;
    const settle = () => {
      isFound ||=
        before !== undefined &&
        ignored === 0 &&
        isOpen(before, NO_TAG) &&
        isOpen(compound, TAG_BUT_DIV);
      before = undefined;
    };
    for (; at < tokens.length && tokens[at] !== ")"; at += 1) {
      const token = tokens[at] ?? "";
      const sign = token.trim();
      if (token.endsWith("(")) {
        const isList = /^:(?:is|where)\($/.test(token);
        at += 1;
        ignored += isList ? 0 : 1;
        const inner = readList();
        ignored -= isList ? 0 : 1;
        if (isList) {
          compound.lists.push(inner);
        }
      } else if (/^[>+~,]?$/.test(sign)) {
        settle();
        if (sign === ",") {
          list.push(compound);
        }
        before = sign === "+" || sign === "~" ? compound : undefined;
        compound = { lists: [], text: "" };
      } else if (!token.startsWith(":")) {
        compound.text += token;
      }
    }
    settle();
    return [...list, compound];
  };
  readList();
  return isFound;
}

it.each([
  ["h2 + *", true],
  [".prose :where(h2 + *):not(:where(.plain *))", true],
  [".rows > * + *", true],
  [".prose :is(h1, h2) + :not(:is(h1, h2))", true],
  [".doc > :where(.table, blockquote) + *", true],
  [".rows > :not(:first-child)", false],
  [".rows > :nth-child(2n + 1)", false],
  [".doc > :where(.table, .quote) + *", false],
  ["h2 + p", false],
  [".row:has(+ *)", false],
])("reads %s", (selector, expected) => {
  expect(isWide(selector)).toBe(expected);
});

function selectorsOf(rules: CSSRuleList): string[] {
  return [...rules].flatMap((rule) => [
    ...(rule instanceof CSSStyleRule ? [rule.selectorText] : []),
    ...(rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule
      ? selectorsOf(rule.cssRules)
      : []),
  ]);
}

const allSelectors = () =>
  [...document.styleSheets].flatMap((sheet) => selectorsOf(sheet.cssRules));

it("has no sibling rule that restyles all of a parent as an element comes or goes", async () => {
  await renderInBrowser(<div />);

  expect(
    allSelectors().filter(isWide),
    "Use `> :not(:first-child)`, or give one side of the `+` a class.",
  ).toEqual([]);
});

it("has no rule that restyles the whole window as an attribute of the root changes", async () => {
  await renderInBrowser(<div />);

  expect(
    allSelectors().filter((selector) =>
      /(?:^|, )(?::root|html|body)\S+ \*(?:$|,)/.test(selector),
    ),
    "Name what the rule is for, as `:root[data-overlay-open] #window-drag-cover` does.",
  ).toEqual([]);
});

it("keeps the scroll lock's width on the body, where setting it restyles nothing else", async () => {
  const { container } = await renderInBrowser(<div />);
  const name = "--removed-body-scroll-bar-size";
  document.body.style.setProperty(name, "15px");
  try {
    expect(getComputedStyle(container).getPropertyValue(name)).toBe("");
  } finally {
    document.body.style.removeProperty(name);
  }
});
