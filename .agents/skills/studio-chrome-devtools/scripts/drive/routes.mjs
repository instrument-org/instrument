// The oRPC routes a checkout has, read from its source: the client the bridge
// calls through is a proxy that knows no names, so a miss can offer the real
// ones only from here.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { nearest } from "./names.mjs";

const ROUTERS = [
  { index: "apps/studio/src/electron-main/rpc/routes/index.ts", prefix: "" },
  { index: "packages/workspace/src/rpc/index.ts", prefix: "workspace." },
];

const withoutComments = (source) =>
  source.replaceAll(/\/\*[\s\S]*?\*\/|(^|\s)\/\/[^\n]*/g, "$1");

/** The text between the brace at `open` and the one that closes it. */
function braced(source, open) {
  let depth = 0;
  for (let at = open; at < source.length; at++) {
    if (source[at] === "{") depth++;
    else if (source[at] === "}" && --depth === 0) {
      return source.slice(open + 1, at);
    }
  }
  return "";
}

/** The members of an object literal's text, split at its own commas. */
function membersOf(literal) {
  const members = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at <= literal.length; at++) {
    const char = literal[at];
    if (char === "(" || char === "{" || char === "[") depth++;
    else if (char === ")" || char === "}" || char === "]") depth--;
    else if (at === literal.length || (char === "," && depth === 0)) {
      const member = literal.slice(from, at).trim();
      if (member) members.push(member);
      from = at + 1;
    }
  }
  return members;
}

/** What `const name = {…}` holds in this source, exported or not. */
function literalOf(source, name) {
  const found = new RegExp(`\\bconst ${name}\\s*=\\s*\\{`).exec(source);
  return found && braced(source, found.index + found[0].length - 1);
}

/**
 * The routes of the router called `name` in `file`, dotted, or undefined when
 * it is no object literal: a route of its own.
 *
 * `read(file)` answers a file's source, and `find(file, from)` the file an
 * import in it names.
 */
export function routesIn(file, name, { find, read }) {
  const source = withoutComments(read(file) ?? "");
  const literal = literalOf(source, name);
  if (literal === null) {
    const imported = [
      ...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(\.[^"]+)"/g),
    ].flatMap(([, names, from]) =>
      names.split(",").flatMap((each) => {
        const [theirs, ours = theirs] = each.trim().split(/\s+as\s+/);
        return ours === name ? [{ from, theirs }] : [];
      }),
    )[0];
    const target = imported && find(file, imported.from);
    return target
      ? routesIn(target, imported.theirs, { find, read })
      : undefined;
  }
  const below = (value) => {
    const [root, ...members] = value.split(".");
    const routes = routesIn(file, root, { find, read });
    const prefix = members.map((each) => `${each}.`).join("");
    return routes
      ?.filter((each) => each.startsWith(prefix))
      .map((each) => each.slice(prefix.length));
  };
  const inLiteral = (text) =>
    membersOf(text).flatMap((member) => {
      if (member.startsWith("...")) return below(member.slice(3)) ?? [];
      const [, key, value = key] =
        /^([\w$]+)(?:\s*:\s*([\s\S]+))?$/.exec(member) ?? [];
      if (!key) return [];
      const inner = value.startsWith("{")
        ? inLiteral(braced(value, 0))
        : /^[\w$.]+$/.test(value)
          ? below(value)
          : undefined;
      return inner ? inner.map((each) => `${key}.${each}`) : [key];
    });
  return inLiteral(literal);
}

/** Every route of the checkout at `root`, dotted as `rpc` takes them. */
export function routesOf(root) {
  const sources = new Map();
  const read = (file) => {
    if (!sources.has(file)) {
      sources.set(
        file,
        existsSync(file) ? readFileSync(file, "utf8") : undefined,
      );
    }
    return sources.get(file);
  };
  const find = (file, from) =>
    [`${from}.ts`, `${from}/index.ts`]
      .map((each) => path.join(path.dirname(file), each))
      .find((each) => existsSync(each));
  const routes = ROUTERS.flatMap(({ index, prefix }) =>
    (
      routesIn(path.join(root, index), "router", { find, read }) ?? []
    ).map((route) => `${prefix}${route}`),
  );
  // A router spread into another may have a member of it replaced.
  return [...new Set(routes)].sort();
}

/**
 * The routes a wrong one may have meant: the nearest by name, then the ones
 * beside it, then the ones another group has under the same name.
 */
export function routesNear(route, routes) {
  const group = route.slice(0, route.lastIndexOf(".") + 1);
  const last = route.slice(group.length).toLowerCase();
  const beside = group ? routes.filter((each) => each.startsWith(group)) : [];
  const sameName = routes.filter((each) =>
    each.toLowerCase().endsWith(`.${last}`),
  );
  const near = nearest(beside.length > 0 ? beside : routes, route, 3);
  return [...new Set([...near, ...beside, ...sameName])].slice(0, 70);
}
