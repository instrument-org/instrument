// A call in the running window as the file and line a person edits, read from
// the source map the dev server puts at the end of each module.

import { SourceMap } from "node:module";

/** A served module's map, as a function from a place in it to where that was written, both counted from 0. */
export function readMap(text) {
  const inline = text.lastIndexOf("//# sourceMappingURL=data:");
  if (inline === -1) return undefined;
  const map = JSON.parse(Buffer.from(text.slice(text.indexOf(",", inline) + 1), "base64").toString());
  const entries = new SourceMap(map);
  return (line, column) => {
    const { originalLine, originalSource } = entries.findEntry(line, column);
    if (originalLine === undefined) return undefined;
    const content = map.sourcesContent?.[map.sources.indexOf(originalSource)] ?? "";
    return { code: content.split("\n").slice(originalLine), line: originalLine, source: originalSource };
  };
}

/** Each module's map by its address, read once; undefined for a file the dev server doesn't serve. */
export function servedMaps() {
  const maps = new Map();
  return (url) => {
    if (!maps.has(url)) {
      maps.set(url, fetch(url).then((answer) => answer.text()).then(readMap).catch(() => undefined));
    }
    return maps.get(url);
  };
}

const LIBRARY = /node_modules|\/@vite\/|@react-refresh|\.vite\/deps/;

/** A function's name without what the engine or React Compiler put on it. */
const plainName = (name) =>
  name.replace(/^(?:(?:async|new|get|set) |Object\.)+| \[as .*\]$/g, "").replace(/^(?:t\d+|_?temp\d*|<anonymous>)$/, "");

/**
 * The innermost two places a stack passes through in our own source: the
 * function's name, the module's address, the line, and the code from there on.
 */
export async function ownPlaces(stack, mapOf) {
  const places = [];
  for (const row of stack.split("\n")) {
    const [, name = "", url, line, column] = /^\s*at (?:(.+?) \()?(\w+:\/\/[^()\s]+):(\d+):(\d+)\)?$/.exec(row) ?? [];
    if (!url || LIBRARY.test(url)) continue;
    const at = (await mapOf(url))?.(line - 1, column - 1);
    if (at && LIBRARY.test(at.source)) continue;
    places.push({ code: at?.code ?? [], line: at ? at.line + 1 : Number(line), name: plainName(name), url });
    if (places.length === 2) break;
  }
  return places;
}

/** Text with no more than `most` characters. */
export const cut = (text, most) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
