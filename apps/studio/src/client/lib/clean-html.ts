import { isWindows } from "./utils";

/**
 * HTML for the clipboard: the headings, lists, links, tables and code of a
 * chat's page with nothing of how the app draws them, so a paste takes the
 * receiving app's own colors. Chromium's own copy writes every element's
 * computed style into it, dark theme included.
 */

/** Marks the HTML of a copy whose plain text is the same words as Markdown, for the reply box. */
export const MARKDOWN_COPY_MARK = "data-plain-text-is-markdown";

/** A chart as it is copied: its title and the table behind it. */
export interface CopiedChart {
  rows: string[][];
  title?: string;
}

const PHRASING = "a, b, code, del, em, i, kbd, mark, s, strong, sub, sup, u";
const TEXT_BLOCKS = "h1, h2, h3, h4, h5, h6, p, pre";
/** What an element that only groups others is unwrapped from, unless it has words of its own. */
const BLOCKS = `${TEXT_BLOCKS}, blockquote, dd, div, dl, dt, hr, li, ol, table, ul`;
const TABLE_PARTS = "caption, tbody, td, tfoot, th, thead, tr";
// A picture only by its address on the web: any other is the app's own.
const KEPT = `${PHRASING}, ${BLOCKS}, ${TABLE_PARTS}, br, img[src^="http"]`;

/**
 * What is drawn for the app's own use. An address in a message card is a
 * button that copies it, and is part of the message all the same.
 */
const LEFT_OUT =
  "button:not([data-slot='message-address']), svg, script, style, iframe, video, audio, textarea, select, .sr-only, [aria-hidden='true'], [data-slot='code-label'], [data-footnote-backref]";

/** A field of an email's card, its name beside its value: one line, copied. */
const MAIL_ROW = "[data-slot='mail-row']";

/** The HTML of what `element` has, or of the part of it in `range`. */
export function cleanHtml(element: Element, range?: Range): string {
  // A document of its own, where a picture's address loads nothing.
  const out = document.implementation.createHTMLDocument("").body;
  copyChildren(element, out, range);
  return out.innerHTML;
}

/** The HTML of a selection, inside the bold, link, list or code it was cut from. */
function selectionHtml(range: Range): string {
  const at = range.commonAncestorContainer;
  const within = at instanceof Element ? at : at.parentElement;
  if (!within) {
    return "";
  }
  const isLines = range.toString().includes("\n");
  const whole =
    (isLines ? within.closest("pre") : null) ??
    (within.matches(TABLE_PARTS) && !within.matches("td, th")
      ? within.closest("table")
      : within.matches("dl, ol, ul, table")
        ? within
        : null);
  const out = document.implementation.createHTMLDocument("").body;
  if (whole) {
    copyNode(whole, out, range);
  } else {
    copyChildren(within, out, range);
  }
  for (
    let around = (whole?.parentElement ?? within).closest(PHRASING);
    around && out.hasChildNodes();
    around = around.parentElement?.closest(PHRASING) ?? null
  ) {
    const shell = shellOf(around, out.ownerDocument);
    if (shell) {
      shell.append(...out.childNodes);
      out.append(shell);
    }
  }
  return out.innerHTML;
}

/**
 * Copies a transcript's selection as plain formatted text (`cleanHtml`),
 * with the plain text Chromium's own copy writes. A field, and anything
 * that already answered the copy, keeps its own.
 */
export function copyTranscriptSelection(
  event: React.ClipboardEvent<HTMLElement>,
) {
  const selection = document.getSelection();
  if (
    event.defaultPrevented ||
    !selection ||
    selection.isCollapsed ||
    // A dialog opened from the transcript reaches here through React alone.
    !(event.target instanceof Element) ||
    !event.currentTarget.contains(event.target) ||
    event.target.closest(
      "input, textarea, [contenteditable]:not([contenteditable='false'])",
    )
  ) {
    return;
  }
  const range = selection.getRangeAt(0);
  const text = selectionText(selection, event.currentTarget);
  const html = selectionHtml(range);
  if (!html) {
    return;
  }
  event.clipboardData.setData("text/html", html);
  event.clipboardData.setData("text/plain", text);
  event.preventDefault();
}

/**
 * The selection's words as Chromium's own copy writes them. `toString()`
 * differs from it in three ways put right here, and by Windows' line ends: it
 * keeps no-break spaces, writes a formula's letters in math italics, and can
 * have the words inside closed details. An email's field is put on one line
 * too, which its layout would break after the name.
 */
function selectionText(selection: Selection, within: Element) {
  const restyled = [
    ...within.querySelectorAll<HTMLElement | MathMLElement>(
      `mi, details:not([open]) > :not(summary), ${MAIL_ROW}, ${MAIL_ROW} > *`,
    ),
  ].filter((element) => selection.containsNode(element, true));
  const before = restyled.map((element) => element.style.cssText);
  for (const element of restyled) {
    if (element.matches(MAIL_ROW)) {
      element.style.setProperty("display", "block");
    } else if (element.parentElement?.matches(MAIL_ROW)) {
      element.style.setProperty("display", "inline");
    } else {
      element.style.setProperty(
        element.localName === "mi" ? "text-transform" : "display",
        "none",
      );
    }
  }
  const text = selection.toString().replaceAll("\u00A0", " ");
  for (const [index, element] of restyled.entries()) {
    element.style.cssText = before[index] ?? "";
  }
  return isWindows() ? text.replaceAll(/\r?\n/g, "\r\n") : text;
}

function copyChildren(from: Element, out: Element, range?: Range) {
  for (const child of from.childNodes) {
    copyNode(child, out, range);
  }
}

