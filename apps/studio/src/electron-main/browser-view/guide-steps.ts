import { NAME_MAX, TITLE_MAX } from "@/shared/guides";
import { withoutUnseen } from "@instrument-org/shared";
import { type DefaultTreeAdapterTypes, parse, parseFragment } from "parse5";

type Node = DefaultTreeAdapterTypes.ChildNode;
type Element = DefaultTreeAdapterTypes.Element;

/** A step of a guide as its file writes it: its id and its name. */
export interface GuideStepInFile {
  id: string;
  title: string;
}

const attributeOf = (element: Element, name: string) =>
  element.attrs.find((attribute) => attribute.name === name)?.value;

const hasClass = (element: Element, name: string) =>
  (attributeOf(element, "class") ?? "").split(/\s+/).includes(name);

/** How many steps a guide's note names at most. */
const MAX_STEPS = 50;

/** A name the guide wrote as the app gives it: on one line, no longer than a name is, with the characters no one sees taken out. */
const nameFrom = (written: string) =>
  withoutUnseen(written).replaceAll(/\s+/g, " ").trim().slice(0, TITLE_MAX);

/** The title a guide's page gives itself, as a browser's tab shows it. */
export function guideTitleIn(html: string): string | undefined {
  const written = /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? "";
  const title = nameFrom(
    parseFragment(written)
      .childNodes.map((node) => textOf(node, () => false))
      .join(""),
  );
  return title === "" ? undefined : title;
}

/** An element's words as a page shows them, on one line, without what `skip` names. */
function textOf(node: Node, skip: (element: Element) => boolean): string {
  if (node.nodeName === "#text" && "value" in node) {
    return node.value;
  }
  if (!("tagName" in node) || skip(node) || node.tagName === "template") {
    return "";
  }
  return node.childNodes.map((child) => textOf(child, skip)).join("");
}

/**
 * The steps of a guide's page, in the order its file writes them: each
 * `[data-step]` element by that id, named by its `h2` (an "Optional" mark
 * in it left out), else its `data-title`, else its id. These ids are what
 * the guide kit marks each step's place with (`#step-<id>`). Nothing inside
 * a `<template>`, which the page never shows as it is written. A page can
 * hide a step it names, so each name is held to a line of a name's length
 * and the steps to `MAX_STEPS`, for the note they are read in.
 */
export function guideStepsIn(html: string): GuideStepInFile[] {
  const steps: GuideStepInFile[] = [];
  const firstH2 = (element: Element): Element | undefined => {
    for (const child of element.childNodes) {
      if (!("tagName" in child) || child.tagName === "template") {
        continue;
      }
      if (child.tagName === "h2") {
        return child;
      }
      const found = firstH2(child);
      if (found) {
        return found;
      }
    }
    return undefined;
  };
  const walk = (node: DefaultTreeAdapterTypes.ParentNode) => {
    for (const child of node.childNodes) {
      if (steps.length === MAX_STEPS) {
        return;
      }
      if (!("tagName" in child) || child.tagName === "template") {
        continue;
      }
      const id = attributeOf(child, "data-step");
      if (id === undefined || id === "" || id.length > NAME_MAX) {
        walk(child);
        continue;
      }
      const heading = firstH2(child);
      steps.push({
        id: withoutUnseen(id),
        title:
          (heading
            ? nameFrom(textOf(heading, (each) => hasClass(each, "g-optional")))
            : "") ||
          nameFrom(attributeOf(child, "data-title") ?? "") ||
          nameFrom(id),
      });
    }
  };
  walk(parse(html));
  return steps;
}
