// From opencode (packages/core/src/tool/html-markdown.ts at c9b55845035d,
// https://github.com/anomalyco/opencode), MIT License, Copyright (c) 2025
// opencode. Its code is kept as written there, so their later fixes apply,
// apart from one `!` this repo's stricter index checks ask for, and `lead`:
// a list marker, `#` or `---` is escaped only where it opens a line, once the
// line is whole (theirs escapes each word as it comes, mid-sentence too), and
// a closed `<details>` keeps its text (theirs keeps the summary alone), since
// it is there on the page for a person who opens it, and so does an element
// hidden "until-found", which is a collapsed section by another name. A
// superscript that would run into what it follows gets a `^` (theirs drops the
// tag, so 10<sup>8</sup> reads 108 and $19<sup>99</sup> reads $1999). It also
// says where the page's main content starts.
// htmlparser2 is pinned to 8.0.2, as opencode pins it: 9 and later keep the
// open tags with `unshift`, which makes a page nested thousands deep take
// seconds.
/* oxlint-disable no-shadow, typescript/no-non-null-assertion, typescript/no-unnecessary-condition -- opencode's code as written */

import { Parser } from "htmlparser2";

const omitted = new Set([
  "script",
  "style",
  "noscript",
  "iframe",
  "object",
  "embed",
  "meta",
  "link",
  "template",
]);
const blocks = new Set([
  "address",
  "article",
  "aside",
  "details",
  "dialog",
  "div",
  "dl",
  "fieldset",
  "figcaption",
  "figure",
  "footer",
  "form",
  "header",
  "main",
  "nav",
  "p",
  "section",
  "summary",
]);

type Frame = {
  suppressed: boolean;
  link?: { href: string; title?: string };
  suspendedLink?: Frame["link"];
  marker?: {
    index: number;
    block: number;
    leadingSpace?: boolean;
    previous?: Frame["marker"];
  };
  code?: { inline: boolean; text: string; language?: string };
  linkCode?: NonNullable<Frame["code"]>;
  resumedCode?: NonNullable<Frame["code"]>;
  list?: { ordered: boolean; next: number; previous?: Frame["list"] };
  item?: { indent: string; previous?: Frame["item"] };
  table?: {
    start: number;
    rows: string[][];
    row?: string[];
    caption?: string;
    fallback: boolean;
    previous?: Frame["table"];
  };
  cell?: { start: number };
  caption?: { start: number };
};

type Chunk = string | { raw: string };

const MAX_MARKDOWN_BYTES = 5 * 1024 * 1024;
const CONTENT_BYTES = MAX_MARKDOWN_BYTES - 64 * 1024;
const encoder = new TextEncoder();

/** Where to put the backslash that keeps a line of text from reading as a list
 * item, a heading or a rule, or -1 for a line that reads as text anyway. */
