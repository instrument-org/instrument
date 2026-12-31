// The save and merge layer under the Markdown editor: what makes opening a
// file in it safe for the file.
//
// 1. Saves preserve untouched blocks. Every save re-derives what the person
//    touched from scratch: the latest disk text is split into top-level source
//    blocks (remark offsets), each paired with the ProseMirror node(s) it
//    parses into, and the editor's top-level nodes are aligned against those
//    disk nodes with a longest common subsequence over structural equality. A
//    disk block whose nodes all align with a run of editor nodes writes its
//    disk bytes; everything else goes through Milkdown's serializer. Nothing
//    depends on node identity or on a map built against an older disk text, so
//    agent edits landing between saves cannot desynchronize it. The stretches
//    of the spliced text that changed are reparsed, with a neighbor on either
//    side, as a check; where the result means something other than what the
//    editor shows (a serialized list fusing with a preserved neighbor), the
//    neighbors of the mismatch are re-serialized too, never the whole file.
//    Serialized blocks drop the backslash escapes their text does not need.
//    A list the person changed is written the same way one level down: its
//    unchanged items write their disk bytes, and only the changed ones are
//    serialized, in the list's own marker and nested indent.
// 2. External changes merge as a three-way merge of blocks: base = the disk
//    text the editor last synced with, ours = the editor, theirs = the new disk
//    text. What the agent added, removed or rewrote is applied at the matching
//    place in the editor, narrowed to the characters that changed, out of undo
//    history. A list, table or quote both sides changed merges the same way one
//    level down, by its items, rows or blocks. Only where both changed the very
//    same paragraph, cell or other block with nothing below it is the person's
//    kept and the agent's left out, counted as a conflict so it is said. An
//    addition is never part of a conflict, unless what it is in was removed.
import { logger } from "@/client/lib/logger";
import { splitFrontMatter } from "@instrument-org/shared";
import {
  Fragment,
  type Node as PMNode,
  Slice,
} from "@milkdown/kit/prose/model";
import { type Transaction } from "@milkdown/kit/prose/state";
import { type Mappable } from "@milkdown/kit/prose/transform";
import { type EditorView } from "@milkdown/kit/prose/view";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

export interface BodyAnalysis {
  body: string;
  context: string;
  groups: Group[];
  lead: string;
  nodes: NodeEntry[];
}

/** A disk text, analyzed: its front matter, and its body as blocks aligned with nodes. */
export interface DiskState extends BodyAnalysis {
  fm: string;
  text: string;
  version: string;
}

/** A range of the editor document an external change touched, for the highlight. */
export interface FlashRange {
  from: number;
  to: number;
}

/** One top-level source block of a body and the editor nodes it parses into. */
export interface Group {
  /**
   * Where the block itself ends, or its start for one that parses to
   * nothing. From here to `end` is what the editor does not show and the
   * serializer cannot write: the definitions folded into it.
   */
  blockEnd: number;
  defs: string[];
  end: number;
  /** Index of the group's first node in the analysis' `nodes`, or -1 when none aligned. */
  first: number;
  index: number;
  parsed: null | PMNode[];
  size: number;
  start: number;
}

interface MdNode {
  children?: MdNode[];
  position?: { end: MdPoint; start: MdPoint };
  type: string;
}

interface MdPoint {
  offset?: number;
}

interface NodeEntry {
  group: Group | null;
  node: PMNode;
}
interface SpliceStats {
  note: string;
  preserved: number;
  serialized: number;
}

// A single `$` is not math, as in Studio's static renderer: `$42,000` is money.
const remark = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath, { singleDollarTextMath: false });

const parseTree = (text: string): MdNode => remark.parse(text);
const startOf = (n: MdNode) => n.position?.start.offset ?? 0;
const endOf = (n: MdNode) => n.position?.end.offset ?? 0;

interface NodeJson {
  attrs?: Record<string, unknown>;
  content?: NodeJson[];
  type: string;
}

/**
 * A node's (or fragment's) children with their offsets. ProseMirror nodes are
 * not iterable, so a loop over children goes through this.
 */
export function childrenOf(
  parent: Fragment | PMNode,
): { index: number; node: PMNode; offset: number }[] {
  const out: { index: number; node: PMNode; offset: number }[] = [];
  let offset = 0;
  for (let index = 0; index < parent.childCount; index++) {
    const node = parent.child(index);
    out.push({ index, node, offset });
    offset += node.nodeSize;
  }
  return out;
}

// ---------------------------------------------------------------- node comparison

/** Milkdown's trailing plugin keeps an empty paragraph at the end; it is not content. */
function contentNodes(pmDoc: PMNode): PMNode[] {
  const nodes: PMNode[] = [];
  for (const { node: n } of childrenOf(pmDoc)) nodes.push(n);
  while (nodes.length > 0) {
    const last = nodes.at(-1);
    if (last?.type.name === "paragraph" && last.content.size === 0) {
      nodes.pop();
    } else {
      break;
    }
  }
  return nodes;
}

/**
 * Structural identity of a node, ignoring the attrs {@link comparableAttrs}
 * leaves out. Nodes are immutable, so the key is cached per node object.
 */
const keyCache = new WeakMap<PMNode, string>();
function keyOf(node: PMNode): string {
  let k = keyCache.get(node);
  if (k === undefined) {
    // `toJSON` is typed loosely by ProseMirror; its shape is NodeJson.
    k = JSON.stringify(comparableJson(node.toJSON() as NodeJson));
    keyCache.set(node, k);
  }
  return k;
}

/**
 * A node's attrs without what structural comparison ignores: heading ids
 * (Milkdown fills those in after parsing; they are not in the Markdown) and a
 * list's bullet marker or number delimiter (a save writes the disk list's own,
 * and a list made in the editor has none until it is read back).
 */
function comparableAttrs(
  type: string,
  attrs: Record<string, unknown>,
): Record<string, unknown> {
  if (type === "heading" && attrs.id) {
    return { ...attrs, id: "" };
  }
  if (type === "bullet_list" && attrs.marker != null) {
    return { ...attrs, marker: null };
  }
  if (type === "ordered_list" && attrs.delimiter != null) {
    return { ...attrs, delimiter: null };
  }
  return attrs;
}

/** A node's JSON with {@link comparableAttrs}, in place. */
function comparableJson(json: NodeJson): NodeJson {
  if (json.attrs) {
    json.attrs = comparableAttrs(json.type, json.attrs);
  }
  for (const child of json.content ?? []) {
    comparableJson(child);
  }
  return json;
}

/** A copy with {@link comparableAttrs}, so position diffs ignore the rest. */
function comparable(node: PMNode): PMNode {
  if (node.isText || node.isLeaf) {
    return node;
  }
  const kids: PMNode[] = [];
  for (const { node: c } of childrenOf(node)) kids.push(comparable(c));
  return node.type.create(
    comparableAttrs(node.type.name, node.attrs),
    kids,
    node.marks,
  );
}

const sameKeys = (a: readonly PMNode[], b: readonly PMNode[]) =>
  a.length === b.length && a.every((n, i) => b[i] && keyOf(n) === keyOf(b[i]));

/**
 * One stretch of a spliced body: a disk block written as it is, a list
 * written item by item over the disk list it replaced, or editor nodes
 * through the serializer.
 */
type Item =
  | {
      from: number;
      group: Group;
      hides?: undefined;
      list?: undefined;
      nodes?: undefined;
    }
  | {
      from: number;
      group?: undefined;
      hides?: undefined;
      list: { group: Group; text: string };
      nodes?: undefined;
    }
  | {
      from: number;
      group?: undefined;
      /** The disk block its last node stands for, when that hides definitions, which go right after it. */
      hides?: Group | undefined;
      list?: undefined;
      nodes: PMNode[];
    };

