// Fails when a `:has()` in the app's stylesheet is written so that Chromium can
// end up restyling the whole window each time an element is inserted, which a
// streaming reply does every frame.
//
//   node apps/studio/scripts/check-has-selectors.ts [built.css]
//
// Two shapes do it.
//
// The first: a compound that carries `:has()` and names no class, id or
// attribute (`div:first-child:has(pre)`, `:root:has(dialog)`), with a
// descendant or `~` combinator somewhere to its right. Matching the rule's
// subject walks its ancestors, the bare compound is tried on each of them, and
// every one it is tried on is marked as depending on what it contains, up to
// the root. A Tailwind `group-has-*` with `[&>*]` makes such a mark mean
// "restyle everything under this element", and a `:has()` argument any element
// can match (`:has(+ *)`) makes every insert count. The app's sheet has the
// second, and one class anywhere in the app brings the first, so a rule of this
// shape is refused whether or not that class is there. With both in the sheet,
// `.prose-custom > div:first-child:has(pre) pre` restyled about 1,300 elements
// per streamed word where the same rule without `:has(pre)` restyles 60.
//
// A `:has()` whose argument reaches siblings only (`:has(+ * + *:hover)`)
// passes: an insert inside a sibling is not something it depends on.
//
// The second: a rule with `:has()` whose last compound names nothing
// (`.panel:has(.dot) > :not(.dot)`, `.card:has(img) *`). For an insert under
// any element a `:has()` depends on, Chromium restyles what the last compound
// of every `:has()` rule could match, whichever rule marked the element. The
// window's own wrappers are marked, by rules that are fine, so one such rule
// restyles the whole window per streamed word wherever it was meant for. A
// `data-slot` is no better than nothing there: Chromium goes by an
// attribute's name and not its value, and most of the window has one.
//
// What it cannot see: a class, id or attribute that every wrapper on the path
// to the root also has anchors nothing, and passes here. The browser test
// `streamed-insert-restyle.browser.test.tsx` counts what each word of a
// streamed reply restyles under the app's real sheet, whatever the cause.
import fs from "node:fs";
import postcss from "postcss";
import selectorParser from "postcss-selector-parser";

import { compileAppCss } from "./check-shadowed-css.ts";

type Compound = { nodes: selectorParser.Node[]; walked: boolean };

/** A selector's compounds, each with whether a descendant or `~` combinator sits to its right. */
function compoundsOf(
  selector: selectorParser.Selector,
  walkedOutside: boolean,
) {
  const compounds: Compound[] = [{ nodes: [], walked: walkedOutside }];
  for (const node of selector.nodes) {
    if (node.type !== "combinator") {
      compounds.at(-1)?.nodes.push(node);
      continue;
    }
    if (node.value.trim() === "" || node.value.trim() === "~") {
      for (const compound of compounds) compound.walked = true;
    }
    compounds.push({ nodes: [], walked: walkedOutside });
  }
  return compounds;
}

const named = (node: selectorParser.Pseudo, ...names: string[]) =>
  names.includes(node.value.toLowerCase());

/** Whether a compound names a class, id or attribute, in itself or in every branch of an `:is()` or `:where()`. */
function anchored(nodes: selectorParser.Node[]): boolean {
  return nodes.some(
    (node) =>
      node.type === "class" ||
      node.type === "id" ||
      node.type === "attribute" ||
      (node.type === "pseudo" &&
        named(node, ":is", ":where") &&
        node.nodes.length > 0 &&
        node.nodes.every((branch) => anchored(branch.nodes))),
  );
}

/** Whether every branch of a `:has()` argument starts at a sibling and never goes inside one. */
function reachesSiblingsOnly(has: selectorParser.Pseudo) {
  return has.nodes.every((branch) => {
    const combinators = branch.nodes.filter(
      (node) => node.type === "combinator",
    );
    return (
      branch.first.type === "combinator" &&
      combinators.every((node) => ["+", "~"].includes(node.value.trim()))
    );
  });
}

function wideCompounds(
  selector: selectorParser.Selector,
  outside: { anchored: boolean; walked: boolean },
): string[] {
  const compounds = compoundsOf(selector, outside.walked);
  return compounds.flatMap(({ nodes, walked }, index) => {
    const found: string[] = [];
    // The last compound of an `:is()`, `:where()` or `:not()` argument is tried
    // on the same element as the compound holding it, so that one's class
    // anchors it too.
    const isAnchored =
      anchored(nodes) || (outside.anchored && index === compounds.length - 1);
    const pseudos = nodes.filter((node) => node.type === "pseudo");
    const has = pseudos.filter((node) => named(node, ":has"));
    if (
      walked &&
      !isAnchored &&
      has.some((node) => !reachesSiblingsOnly(node))
    ) {
      found.push(nodes.map(String).join("").trim());
    }
    for (const node of pseudos) {
      if (named(node, ":has")) continue;
      for (const branch of node.nodes) {
        found.push(...wideCompounds(branch, { anchored: isAnchored, walked }));
      }
    }
    return found;
  });
}

