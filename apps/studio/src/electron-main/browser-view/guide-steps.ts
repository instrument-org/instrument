import { withoutUnseen } from "@instrument-org/shared";
import { type DefaultTreeAdapterTypes, parse } from "parse5";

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
 * a `<template>`, which the page never shows as it is written, and none of
 * the characters a person cannot see but the agent reads.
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
      if (!("tagName" in child) || child.tagName === "template") {
        continue;
      }
      const id = attributeOf(child, "data-step");
      if (id === undefined || id === "") {
        walk(child);
        continue;
      }
      const heading = firstH2(child);
      const named = heading
        ? withoutUnseen(textOf(heading, (each) => hasClass(each, "g-optional")))
            .replaceAll(/\s+/g, " ")
            .trim()
        : "";
      steps.push({
        id: withoutUnseen(id),
        title:
          named ||
          withoutUnseen(attributeOf(child, "data-title") ?? "").trim() ||
          withoutUnseen(id),
      });
    }
  };
  walk(parse(html));
  return steps;
}
