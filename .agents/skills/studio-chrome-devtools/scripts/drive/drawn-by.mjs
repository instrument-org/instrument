// Where a thing on screen is written: the JSX that drew it and the components
// around that, from the records React keeps in a development build. They
// follow who wrote what, not where it is in the page, so a menu or a dialog
// drawn in a portal answers like anything else.

import path from "node:path";

import { REPO_ROOT } from "../studio-app.mjs";
import { cut, ownPlaces } from "./source-places.mjs";

/** Runs in the page, on the element or text asked about. */
export const DRAWN_BY = `function () {
  const keyOf = (element) => Object.keys(element).find((each) => each.startsWith("__reactFiber$"));
  let element = this.nodeType === 1 ? this : this.parentElement;
  const asked = element;
  while (element && !keyOf(element)) element = element.parentElement;
  const nameOf = (type) => typeof type === "string" ? "<" + type + ">" : type?.displayName ?? type?.name ?? type?.render?.name ?? type?.type?.name ?? "";
  const rows = [];
  for (let fiber = element?.[keyOf(element)]; fiber && rows.length < 40; fiber = fiber._debugOwner) {
    rows.push({ stack: fiber._debugStack?.stack ?? "", type: nameOf(fiber.type) });
  }
  return { isNearest: element !== asked, rows, tag: element?.localName };
}`;

/** The innermost element showing exactly these words, or else these words among others, one nothing covers first. */
export const SHOWING = `(words) => {
  const plain = (text) => text.replace(/\\s+/g, " ").trim();
  const found = [...document.body.querySelectorAll("*")].filter((element) =>
    element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.textContent.length < 20_000 &&
    (plain(element.textContent).includes(words) || element.getAttribute("aria-label") === words || element.getAttribute("placeholder") === words));
  const innermost = found.filter((element) => !found.some((other) => other !== element && element.contains(other)));
  const isInFront = (element) => {
    const { height, width, x, y } = element.getBoundingClientRect();
    return element.contains(document.elementFromPoint(x + width / 2, y + height / 2));
  };
  const exact = innermost.filter((element) => plain(element.textContent) === words);
  return exact.find(isInFront) ?? exact[0] ?? innermost.find(isInFront) ?? innermost[0];
}`;

/** The file the dev server answers an address with, as the repo names it. */
function repoPath(url) {
  const served = decodeURIComponent(new URL(url).pathname);
  return served.startsWith("/@fs/") ? path.relative(REPO_ROOT, served.slice("/@fs".length)) : path.join("apps/studio/src", served);
}

/** What DRAWN_BY found as at most four lines, place first: the element's own, then each caller's. */
export async function drawnByLines({ isNearest, rows, tag }, mapOf) {
  if (rows.length === 0) return ["Nothing React drew is there."];
  if (rows.every(({ stack }) => stack === "")) {
    return ["This build keeps no record of where a thing was written. Ask an instance booted from a checkout's source, not a packaged or --built one."];
  }
  const lines = [];
  for (const { stack, type } of rows) {
    if (lines.length === 4) break;
    const [place, caller] = await ownPlaces(stack, mapOf);
    if (!place) continue;
    // A list's items are written in a callback with no name of its own.
    const component = place.name || caller?.name;
    // A tag over several lines says more with its first few.
    const [first = "", ...rest] = place.code;
    const code = (first.includes(">") ? first : [first, ...rest.slice(0, 3)].join(" ")).replaceAll(/\s+/g, " ").trim();
    lines.push(`${repoPath(place.url)}:${place.line}  ${component ? `in ${component}` : type}${code ? `  \`${cut(code, 100)}\`` : ""}`);
  }
  return [
    ...(isNearest ? [`No component drew that itself; the nearest around it is this <${tag}>:`] : []),
    ...(lines.length > 0 ? lines : ["Only libraries drew it."]),
  ];
}
