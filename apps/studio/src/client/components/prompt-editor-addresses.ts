import { isWebPage } from "@/shared/open-target";
import { findPaths } from "@/client/lib/path-text";
import { tidyLink } from "@/client/lib/tidy-link";
import { splitLinks } from "@instrument-org/shared/link-text";
import {
  type Node as ProseMirrorNode,
  Fragment,
  Slice,
} from "prosemirror-model";

import { codeLinesIn } from "./prompt-editor-code";
import {
  addressNode,
  addressOfNode,
  linkOfNode,
  promptSchema,
} from "./prompt-editor-model";

// Words that come into the box whole (a paste, a draft, a message put back)
// with an address or a path in them become address nodes there: one token,
// its characters kept in the node. A long address and a quoted path are the
// ones; words typed one letter at a time stay words.

/**
 * How long an address or a path written out runs before it comes in as a
 * token, its characters behind a short label.
 */
export const TOKEN_MIN_LENGTH = 40;

// What a chip or linked words stand as in a line's text, one position wide
// like the node itself, so an offset in the text is one in the paragraph. No
// path has one in it; for addresses it reads as the space that ends one.
const STAND_IN = "￼";

/** Where in a line of text an address or a path comes in as a token. */
function addressRanges(
  line: string,
  platform: string,
  { paths = true }: { paths?: boolean } = {},
): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  const linkLine = line.replaceAll(STAND_IN, " ");
  let at = 0;
  for (const segment of splitLinks(linkLine)) {
    // A Markdown link left as text is its brackets and address as well as
    // its label, and only it can start with a bracket.
    const markdown = segment.type === "link" && linkLine.startsWith("[", at);
    const length =
      segment.type === "text"
        ? segment.text.length
        : markdown
          ? `[${segment.label}](${segment.href})`.length
          : segment.label.length;
    // An address with a login in it stays written out, since its short label
    // could name another site than the one it goes to.
    if (
      segment.type === "link" &&
      !markdown &&
      isWebPage(segment.href) &&
      length > TOKEN_MIN_LENGTH &&
      tidyLink(segment.href, segment.label) !== undefined
    ) {
      ranges.push({ from: at, to: at + length });
    }
    at += length;
  }
  if (paths) {
    for (const { from, quoted, to } of findPaths(line, platform)) {
      const start = quoted ? from - 1 : from;
      const end = quoted ? to + 1 : to;
      if (
        (quoted || to - from > TOKEN_MIN_LENGTH) &&
        ranges.every((range) => end <= range.from || range.to <= start)
      ) {
        ranges.push({ from: start, to: end });
      }
    }
  }
  return ranges.sort((a, b) => a.from - b.from);
}

/** A paragraph as one line of text, each chip and linked word one stand-in wide. */
function lineOf(paragraph: ProseMirrorNode) {
  let line = "";
  paragraph.forEach((node) => {
    line +=
      node.isText && linkOfNode(node) === undefined
        ? (node.text ?? "")
        : STAND_IN.repeat(node.nodeSize);
  });
  return line;
}

/**
 * The document with each address and path that comes in as a token made an
 * address node, except in code. `paths: false` leaves paths as words, for a
 * paste still waiting to learn whether its path is on the disk.
 */
export function withAddresses(
  doc: ProseMirrorNode,
  platform: string,
  options?: { paths?: boolean },
): ProseMirrorNode {
  const children: ProseMirrorNode[] = [];
  const code = codeLinesIn(doc);
  doc.forEach((child, _offset, index) => {
    if (child.type !== promptSchema.nodes.paragraph || code[index]) {
      children.push(child);
      return;
    }
    let paragraph = child;
    const line = lineOf(child);
    for (const { from, to } of addressRanges(
      line,
      platform,
      options,
    ).toReversed()) {
      paragraph = paragraph.replace(
        from,
        to,
        new Slice(Fragment.from(addressNode(line.slice(from, to))), 0, 0),
      );
    }
    children.push(paragraph);
  });
  return doc.copy(Fragment.from(children));
}

/** A paragraph's line with each address written out, and where one of its nodes starts in it. */
function writtenLine(paragraph: ProseMirrorNode, offset: number) {
  let line = "";
  let start = 0;
  paragraph.forEach((node, nodeOffset) => {
    if (nodeOffset === offset) {
      start = line.length;
    }
    line +=
      addressOfNode(node) ??
      (node.isText && linkOfNode(node) === undefined
        ? (node.text ?? "")
        : STAND_IN.repeat(node.nodeSize));
  });
  return { line, start };
}

/** The paragraph with the address at `offset` set apart so that it reads back as itself, and how much wider that made it. */
function withAddressApart(
  paragraph: ProseMirrorNode,
  offset: number,
  text: string,
  platform: string,
) {
  const space = promptSchema.text(" ");
  const node = addressNode(text);
  const shapes = [
    { lead: 0, nodes: [node] },
    { lead: 0, nodes: [node, space] },
    { lead: 1, nodes: [space, node] },
    { lead: 1, nodes: [space, node, space] },
    // A path's folder can take the words after a space for more of its name.
    ...(isWebPage(text) || /^["'`]|"/u.test(text)
      ? []
      : [
          { lead: 0, nodes: [addressNode(`"${text}"`)] },
          { lead: 1, nodes: [space, addressNode(`"${text}"`), space] },
        ]),
  ].map(({ lead, nodes }) => {
    const apart = paragraph.replace(
      offset,
      offset + 1,
      new Slice(Fragment.from(nodes), 0, 0),
    );
    const { line, start } = writtenLine(apart, offset + lead);
    const { length } = addressOfNode(nodes[lead] ?? node) ?? text;
    return {
      apart,
      reads: addressRanges(line, platform).some(
        ({ from, to }) => from === start && to === start + length,
      ),
      wider: nodes.length - 1,
    };
  });
  return shapes.find(({ reads }) => reads) ?? shapes[3];
}

/**
 * The document as it is written out: a token with words or another token
 * right against it that would read back as part of it set apart by a space,
 * or in quotes. One that reads back as it stands is left alone, so pasted
 * words are never changed.
 */
export function withAddressesApart(
  doc: ProseMirrorNode,
  platform: string,
): ProseMirrorNode {
  const children: ProseMirrorNode[] = [];
  const code = codeLinesIn(doc);
  doc.forEach((child, _offset, index) => {
    let paragraph = child;
    if (child.type === promptSchema.nodes.paragraph && !code[index]) {
      let wider = 0;
      child.forEach((node, offset) => {
        const text = addressOfNode(node);
        const shape =
          text === undefined
            ? undefined
            : withAddressApart(paragraph, offset + wider, text, platform);
        if (shape) {
          paragraph = shape.apart;
          wider += shape.wider;
        }
      });
    }
    children.push(paragraph);
  });
  return doc.copy(Fragment.from(children));
}

/** An address or a path as it goes in: a token when it reads as one, else its words. */
export function addressOrText(text: string, platform: string) {
  const [whole] = addressRanges(text, platform);
  return whole?.from === 0 && whole.to === text.length
    ? addressNode(text)
    : promptSchema.text(text);
}
