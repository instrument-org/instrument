import {
  AGENT_CHART_LANGUAGE,
  AGENT_DECIDE_LANGUAGE,
  AGENT_FILES_LANGUAGE,
  AGENT_MESSAGE_LANGUAGE,
  AGENT_NUMBERS_LANGUAGE,
  AGENT_OPTIONS_LANGUAGE,
  AGENT_PALETTE_LANGUAGE,
  AGENT_TIMELINE_LANGUAGE,
  messageStretches,
  parseDecide,
  parseMessage,
  parseTimeline,
} from "@instrument-org/workspace/client";
import { withoutWww } from "@instrument-org/shared";
import { createContext, type ReactNode, useContext } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import ReactMarkdown, { type Components, type Options } from "react-markdown";

import { readFence, readReply } from "../markdown";
import { type ReplyBlockName } from "../reply-blocks/names";
import { readBlockHeader } from "../reply-blocks/parse-body";
import { parseNumbers } from "../reply-blocks/parse-numbers";
import { parseTimelineGroups } from "../reply-blocks/parse-timeline-groups";
import { plainTextOf } from "../reply-blocks/plain-text";

/** One stretch of a reply as it is read aloud, which the voice pauses after. */
export interface SpokenPiece {
  /** Its first words as the page shows them, to find it there by. */
  shown: string;
  text: string;
}

/**
 * A reply as it is read aloud: its words with the Markdown's marks gone, in
 * the pieces the voice pauses between. What only reads on a screen is left
 * out: code, files, pictures, charts, palettes and footnotes. The iPhone app
 * reads by the same rules (`SpokenWords.swift`).
 */
export async function spokenPieces(written: string): Promise<SpokenPiece[]> {
  const { markdown, ...plugins } = await readReply(written);
  // A document of its own, where a picture's address loads nothing.
  const page = document.implementation.createHTMLDocument("");
  const root = createRoot(page.body);
  flushSync(() => {
    root.render(
      <PluginsContext value={plugins}>
        <Words markdown={markdown} />
      </PluginsContext>,
    );
  });
  const pieces = piecesIn(page.body);
  root.unmount();
  return pieces.filter(({ text }) => /[\p{L}\p{N}]/u.test(text));
}

const PluginsContext = createContext<
  Pick<Options, "rehypePlugins" | "remarkPlugins">
>({});

function Words({ markdown }: { markdown: string }) {
  return (
    <ReactMarkdown {...useContext(PluginsContext)} components={COMPONENTS}>
      {markdown}
    </ReactMarkdown>
  );
}

const COMPONENTS: Components = {
  pre: ({ node }) => {
    const fence = readFence(node);
    return fence ? BLOCKS.get(fence.language ?? "")?.(fence.code) : null;
  },
};

const lines = (all: (string | undefined)[]) =>
  all.map((line, index) => line && <p key={index}>{line}</p>);

const nothing = () => null;

/** What is said of each of the app's own blocks. */
const BLOCKS: ReadonlyMap<string, (code: string) => ReactNode> = new Map(
  Object.entries({
    [AGENT_CHART_LANGUAGE]: nothing,
    [AGENT_DECIDE_LANGUAGE]: (code) => {
      const list = parseDecide(code);
      return (
        <>
          {lines([list.title])}
          {list.lines.map(({ markdown }, index) => (
            <Words key={index} markdown={markdown} />
          ))}
        </>
      );
    },
    [AGENT_FILES_LANGUAGE]: nothing,
    [AGENT_MESSAGE_LANGUAGE]: (code) => {
      const { body, subject } = parseMessage(code);
      return lines([
        subject,
        ...body.split(/\n{2,}/).map((paragraph) =>
          messageStretches(paragraph)
            .map(({ text }) => text)
            .join(""),
        ),
      ]);
    },
    [AGENT_NUMBERS_LANGUAGE]: (code) => {
      const { figures, rest } = parseNumbers(code);
      return (
        <>
          {lines(
            figures.map(({ label, note, value }) =>
              plainTextOf(
                [`${label}: ${value}`, note].filter(Boolean).join(", "),
              ),
            ),
          )}
          <Words markdown={rest.join("\n")} />
        </>
      );
    },
    [AGENT_OPTIONS_LANGUAGE]: (code) => (
      <Words markdown={readBlockHeader(code, "options").body} />
    ),
    [AGENT_PALETTE_LANGUAGE]: nothing,
    [AGENT_TIMELINE_LANGUAGE]: (code) =>
      parseTimelineGroups(code).map(({ heading, lines: entries }, index) => (
        <div key={index}>
          {lines([heading])}
          {parseTimeline(entries).map(({ what, when }, at) => (
            // As a table's row, whose first cell is the date.
            <div data-spoken-entry={when} key={at}>
              <Words markdown={what} />
            </div>
          ))}
        </div>
      )),
  } satisfies Record<ReplyBlockName, (code: string) => ReactNode>),
);

/** What holds no words to say, wherever it is. */
const UNSAID =
  "hr, img, input, script, style, svg, .katex-display, [data-footnotes], [data-footnote-ref]";

