import type { Protocol } from "devtools-protocol";

import { ambiguousRoleFindModelText } from "../model-text/commands/agent-browser-role-find-model-text";
import { type StoreId } from "../schemas/store-id";

/**
 * Playwright's strictness for `agent-browser find role`: when more than one
 * element on the page matches, nothing is done and the agent is told what
 * matched.
 *
 * agent-browser resolves `find role` from one `Accessibility.getFullAXTree`
 * and acts on the first actionable match, silently, so `--name "Send"` on a
 * page with "Send later" and "Send" clicks whichever comes first. Its CLI
 * passes no index, and a snapshot to count first would reset its refs and
 * `diff snapshot` baseline. So the wrapper arms a check for the session
 * while the CLI runs the `find` (`armStrictRoleFind`), and the CDP bridge,
 * which every command agent-browser sends passes through, counts the
 * matches in that tree's answer as agent-browser will and refuses it when
 * there is more than one (`refuseAmbiguousRoleFind`).
 */

/** A `find role` as agent-browser's CLI reads it (`parse_find`). */
export interface RoleFind {
  /** One of agent-browser's `find` actions: click, fill, check, hover or text. */
  action: string;
  exact: boolean;
  name?: string;
  role: string;
}

interface ArmedCheck {
  find: RoleFind;
  /** The names of the elements a refused tree matched, in its order. */
  matched?: string[];
  /** Set once a tree has been checked: only the `find`'s own lookup is, its first. */
  spent: boolean;
}

/** The check armed for each session while its `find role` runs. */
const armed = new Map<StoreId.Session, ArmedCheck>();

/**
 * Arms the check for the session's `find`, until the returned function
 * disarms it, which answers what the agent is told in place of
 * agent-browser's error when the bridge refused the lookup, and undefined
 * when it let it through.
 */
export function armStrictRoleFind(
  sessionId: StoreId.Session,
  find: RoleFind,
): () => string | undefined {
  const check: ArmedCheck = { find, spent: false };
  armed.set(sessionId, check);
  return () => {
    if (armed.get(sessionId) === check) {
      armed.delete(sessionId);
    }
    return check.matched === undefined
      ? undefined
      : refusalText(find, check.matched);
  };
}

/**
 * The error to answer a guest's answer with in place of its result, for the
 * session's first `Accessibility.getFullAXTree` while its check is armed
 * when more than one actionable element in the tree matches; undefined to
 * pass the answer through. A tree with none passes too, for agent-browser to
 * say so.
 */
export function refuseAmbiguousRoleFind(
  sessionId: StoreId.Session,
  method: string,
  result: unknown,
): { code: number; message: string } | undefined {
  if (method !== "Accessibility.getFullAXTree") {
    return undefined;
  }
  const check = armed.get(sessionId);
  if (check === undefined || check.spent) {
    return undefined;
  }
  check.spent = true;
  const names = roleMatches(nodesOf(result), check.find);
  if (names.length <= 1) {
    return undefined;
  }
  check.matched = names;
  return { code: -32_000, message: refusalText(check.find, names).trimEnd() };
}

/**
 * The names of the elements `find role` could act on, in tree order, matched
 * as agent-browser's `find_ax_node_by_role` does: nodes not ignored whose
 * role is the one asked for, compared case-insensitively after Chrome's
 * names are mapped to ARIA's, and whose name contains the one asked for
 * case-insensitively, or with `exact` is it, whitespace runs collapsed on
 * both sides. Only a node with a DOM node behind it counts, the ones it can
 * act on.
 */
export function roleMatches(
  nodes: readonly Protocol.Accessibility.AXNode[],
  { exact, name, role }: Pick<RoleFind, "exact" | "name" | "role">,
): string[] {
  const targetRole = ariaRole(role);
  const names: string[] = [];
  for (const node of nodes) {
    if (node.ignored || ariaRole(axString(node.role)) !== targetRole) {
      continue;
    }
    const nodeName = axString(node.name);
    const matches =
      name === undefined ||
      (exact
        ? isWholeName(nodeName, name)
        : collapseSpaces(nodeName)
            .toLowerCase()
            .includes(collapseSpaces(name).toLowerCase()));
    if (matches && typeof node.backendDOMNodeId === "number") {
      names.push(nodeName);
    }
  }
  return names;
}

/**
 * What the agent is told of a refused `find`, with the one change of it
 * that would pick out one element: `--exact` when exactly one name is the
 * one asked for, `--name` when it named none, and otherwise only a ref.
 */
function refusalText(find: RoleFind, names: string[]): string {
  const { name } = find;
  const advice =
    name === undefined
      ? "name"
      : names.filter((each) => isWholeName(each, name)).length === 1
        ? "exact"
        : "ref";
  return ambiguousRoleFindModelText({ advice, find, names });
}

/** Whether a node's name is the one asked for, as `--exact` compares them. */
function isWholeName(nodeName: string, name: string): boolean {
  return collapseSpaces(nodeName) === collapseSpaces(name);
}

/** Chrome's AX role as ARIA names it (`normalize_ax_role`). */
function ariaRole(role: string): string {
  const lower = role.toLowerCase();
  switch (lower) {
    case "image": {
      return "img";
    }
    case "rootwebarea": {
      return "document";
    }
    case "iframepresentational": {
      return "iframe";
    }
    default: {
      return lower;
    }
  }
}

/** Whitespace runs collapsed to one space, the ends trimmed (`normalize_ws`). */
function collapseSpaces(text: string): string {
  return text.trim().split(/\s+/u).join(" ");
}

/** An AX value as text (`extract_ax_string`): a string, number or boolean, else empty. */
function axString(value: Protocol.Accessibility.AXValue | undefined): string {
  const inner: unknown = value?.value;
  return typeof inner === "string" ||
    typeof inner === "number" ||
    typeof inner === "boolean"
    ? String(inner)
    : "";
}

/** The nodes of a `getFullAXTree` answer, none for anything else. */
function nodesOf(result: unknown): Protocol.Accessibility.AXNode[] {
  if (typeof result !== "object" || result === null || !("nodes" in result)) {
    return [];
  }
  // The guest's answer to `getFullAXTree`, which is the protocol's shape;
  // each node is read defensively above.
  return Array.isArray(result.nodes)
    ? (result.nodes as Protocol.Accessibility.AXNode[])
    : [];
}