/** Whether a compound names nothing few elements have: no class, id, tag or attribute beyond `div`, `span` and `data-slot`. */
function matchesMost(nodes: selectorParser.Node[]): boolean {
  return nodes.every((node) => {
    if (node.type === "pseudo" && named(node, ":is", ":where")) {
      return node.nodes.some((branch) =>
        matchesMost(compoundsOf(branch, false).at(-1)?.nodes ?? []),
      );
    }
    return (
      node.type === "pseudo" ||
      node.type === "universal" ||
      node.type === "comment" ||
      (node.type === "tag" && ["div", "span"].includes(node.value)) ||
      (node.type === "attribute" && node.attribute === "data-slot")
    );
  });
}

/** Whether a `:has()` is asked of an element other than the one the selector styles. */
function hasOutsideSubject(selector: selectorParser.Selector): boolean {
  const compounds = compoundsOf(selector, false);
  const isIn = (nodes: selectorParser.Node[]) =>
    nodes.some((node) => /:has\(/i.test(String(node)));
  return (
    compounds.slice(0, -1).some(({ nodes }) => isIn(nodes)) ||
    (compounds.at(-1)?.nodes ?? []).some(
      (node) =>
        node.type === "pseudo" &&
        !named(node, ":has") &&
        node.nodes.some((branch) => hasOutsideSubject(branch)),
    )
  );
}

/** Each rule's selectors with `:has()`, as the parser reads them. */
function hasSelectors(css: string) {
  const selectors: selectorParser.Selector[] = [];
  postcss.parse(css).walkRules((rule) => {
    if (!/:has\(/i.test(rule.selector)) return;
    selectors.push(...selectorParser().astSync(rule.selector).nodes);
  });
  return selectors;
}

/** How many selectors with `:has()` the sheet has, so a test can tell a sheet with none from one the check cannot read. */
export function hasSelectorCount(css: string) {
  return hasSelectors(css).length;
}

/** One line per `:has()` compound that Chromium tries on every ancestor of the rule's subject. */
export function wideHasSelectors(css: string) {
  const lines = new Set<string>();
  for (const selector of hasSelectors(css)) {
    for (const compound of wideCompounds(selector, {
      anchored: false,
      walked: false,
    })) {
      lines.add(`${compound}  in  ${String(selector).trim()}`);
    }
  }
  return [...lines];
}

/** One line per rule that makes an insert restyle everything under an element some `:has()` depends on. */
export function openEndedHasSelectors(css: string) {
  return [
    ...new Set(
      hasSelectors(css)
        .filter(
          (selector) =>
            hasOutsideSubject(selector) &&
            matchesMost(compoundsOf(selector, false).at(-1)?.nodes ?? []),
        )
        .map((selector) => String(selector).trim()),
    ),
  ];
}

export const OPEN_ENDED_HINT =
  "Each rule above ends in something most of the window matches, so every element inserted anywhere, each word of a streaming reply included, restyles all of it. End the rule in a class, or a data attribute only the elements meant have. The header of apps/studio/scripts/check-has-selectors.ts has the mechanism.";

export const FIX_HINT =
  "Each compound above is tried on every ancestor of the element the rule styles, and marks each as depending on what it contains, which can make every insert restyle the whole window. Drop the `:has()` where the rest of the selector already says it (`div:first-child:has(pre) pre` is `div:first-child pre`), or give the compound a class or data attribute that only the element meant has. The header of apps/studio/scripts/check-has-selectors.ts has the mechanism.";

if (import.meta.main) {
  const [built] = process.argv.slice(2);
  const css = built ? fs.readFileSync(built, "utf8") : await compileAppCss();
  for (const [lines, hint] of [
    [wideHasSelectors(css), FIX_HINT],
    [openEndedHasSelectors(css), OPEN_ENDED_HINT],
  ] as const) {
    if (lines.length > 0) {
      console.error(`${lines.join("\n")}\n\n${hint}\n`);
      process.exitCode = 1;
    }
  }
}
