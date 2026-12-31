// The script that says what is at a spot of a local page, kept free of
// imports so a real-browser test can run it against a real DOM.

/** The most of the page's own words, tag or path the script answers with. */
const TEXT_MAX = 1500;
const TAG_MAX = 200;
const PATH_MAX = 300;

/**
 * Runs in the page's main frame, in an isolated world of its own, only once a
 * person picks Comment… there. Given a point in CSS px and the words selected,
 * it answers with the element under the point: its box, name, role, opening
 * tag, path from the body, and words. Several words selected are the spot
 * themselves. One word alone is not, since on a Mac a right-click selects the
 * word under it.
 */
export const PAGE_SPOT_SOURCE = String.raw`(x, y, selected) => {
  const boxOf = (thing) => {
    const { height, width, x, y } = thing.getBoundingClientRect();
    return { height, width, x, y };
  };
  const cut = (text, max) => text.length > max ? text.slice(0, max) + "\u2026" : text;
  let el = document.elementFromPoint(x, y) ?? document.body;
  // A part of a drawing says nothing by itself.
  el = el.ownerSVGElement ? el.closest("svg:not(svg svg)") ?? el : el;
  let box = boxOf(el);
  let words = el.getAttribute("alt") ?? el.innerText ?? el.textContent ?? "";
  const picked = selected.trim();
  const isPicked = /\s/.test(picked);
  if (isPicked) {
    words = picked;
    const selection = getSelection();
    if (selection && selection.rangeCount > 0 && !selection.isCollapsed) {
      const range = selection.getRangeAt(0);
      const shared = range.commonAncestorContainer;
      el = shared instanceof Element ? shared : shared.parentElement ?? el;
      box = boxOf(range);
    }
  }
  const steps = [];
  for (let at = el; at && at !== document.body && at !== document.documentElement; at = at.parentElement) {
    if (at.id) {
      steps.unshift("#" + CSS.escape(at.id));
      break;
    }
    const alike = [...(at.parentElement?.children ?? [])].filter((each) => each.localName === at.localName);
    steps.unshift(at.localName + (alike.length > 1 ? ":nth-of-type(" + (alike.indexOf(at) + 1) + ")" : ""));
  }
  return {
    box,
    isPicked,
    isWhole: el === document.body || el === document.documentElement,
    name: el.localName,
    path: cut(steps.join(" > "), ${PATH_MAX}),
    role: el.getAttribute("role") ?? "",
    tag: cut(el.cloneNode(false).outerHTML.replace(/<\/[^>]*>$/, "").replace(/\s+/g, " "), ${TAG_MAX}),
    text: cut(words.trim(), ${TEXT_MAX}),
  };
}`;