/** LCS over two key arrays; returns, for each index of `a`, the matched index in `b` or -1. */
function lcsMatch(a: readonly string[], b: readonly string[]): number[] {
  const n = a.length;
  const m = b.length;
  // Trim the common prefix and suffix first: agent edits and typing touch few blocks.
  let lo = 0;
  while (lo < n && lo < m && a[lo] === b[lo]) {
    lo++;
  }
  let hi = 0;
  while (hi < n - lo && hi < m - lo && a[n - 1 - hi] === b[m - 1 - hi]) {
    hi++;
  }
  const out = Array.from({ length: n }, () => -1);
  for (let i = 0; i < lo; i++) {
    out[i] = i;
  }
  for (let i = 0; i < hi; i++) {
    out[n - 1 - i] = m - 1 - i;
  }
  const A = a.slice(lo, n - hi);
  const B = b.slice(lo, m - hi);
  const dp = Array.from(
    { length: A.length + 1 },
    () => new Uint32Array(B.length + 1),
  );
  const at = (i: number, j: number) => dp[i]?.[j] ?? 0;
  for (let i = A.length - 1; i >= 0; i--) {
    const row = dp[i];
    if (!row) {
      continue;
    }
    for (let j = B.length - 1; j >= 0; j--) {
      row[j] =
        A[i] === B[j]
          ? at(i + 1, j + 1) + 1
          : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  for (let i = 0, j = 0; i < A.length && j < B.length;) {
    if (A[i] === B[j]) {
      out[lo + i] = lo + j;
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

/** The disk block an item of a splice writes over, if any. */
const itemGroup = (it: Item | undefined) => it?.group ?? it?.list?.group;

/** `text` with every line after its first indented by `by` spaces. */
const indented = (text: string, by: number) =>
  text.replaceAll(/\n(?=[^\n])/g, `\n${" ".repeat(by)}`);

const isList = (n: PMNode) =>
  n.type.name === "bullet_list" || n.type.name === "ordered_list";
const isDefinition = (type: string) =>
  type === "definition" || type === "footnoteDefinition";
const isEmptyParagraph = (n: PMNode) =>
  n.type.name === "paragraph" && n.content.size === 0;

/** A quote the editor shows with nothing in it: a bare `>`, or one holding only a link definition, which parsing takes out. */
const isBlankQuote = (n: PMNode) =>
  n.type.name === "blockquote" &&
  childrenOf(n).every(({ node }) => isEmptyParagraph(node));
const hasBlankQuote = (n: PMNode): boolean =>
  isBlankQuote(n) || childrenOf(n).some(({ node }) => hasBlankQuote(node));

/** A line of a list item or a quote that is a break alone, as an empty paragraph in one is written. */
const NESTED_BREAK = /^(?=[ \t>])[ \t>]*<br *\/?>[ \t]*$/im;

/**
 * `node` without the list items that hold only an empty paragraph (Return at
 * an item's end) and the empty paragraphs after an item's text (Backspace at
 * the start of the next one) or in a quote, which Milkdown would serialize as
 * `- <br />` and as an indented or quoted `<br />`; a list or a quote left
 * with nothing goes too. Like an empty paragraph, each is written once
 * something is typed in it. `keepsBreaks` is for a file that has such a
 * `<br />` itself, where the paragraph may be what the file says: only the
 * items go. `keepsBlankQuotes` is for a changed block whose disk version has
 * a quote with nothing in it.
 */
function withoutEmptyItems(
  node: PMNode,
  keepsBreaks: boolean,
  keepsBlankQuotes: boolean,
): PMNode[] {
  if (node.isText || node.isLeaf) {
    return [node];
  }
  if (
    node.type.name === "list_item" &&
    node.childCount === 1 &&
    node.firstChild &&
    isEmptyParagraph(node.firstChild)
  ) {
    return [];
  }
  if (keepsBlankQuotes && isBlankQuote(node)) {
    return [node];
  }
  let changed = false;
  const kids: PMNode[] = [];
  const isQuote = node.type.name === "blockquote";
  for (const { index, node: child } of childrenOf(node)) {
    // An item's first child stays, since the schema wants its text.
    const isLeftOut =
      !keepsBreaks &&
      isEmptyParagraph(child) &&
      (isQuote || (node.type.name === "list_item" && index > 0));
    const kept = isLeftOut
      ? []
      : withoutEmptyItems(child, keepsBreaks, keepsBlankQuotes);
    if (kept.length !== 1 || kept[0] !== child) {
      changed = true;
    }
    kids.push(...kept);
  }
  if (!changed) {
    return [node];
  }
  if ((isList(node) || isQuote) && kids.length === 0) {
    return [];
  }
  return [node.type.create(node.attrs, kids, node.marks)];
}

export interface DocSyncDeps {
  /** Milkdown's parser: Markdown to a document node. Throws on some input. */
  parse: (markdown: string) => PMNode;
  /** Milkdown's serializer: a document node to Markdown. */
  serialize: (doc: PMNode) => string;
  view: () => EditorView;
}

/**
 * Where two texts differ, as [{ os, oe, ns, ne }] ranges of `a` and `b`: the
 * common prefix and suffix trimmed, and a long remainder split at a paragraph
 * both hold exactly once, so edits far apart stay separate hunks.
 */
interface Hunk {
  ne: number;
  ns: number;
  oe: number;
  os: number;
}

/**
 * The analysis and splice machinery bound to one editor. Holds no disk state
 * of its own beyond caches; the caller keeps the `DiskState` it last synced
 * with and passes it in.
 */
export function createDocSync({ parse, serialize, view }: DocSyncDeps) {
  const parseCache = new Map<string, null | PMNode[]>();
  // context text -> how many top-level nodes it parses into
  const contextSize = new Map<string, number>();
  let lastSplice: SpliceStats = { note: "", preserved: 0, serialized: 0 };
  // The analysis of the last spliced body, built from disk analysis `base`.
  let splicedDisk: null | { base: DiskState; next: BodyAnalysis | null } = null;

  /** The top-level nodes one source block parses into. Definitions ride along as context so footnote references resolve. */
  function nodesForSlice(
    slice: string,
    context: string,
    cache = true,
  ): null | PMNode[] {
    const key = `${slice}\u0000${context}`;
    if (cache && parseCache.has(key)) {
      return parseCache.get(key) ?? null;
    }
    let nodes: null | PMNode[];
    try {
      if (context) {
        const withCtx = contentNodes(parse(`${slice}\n\n${context}`));
        let size = contextSize.get(context);
        if (size === undefined) {
          if (contextSize.size > 20) {
            contextSize.clear();
          }
          size = contentNodes(parse(context)).length;
          contextSize.set(context, size);
        }
        nodes = withCtx.slice(0, withCtx.length - size);
      } else {
        nodes = contentNodes(parse(slice));
      }
    } catch {
      // Milkdown's parser throws on some input; treat the block as unmappable.
      nodes = null;
    }
    if (!cache) {
      return nodes;
    }
    if (parseCache.size > 2000) {
      parseCache.clear();
    }
    parseCache.set(key, nodes);
    return nodes;
  }

  /**
   * The source blocks of `text`, a stretch of the body starting at body
   * offset `at`, paired with `children`, the nodes the stretch parses into.
   * Blocks that parse to nothing (link definitions, and the comments written
   * as them) fold into the previous block, past its `blockEnd`; each group
   * lists its definitions.
   */
  function analyze(
    text: string,
    at: number,
    children: PMNode[],
    context: string,
    tree: MdNode = parseTree(text),
  ) {
    const groups: Group[] = [];
    for (const n of tree.children ?? []) {
      const start = startOf(n);
      const end = endOf(n);
      const slice = text.slice(start, end);
      const def = isDefinition(n.type) ? [slice] : [];
      const parsed = nodesForSlice(slice, context);
      const previous = groups.at(-1);
      if (parsed?.length === 0 && previous) {
        previous.end = at + end;
        previous.defs.push(...def);
        continue;
      }
      groups.push({
        blockEnd: at + (parsed?.length === 0 ? start : end),
        defs: def,
        end: at + end,
        first: -1,
        index: 0,
        parsed,
        size: 0,
        start: at + start,
      });
    }
    const nodes: NodeEntry[] = children.map((node) => ({ group: null, node }));
    let j = 0;
    for (const g of groups) {
      const parsed = g.parsed;
      if (!parsed?.length) {
        continue;
      }
      for (let k = j; k + parsed.length <= children.length; k++) {
        if (runMatches(children, k, parsed)) {
          g.first = k;
          g.size = parsed.length;
          for (let m = 0; m < g.size; m++) {
            const entry = nodes[k + m];
            if (entry) {
              entry.group = g;
            }
          }
          j = k + g.size;
          break;
        }
      }
    }
    return { groups, nodes };
  }

  /**
   * Analyze a whole body: its nodes, and the source block (byte range) each
   * node came from. `context` is the body's link and footnote definitions,
   * which every block is parsed with. Throws when Milkdown cannot parse it.
   */
  function analyzeBody(body: string): BodyAnalysis {
    const tree = parseTree(body);
    const context = (tree.children ?? [])
      .filter((n) => isDefinition(n.type))
      .map((n) => body.slice(startOf(n), endOf(n)))
      .join("\n\n");
    const { groups, nodes } = analyze(
      body,
      0,
      contentNodes(parse(body)),
      context,
      tree,
    );
    for (const [i, g] of groups.entries()) {
      g.index = i;
    }
    return { body, context, groups, lead: /^\s*/.exec(body)?.[0] ?? "", nodes };
  }

  /** Analyze a disk text: front matter, then the body as analyzeBody does. */
  function loadDisk(text: string, version: string): DiskState {
    const { body, fm } = splitFrontMatter(text);
    return { fm, text, version, ...analyzeBody(body) };
  }

  /**
   * analyzeBody(body) for a body that differs from the analyzed `d.body` in a
   * few places, without reparsing the rest: blocks outside the changed
   * stretches keep their analysis (offsets shifted), and each stretch is
   * reparsed with one unchanged block on either side. Those neighbors must
   * come back exactly as they were, so a change that reaches past them (an
   * unclosed fence, a list that fuses with the next one) is caught. Returns
   * null where the result could differ from a full analysis.
   */
  function patchBody(d: BodyAnalysis, body: string): BodyAnalysis | null {
    const G = d.groups;
    const n = G.length;
    const mapped = (i: number) => (G[i]?.first ?? -1) >= 0;
    const regions: { delta: number; hi: number; lo: number }[] = [];
    for (const h of diffHunks(d.body, body)) {
      let lo = G.findLastIndex((g) => g.end <= h.os);
      while (lo > 0 && !(mapped(lo) && mapped(lo - 1))) {
        lo--;
      }
      let hi = G.findIndex((g) => g.start >= h.oe);
      if (hi < 0) {
        hi = n - 1;
      }
      while (hi >= 0 && hi < n - 1 && !(mapped(hi) && mapped(hi + 1))) {
        hi++;
      }
      lo = Math.max(lo, 0);
      const delta = h.ne - h.ns - (h.oe - h.os);
      const last = regions.at(-1);
      if (last && lo <= last.hi + 1) {
        last.hi = Math.max(last.hi, hi);
        last.delta += delta;
      } else {
        regions.push({ delta, hi, lo });
      }
    }

    const groups: Group[] = [];
    const nodes: NodeEntry[] = [];
    const moved = new Map<Group, Group>(); // old group -> its copy
    let g0 = 0; // next old group to keep
    let n0 = 0; // next old node to keep
    let shift = 0;
    const keep = (gTo: number, nTo: number) => {
      const nodeShift = nodes.length - n0;
      for (; g0 < gTo; g0++) {
        const g = G[g0];
        if (!g) {
          continue;
        }
        const copy = {
          ...g,
          blockEnd: g.blockEnd + shift,
          end: g.end + shift,
          first: g.first >= 0 ? g.first + nodeShift : -1,
          start: g.start + shift,
        };
        moved.set(g, copy);
        groups.push(copy);
      }
      for (; n0 < nTo; n0++) {
        const entry = d.nodes[n0];
        if (entry) {
          nodes.push({
            group: entry.group ? (moved.get(entry.group) ?? null) : null,
            node: entry.node,
          });
        }
      }
    };
    const oldNodes = (g: Group | undefined) =>
      g ? d.nodes.slice(g.first, g.first + g.size).map((x) => x.node) : [];

    for (const { delta, hi, lo } of regions) {
      if (hi < lo) {
        return null;
      }
      const before = G[lo - 1];
      const after = G[hi + 1];
      const oStart = lo > 0 && before ? before.end : 0;
      const oEnd = hi < n - 1 && after ? after.start : d.body.length;
      keep(lo, lo > 0 && before ? before.first + before.size : 0);
      const start = oStart + shift;
      const end = oEnd + shift + delta;
      const text = body.slice(start, end);
      const children = nodesForSlice(text, d.context, false);
      if (!children) {
        return null;
      }
      const r = analyze(text, start, children, d.context);
      const oldDefs = G.slice(lo, hi + 1).flatMap((g) => g.defs);
      const newDefs = r.groups.flatMap((g) => g.defs);
      if (oldDefs.join("\n\n") !== newDefs.join("\n\n")) {
        return null;
      }
      const gLo = G[lo];
      if (lo > 0 && gLo) {
        const first = r.groups[0];
        if (
          !first ||
          first.start !== gLo.start + shift ||
          first.end !== gLo.end + shift ||
          first.first !== 0 ||
          !sameKeys(children.slice(0, first.size), oldNodes(gLo))
        ) {
          return null;
        }
      }
      const gHi = G[hi];
      if (hi < n - 1 && gHi) {
        const last = r.groups.at(-1);
        const s = shift + delta;
        if (
          !last ||
          last.start !== gHi.start + s ||
          last.end !== gHi.end + s ||
          last.first < 0 ||
          last.first + last.size !== children.length ||
          !sameKeys(children.slice(last.first), oldNodes(gHi))
        ) {
          return null;
        }
      }
      const base = nodes.length;
      for (const g of r.groups) {
        if (g.first >= 0) {
          g.first += base;
        }
        groups.push(g);
      }
      nodes.push(...r.nodes);
      g0 = hi + 1;
      n0 = hi < n - 1 && after ? after.first : d.nodes.length;
      shift += delta;
    }
    keep(n, d.nodes.length);
    for (const [i, g] of groups.entries()) {
      g.index = i;
    }
    return {
      body,
      context: d.context,
      groups,
      lead: /^\s*/.exec(body)?.[0] ?? "",
      nodes,
    };
  }

  /** loadDisk(text, version), reusing the analysis of `d` wherever the text did not change. */
  function patchDisk(d: DiskState, text: string, version: string): DiskState {
    const { body, fm } = splitFrontMatter(text);
    const next = body === d.body ? d : patchBody(d, body);
    return next
      ? {
          body,
          context: next.context,
          fm,
          groups: next.groups,
          lead: next.lead,
          nodes: next.nodes,
          text,
          version,
        }
      : loadDisk(text, version);
  }

  /**
   * Serialized Markdown for `nodes` with every backslash escape removed that
   * the text does not need: the result must parse, with the document's link
   * and footnote definitions as `context`, to exactly what `md` parses to.
   * Escapes are dropped all at once, and where that changes the meaning, the
   * set is halved until the ones that matter are isolated.
   */
  function minimizeEscapes(
    md: string,
    nodes: PMNode[],
    context: string,
  ): string {
    const sites = escapeSites(md);
    if (sites.length === 0) {
      return md;
    }
    const without = (drop: number[]) => {
      const set = new Set(drop);
      let out = "";
      let last = 0;
      for (const i of sites) {
        if (set.has(i)) {
          out += md.slice(last, i);
          last = i + 1;
        }
      }
      return out + md.slice(last);
    };
    // What the escaped text means; where the serializer cannot round-trip the
    // block exactly, that meaning, not the editor's nodes, is what dropping an
    // escape must keep.
    const target = nodesForSlice(md, context) ?? nodes;
    let budget = 48;
    const ok = (drop: number[]) => {
      budget--;
      const re = nodesForSlice(without(drop), context);
      return !!re && sameKeys(re, target);
    };
    const dropped: number[] = [];
    const tryGroup = (group: number[]) => {
      if (group.length === 0 || budget <= 0) {
        return;
      }
      if (ok([...dropped, ...group])) {
        dropped.push(...group);
        return;
      }
      if (group.length === 1) {
        return;
      }
      tryGroup(group.slice(0, group.length >> 1));
      tryGroup(group.slice(group.length >> 1));
    };
    tryGroup(sites);
    return dropped.length > 0 ? without(dropped) : md;
  }

  /**
   * A top-level list the editor changed some items of, written over the disk
   * list `g` item by item (see {@link listText}). Null when `g` is not one
   * list of the same kind, when no item survived or stands in the place of
   * one, or when the result would not parse back to exactly `node`.
   */
  function splicedList(node: PMNode, g: Group, d: BodyAnalysis): null | string {
    const diskNode =
      g.first >= 0 && g.size === 1 ? d.nodes[g.first]?.node : undefined;
    if (!diskNode) {
      return null;
    }
    const source = d.body.slice(g.start, g.end);
    const list = parseTree(source).children?.[0];
    if (!list) {
      return null;
    }
    const text = listText(node, diskNode, list, source, d.context);
    return text === null ? null : text + source.slice(endOf(list));
  }

  /**
   * A list written over the disk list it replaced, `list` being that list's
   * Markdown node with offsets into `source`: each item the editor still has
   * unchanged (aligned by structure, as blocks are) writes its disk bytes,
   * with the disk's spacing between items that were neighbors there. A
   * changed item paired with the disk item it replaced keeps that item's
   * marker and every child block it did not change, a changed nested list
   * the same way one level down; any other goes through the serializer and
   * is given the list's own marker and nested indent. With `context`, the
   * result must parse back to exactly `node`; a nested list, whose lines
   * carry their indent from the file, is checked with the list it is in.
   */
  function listText(
    node: PMNode,
    diskNode: PMNode,
    list: MdNode,
    source: string,
    context: null | string,
  ): null | string {
    const mdItems = list.type === "list" ? (list.children ?? []) : [];
    const diskItems = childrenOf(diskNode).map((c) => c.node);
    const items = childrenOf(node).map((c) => c.node);
    const firstItem = mdItems[0];
    if (
      !isList(node) ||
      diskNode.type !== node.type ||
      !firstItem ||
      mdItems.length !== diskItems.length
    ) {
      return null;
    }
    const match = lcsMatch(items.map(keyOf), diskItems.map(keyOf));
    const counterpart = pairUnmatched(match, diskItems.length);
    if (match.every((m) => m < 0) && counterpart.size === 0) {
      return null;
    }
    const schema = node.type.schema;
    const ordered = node.type.name === "ordered_list";
    const lineStart = (at: number) => source.lastIndexOf("\n", at - 1) + 1;
    const columnOf = (at: number) => at - lineStart(at);
    const slice = (n: MdNode) => source.slice(startOf(n), endOf(n));
    const itemSource = (m: number) => {
      const item = mdItems[m];
      return item ? slice(item) : "";
    };
    const column = columnOf(startOf(firstItem));
    const marker = /^(?:([*+-])|(\d+)([.)]))/.exec(itemSource(0));
    const numberOf = (m: number) => Number(/^\d+/.exec(itemSource(m))?.[0]);
    // How far past the list's column the items' continuation lines stand,
    // the shallowest seen: where the list keeps its nested blocks.
    let nested: number | undefined;
    for (const [m] of mdItems.entries()) {
      for (const line of itemSource(m).split("\n").slice(1)) {
        if (line.trim()) {
          const indent = (/^ */.exec(line)?.[0].length ?? 0) - column;
          nested = Math.min(nested ?? indent, indent);
        }
      }
    }
    const secondItem = mdItems[1];
    const separator = secondItem
      ? source.slice(endOf(firstItem), startOf(secondItem))
      : `\n${" ".repeat(column)}`;
    const serializeBlock = (block: PMNode) =>
      serialize(schema.topNodeType.create(null, [block])).replaceAll(
        /^\n+|\n+$/g,
        "",
      );

    /** A changed item as the serializer writes it, given the list's marker and nested indent. */
    const serializedItem = (item: PMNode, number: number) => {
      const attrs = ordered ? { ...node.attrs, order: number } : node.attrs;
      const md = serializeBlock(node.type.create(attrs, [item]));
      const head = /^(?:[*+-]|\d+[.)])([ \t]+)/.exec(md);
      if (!head) {
        return null;
      }
      const width = head[0].length;
      const shift =
        nested !== undefined && nested > width && nested < width + 4
          ? nested - width
          : 0;
      const own = ordered
        ? `${number}${marker?.[3] ?? "."}`
        : (marker?.[1] ?? "-");
      return indented(
        `${own}${head[1] ?? " "}${md.slice(width)}`,
        column + shift,
      );
    };

    /** A changed item written over the disk item `m` it replaced, keeping the child blocks it did not change. */
    const reusedItem = (item: PMNode, m: number, number: number) => {
      const mdItem = mdItems[m];
      const diskItem = diskItems[m];
      const mdKids = mdItem?.children ?? [];
      const firstKid = mdKids[0];
      if (
        !mdItem ||
        !diskItem ||
        !firstKid ||
        mdKids.length !== diskItem.childCount ||
        JSON.stringify(item.attrs) !== JSON.stringify(diskItem.attrs)
      ) {
        return null;
      }
      const kids = childrenOf(item).map((c) => c.node);
      const diskKids = childrenOf(diskItem).map((c) => c.node);
      const kidMatch = lcsMatch(kids.map(keyOf), diskKids.map(keyOf));
      const kidCounterpart = pairUnmatched(kidMatch, diskKids.length);
      const contentColumn = columnOf(startOf(firstKid));
      const secondKid = mdKids[1];
      const kidSeparator = secondKid
        ? source.slice(endOf(firstKid), startOf(secondKid))
        : `\n${" ".repeat(contentColumn)}`;
      const prefix = source.slice(startOf(mdItem), startOf(firstKid));
      let text = ordered ? prefix.replace(/^\d+/, String(number)) : prefix;
      let previous = -2;
      for (const [k, kid] of kids.entries()) {
        const at = kidMatch[k] ?? -1;
        const standsFor = at >= 0 ? at : (kidCounterpart.get(k) ?? -2);
        const before = mdKids[previous];
        const here = mdKids[standsFor];
        if (k > 0) {
          text +=
            before && here && standsFor === previous + 1
              ? source.slice(endOf(before), startOf(here))
              : kidSeparator;
        }
        const diskKid = diskKids[standsFor];
        text +=
          at >= 0 && here
            ? slice(here)
            : ((here && diskKid
                ? listText(kid, diskKid, here, source, null)
                : null) ?? indented(serializeBlock(kid), contentColumn));
        previous = standsFor;
      }
      return text;
    };

    const build = (reuse: boolean) => {
      let text = "";
      let next = marker?.[2]
        ? Number(marker[2])
        : Number(node.attrs.order ?? 1);
      let previous = -2;
      for (const [i, item] of items.entries()) {
        const m = match[i] ?? -1;
        const standsFor = m >= 0 ? m : (counterpart.get(i) ?? -2);
        const before = mdItems[previous];
        const here = mdItems[standsFor];
        if (i > 0) {
          text +=
            before && here && standsFor === previous + 1
              ? source.slice(endOf(before), startOf(here))
              : separator;
        }
        if (m >= 0) {
          text += itemSource(m);
          next = ordered ? numberOf(m) + 1 : next;
        } else {
          const written =
            (reuse && standsFor >= 0
              ? reusedItem(item, standsFor, next)
              : null) ?? serializedItem(item, next);
          if (written === null) {
            return null;
          }
          text += written;
          next++;
        }
        previous = standsFor;
      }
      return text;
    };

    for (const reuse of [true, false]) {
      const text = build(reuse);
      if (text !== null && context === null) {
        return text;
      }
      const reparsed =
        text === null || context === null ? null : nodesForSlice(text, context);
      if (text !== null && reparsed && sameKeys(reparsed, [node])) {
        return text;
      }
    }
    return null;
  }

  /**
   * Disk bytes for every block the editor still has unchanged, serializer
   * output for the rest. The definitions a changed or deleted block hides are
   * written from the disk too: the editor never showed them, so nobody chose
   * to take them out.
   */
  function splicedBody(pmDoc: PMNode, d: DiskState): string {
    // Empty paragraphs (Enter pressed twice) and empty list items are not
    // written; Milkdown would serialize each as a `<br />` nobody typed. A
    // block the disk has as it stands is left alone, blank or not.
    const shown = contentNodes(pmDoc).filter((n) => !isEmptyParagraph(n));
    const onDisk = lcsMatch(
      shown.map(keyOf),
      d.nodes.map((x) => keyOf(x.node)),
    );
    const unchanged = new Set(onDisk);
    const keepsBreaks = NESTED_BREAK.test(d.body);
    const keepsBlankQuotes = d.nodes.some(
      (x, i) => !unchanged.has(i) && hasBlankQuote(x.node),
    );
    const E = shown.flatMap((n, i) =>
      (onDisk[i] ?? -1) >= 0
        ? [n]
        : withoutEmptyItems(n, keepsBreaks, keepsBlankQuotes),
    );
    if (
      sameKeys(
        E,
        d.nodes.map((x) => x.node),
      )
    ) {
      lastSplice = { note: "", preserved: d.groups.length, serialized: 0 };
      return d.body;
    }
    const match = lcsMatch(
      E.map(keyOf),
      d.nodes.map((x) => keyOf(x.node)),
    );
    const standsFor = pairUnmatched(match, d.nodes.length);
    const hiddenIn = (g: Group) => d.body.slice(g.blockEnd, g.end);
    /** The disk block editor node `i` is the last of, when that hides definitions. */
    const hidesAfter = (i: number) => {
      const matched = match[i] ?? -1;
      const m = matched >= 0 ? matched : (standsFor.get(i) ?? -1);
      const g = d.nodes[m]?.group;
      return g && m === g.first + g.size - 1 && hiddenIn(g) ? g : undefined;
    };
    const demoted = new Set<Group>();
    // The previous attempt, while widening.
    let prev:
      | undefined
      | {
          bad: number;
          next: BodyAnalysis | null;
          stats: { preserved: number; serialized: number };
          text: string;
        };
    const schema = pmDoc.type.schema;
    let note = "";
    const groupAt = (i: number) => {
      const m = match[i] ?? -1;
      return m >= 0 ? (d.nodes[m]?.group ?? null) : null;
    };

    for (let attempt = 0; ; attempt++) {
      // Walk the editor's nodes; a disk group is intact when all of its nodes
      // align, in order, with consecutive editor nodes.
      const walked: Item[] = [];
      for (let i = 0; i < E.length;) {
        const g = groupAt(i);
        const intact =
          g !== null &&
          !demoted.has(g) &&
          match[i] === g.first &&
          Array.from(
            { length: g.size },
            (_, m) => match[i + m] === g.first + m,
          ).every(Boolean);
        if (intact) {
          walked.push({ from: i, group: g });
          i += g.size;
        } else {
          const last = walked.at(-1);
          const node = E[i];
          if (node) {
            const hides = hidesAfter(i);
            if (last?.nodes && !last.hides) {
              last.nodes.push(node);
              last.hides = hides;
            } else {
              walked.push({ from: i, hides, nodes: [node] });
            }
          }
          i++;
        }
      }

      // A changed list is written item by item over the disk list it stands
      // in the place of: one of the same kind, between the same intact
      // neighbors, that nothing else was written over.
      const used = new Set<Group>();
      const spliced: Item[] = [];
      for (const [k, it] of walked.entries()) {
        if (!it.nodes) {
          spliced.push(it);
          continue;
        }
        const lo = walked.slice(0, k).findLast((x) => x.group)?.group?.index;
        const hi = walked.slice(k + 1).find((x) => x.group)?.group?.index;
        let candidates = d.groups
          .slice((lo ?? -1) + 1, hi ?? d.groups.length)
          .filter((g) => !demoted.has(g));
        let run: PMNode[] = [];
        let runFrom = it.from;
        for (const [offset, node] of it.nodes.entries()) {
          const g = isList(node)
            ? candidates.find((c) => d.nodes[c.first]?.node.type === node.type)
            : undefined;
          const text = g && !used.has(g) ? splicedList(node, g, d) : null;
          if (g && text !== null) {
            if (run.length > 0) {
              spliced.push({ from: runFrom, nodes: run });
              run = [];
            }
            spliced.push({ from: it.from + offset, list: { group: g, text } });
            used.add(g);
            candidates = candidates.slice(candidates.indexOf(g) + 1);
          } else {
            if (run.length === 0) {
              runFrom = it.from + offset;
            }
            run.push(node);
          }
        }
        if (run.length > 0) {
          spliced.push({ from: runFrom, hides: it.hides, nodes: run });
        }
      }

      let text = d.lead;
      let isEmpty = true;
      // The disk block whose end the text stands at, -1 at the start, or null
      // after serialized nodes.
      let tail: null | number = -1;
      // The first disk block not yet written or passed over.
      let reached = 0;
      const separatorTo = (g: Group) =>
        tail === g.index - 1
          ? d.body.slice(d.groups[tail]?.end ?? g.start, g.start)
          : isEmpty
            ? ""
            : "\n\n";
      /** Writes what the disk blocks before `index` hide, where nothing has yet. */
      const writeHidden = (index: number) => {
        for (const g of d.groups.slice(reached, index)) {
          const hidden = hiddenIn(g);
          if (!hidden) {
            continue;
          }
          const gap = /^\s*/.exec(hidden)?.[0] ?? "";
          text +=
            g.blockEnd === g.start
              ? separatorTo(g)
              : isEmpty
                ? ""
                : // Right under a heading is fine, but not under a paragraph.
                  /\n\s*\n/.test(gap)
                  ? gap
                  : "\n\n";
          text += hidden.slice(gap.length);
          tail = g.index;
          isEmpty = false;
        }
        reached = Math.max(reached, index);
      };
      let preserved = 0;
      let serialized = 0;
      for (const it of spliced) {
        const here = itemGroup(it);
        writeHidden((here ?? it.hides)?.index ?? 0);
        text += here ? separatorTo(here) : isEmpty ? "" : "\n\n";
        isEmpty = false;
        if (it.group) {
          text += d.body.slice(it.group.start, it.group.end);
          preserved++;
        } else if (it.list) {
          text += it.list.text;
          serialized++;
        } else {
          const md = serialize(
            schema.topNodeType.create(null, it.nodes),
          ).replaceAll(/^\n+|\n+$/g, "");
          text += minimizeEscapes(md, it.nodes, d.context);
          serialized += it.nodes.length;
        }
        tail = here ? here.index : null;
        if (here) {
          reached = here.index + 1;
        } else if (it.hides) {
          writeHidden(it.hides.index + 1);
        }
      }
      writeHidden(d.groups.length);
      const last = d.groups.at(-1);
      text += isEmpty
        ? ""
        : last && tail === last.index
          ? d.body.slice(last.end)
          : "\n";

      // A rule the file would start with, with a `---` line anywhere below it,
      // reads as front matter, so it is written as the rule nothing else reads.
      if (d.fm === "" && splitFrontMatter(text).ok) {
        text = text.replace("---", "***");
      }

      // Check: the spliced file must mean what the editor shows. Where it does
      // not, re-serialize the preserved neighbors of the first mismatch. The
      // analysis of the spliced text is kept: after the save it is the disk's.
      let bad = -1;
      let next: BodyAnalysis | null = null;
      try {
        next = patchBody(d, text) ?? analyzeBody(text);
        const R = next.nodes
          .map((x) => x.node)
          .filter((n) => !isEmptyParagraph(n));
        const count = Math.max(R.length, E.length);
        for (let i = 0; i < count; i++) {
          const r = R[i];
          const e = E[i];
          if (!r || !e || keyOf(r) !== keyOf(e)) {
            bad = i;
            break;
          }
        }
      } catch (error) {
        bad = 0;
        note = `spliced text failed to parse (${error instanceof Error ? error.message : "unknown"})`;
      }
      if (bad < 0) {
        lastSplice = { note, preserved, serialized };
        splicedDisk = { base: d, next };
        return text;
      }
      // A mismatch that survives re-serializing its neighbors is the
      // serializer's own round-trip limit (trailing spaces mid-typing, say),
      // not a fusion with a neighbor; widening further would only rewrite more
      // of the file, so settle for the text from before that last widening.
      if (prev?.bad === bad) {
        lastSplice = {
          ...prev.stats,
          note:
            note ||
            `block ${bad + 1} does not round-trip exactly through the serializer`,
        };
        splicedDisk = { base: d, next: prev.next };
        return prev.text;
      }
      let k = spliced.findLastIndex((it) => it.from <= bad);
      if (k < 0) {
        k = 0;
      }
      let grew = false;
      for (const it of [spliced[k - 1], spliced[k], spliced[k + 1]]) {
        const g = itemGroup(it);
        if (g && !demoted.has(g)) {
          demoted.add(g);
          grew = true;
        }
      }
      if (!grew || attempt > 8) {
        lastSplice = {
          note:
            note ||
            `block ${bad + 1} does not round-trip exactly through the serializer`,
          preserved,
          serialized,
        };
        splicedDisk = { base: d, next };
        return text;
      }
      prev = { bad, next, stats: { preserved, serialized }, text };
    }
  }

  /**
   * The disk state after a save of `text` over `d` landed as `version`: the
   * splice's own analysis when it was made from this very disk state, else a
   * patch of `d`.
   */
  function diskAfterSave(
    d: DiskState,
    text: string,
    version: string,
  ): DiskState {
    const { body, fm } = splitFrontMatter(text);
    const next =
      splicedDisk?.base === d && splicedDisk.next?.body === body
        ? splicedDisk.next
        : null;
    return next ? { ...next, fm, text, version } : patchDisk(d, text, version);
  }

  /**
   * Bring new disk text into the editor as the minimal edits the change made.
   * Returns the new disk state, a short description, whether the person's
   * version of some block was kept over the agent's, and the ranges touched.
   */
  function merge(
    disk: DiskState,
    content: string,
    version: string,
    tag: (tr: Transaction, flashes: FlashRange[]) => void,
  ): {
    conflicts: number;
    flashes: FlashRange[];
    next: DiskState;
    result: string;
  } {
    const next = patchDisk(disk, content, version);
    const v = view();
    // Typing reaches ProseMirror through a DOM observer that flushes on its
    // own schedule; read any pending input into the state first, or redrawing
    // the merged doc can drop keystrokes the state has not seen yet.
    flushDomObserver(v);
    const cur = v.state.doc;
    const O = contentNodes(cur);
    const B = disk.nodes.map((x) => x.node);
    const T = next.nodes.map((x) => x.node);
    const userEdited = !sameKeys(O, B);
    const plan: MergePlan = { conflicts: 0, ops: [] };
    planMerge(plan, { at: 0, base: B, ours: O, theirs: T });
    const { conflicts, ops } = plan;

    const schema = cur.type.schema;
    const tr = v.state.tr;
    const marks: { from: number; step: number; to: number }[] = [];
    // Apply back to front so earlier positions stay valid; at one position,
    // the replacement goes before an insertion, and later hunks before earlier.
    const ordered = ops
      .map((op, i) => ({ ...op, i }))
      .sort((a, b) => b.from - a.from || b.to - a.to || b.i - a.i);
    for (const op of ordered) {
      const { from } = op;
      if (op.attrs) {
        tr.setNodeMarkup(from, undefined, op.attrs);
        marks.push({ from, step: tr.steps.length, to: op.to });
        continue;
      }
      // Text is narrowed to the characters that changed, so the caret is left
      // alone. Anything else goes in whole: ProseMirror fits a slice cut
      // across blocks in as best it can, which moves a table's cells about.
      const [was, is] = [op.old, op.nodes];
      if (
        was.length !== 1 ||
        is.length !== 1 ||
        !was[0]?.isTextblock ||
        was[0].type !== is[0]?.type
      ) {
        tr.replace(from, op.to, new Slice(Fragment.fromArray(is), 0, 0));
        marks.push({
          from,
          step: tr.steps.length,
          to: from + Fragment.fromArray(is).size,
        });
        continue;
      }
      const oldFrag = Fragment.fromArray(op.old.map(comparable));
      const newFrag = Fragment.fromArray(op.nodes.map(comparable));
      const start = oldFrag.findDiffStart(newFrag);
      if (start == null) {
        continue;
      }
      const end = oldFrag.findDiffEnd(newFrag);
      let endA = end?.a ?? oldFrag.size;
      let endB = end?.b ?? newFrag.size;
      const over = start - Math.min(endA, endB);
      if (over > 0) {
        endA += over;
        endB += over;
      }
      const tmp = schema.topNodeType.create(null, Fragment.fromArray(op.nodes));
      tr.replace(from + start, from + endA, tmp.slice(start, endB));
      marks.push({
        from: from + start,
        step: tr.steps.length,
        to: from + endB,
      });
    }

    const flashes: FlashRange[] = marks.map((f) => ({
      from: mapPos(tr.mapping.slice(f.step), f.from, -1),
      to: mapPos(tr.mapping.slice(f.step), f.to, 1),
    }));
    if (tr.docChanged) {
      tr.setMeta("addToHistory", false);
      tag(tr, flashes);
      v.dispatch(tr);
    }
    if (!userEdited && !sameKeys(contentNodes(v.state.doc), T)) {
      // Should not happen; keep the editor honest if it does.
      const all = v.state.tr
        .replaceWith(0, v.state.doc.content.size, Fragment.fromArray(T))
        .setMeta("addToHistory", false);
      tag(all, []);
      v.dispatch(all);
      logger.error("markdown editor: merge fell back to a full replace");
    }
    let result =
      !tr.docChanged && next.fm === disk.fm
        ? "file changed on disk, nothing visible changed"
        : userEdited
          ? "merged the agent edit around your unsaved edits"
          : "merged the agent edit";
    if (conflicts > 0) {
      result = `Instrument also changed ${conflicts === 1 ? "a block" : `${conflicts} blocks`} you were editing.`;
    }
    return { conflicts, flashes, next, result };
  }

  /**
   * The lines of the file on disk a stretch of the editor comes from, 1-based
   * and inclusive: the blocks holding `from` and `to`, narrowed to the lines
   * holding the first and last words of `quote` where those can be found in
   * the blocks' source. Undefined where the blocks have no source on disk yet
   * (typed and not saved).
   */
  function sourceLines(
    pmDoc: PMNode,
    disk: DiskState,
    from: number,
    to: number,
    quote: string,
  ): [number, number] | undefined {
    const E = contentNodes(pmDoc);
    const match = lcsMatch(
      E.map(keyOf),
      disk.nodes.map((x) => keyOf(x.node)),
    );
    const indexAt = (pos: number) => {
      let at = 0;
      for (const [i, element] of E.entries()) {
        const size = element.nodeSize;
        if (pos < at + size) {
          return i;
        }
        at += size;
      }
      return E.length - 1;
    };
    const groupOf = (i: number) => {
      const m = match[i] ?? -1;
      return m >= 0 ? (disk.nodes[m]?.group ?? null) : null;
    };
    const first = groupOf(indexAt(from));
    // A selection dragged to the end of a line often ends at the very start
    // of the next block; the last block is the last one it holds words of.
    const firstIndex = indexAt(from);
    let lastIndex = indexAt(Math.max(from, to - 1));
    let blockStart = E.slice(0, lastIndex).reduce(
      (sum, n) => sum + n.nodeSize,
      0,
    );
    while (lastIndex > firstIndex) {
      const size = E[lastIndex]?.nodeSize ?? 0;
      const held = pmDoc.textBetween(
        Math.max(from, blockStart),
        Math.min(to, blockStart + size),
      );
      if (held.trim()) {
        break;
      }
      lastIndex--;
      blockStart -= E[lastIndex]?.nodeSize ?? 0;
    }
    const last = groupOf(lastIndex);
    if (!first || !last) {
      return undefined;
    }
    const lineAt = (bodyOffset: number) =>
      (disk.fm + disk.body.slice(0, bodyOffset)).split("\n").length;
    // A few words of the quote's first and last lines, found in the block's
    // source, pin the lines down inside a long block. Markup inside those
    // words (emphasis, a link) keeps them from matching, and the block's own
    // edge stands instead.
    const words = quote
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const head = (words[0] ?? "").slice(0, 24);
    const tail = (words.at(-1) ?? "").slice(-24);
    const inFirst = head
      ? disk.body.slice(first.start, first.end).indexOf(head)
      : -1;
    const inLast = tail
      ? disk.body.slice(last.start, last.end).lastIndexOf(tail)
      : -1;
    const start = lineAt(inFirst >= 0 ? first.start + inFirst : first.start);
    const end = lineAt(
      inLast >= 0 ? last.start + inLast : Math.max(last.start, last.end - 1),
    );
    return [start, Math.max(start, end)];
  }

  return {
    analyzeBody,
    diskAfterSave,
    lastSplice: () => lastSplice,
    loadDisk,
    merge,
    minimizeEscapes,
    patchBody,
    patchDisk,
    sourceLines,
    splicedBody,
  };
}

/** ASCII punctuation other than a backslash: what a Markdown backslash escapes. */
const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\]^_`{|}~]/;

/** ProseMirror's DOM observer is internal; flushing it reads pending keystrokes into the state. */
export function flushDomObserver(v: EditorView) {
  // `domObserver` is not in ProseMirror's public types.
  const observer = (v as unknown as { domObserver?: { flush?: () => void } })
    .domObserver;
  observer?.flush?.();
}

/**
 * A position through a ProseMirror mapping. A mapping's `map` takes the side a
 * position sticks to, not the `this` an array's `map` takes.
 */
export function mapPos(mapping: Mappable, pos: number, assoc: -1 | 1) {
  return mapping.map(pos, assoc);
}

function diffHunks(
  a: string,
  b: string,
  as0 = 0,
  ae0 = a.length,
  bs0 = 0,
  be0 = b.length,
  out: Hunk[] = [],
): Hunk[] {
  let as = as0;
  let ae = ae0;
  let bs = bs0;
  let be = be0;
  while (as < ae && bs < be && a.codePointAt(as) === b.codePointAt(bs)) {
    as++;
    bs++;
  }
  while (
    ae > as &&
    be > bs &&
    a.codePointAt(ae - 1) === b.codePointAt(be - 1)
  ) {
    ae--;
    be--;
  }
  if (as === ae && bs === be) {
    return out;
  }
  if (ae - as > 20_000 && be - bs > 20_000) {
    const from = a.indexOf("\n\n", (as + ae) >> 1);
    const to = from === -1 ? -1 : a.indexOf("\n\n", from + 2);
    const anchor = to > 0 && to + 2 <= ae ? a.slice(from, to + 2) : "";
    const once = (s: string, lo: number, hi: number) => {
      const i = s.indexOf(anchor, lo);
      if (i === -1 || i + anchor.length > hi) {
        return -1;
      }
      const again = s.indexOf(anchor, i + 1);
      return again === -1 || again + anchor.length > hi ? i : -1;
    };
    const at =
      anchor.length > 24 && once(a, as, ae) === from ? once(b, bs, be) : -1;
    if (at >= 0) {
      diffHunks(a, b, as, from, bs, at, out);
      return diffHunks(
        a,
        b,
        from + anchor.length,
        ae,
        at + anchor.length,
        be,
        out,
      );
    }
  }
  out.push({ ne: be, ns: bs, oe: ae, os: as });
  return out;
}

/**
 * Backslash escapes the serializer wrote inside text (not in code, HTML or
 * math, where a backslash is content): offsets of each `\` that escapes an
 * ASCII punctuation character other than a backslash.
 */
function escapeSites(md: string): number[] {
  const sites: number[] = [];
  const visit = (n: MdNode) => {
    if (n.type === "text" && n.position) {
      const s = n.position.start.offset ?? 0;
      const e = n.position.end.offset ?? 0;
      for (let i = s; i < e - 1; i++) {
        if (md[i] === "\\") {
          if (ESCAPABLE.test(md[i + 1] ?? "")) {
            sites.push(i);
          }
          i++;
        }
      }
    }
    for (const child of n.children ?? []) {
      visit(child);
    }
  };
  visit(parseTree(md));
  return sites;
}

/**
 * For each unaligned index of a list's editor items, the unaligned disk item
 * in the same place: between the same aligned neighbors, taken in order. What
 * an item the person changed was before they changed it.
 */
function pairUnmatched(match: readonly number[], diskCount: number) {
  const pairs = new Map<number, number>();
  let next = 0;
  for (const [i, m] of match.entries()) {
    if (m >= 0) {
      next = m + 1;
      continue;
    }
    const bound = match.slice(i + 1).find((x) => x >= 0) ?? diskCount;
    if (next < bound) {
      pairs.set(i, next);
      next++;
    }
  }
  return pairs;
}

/**
 * What a merge does to the editor's document, by its positions before any of
 * it is done: `old` replaced by `nodes`, or a node given other `attrs`.
 */
interface MergePlan {
  /** Blocks both sides changed, where the person's was kept. */
  conflicts: number;
  ops: (
    | {
        attrs?: undefined;
        from: number;
        nodes: PMNode[];
        old: PMNode[];
        to: number;
      }
    | { attrs: Record<string, unknown>; from: number; to: number }
  )[];
}

/**
 * The three-way merge of one level of siblings into `plan`: the document's
 * blocks, or the children of a `parent` both sides changed. `at` is where the
 * first of `ours` stands.
 */
function planMerge(
  plan: MergePlan,
  {
    at,
    base,
    ours,
    parent,
    theirs,
  }: {
    at: number;
    base: readonly PMNode[];
    ours: readonly PMNode[];
    parent?: PMNode;
    theirs: readonly PMNode[];
  },
) {
  const inOurs = pairSiblings(base, ours, parent);
  const inTheirs = pairSiblings(base, theirs, parent);
  const baseKeys = base.map(siblingKey);
  const ourKeys = ours.map(siblingKey);
  const theirKeys = theirs.map(siblingKey);
  const isUntouched = (b: number) => ourKeys[inOurs[b] ?? -1] === baseKeys[b];
  const pos = [at];
  for (const [i, n] of ours.entries()) pos.push((pos[i] ?? 0) + n.nodeSize);
  const replace = (from: number, to: number, nodes: PMNode[]) => {
    plan.ops.push({
      from: pos[from] ?? 0,
      nodes,
      old: ours.slice(from, to),
      to: pos[to] ?? 0,
    });
  };

  // Where each of `theirs` stands among `ours`, or -1.
  const place = theirs.map(() => -1);
  for (const [b, t] of inTheirs.entries()) {
    if (t >= 0) {
      place[t] = inOurs[b] ?? -1;
    }
  }
  const pairedOurs = new Set(inOurs);
  /** Puts in what `theirs` added from `start` to `end`, less what the person added there too. */
  const insert = (start: number, end: number) => {
    const low = place.slice(0, start).findLast((o) => o >= 0) ?? -1;
    const high = place.slice(end).find((o) => o >= 0) ?? ours.length;
    const added = ours
      .map((_, o) => o)
      .filter((o) => o > low && o < high && !pairedOurs.has(o));
    const both = lcsMatch(
      theirKeys.slice(start, end),
      added.map((o) => ourKeys[o] ?? ""),
    );
    for (const [i, m] of both.entries()) {
      place[start + i] = added[m] ?? -1;
    }
    for (let t = start; t < end; t++) {
      if ((place[t] ?? -1) >= 0) {
        continue;
      }
      let to = t + 1;
      while (to < end && (place[to] ?? -1) < 0) {
        to++;
      }
      // Right before what follows them there, or right after what they
      // follow where the person removed or rewrote that.
      const next = to < theirs.length ? (place[to] ?? -1) : ours.length;
      const previous = t > 0 ? (place[t - 1] ?? -1) : -1;
      const index =
        next >= 0 ? next : t === 0 || previous >= 0 ? previous + 1 : high;
      replace(index, index, theirs.slice(t, to));
      t = to;
    }
  };

  for (let b = 0, t = 0; b <= base.length; b++, t++) {
    // What the agent removed and added before the next block it left or edited.
    let bTo = b;
    while (bTo < base.length && (inTheirs[bTo] ?? -1) < 0) {
      bTo++;
    }
    const tTo = inTheirs[bTo] ?? theirs.length;
    const first = inOurs[b] ?? -1;
    const isWhole = base
      .slice(b, bTo)
      .every((_, i) => isUntouched(b + i) && inOurs[b + i] === first + i);
    if (bTo > b && isWhole) {
      replace(first, first + bTo - b, theirs.slice(t, tTo));
    } else {
      // With as many added there as went, text that went may have been
      // rewritten past recognition: the person's stays, theirs goes in beside
      // it, and nothing is left out to say. A list, quote or table that stays
      // brings back whatever theirs took out of it, which is said.
      const isReplaced = tTo - t >= bTo - b;
      for (; b < bTo; b++) {
        const o = inOurs[b] ?? -1;
        if (isUntouched(b)) {
          replace(o, o + 1, []);
        } else if (o >= 0 && !(isReplaced && base[b]?.isTextblock)) {
          plan.conflicts++;
        }
      }
      insert(t, tTo);
    }
    b = bTo;
    t = tTo;
    const o = inOurs[b] ?? -1;
    const [was, mine, their] = [base[b], ours[o], theirs[t]];
    if (!was || !their || theirKeys[t] === baseKeys[b]) {
      continue;
    }
    if (mine) {
      mergeBlock(plan, { at: pos[o] ?? 0, mine, their, was });
    } else {
      plan.conflicts++;
    }
  }
}

/** The three-way merge of one block the agent changed, `mine` standing at `at`. */
function mergeBlock(
  plan: MergePlan,
  {
    at,
    mine,
    their,
    was,
  }: { at: number; mine: PMNode; their: PMNode; was: PMNode },
) {
  if (siblingKey(mine) === siblingKey(their)) {
    return;
  }
  const isOneType = mine.type === was.type && their.type === was.type;
  const mergesInside =
    isOneType &&
    !was.isTextblock &&
    !was.isLeaf &&
    hasSameColumns(was, mine) &&
    hasSameColumns(was, their);
  if (!mergesInside) {
    if (siblingKey(mine) === siblingKey(was)) {
      const to = at + mine.nodeSize;
      plan.ops.push({ from: at, nodes: [their], old: [mine], to });
      return;
    }
    // Text only one side changed can still have its attributes merged.
    if (!isOneType || !their.content.eq(was.content)) {
      plan.conflicts++;
      return;
    }
  }
  const attrsOf = (n: PMNode) => comparableAttrs(n.type.name, n.attrs);
  const [wasAttrs, myAttrs, theirAttrs] = [was, mine, their].map(attrsOf);
  const attrs = { ...mine.attrs };
  let changed = false;
  for (const [key, value] of Object.entries(theirAttrs ?? {})) {
    if (
      key === "label" ||
      value === wasAttrs?.[key] ||
      value === myAttrs?.[key]
    ) {
      continue;
    }
    if (myAttrs?.[key] === wasAttrs?.[key]) {
      attrs[key] = value;
      changed = true;
    } else {
      plan.conflicts++;
    }
  }
  if (changed) {
    plan.ops.push({ attrs, from: at, to: at + 1 });
  }
  if (mergesInside) {
    const [base, ours, theirs] = [was, mine, their].map((n) =>
      childrenOf(n).map((c) => c.node),
    );
    planMerge(plan, {
      at: at + 1,
      base: base ?? [],
      ours: ours ?? [],
      parent: was,
      theirs: theirs ?? [],
    });
  }
}

/**
 * Whether two tables have the same columns in the same order, some perhaps
 * under a new name. Where one does not, a cell's place in its row does not
 * say what it is, and merging by it could file a value under another column.
 */
function hasSameColumns(was: PMNode, is: PMNode) {
  if (was.type.name !== "table") {
    return true;
  }
  const [before = [], after = []] = [was, is].map((table) =>
    table.firstChild
      ? childrenOf(table.firstChild).map((c) => c.node.textContent)
      : [],
  );
  return (
    before.length === after.length &&
    after.every((name, i) => name === before[i] || !before.includes(name))
  );
}

/** {@link keyOf}, without the number an ordered list's item has only from its place in it. */
function siblingKey(node: PMNode): string {
  if (node.type.name !== "list_item") {
    return keyOf(node);
  }
  let k = siblingKeyCache.get(node);
  if (k === undefined) {
    k = keyOf(node.type.create({ ...node.attrs, label: "" }, node.content));
    siblingKeyCache.set(node, k);
  }
  return k;
}
const siblingKeyCache = new WeakMap<PMNode, string>();

/** What always has a first child, which can be changed but not added or removed: a table's header, an item's text. */
const FIRST_STAYS = new Set([
  "list_item",
  "table",
  "table_cell",
  "table_header",
]);

/**
 * For each of `base`, which of `side` it is, or -1 where it was removed: the
 * same one, or between two that are the same, the one most like it. One with
 * nothing alike in it counts as removed and another added, so that a merge
 * keeps it.
 */
function pairSiblings(
  base: readonly PMNode[],
  side: readonly PMNode[],
  parent: PMNode | undefined,
): number[] {
  if (parent?.type.spec.tableRole === "row") {
    return base.map((_, i) => (i < side.length ? i : -1));
  }
  const out = lcsMatch(base.map(siblingKey), side.map(siblingKey));
  if (
    parent &&
    FIRST_STAYS.has(parent.type.name) &&
    out[0] === -1 &&
    side.length > 0 &&
    !out.includes(0)
  ) {
    out[0] = 0;
  }
  let from = 0;
  for (let b = 0; b < base.length; b++) {
    const matched = out[b] ?? -1;
    if (matched >= 0) {
      from = matched + 1;
      continue;
    }
    let bTo = b + 1;
    while (bTo < base.length && (out[bTo] ?? -1) < 0) {
      bTo++;
    }
    const to = bTo < base.length ? (out[bTo] ?? 0) : side.length;
    const alike = pairAlike(base.slice(b, bTo), side.slice(from, to));
    for (const [i, m] of alike.entries()) {
      out[b + i] = m < 0 ? -1 : from + m;
    }
    b = bTo - 1;
  }
  return out;
}

/** The pairs, in order, that are the most alike taken together; -1 where a node has none. */
function pairAlike(a: readonly PMNode[], b: readonly PMNode[]): number[] {
  const out = a.map(() => -1);
  if (a.length * b.length > MAX_COMPARED) {
    return out;
  }
  const scores = a.map((x) => b.map((y) => likeness(x, y)));
  const best = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0),
  );
  const bestAt = (i: number, j: number) => best[i]?.[j] ?? 0;
  const paired = (i: number, j: number) => {
    const score = scores[i]?.[j] ?? 0;
    return score > 0 ? score + bestAt(i + 1, j + 1) : 0;
  };
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      const row = best[i];
      if (row) {
        row[j] = Math.max(paired(i, j), bestAt(i + 1, j), bestAt(i, j + 1));
      }
    }
  }
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (bestAt(i, j) > 0 && bestAt(i, j) === paired(i, j)) {
      out[i] = j;
      i++;
      j++;
    } else if (bestAt(i, j) === bestAt(i + 1, j)) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

/** How many pairs of blocks are compared at most, for a file rewritten whole: past it all are kept. */
const MAX_COMPARED = 40_000;

/** How much of two nodes has to be the same for one to be the other, edited. */
const ALIKE = 0.5;

/**
 * How alike two nodes read, from 0 to 1, by the words they share or, for one
 * still being typed in, how much of them is the same from either end. 0 for
 * two that are not one and the same edited. One that holds others is still
 * itself however much was added to it or taken out.
 */
function likeness(a: PMNode, b: PMNode): number {
  if (
    a.isTextblock !== b.isTextblock ||
    (!a.isTextblock && a.type !== b.type)
  ) {
    return 0;
  }
  const [x, y] = [readingOf(a), readingOf(b)];
  let shared = 0;
  for (const [word, count] of x.words) {
    shared += Math.min(count, y.words.get(word) ?? 0);
  }
  const longest = Math.max(x.text.length, y.text.length);
  const shortest = Math.min(x.text.length, y.text.length);
  let ends = 0;
  while (ends < shortest && x.text[ends] === y.text[ends]) {
    ends++;
  }
  let tail = 0;
  while (
    tail < shortest - ends &&
    x.text.at(-1 - tail) === y.text.at(-1 - tail)
  ) {
    tail++;
  }
  const score = Math.max(
    (2 * shared) / Math.max(1, x.size + y.size),
    (ends + tail) / Math.max(1, longest),
  );
  const most = a.isTextblock
    ? score
    : Math.max(score, shared / Math.max(1, Math.min(x.size, y.size)));
  return most >= ALIKE ? score : 0;
}

interface Reading {
  size: number;
  text: string;
  words: Map<string, number>;
}
const readingCache = new WeakMap<PMNode, Reading>();

/** A node's text and its words, or what it is made of where it has none, as a picture. */
function readingOf(node: PMNode): Reading {
  let reading = readingCache.get(node);
  if (!reading) {
    const text =
      node.textBetween(0, node.content.size, "\n").trim() || keyOf(node);
    const words = new Map<string, number>();
    let size = 0;
    for (const [word] of text.matchAll(/\p{Script=Han}|[\p{L}\p{N}]+/gu)) {
      words.set(word, (words.get(word) ?? 0) + 1);
      size++;
    }
    reading = { size, text, words };
    readingCache.set(node, reading);
  }
  return reading;
}

/** Whether `children` from `at` on are, node for node, the nodes in `run`. */
function runMatches(
  children: readonly PMNode[],
  at: number,
  run: readonly PMNode[],
) {
  return run.every((node, offset) => {
    const child = children[at + offset];
    return child !== undefined && keyOf(child) === keyOf(node);
  });
}
