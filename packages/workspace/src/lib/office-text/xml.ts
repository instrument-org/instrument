import { StringDecoder } from "node:string_decoder";
import { Parser } from "htmlparser2";

/** An element, named without its namespace prefix. */
export type El = {
  attributes: Record<string, string>;
  children: (El | string)[];
  name: string;
};

/** How much of a part is decoded at once, so none is held as one long string. */
const CHUNK_BYTES = 1024 * 1024;

/** Nested deeper than any program writes, and short of overflowing the stack. */
const MAX_DEPTH = 400;

/**
 * A part's XML as elements. Entities a file declares for itself are left as
 * written, so none expands. An older program's copy of a drawing
 * (`mc:Fallback`) is left out, since it repeats the one beside it.
 *
 * With `each`, every child of the elements named `each.of` is handed over as
 * it ends and not kept, so a sheet of a million rows is read one at a time.
 */
export function parseXml(
  bytes: Uint8Array,
  each?: { of: string; take: (el: El) => void },
): El {
  const root: El = { attributes: {}, children: [], name: "" };
  const open: El[] = [root];
  let skipping = 0;
  const parser = new Parser(
    {
      onclosetag: () => {
        if (skipping > 0) {
          skipping -= 1;
          return;
        }
        const el = open.pop();
        const parent = open.at(-1);
        if (el && parent && each && parent.name === each.of) {
          each.take(el);
        } else if (el) {
          parent?.children.push(el);
        }
      },
      onopentag: (name, attributes) => {
        if (skipping > 0 || name === "mc:Fallback") {
          skipping += 1;
          return;
        }
        if (open.length > MAX_DEPTH) {
          throw new Error("its XML is nested too deep");
        }
        open.push({
          attributes,
          children: [],
          name: name.slice(name.indexOf(":") + 1),
        });
      },
      ontext: (text) => {
        if (skipping === 0) {
          open.at(-1)?.children.push(text);
        }
      },
    },
    { decodeEntities: true, xmlMode: true },
  );
  const utf16 = utf16Of(bytes);
  if (utf16) {
    parser.write(new TextDecoder(utf16).decode(bytes));
  } else {
    const decoder = new StringDecoder("utf8");
    for (let at = 0; at < bytes.length; at += CHUNK_BYTES) {
      parser.write(decoder.write(bytes.subarray(at, at + CHUNK_BYTES)));
    }
  }
  parser.end();
  return root;
}

/** XML may be UTF-16, which its mark or its first `<` tells. */
function utf16Of(bytes: Uint8Array) {
  const [a, b] = bytes;
  if ((a === 0xff && b === 0xfe) || (a === 0x3c && b === 0)) {
    return "utf-16le";
  }
  return (a === 0xfe && b === 0xff) || (a === 0 && b === 0x3c)
    ? "utf-16be"
    : undefined;
}

export const kids = (el: El | undefined): El[] =>
  el ? el.children.filter((child) => typeof child !== "string") : [];

export const kid = (el: El | undefined, name: string): El | undefined =>
  kids(el).find((child) => child.name === name);

/** Every element named `name` inside, in order, those within one another too. */
export function all(el: El | undefined, name: string): El[] {
  const found: El[] = [];
  const visit = (each: El) => {
    for (const child of kids(each)) {
      if (child.name === name) {
        found.push(child);
      }
      visit(child);
    }
  };
  if (el) {
    visit(el);
  }
  return found;
}

/** An attribute by its name, whatever its prefix, one without any first. */
export function attr(el: El | undefined, name: string): string | undefined {
  if (!el) {
    return undefined;
  }
  return (
    el.attributes[name] ??
    Object.entries(el.attributes).find(([key]) => key.endsWith(`:${name}`))?.[1]
  );
}

/** The `r:id` and such that names a relationship, never a plain `id`. */
export const relationId = (el: El, name = "id"): string | undefined =>
  Object.entries(el.attributes).find(([key]) => key.endsWith(`:${name}`))?.[1];

/** Whether an on/off property is on: there, and not said to be off. */
export const isOn = (el: El | undefined): boolean =>
  el !== undefined && isTrue(attr(el, "val") ?? "1");

export const isTrue = (value: string | undefined): boolean =>
  value === "1" || value === "true" || value === "on";

/** All the text inside. */
export const words = (el: El | undefined): string =>
  el
    ? el.children
        .map((child) => (typeof child === "string" ? child : words(child)))
        .join("")
    : "";