function copyNode(node: Node, out: Element, range?: Range) {
  const page = out.ownerDocument;
  if (range && !range.intersectsNode(node)) {
    // A cell outside the selection keeps its place, empty, so the cells after
    // it stay under their own headings.
    if (node instanceof HTMLTableCellElement) {
      out.append(page.createElement(node.localName));
    }
    return;
  }
  if (node instanceof Text) {
    copyText(node, out, range);
    return;
  }
  if (!(node instanceof HTMLElement) || node.matches(LEFT_OUT)) {
    return;
  }
  // Only a selection is of what is on screen: closed details are not.
  if (range && !isShown(node)) {
    return;
  }
  const { display } = getComputedStyle(node);
  const formula = node.matches(".katex")
    ? node.querySelector("annotation")?.textContent
    : undefined;
  if (formula) {
    out.append(formula);
    return;
  }
  if (node.dataset.slot === "pick-tag") {
    out.append(` (${node.textContent})`);
    return;
  }
  if (node instanceof HTMLInputElement) {
    if (node.type === "checkbox") {
      out.append(node.checked ? "☑" : "☐");
    }
    return;
  }
  if (node.dataset.chart !== undefined && isWhole(node, range)) {
    // Written by the chart block alone.
    copyChart(JSON.parse(node.dataset.chart) as CopiedChart, out);
    return;
  }

  const shell = node.matches(MAIL_ROW)
    ? page.createElement("p")
    : shellOf(node, page);
  if (shell) {
    out.append(shell);
    copyChildren(node, shell, range);
    if (shell instanceof HTMLOListElement && range) {
      // A list cut off at its top goes on from the number it was cut at.
      shell.start += [...node.children].findIndex((item) =>
        range.intersectsNode(item),
      );
    }
    if (!hasContent(shell) && !shell.matches("br, hr, img, td, th")) {
      shell.remove();
    }
    return;
  }
  // An element that is only layout: a line of its own where it has words of
  // its own and may have one, and otherwise nothing.
  const isBlock = display
    ? !/^(?:inline|contents)/.test(display)
    : node.matches("aside, details, div, section, summary");
  if (!isBlock || out.closest(`${TEXT_BLOCKS}, ${PHRASING}`)) {
    copyChildren(node, out, range);
    return;
  }
  const line = page.createElement("div");
  out.append(line);
  copyChildren(node, line, range);
  const hasOwnWords = [...line.childNodes].some((child) =>
    child instanceof Element
      ? !child.matches(BLOCKS)
      : child.textContent?.trim(),
  );
  if (!hasOwnWords) {
    line.replaceWith(...line.children);
  }
}

function copyText(node: Text, out: Element, range?: Range) {
  const style = node.parentElement && getComputedStyle(node.parentElement);
  if (style?.userSelect === "none" || style?.visibility === "hidden") {
    return;
  }
  const words = node.data.slice(
    node === range?.startContainer ? range.startOffset : 0,
    node === range?.endContainer ? range.endOffset : undefined,
  );
  if (
    !words.trim() &&
    !out.closest(`${TEXT_BLOCKS}, ${PHRASING}`) &&
    (!out.lastChild ||
      (out.lastChild instanceof Element && out.lastChild.matches(BLOCKS)))
  ) {
    return;
  }
  if (out.closest("pre") || !/^(?:pre|break)/.test(style?.whiteSpace ?? "")) {
    out.append(words);
    return;
  }
  for (const [index, line] of words.split("\n").entries()) {
    out.append(...(index > 0 ? [out.ownerDocument.createElement("br")] : []));
    out.append(line);
  }
}

function copyChart({ rows, title }: CopiedChart, out: Element) {
  const page = out.ownerDocument;
  if (title) {
    const line = page.createElement("p");
    line.append(title);
    out.append(line);
  }
  const table = page.createElement("table");
  for (const [index, row] of rows.entries()) {
    const line = table.insertRow();
    for (const cell of row) {
      const copied = page.createElement(index === 0 ? "th" : "td");
      copied.append(cell);
      line.append(copied);
    }
  }
  out.append(table);
}

/** An element as it is copied, empty and with only what it means kept; undefined for one that is only layout. */
function shellOf(element: Element, page: Document): Element | undefined {
  if (!element.matches(KEPT) || element.matches("div")) {
    return undefined;
  }
  const shell = page.createElement(element.localName);
  if (element.matches("a")) {
    const href = element.getAttribute("href") ?? "";
    // Any other address is the app's own, or a place on this computer.
    if (!/^(?:https?|mailto|tel):/i.test(href)) {
      return undefined;
    }
    shell.setAttribute("href", href);
  }
  for (const name of ["alt", "colspan", "rowspan", "src", "start", "value"]) {
    const value = element.getAttribute(name);
    if (value !== null) {
      shell.setAttribute(name, value);
    }
  }
  return shell;
}

const hasContent = (element: Element) =>
  element.textContent.trim() !== "" ||
  element.querySelector("img, hr") !== null;

/** Whether an element is drawn, one with no box of its own (`display: contents`) included. */
const isShown = (element: Element) =>
  element.checkVisibility() || getComputedStyle(element).display === "contents";

const isWhole = (node: Node, range: Range | undefined) => {
  if (!range) {
    return true;
  }
  const whole = document.createRange();
  whole.selectNode(node);
  return (
    range.compareBoundaryPoints(Range.START_TO_START, whole) <= 0 &&
    range.compareBoundaryPoints(Range.END_TO_END, whole) >= 0
  );
};