function lineEscapeAt(line: string) {
  if (/^(?:[+-]|#{1,6})(?: |$)|^-[- ]*$/.test(line)) return 0;
  return (/^(\d{1,9})\.(?: |$)/.exec(line)?.[1]?.length ?? 0) || -1;
}

export interface ConvertedPage {
  /**
   * How far into `markdown` the page's `<main>` starts, or its first `<h1>`
   * where it has none: 0 for a page with neither, with nothing after it, or
   * with it in a table.
   */
  mainStart: number;
  markdown: string;
}

export function convertPage(html: string): ConvertedPage {
  const output: Chunk[] = [];
  /** The chunks that `<main>` and the first `<h1>` open at. */
  let mainChunk: number | undefined;
  let headingChunk: number | undefined;
  const stack: Frame[] = [];
  let pendingSpace = false;
  let pendingIndent = "";
  let last = "";
  let quoteDepth = 0;
  let needsQuotePrefix = false;
  let blockCount = 0;
  let depth = 0;
  let stopped = false;
  let outputBytes = 0;
  let activeCode: NonNullable<Frame["code"]> | undefined;
  let activeLink: Frame["link"] | undefined;
  let linkOpen = false;
  let activeMarker: Frame["marker"] | undefined;
  let activeList: Frame["list"] | undefined;
  let activeItem: Frame["item"] | undefined;
  let activeTable: NonNullable<Frame["table"]> | undefined;
  let activeCell: Frame["cell"] | undefined;
  let tableDepth = 0;
  let fallbackSuppressedDepth = 0;
  let fallbackOmittedDepth = 0;
  /** The chunk that opens the line being written, when it is text that could
   * turn out to be a marker: `1` may yet be followed by `.` from another tag. */
  let lead: number | undefined;
  /** Whether what comes next opens a superscript right after a character. */
  let raised = false;

  const sliceBytes = (value: string, bytes: number) => {
    if (bytes <= 0) return "";
    if (Buffer.byteLength(value, "utf8") <= bytes) return value;
    // encodeInto encodes only what fits and stops at a whole Unicode scalar value.
    return value.slice(
      0,
      encoder.encodeInto(value, new Uint8Array(bytes)).read,
    );
  };
  const append = (value: string, content = false) => {
    const limit = content ? CONTENT_BYTES : MAX_MARKDOWN_BYTES;
    if (!value || outputBytes >= limit) return;
    const bytes = Buffer.byteLength(value, "utf8");
    const remaining = limit - outputBytes;
    if (bytes <= remaining) {
      output.push(value);
      outputBytes += bytes;
      last = value.at(-1) ?? last;
      return;
    }
    const next = sliceBytes(value, remaining);
    output.push(next);
    outputBytes += Buffer.byteLength(next, "utf8");
    last = next.at(-1) ?? last;
  };
  const appendRaw = (value: string) => {
    const before = output.length;
    append(value);
    if (output.length > before)
      output[output.length - 1] = { raw: output[output.length - 1] as string };
  };
  const opensLine = (index: number) => {
    if (activeCell) return false;
    for (let before = index - 1; before >= 0; before--) {
      const chunk = output[before]!;
      if (typeof chunk !== "string") return false;
      if (/\n(?:: )?$/.test(chunk)) return true;
      if (!/^[ >]*(?:(?:-|\d+\.) )?$/.test(chunk)) return false;
    }
    return true;
  };
  const settleLead = () => {
    if (lead === undefined) return;
    const start = lead;
    lead = undefined;
    let at = lineEscapeAt(
      output
        .slice(start)
        .map((chunk) => (typeof chunk === "string" ? chunk : chunk.raw))
        .join(""),
    );
    if (at < 0) return;
    for (let index = start; index < output.length; index++) {
      const chunk = output[index]!;
      if (typeof chunk !== "string") return;
      if (at < chunk.length) {
        output[index] = `${chunk.slice(0, at)}\\${chunk.slice(at)}`;
        outputBytes++;
        return;
      }
      at -= chunk.length;
    }
  };
  const take = (start: number) => {
    settleLead();
    const chunks = output.splice(start);
    const value = chunks
      .map((chunk) => (typeof chunk === "string" ? chunk : chunk.raw))
      .join("");
    outputBytes -= Buffer.byteLength(value, "utf8");
    return value;
  };
  const quotePrefix = () => "> ".repeat(Math.min(8, quoteDepth));
  const prefixQuote = () => {
    if (!needsQuotePrefix || quoteDepth === 0 || activeCell) return;
    append(quotePrefix());
    needsQuotePrefix = false;
  };
  const flushSpace = () => {
    if (!pendingSpace) return;
    const marker = activeMarker;
    if (
      marker &&
      output.length === marker.index + 1 &&
      last !== " " &&
      last !== "\n"
    ) {
      const value = output[marker.index];
      if (typeof value === "string") output[marker.index] = ` ${value}`;
      outputBytes++;
      marker.leadingSpace = true;
      pendingSpace = false;
      return;
    }
    if (last && last !== "\n" && last !== " ") append(" ");
    pendingSpace = false;
  };
  const inline = (value: string, open = false, content = false) => {
    if (open) flushSpace();
    prefixQuote();
    if (pendingIndent) {
      append(pendingIndent);
      pendingIndent = "";
    }
    if (activeLink && !linkOpen) {
      append("[");
      linkOpen = true;
    }
    append(value, content);
  };
  const block = () => {
    if (activeLink && linkOpen) {
      closeLink(activeLink);
      linkOpen = false;
    }
    pendingSpace = false;
    settleLead();
    append("\n\n");
    blockCount++;
    needsQuotePrefix = quoteDepth > 0;
    pendingIndent = activeItem?.indent ?? "";
  };
  const suspendLink = (frame: Frame) => {
    if (!activeLink) return;
    frame.suspendedLink = activeLink;
    block();
    activeLink = undefined;
    linkOpen = false;
  };
  /** Whether a superscript opening here follows a character it would run into. */
  const abutsText = () =>
    /[\p{L}\p{N}\p{Pe}\p{Pf}\p{Po}]$/u.test(
      activeCode
        ? activeCode.text
        : pendingSpace || activeCell?.start === output.length
          ? ""
          : last,
    );
  /** `^` before a superscript that reads as part of what it follows: a number,
   * a sign or a one-letter name, and not the `th` of 5th or a TM. */
  const caretFor = (value: string) => {
    const isRaised = raised;
    raised = false;
    return isRaised && /^(?:[\d+\-−]|\p{L}(?!\p{L}))/u.test(value) ? "^" : "";
  };
  const text = (value: string) => {
    if (activeCode) {
      activeCode.text += caretFor(value) + value;
      return;
    }
    append(caretFor(value));
    for (const part of value.split(/([\t\n\f\r ]+)/)) {
      if (!part) continue;
      if (/^[\t\n\f\r ]+$/.test(part)) {
        pendingSpace = true;
        continue;
      }
      const before = output.length;
      inline(
        part.replace(/([\\`*_[\]<>|])/g, "\\$1").replace(/~/g, "\\~"),
        true,
        true,
      );
      if (
        lead === undefined &&
        /^[#+\d-]/.test(part) &&
        output.length > before &&
        opensLine(output.length - 1)
      )
        lead = output.length - 1;
    }
  };
  const destination = (value: string) =>
    value.replace(/([\\()])/g, "\\$1").replace(/[\t\n\r ]+/g, "%20");
  const title = (value: string | undefined) =>
    value
      ? ` "${value
          .replace(/[\t\n\r ]+/g, " ")
          .trim()
          .replace(/([\\"])/g, "\\$1")}"`
      : "";
  const closeLink = (link: NonNullable<Frame["link"]>) =>
    append(`](${destination(link.href)}${title(link.title)})`);
  const inlineMarker = (name: string) => {
    if (name === "strong" || name === "b") return "**";
    if (name === "em" || name === "i") return "*";
    if (name === "s" || name === "strike" || name === "del") return "~~";
    return undefined;
  };
  const finishCode = (code: NonNullable<Frame["code"]>) => {
    if (code.inline && !code.text) return;
    let backticks = 0;
    let tildes = 0;
    let currentBackticks = 0;
    let currentTildes = 0;
    for (const character of code.text) {
      currentBackticks = character === "`" ? currentBackticks + 1 : 0;
      currentTildes = character === "~" ? currentTildes + 1 : 0;
      backticks = Math.max(backticks, currentBackticks);
      tildes = Math.max(tildes, currentTildes);
    }
    if (code.inline) {
      const fence = "`".repeat(Math.max(1, backticks + 1));
      flushSpace();
      prefixQuote();
      const available = Math.max(
        0,
        CONTENT_BYTES - outputBytes - fence.length * 2,
      );
      let payload = sliceBytes(code.text, available);
      while (payload) {
        const padding =
          /^[ `]|[ `]$/.test(payload) && !/^ +$/.test(payload) ? " " : "";
        const bytes = Buffer.byteLength(payload, "utf8");
        if (bytes + padding.length * 2 <= available) {
          appendRaw(`${fence}${padding}${payload}${padding}${fence}`);
          return;
        }
        // Padding costs at most two bytes, so at most two whole-code-point trims are needed.
        payload = sliceBytes(payload, bytes - 1);
      }
      return;
    }
    if (activeCell) {
      text(code.text);
      return;
    }
    const marker = backticks <= tildes ? "`" : "~";
    const length = Math.max(3, (marker === "`" ? backticks : tildes) + 1);
    const fence = marker.repeat(length);
    block();
    const prefix = `${fence}${code.language ?? ""}\n`;
    const quote = quoteDepth > 0 ? quotePrefix() : "";
    let payload = code.text;
    for (;;) {
      const candidate = `${prefix}${payload}${payload.endsWith("\n") ? "" : "\n"}${fence}`;
      const value = quote ? candidate.replace(/^/gm, quote) : candidate;
      const valueBytes = Buffer.byteLength(value, "utf8");
      if (outputBytes + valueBytes <= CONTENT_BYTES) {
        appendRaw(value);
        block();
        return;
      }
      // No amount of trimming can make the empty fenced block fit.
      if (!payload) return;
      const excess = valueBytes - Math.max(0, CONTENT_BYTES - outputBytes);
      payload = sliceBytes(
        payload,
        Math.max(0, Buffer.byteLength(payload, "utf8") - Math.ceil(excess)),
      );
    }
  };

  const parser = new Parser({
    onopentag(name, attributes) {
      depth++;
      if (depth > 10_000) {
        if (stack.at(-1)?.suppressed) {
          const visibleParent = stack.findLastIndex(
            (frame) => !frame.suppressed,
          );
          fallbackSuppressedDepth = visibleParent + 2;
        }
        activeCode = undefined;
        stopped = true;
      }
      if (stopped) {
        if (omitted.has(name)) fallbackOmittedDepth++;
        else pendingSpace = true;
        return;
      }
      const suppressed =
        (stack.at(-1)?.suppressed ?? false) || omitted.has(name);
      const frame: Frame = { suppressed };
      const hidden =
        ("hidden" in attributes &&
          attributes.hidden?.toLowerCase() !== "until-found") ||
        attributes["aria-hidden"]?.toLowerCase() === "true" ||
        name === "head";
      if (hidden) frame.suppressed = true;
      stack.push(frame);
      if (frame.suppressed) return;

      // A link in a superscript is set apart by its own brackets.
      if (name === "sup" || name === "a")
        raised = name === "sup" && abutsText();

      if (activeCode && !activeCode.inline) {
        if (name === "br") activeCode.text += "\n";
        if (name === "code" && attributes.class)
          activeCode.language = attributes.class.match(
            /(?:language-|lang-)([^\s]+)/,
          )?.[1];
        return;
      }
      if (name === "pre") {
        suspendLink(frame);
        frame.code = { inline: false, text: "" };
        activeCode = frame.code;
        return;
      }
      if (name === "code") {
        if (activeCode?.inline) return;
        frame.code = { inline: true, text: "" };
        activeCode = frame.code;
        return;
      }
      if (/^h[1-6]$/.test(name)) {
        block();
        // A table's chunks are taken out and written again as it closes.
        if (name === "h1" && tableDepth === 0) headingChunk ??= output.length;
        inline(`${"#".repeat(Number(name[1]))} `);
        return;
      }
      if (blocks.has(name)) {
        suspendLink(frame);
        if (name === "p" && last === " ") return;
        block();
        if (name === "main" && tableDepth === 0) mainChunk ??= output.length;
        return;
      }
      if (name === "br") {
        pendingSpace = false;
        settleLead();
        inline("  \n");
        needsQuotePrefix = quoteDepth > 0;
        return;
      }
      if (name === "hr") {
        block();
        inline("---");
        block();
        return;
      }
      const marker = inlineMarker(name);
      if (marker) {
        inline(marker, true);
        frame.marker = {
          index: output.length - 1,
          block: blockCount,
          previous: activeMarker,
        };
        activeMarker = frame.marker;
        return;
      }
      if (name === "a") {
        if (activeLink && activeCode?.inline) {
          const parent = stack.findLast(
            (candidate) =>
              candidate.link === activeLink &&
              candidate.linkCode === activeCode,
          );
          if (parent) {
            finishCode(activeCode);
            if (linkOpen) closeLink(activeLink);
            activeCode = parent.resumedCode;
            parent.link = undefined;
            parent.linkCode = undefined;
            activeLink = undefined;
            linkOpen = false;
          }
        }
        if (activeCode?.inline) {
          frame.resumedCode = activeCode;
          if (activeCode.text) finishCode(activeCode);
          activeCode.text = "";
          activeCode = undefined;
          frame.link = { href: attributes.href ?? "", title: attributes.title };
          activeLink = frame.link;
          linkOpen = true;
          inline("[", true);
          frame.linkCode = { inline: true, text: "" };
          activeCode = frame.linkCode;
          return;
        }
        if (activeLink) {
          if (linkOpen) closeLink(activeLink);
          const parent = stack.findLast(
            (candidate) => candidate.link === activeLink,
          );
          if (parent) parent.link = undefined;
          activeLink = undefined;
          linkOpen = false;
        }
        frame.link = { href: attributes.href ?? "", title: attributes.title };
        activeLink = frame.link;
        linkOpen = true;
        return inline("[", true);
      }
      if (name === "img") {
        const alt = (attributes.alt ?? "").replace(/([\\\]])/g, "\\$1");
        const close = `](${destination(attributes.src ?? "")}${title(attributes.title)})`;
        const open = "![";
        const available =
          CONTENT_BYTES - outputBytes - Buffer.byteLength(open + close, "utf8");
        inline(
          `${open}${sliceBytes(alt, Math.max(0, available))}${close}`,
          true,
        );
        return;
      }
      if (name === "blockquote") {
        suspendLink(frame);
        block();
        quoteDepth++;
        needsQuotePrefix = true;
        return;
      }
      if (name === "ul" || name === "ol") {
        suspendLink(frame);
        const start = Number.parseInt(attributes.start ?? "1");
        frame.list = {
          ordered: name === "ol",
          next: Number.isNaN(start) ? 1 : start,
          previous: activeList,
        };
        activeList = frame.list;
        block();
        return;
      }
      if (name === "li") {
        block();
        const value = Number.parseInt(attributes.value ?? "");
        if (activeList?.ordered && !Number.isNaN(value))
          activeList.next = value;
        const marker = activeList?.ordered ? `${activeList.next++}.` : "-";
        const prefix = `${(activeItem?.indent ?? "").slice(0, 24)}${marker} `;
        frame.item = {
          indent: " ".repeat(prefix.length),
          previous: activeItem,
        };
        activeItem = frame.item;
        pendingIndent = "";
        inline(prefix);
        return;
      }
      if (name === "table") {
        suspendLink(frame);
        tableDepth++;
        if (tableDepth === 1) {
          block();
          frame.table = {
            start: output.length,
            rows: [],
            fallback: false,
            previous: activeTable,
          };
          activeTable = frame.table;
        } else pendingSpace = true;
        return;
      }
      if (name === "tr") {
        if (tableDepth !== 1) {
          pendingSpace = true;
          return;
        }
        if (activeTable) activeTable.row = [];
        return;
      }
      if (name === "th" || name === "td") {
        if (tableDepth !== 1) {
          pendingSpace = true;
          return;
        }
        if (attributes.colspan || attributes.rowspan)
          activeTable!.fallback = true;
        frame.cell = { start: output.length };
        activeCell = frame.cell;
        return;
      }
      if (name === "caption") {
        frame.caption = { start: output.length };
        return;
      }
      if (name === "dt") {
        block();
        inline("**");
        return;
      }
      if (name === "dd") {
        settleLead();
        inline("\n: ");
        return;
      }
    },
    ontext(value) {
      if (stopped) {
        if (fallbackSuppressedDepth === 0 && fallbackOmittedDepth === 0)
          text(value);
        return;
      }
      if (stack.at(-1)?.suppressed) return;
      text(value);
    },
    onclosetag(name) {
      depth--;
      if (stopped) {
        if (fallbackOmittedDepth > 0 && omitted.has(name))
          fallbackOmittedDepth--;
        if (fallbackSuppressedDepth > 0 && depth < fallbackSuppressedDepth)
          fallbackSuppressedDepth = 0;
        return;
      }
      const frame = stack.pop();
      if (!frame || frame.suppressed) return;
      if (name === "sup") raised = false;
      if (frame.linkCode) {
        if (activeLink !== frame.link || !linkOpen) {
          frame.resumedCode!.text += frame.linkCode.text;
          activeCode = frame.resumedCode;
          if (activeLink === frame.link) activeLink = undefined;
          linkOpen = false;
          return;
        }
        activeCode = undefined;
        finishCode(frame.linkCode);
        if (frame.link && linkOpen) closeLink(frame.link);
        activeLink = undefined;
        linkOpen = false;
        activeCode = frame.resumedCode;
        return;
      }
      if (activeCode && !activeCode.inline && !frame.code) return;
      if (frame.code) {
        activeCode = undefined;
        finishCode(frame.code);
        if (frame.suspendedLink) activeLink = frame.suspendedLink;
        return;
      }
      if (name === "dt") {
        inline("**");
        return;
      }
      if (name === "dd") return block();
      const marker = inlineMarker(name);
      if (marker) {
        const trailingSpace = pendingSpace;
        pendingSpace = false;
        if (frame.marker) activeMarker = frame.marker.previous;
        if (
          frame.marker &&
          (frame.marker.block !== blockCount ||
            output.length === frame.marker.index + 1)
        ) {
          output[frame.marker.index] = "";
          pendingSpace = trailingSpace || frame.marker.leadingSpace === true;
          return;
        }
        inline(marker);
        pendingSpace = trailingSpace || frame.marker?.leadingSpace === true;
        return;
      }
      if (name === "a") {
        if (frame.link && (activeLink === frame.link || !activeLink)) {
          activeLink = frame.link;
          if (linkOpen || (last && last !== "\n")) closeLink(frame.link);
          linkOpen = false;
          activeLink = undefined;
        }
        return;
      }
      if (/^h[1-6]$/.test(name) || blocks.has(name)) {
        block();
        if (frame.suspendedLink) activeLink = frame.suspendedLink;
        return;
      }
      if (name === "blockquote") {
        quoteDepth--;
        block();
        if (frame.suspendedLink) activeLink = frame.suspendedLink;
        return;
      }
      if (name === "li") {
        activeItem = frame.item?.previous;
        return block();
      }
      if (name === "ul" || name === "ol") {
        activeList = frame.list?.previous;
        block();
        if (frame.suspendedLink) activeLink = frame.suspendedLink;
        return;
      }
      if ((name === "th" || name === "td") && tableDepth === 1) {
        activeCell = undefined;
        if (frame.cell) {
          const value = take(frame.cell.start)
            .replace(/[\t\r\n ]+/g, " ")
            .trim()
            .replace(/(?<!\\)\|/g, "\\|");
          activeTable?.row?.push(value);
        }
        return;
      }
      if (name === "tr") {
        if (tableDepth !== 1) return;
        if (activeTable?.row) activeTable.rows.push(activeTable.row);
        if (activeTable) activeTable.row = undefined;
        pendingSpace = true;
        return;
      }
      if (name === "caption" && frame.caption && activeTable) {
        activeTable.caption = take(frame.caption.start)
          .replace(/[\t\r\n ]+/g, " ")
          .trim();
        return;
      }
      if (name === "table") {
        tableDepth--;
        if (tableDepth === 0) {
          const table = frame.table;
          activeTable = table?.previous;
          if (table) {
            const loose = take(table.start)
              .replace(/[\t\r\n ]+/g, " ")
              .trim();
            const width = table.rows[0]?.length ?? 0;
            const rectangular =
              width > 0 && table.rows.every((row) => row.length === width);
            if (loose) {
              append(loose);
              block();
            }
            if (table.caption) {
              append(table.caption);
              block();
            }
            if (!table.fallback && rectangular) {
              const prefix = `${quoteDepth > 0 ? quotePrefix() : ""}${pendingIndent}`;
              pendingIndent = "";
              append(
                `${prefix}| ${table.rows[0]!.join(" | ")} |\n${prefix}|${" --- |".repeat(width)}`,
              );
              for (const row of table.rows.slice(1))
                append(`\n${prefix}| ${row.join(" | ")} |`);
            } else {
              for (const [index, row] of table.rows.entries()) {
                if (index > 0) block();
                const line = row.join(" | ");
                const at = lineEscapeAt(line);
                append(
                  at < 0 ? line : `${line.slice(0, at)}\\${line.slice(at)}`,
                );
              }
            }
          }
          block();
          if (frame.suspendedLink) activeLink = frame.suspendedLink;
          return;
        }
        pendingSpace = true;
      }
    },
  });
  for (let index = 0; index < html.length; index += 64 * 1024)
    parser.write(html.slice(index, index + 64 * 1024));
  parser.end();
  settleLead();

  const markdown = sliceBytes(joinChunks(output).trim(), MAX_MARKDOWN_BYTES);
  const before = joinChunks(
    output.slice(0, mainChunk ?? headingChunk ?? 0),
  ).trim();
  const content = markdown.slice(before.length).trimStart();
  return {
    mainStart: content === "" ? 0 : markdown.length - content.length,
    markdown,
  };
}

/** The chunks as one text, with blank lines settled outside raw ones. */
function joinChunks(chunks: Chunk[]) {
  const normalized: string[] = [];
  let pendingText = "";
  const flushText = () => {
    if (!pendingText) return;
    const lines = pendingText
      .replace(/[ \t]+\n/g, (space) => (space.startsWith("  ") ? "  \n" : "\n"))
      .replace(/\n{3,}/g, "\n\n")
      .split("\n");
    normalized.push(
      lines
        .map((line, index) => {
          if (line) return line;
          const before = lines[index - 1]?.match(/^(?:> )+/)?.[0];
          const after = lines[index + 1]?.match(/^(?:> )+/)?.[0];
          if (!before || !after || before.length === after.length) return line;
          return "> "
            .repeat(Math.min(before.length, after.length) / 2)
            .trimEnd();
        })
        .join("\n"),
    );
    pendingText = "";
  };
  for (const chunk of chunks) {
    if (typeof chunk !== "string") {
      flushText();
      normalized.push(chunk.raw);
      continue;
    }
    pendingText += chunk;
  }
  flushText();
  return normalized.join("");
}