function piecesIn(parent: Element): SpokenPiece[] {
  const pieces: SpokenPiece[] = [];
  let inline: Node[] = [];
  // Words with no element of their own, as in a tight list's item.
  const flush = () => {
    const text = wordsOf(inline);
    inline = [];
    if (text) {
      pieces.push({ shown: text, text });
    }
  };
  for (const child of parent.childNodes) {
    const element = child.nodeType === 1 ? (child as Element) : undefined;
    const said = element && BLOCK_WORDS[element.tagName.toLowerCase()];
    if (element?.matches(UNSAID)) {
      continue;
    }
    if (element && said) {
      flush();
      pieces.push(...said(element));
    } else {
      inline.push(child);
    }
  }
  flush();
  return pieces;
}

const oneOf = (element: Element): SpokenPiece[] => {
  const text = wordsOf([...element.childNodes]);
  return text ? [{ shown: text, text }] : [];
};

const withLead = (lead: string, pieces: SpokenPiece[]): SpokenPiece[] =>
  pieces.map((piece, index) =>
    index === 0 ? { ...piece, text: `${lead}${piece.text}` } : piece,
  );

/** What is said of each element that stands on its own lines. */
const BLOCK_WORDS: Partial<
  Record<string, (element: Element) => SpokenPiece[]>
> = {
  blockquote: (quote) => {
    const alert = quote.getAttribute("data-alert");
    const inside = piecesIn(quote);
    return alert && !quote.querySelector(":scope > [data-alert-title]")
      ? [{ shown: alert, text: capitalized(alert) }, ...inside]
      : inside;
  },
  details: (details) => {
    const summary = details.querySelector(":scope > summary");
    return details.hasAttribute("open")
      ? piecesIn(details)
      : summary
        ? oneOf(summary)
        : [];
  },
  div: (element) => {
    const when = element.getAttribute("data-spoken-entry");
    const inside = piecesIn(element);
    return when
      ? [
          {
            shown: when,
            text: `${when}: ${inside.map(({ text }) => text).join(" ")}`,
          },
        ]
      : inside;
  },
  h1: oneOf,
  h2: oneOf,
  h3: oneOf,
  h4: oneOf,
  h5: oneOf,
  h6: oneOf,
  ol: (list) => {
    const first = Number(list.getAttribute("start") ?? 1);
    // A number is said; a bullet or a box is not.
    return [...list.children].flatMap((item, index) =>
      withLead(`${first + index}. `, piecesIn(item)),
    );
  },
  p: oneOf,
  section: piecesIn,
  summary: oneOf,
  table: (table) => {
    const headings = [...table.querySelectorAll("thead th")].map((cell) =>
      wordsOf([...cell.childNodes]),
    );
    // A row at a time: what the row is, then each cell after its column's
    // heading, which the ear has no other way to line up.
    return [...table.querySelectorAll("tbody tr")].flatMap((row) => {
      const cells = [...row.children].map((cell) =>
        wordsOf([...cell.childNodes]),
      );
      const text = cells
        .flatMap((cell, column) =>
          cell === ""
            ? []
            : [
                column > 0 && headings[column]
                  ? `${headings[column]}: ${cell}`
                  : cell,
              ],
        )
        .join(", ");
      return [{ shown: cells.find(Boolean) ?? "", text }];
    });
  },
  ul: (list) => [...list.children].flatMap((item) => piecesIn(item)),
};

const capitalized = (word: string) =>
  word.charAt(0).toUpperCase() + word.slice(1);

/**
 * Some text's words. A line break before a new thought (a poem's line, an
 * address's) is a short pause; one in the middle of a sentence is a space.
 */
function wordsOf(nodes: Node[]): string {
  return nodes
    .map(inlineWords)
    .join("")
    .replaceAll(/\s*\n\s*/g, "\n")
    .trim()
    .replaceAll(/([\p{L}\p{N}])\n(?=[\p{Lu}\p{N}])/gu, "$1, ")
    .replaceAll(/\s+/g, " ");
}

function inlineWords(node: Node): string {
  if (node.nodeType === 3) {
    return said(node.textContent ?? "");
  }
  if (node.nodeType !== 1) {
    return "";
  }
  const element = node as Element; // Its node type is an element's.
  if (element.matches(UNSAID)) {
    return "";
  }
  if (element.tagName === "BR") {
    return "\n";
  }
  // Drawn math also carries its source, for a screen reader.
  return element.matches(".katex")
    ? (element.querySelector(".katex-html")?.textContent ?? "")
    : [...element.childNodes].map(inlineWords).join("");
}

/** Text with an address written out in it said as its site, and a raised number left unsaid. */
const said = (text: string) =>
  text
    .replaceAll(/\bhttps?:\/\/[^\s<>"')\]]+/gi, (address) => {
      const end = /[.,;:!?]+$/.exec(address)?.[0] ?? "";
      const url = URL.parse(address);
      return url ? `${withoutWww(url.hostname)}${end}` : address;
    })
    .replaceAll(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, "");
