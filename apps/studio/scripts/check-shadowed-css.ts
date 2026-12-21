// Fails when a declaration in a class the app's own CSS defines can never
// apply where the app uses it: a later rule of the same one-class weight, in
// the same layer and conditions, sets the same property, and both classes sit
// in one class string in the source. Tailwind v4 orders utilities by the
// properties they set, not by where they are written, so a `@utility` can land
// before Typography's `.prose` and lose to it with nothing in globals.css to
// show it.
//
//   node apps/studio/scripts/check-shadowed-css.ts [built.css]
//
// With no argument it compiles `globals.css` against the renderer's sources as
// the Vite plugin does (well under a second); given a built sheet (the
// renderer's `browser-*.css`) it reads that instead.
//
// What it sees: classes written together in one string or template literal,
// rules whose whole selector is one class, and properties that match by name.
// It misses classes split across a `cn()` call's arguments, classes built at
// run time, a compound selector such as `.a.b`, and a shorthand losing to its
// longhand.
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import fs from "node:fs";
import path from "node:path";
import postcss, { AtRule, type Node } from "postcss";

const STUDIO_DIR = path.resolve(import.meta.dirname, "..");
const SRC_DIR = path.join(STUDIO_DIR, "src");
const REPO_DIR = path.resolve(STUDIO_DIR, "../..");

/** The renderer's stylesheet as the production build emits it, unminified. */
export async function compileAppCss(srcDir = SRC_DIR) {
  const globals = path.join(srcDir, "client/styles/globals.css");
  const compiler = await compile(fs.readFileSync(globals, "utf8"), {
    base: path.dirname(globals),
    onDependency: () => {},
  });
  // The Vite plugin's sources: the renderer's root unless the sheet names one.
  const root =
    compiler.root === "none"
      ? []
      : compiler.root === null
        ? [{ base: srcDir, negated: false, pattern: "**/*" }]
        : [{ ...compiler.root, negated: false }];
  const scanner = new Scanner({ sources: [...root, ...compiler.sources] });
  return optimize(compiler.build(scanner.scan()), { minify: false }).code;
}

type Declaration = {
  context: string;
  important: boolean;
  order: number;
  prop: string;
  value: string;
};

/** Each one-class rule's declarations, by class, in sheet order. */
export function oneClassDeclarations(css: string) {
  const byClass = new Map<string, Declaration[]>();
  let order = 0;
  postcss.parse(css).walkRules((rule) => {
    order++;
    // The at-rules around it: layer, media, supports. The sheet is flat, as
    // the build's optimize step leaves it, so no rule sits inside another.
    const context: string[] = [];
    for (
      let parent: Node | undefined = rule.parent;
      parent;
      parent = parent.parent
    ) {
      if (parent instanceof AtRule) {
        context.unshift(`@${parent.name} ${parent.params}`);
      }
    }
    for (const selector of rule.selectors) {
      const match = /^\.((?:\\.|[\w-])+)$/.exec(selector.trim());
      if (!match?.[1]) continue;
      const name = match[1].replaceAll(/\\(.)/g, "$1");
      const list = byClass.get(name) ?? [];
      rule.each((node) => {
        if (node.type !== "decl") return;
        list.push({
          context: context.join(" > "),
          important: node.important,
          order,
          prop: node.prop,
          value: node.value,
        });
      });
      byClass.set(name, list);
    }
  });
  return byClass;
}

/**
 * The classes the app's own stylesheets define: each `@utility`, a functional
 * one (`@utility clip-media-x-*`) as a prefix, and each rule whose selector is
 * the class alone. A class only named inside a longer selector is not one.
 */
function ownClasses(cssFiles: { text: string }[]) {
  const names = new Set<string>();
  const prefixes: string[] = [];
  for (const { text } of cssFiles) {
    const root = postcss.parse(text);
    root.walkAtRules("utility", ({ params }) => {
      if (params.endsWith("*")) prefixes.push(params.slice(0, -1));
      else names.add(params);
    });
    root.walkRules((rule) => {
      for (const selector of rule.selectors) {
        const match = /^\.([\w-]+)$/.exec(selector.trim());
        if (match?.[1]) names.add(match[1]);
      }
    });
  }
  return (name: string) =>
    names.has(name) || prefixes.some((prefix) => name.startsWith(prefix));
}

/** Where each pair of classes first sits in one string literal, as `file:line`. */
function classesTogether(
  sourceFiles: { file: string; text: string }[],
  known: (name: string) => boolean,
) {
  const together = new Map<string, string>();
  for (const { file, text } of sourceFiles) {
    for (const match of text.matchAll(/"([^"\n]{3,})"|`([^`]{3,})`/g)) {
      const names = new Set(
        (match[1] ?? match[2] ?? "").split(/\s+/).filter(known),
      );
      if (names.size < 2) continue;
      const line = text.slice(0, match.index).split("\n").length;
      for (const a of names) {
        for (const b of names) {
          const key = `${a} ${b}`;
          if (a !== b && !together.has(key))
            together.set(key, `${file}:${line}`);
        }
      }
    }
  }
  return together;
}

/** One line per declaration of ours that a later rule always overrides where the two classes meet. */
export function shadowedDeclarations({
  css,
  isOwn,
  sourceFiles,
}: {
  css: string;
  isOwn: (name: string) => boolean;
  sourceFiles: { file: string; text: string }[];
}) {
  const byClass = oneClassDeclarations(css);
  const together = classesTogether(sourceFiles, (name) => byClass.has(name));
  const lines = new Set<string>();
  for (const [key, where] of together) {
    const [ours = "", theirs = ""] = key.split(" ");
    if (!isOwn(ours)) continue;
    for (const lost of byClass.get(ours) ?? []) {
      for (const won of byClass.get(theirs) ?? []) {
        if (
          won.prop === lost.prop &&
          won.context === lost.context &&
          won.order > lost.order &&
          won.value !== lost.value &&
          (won.important || !lost.important)
        ) {
          lines.add(
            `.${ours} { ${lost.prop}: ${lost.value} } loses to .${theirs} { ${won.prop}: ${won.value} } [${lost.context || "unlayered"}], together at ${where}`,
          );
        }
      }
    }
  }
  return [...lines];
}

function filesUnder(dir: string, keep: (name: string) => boolean): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : filesUnder(full, keep);
    }
    return keep(entry.name) ? [full] : [];
  });
}

/** The check over the app as it stands, or over a built sheet when given one. */
export async function checkApp({
  builtCss,
  srcDir = SRC_DIR,
}: { builtCss?: string; srcDir?: string } = {}) {
  const read = (file: string) => ({
    file: path.relative(REPO_DIR, file),
    text: fs.readFileSync(file, "utf8"),
  });
  return shadowedDeclarations({
    css: builtCss ?? (await compileAppCss(srcDir)),
    isOwn: ownClasses(
      filesUnder(srcDir, (name) => name.endsWith(".css")).map(read),
    ),
    sourceFiles: filesUnder(
      srcDir,
      (name) => /\.tsx?$/.test(name) && !name.includes(".test."),
    ).map(read),
  });
}

export const FIX_HINT =
  "Each declaration above never applies where the two classes are used together: the later rule has the same weight and wins. Set it on both classes (`&.other { ... }` inside the utility), or drop it.";

if (import.meta.main) {
  const [built] = process.argv.slice(2);
  const lines = await checkApp({
    builtCss: built ? fs.readFileSync(built, "utf8") : undefined,
  });
  if (lines.length > 0) {
    console.error(`${lines.join("\n")}\n\n${FIX_HINT}`);
    process.exitCode = 1;
  }
}
