import { LanguageDescription, LanguageSupport } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { type Tree, TreeFragment } from "@lezer/common";
import {
  highlightCode,
  type Tag,
  tagHighlighter,
  tags as t,
} from "@lezer/highlight";

import { nameOnDisk } from "@instrument-org/shared";

import { CODE_FILE_LANGUAGES, nameOfKind } from "./get-file-type";

/**
 * Code highlighted the one way the app highlights it, with CodeMirror's Lezer
 * grammars: the editors through CodeMirror itself, and every view that only
 * shows code (a reply's code blocks, a command, a notebook's cells, a file's
 * thumbnail) as static markup from {@link highlightLines}. Both mark a token
 * with the same class, `syntax-<kind>`, colored in `code-colors.css`, so code
 * reads the same wherever it is and a theme is one stylesheet.
 */

/** The kinds of token that are colored, and the grammar tags each covers. */
const TOKEN_KINDS: { kind: string; tag: Tag | Tag[] }[] = [
  {
    kind: "keyword",
    tag: [
      t.keyword,
      t.modifier,
      t.controlKeyword,
      t.operatorKeyword,
      t.definitionKeyword,
      t.moduleKeyword,
      t.operator,
      t.escape,
      t.character,
    ],
  },
  {
    kind: "string",
    tag: [t.string, t.special(t.string), t.regexp, t.docString],
  },
  {
    kind: "constant",
    tag: [
      t.number,
      t.bool,
      t.null,
      t.atom,
      t.self,
      t.constant(t.variableName),
      t.standard(t.variableName),
      t.standard(t.typeName),
      t.special(t.variableName),
      t.unit,
      t.color,
      t.url,
      t.attributeName,
      t.monospace,
    ],
  },
  { kind: "comment", tag: [t.comment, t.meta] },
  {
    kind: "function",
    tag: [
      t.function(t.variableName),
      t.function(t.propertyName),
      t.function(t.definition(t.variableName)),
      t.macroName,
    ],
  },
  {
    kind: "entity",
    tag: [
      t.typeName,
      t.className,
      t.namespace,
      t.definition(t.typeName),
      t.labelName,
      t.changed,
    ],
  },
  { kind: "tag", tag: [t.tagName, t.quote, t.inserted] },
  { kind: "invalid", tag: t.invalid },
  { kind: "deleted", tag: t.deleted },
  { kind: "property", tag: [t.propertyName, t.definition(t.propertyName)] },
  { kind: "heading", tag: t.heading },
  { kind: "emphasis", tag: t.emphasis },
  { kind: "strong", tag: t.strong },
  { kind: "strikethrough", tag: t.strikethrough },
  { kind: "link", tag: t.link },
];

/** Marks each token with its kind's class, for CodeMirror and for static markup alike. */
export const syntaxClassHighlighter = tagHighlighter(
  TOKEN_KINDS.map(({ kind, tag }) => ({ class: `syntax-${kind}`, tag })),
);

/**
 * Every grammar the app has: CodeMirror's own set, community ones for
 * languages it lacks, and our own for Blood, each loaded the first time it is
 * asked for.
 */
const GRAMMARS: readonly LanguageDescription[] = [
  ...languages,
  LanguageDescription.of({
    extensions: ["astro"],
    load: () => loadTemplate("Astro", "TSX"),
    name: "Astro",
  }),
  LanguageDescription.of({
    extensions: ["blood"],
    load: async () =>
      new LanguageSupport((await import("./blood-language")).bloodLanguage),
    name: "Blood",
  }),
  LanguageDescription.of({
    alias: ["heex"],
    extensions: ["eex", "heex", "leex"],
    load: () => loadTemplate("EEx", "Elixir"),
    name: "EEx",
  }),
  LanguageDescription.of({
    extensions: ["ejs"],
    load: () => loadTemplate("EJS", "JavaScript"),
    name: "EJS",
  }),
  LanguageDescription.of({
    alias: ["ex", "exs"],
    extensions: ["ex", "exs"],
    load: async () => (await import("codemirror-lang-elixir")).elixir(),
    name: "Elixir",
  }),
  LanguageDescription.of({
    extensions: ["erb"],
    load: () => loadTemplate("ERB", "Ruby"),
    name: "ERB",
  }),
  LanguageDescription.of({
    extensions: ["nix"],
    load: async () => (await import("@replit/codemirror-lang-nix")).nix(),
    name: "Nix",
  }),
  LanguageDescription.of({
    alias: ["sol"],
    extensions: ["sol"],
    load: async () =>
      (await import("@replit/codemirror-lang-solidity")).solidity,
    name: "Solidity",
  }),
  LanguageDescription.of({
    extensions: ["svelte"],
    load: async () => (await import("@replit/codemirror-lang-svelte")).svelte(),
    name: "Svelte",
  }),
];

/** What a language goes by: the words a fence names it with, and its files' extensions. */
interface LanguageNames {
  alias?: string[];
  extensions?: string[];
}

/**
 * Names and extensions the grammars leave out of their own lists. One listed
 * here is taken from any grammar that claims it: CodeMirror gives `.cfg` to a
 * test language's settings.
 */
const MORE_NAMES: Record<string, LanguageNames> = {
  "C#": { extensions: ["csx"] },
  "C++": {
    alias: ["arduino"],
    extensions: ["cppm", "hip", "inl", "ipp", "ixx", "tcc", "tpp"],
  },
  Cobol: { extensions: ["cbl"] },
  CoffeeScript: { extensions: ["cson"] },
  "Common Lisp": {
    alias: ["elisp", "emacs-lisp"],
    extensions: ["asd", "lsp"],
  },
  Dockerfile: { alias: ["containerfile", "docker"] },
  Erlang: { extensions: ["escript", "hrl"] },
  "F#": { extensions: ["fsi", "fsx"] },
  Fortran: { extensions: ["f03", "f08", "fpp"] },
  Gherkin: { alias: ["cucumber"] },
  Go: { alias: ["golang"] },
  Haskell: { extensions: ["hsc"] },
  HTML: {
    alias: ["razor"],
    extensions: [
      "ascx",
      "aspx",
      "cfm",
      "cshtml",
      "gohtml",
      "jsp",
      "mjml",
      "mustache",
      "razor",
      "xhtml",
    ],
  },
  JavaScript: { extensions: ["es6", "gs", "jsm"] },
  Jinja: {
    alias: ["django", "njk", "nunjucks", "twig"],
    extensions: ["njk", "twig", "vto"],
  },
  JSON: {
    alias: ["geojson", "jsonc", "jsonl", "ndjson"],
    extensions: [
      "avsc",
      "code-snippets",
      "code-workspace",
      "geojson",
      "gltf",
      "har",
      "jsonc",
      "sarif",
      "sublime-keymap",
      "sublime-project",
      "sublime-settings",
      "tfstate",
      "topojson",
      "webmanifest",
    ],
  },
  JSX: { alias: ["javascriptreact"] },
  LaTeX: { extensions: ["dtx", "latex", "sty"] },
  Lua: { extensions: ["nse", "rockspec", "wlua"] },
  Markdown: {
    alias: ["mdx", "quarto", "rmarkdown"],
    extensions: ["livemd", "mdc", "mdown", "mdx", "qmd", "rmd"],
  },
  Mathematica: { alias: ["wolfram"] },
  "MS SQL": { alias: ["tsql"] },
  Nginx: { extensions: ["nginx"] },
  "Objective-C": { alias: ["obj-c", "objectivec"] },
  Pascal: { alias: ["delphi", "objectpascal"], extensions: ["dpr", "lpr"] },
  Perl: { extensions: ["plx", "psgi", "t"] },
  PHP: { alias: ["blade"], extensions: ["ctp"] },
  PLSQL: { extensions: ["pkb", "pks"] },
  PostgreSQL: { alias: ["pgsql", "plpgsql", "postgres", "psql"] },
  PowerShell: { alias: ["pwsh"] },
  "Properties files": {
    alias: ["conf", "dotenv", "env"],
    extensions: [
      "cfg",
      "cnf",
      "conf",
      "desktop",
      "env",
      "godot",
      "inf",
      "iss",
      "mount",
      "reg",
      "service",
      "socket",
      "timer",
      "tres",
      "tscn",
      "url",
    ],
  },
  Pug: { alias: ["slim"], extensions: ["slim"] },
  Python: {
    alias: ["ipython", "py3", "python3"],
    extensions: ["gyp", "gypi", "pyi", "wsgi"],
  },
  Ruby: {
    extensions: [
      "gemspec",
      "jbuilder",
      "podspec",
      "rabl",
      "rake",
      "rbi",
      "ru",
      "thor",
    ],
  },
  Scala: { extensions: ["mill", "sbt", "sc"] },
  Shell: {
    alias: [
      "console",
      "fish",
      "gitignore",
      "shell-session",
      "shellscript",
      "shellsession",
      "terminal",
    ],
    extensions: [
      "bats",
      "command",
      "csh",
      "ebuild",
      "fish",
      // ProGuard's rules and Qt's qmake projects.
      "pri",
      "pro",
      "sbatch",
      "slurm",
      "tcsh",
      "tmux",
      "zsh",
      "zsh-theme",
    ],
  },
  SQL: {
    alias: ["bigquery", "duckdb", "snowflake"],
    extensions: ["ddl", "dml", "hql", "surql"],
  },
  SystemVerilog: { extensions: ["vh"] },
  Tcl: { extensions: ["sdc", "xdc"] },
  Troff: { alias: ["groff", "man", "roff"], extensions: ["man"] },
  TSX: { alias: ["typescriptreact"] },
  "VB.NET": { alias: ["vb", "vbnet"] },
  XML: {
    extensions: [
      "axaml",
      "atom",
      "csproj",
      "dae",
      "drawio",
      "entitlements",
      "fsproj",
      "fxml",
      "gml",
      "gpx",
      "iml",
      "kml",
      "musicxml",
      "nuspec",
      "opml",
      "owl",
      "plist",
      "props",
      "ps1xml",
      "rdf",
      "resx",
      "storyboard",
      "targets",
      "tmx",
      "urdf",
      "vbproj",
      "vcxproj",
      "wxs",
      "xaml",
      "xcscheme",
      "xib",
      "xlf",
      "xliff",
      "xslt",
    ],
  },
  YAML: {
    extensions: [
      "cff",
      "sublime-syntax",
      // Unity's scenes and assets.
      "anim",
      "asset",
      "controller",
      "mat",
      "meta",
      "prefab",
      "unity",
    ],
  },
};

/**
 * Languages with no grammar of their own here, each colored by the one (`as`)
 * that reads its comments, strings and most of its keywords right.
 */
const COLORED_AS: Record<string, LanguageNames & { as: string }> = {
  Ada: { as: "VHDL", extensions: ["ada", "adb", "ads"] },
  Apache: { alias: ["apacheconf", "htaccess"], as: "Nginx" },
  ArkTS: { as: "TypeScript", extensions: ["ets"] },
  BitBake: { as: "Shell", extensions: ["bb", "bbappend", "bbclass"] },
  Clarity: { as: "Clojure", extensions: ["clar"] },
  CUDA: { as: "C++", extensions: ["cu", "cuh"] },
  GDScript: { as: "Python", extensions: ["gd"] },
  Gleam: { as: "Rust", extensions: ["gleam"] },
  GLSL: {
    as: "C++",
    extensions: [
      "comp",
      "frag",
      "gdshader",
      "geom",
      "glsl",
      "tesc",
      "tese",
      "vert",
    ],
  },
  Goose: { as: "Rust", extensions: ["goose"] },
  HLSL: {
    as: "C++",
    extensions: ["cginc", "fx", "fxh", "hlsl", "hlsli", "usf", "ush"],
  },
  JSON5: { as: "JavaScript", extensions: ["json5"] },
  Just: { alias: ["just", "justfile"], as: "Shell", extensions: ["just"] },
  Luau: { as: "Lua", extensions: ["luau"] },
  Makefile: {
    alias: ["makefile", "make"],
    as: "Shell",
    extensions: ["mak", "makefile", "mk"],
  },
  MATLAB: { as: "Octave", extensions: ["m", "matlab"] },
  Metal: { as: "C++", extensions: ["metal"] },
  Mojo: { as: "Python", extensions: ["mojo"] },
  "Monkey C": { alias: ["monkeyc"], as: "Java", extensions: ["mc"] },
  MoonBit: { as: "Rust", extensions: ["mbt"] },
  MQL: {
    alias: ["mql4", "mql5"],
    as: "C++",
    extensions: ["mq4", "mq5", "mqh"],
  },
  Nextflow: { as: "Groovy", extensions: ["nf"] },
  OpenCL: { as: "C++", extensions: ["cl"] },
  OpenSCAD: { as: "C++", extensions: ["scad"] },
  Prisma: { as: "TypeScript", extensions: ["prisma"] },
  Processing: { as: "Java", extensions: ["pde"] },
  QML: { as: "TypeScript", extensions: ["qbs", "qml"] },
  Rattle: { as: "Rust", extensions: ["rt"] },
  ShaderLab: { as: "C++", extensions: ["shader"] },
  SourcePawn: { as: "C++", extensions: ["pwn", "sp"] },
  Starlark: {
    alias: ["starlark", "bazel"],
    as: "Python",
    extensions: ["bazel", "star"],
  },
  Vyper: { as: "Python", extensions: ["vy"] },
  WGSL: { as: "Rust", extensions: ["wgsl"] },
};

/**
 * Languages colored from a description of each (`word-list-languages.ts`),
 * which no grammar here reads the comments or the strings of.
 */
const WORD_LIST_NAMES: Record<string, LanguageNames> = {
  Apex: { extensions: ["apex", "trigger"] },
  Awk: { extensions: ["awk", "gawk"] },
  Bicep: { extensions: ["bicep", "bicepparam"] },
  Cairo: { extensions: ["cairo"] },
  Caddyfile: { alias: ["caddy"], extensions: ["caddyfile"] },
  GraphQL: {
    alias: ["graphql", "gql"],
    extensions: ["gql", "graphql", "graphqls"],
  },
  Graphviz: { alias: ["dot"], extensions: ["gv"] },
  Jsonnet: { extensions: ["jsonnet", "libsonnet"] },
  Move: { extensions: ["move"] },
  Nim: { extensions: ["nim", "nimble", "nims"] },
  Nushell: { alias: ["nu"], extensions: ["nu"] },
  Odin: { extensions: ["odin"] },
  Pkl: { extensions: ["pkl"] },
  PureScript: { extensions: ["purs"] },
  Racket: { extensions: ["rkt"] },
  Rego: { extensions: ["rego"] },
  "Ren'Py": { alias: ["renpy"], extensions: ["rpy"] },
  Snakemake: { extensions: ["smk"] },
  Terraform: {
    alias: ["terraform", "hcl", "opentofu"],
    extensions: ["hcl", "nomad", "tf", "tfvars", "tofu"],
  },
  Thrift: { extensions: ["thrift"] },
  VBA: { extensions: ["bas", "frm", "vba"] },
  Zig: { extensions: ["zig", "zon"] },
};

function grammarNamed(name: string): LanguageDescription {
  const grammar = GRAMMARS.find((each) => each.name === name);
  if (!grammar) {
    throw new Error(`There is no ${name} grammar`);
  }
  return grammar;
}

/** HTML with code in it, each read by its own grammar. */
async function loadTemplate(name: string, code: string) {
  const { astroRegions, percentTagRegions, templateLanguage } =
    await import("./template-language");
  const [html, rules, script] = await Promise.all([
    grammarNamed("HTML").load(),
    grammarNamed("SCSS").load(),
    grammarNamed(code).load(),
  ]);
  return new LanguageSupport(
    templateLanguage({
      code: script.language.parser,
      html: html.language.parser,
      name: name.toLowerCase(),
      regionsOf: name === "Astro" ? astroRegions : percentTagRegions,
      style: rules.language.parser,
    }),
  );
}

/** Every language the app colors, by all the names and extensions it goes by. */
export const syntaxLanguages: readonly LanguageDescription[] = (() => {
  const added = [MORE_NAMES, COLORED_AS, WORD_LIST_NAMES].flatMap((names) =>
    Object.values(names),
  );
  const alias = new Set(added.flatMap((names) => names.alias ?? []));
  const extensions = new Set(added.flatMap((names) => names.extensions ?? []));
  for (const name of Object.keys({ ...COLORED_AS, ...WORD_LIST_NAMES })) {
    alias.add(name.toLowerCase());
  }
  return [
    ...GRAMMARS.map((grammar) => {
      const more = MORE_NAMES[grammar.name];
      return LanguageDescription.of({
        alias: [
          ...grammar.alias.filter((each) => !alias.has(each)),
          ...(more?.alias ?? []),
        ],
        extensions: [
          ...grammar.extensions.filter((each) => !extensions.has(each)),
          ...(more?.extensions ?? []),
        ],
        filename: grammar.filename,
        load: () => grammar.load(),
        name: grammar.name,
      });
    }),
    ...Object.entries(COLORED_AS).map(([name, { as, ...names }]) =>
      LanguageDescription.of({
        ...names,
        load: () => grammarNamed(as).load(),
        name,
      }),
    ),
    ...Object.entries(WORD_LIST_NAMES).map(([name, names]) =>
      LanguageDescription.of({
        ...names,
        load: async () => {
          const { wordListLanguage } = await import("./word-list-languages");
          return new LanguageSupport(wordListLanguage(name));
        },
        name,
      }),
    ),
  ];
})();

/** Names for no language at all, one of which LaTeX claims as an extension. */
const PLAIN_TEXT = new Set(["plain", "plaintext", "text", "txt"]);

/**
 * The language a fence or a caller names, by its name, an alias or a file
 * extension (`py`, `rs`, `md`); undefined for none.
 */
export function syntaxLanguage(
  name: string | undefined,
): LanguageDescription | undefined {
  if (!name) {
    return;
  }
  const lower = name.toLowerCase();
  if (PLAIN_TEXT.has(lower)) {
    return;
  }
  return (
    LanguageDescription.matchLanguageName(syntaxLanguages, lower, false) ??
    syntaxLanguages.find((description) =>
      description.extensions.includes(lower),
    )
  );
}

const FILE_LANGUAGES = new Map(Object.entries(CODE_FILE_LANGUAGES));

/** The language of a file, by its name or path; undefined for none. */
export function syntaxLanguageOfFile(
  filePath: string,
): LanguageDescription | undefined {
  const name = nameOfKind(nameOnDisk(filePath));
  const lower = name.toLowerCase();
  const named = FILE_LANGUAGES.get(lower);
  if (named !== undefined) {
    return syntaxLanguage(named);
  }
  return (
    // In the name's own case, which a few of CodeMirror's patterns need.
    LanguageDescription.matchFilename(syntaxLanguages, name) ??
    syntaxLanguage(/\.([^.]+)$/.exec(lower)?.[1])
  );
}

function escapeHtml(text: string) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/**
 * The code from `from`, which starts a line, to its end as one
 * `<span class="line">` of `syntax-*` spans per line, marked from `tree`, a
 * parse of the whole code.
 */
function markLines(code: string, tree: Tree, from: number): string[] {
  const lines: string[] = [];
  let line = "";
  highlightCode(
    code,
    tree,
    syntaxClassHighlighter,
    (text, classes) => {
      line += classes
        ? `<span class="${classes}">${escapeHtml(text)}</span>`
        : escapeHtml(text);
    },
    () => {
      lines.push(`<span class="line">${line}</span>`);
      line = "";
    },
    from,
  );
  lines.push(`<span class="line">${line}</span>`);
  return lines;
}

/**
 * Marked lines inside the `<pre class="code-highlight"><code>` that holds
 * them, which names the grammar in `data-language`.
 */
export function encloseLines({
  language,
  lines,
}: {
  language: string;
  lines: string[];
}): string[] {
  const name = escapeHtml(language);
  const last = lines.length - 1;
  return lines.map(
    (each, index) =>
      `${index === 0 ? `<pre class="code-highlight" data-language="${name}"><code>` : ""}${each}${index === last ? "</code></pre>" : ""}`,
  );
}

function loadedGrammar(description: LanguageDescription) {
  const grammar = description.support?.language;
  if (!grammar) {
    throw new Error(`The ${description.name} grammar is not loaded yet`);
  }
  return grammar;
}

/** A colored stretch of a line, from and to in the line, with its `syntax-*` classes. */
export interface SyntaxToken {
  classes: string;
  from: number;
  to: number;
}

/**
 * Each line's colored tokens, in a grammar already loaded, for a view that
 * sets them on text it already shows.
 */
export function syntaxTokensOf(
  code: string,
  description: LanguageDescription,
): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [[]];
  let at = 0;
  highlightCode(
    code,
    loadedGrammar(description).parser.parse(code),
    syntaxClassHighlighter,
    (text, classes) => {
      if (classes) {
        lines.at(-1)?.push({ classes, from: at, to: at + text.length });
      }
      at += text.length;
    },
    () => {
      lines.push([]);
      at = 0;
    },
  );
  return lines;
}

/**
 * The code as static markup in a grammar already loaded (`description.support`
 * set), one string per line, to be joined with `\n`: a
 * `<pre class="code-highlight">` whose `<code>` holds a `<span class="line">`
 * per line of `syntax-*` spans.
 */
export function highlightLoaded(
  code: string,
  description: LanguageDescription,
): string[] {
  const grammar = loadedGrammar(description);
  return encloseLines({
    language: description.name.toLowerCase(),
    lines: markLines(code, grammar.parser.parse(code), 0),
  });
}

/**
 * {@link highlightLoaded} for one block of code highlighted again each time it
 * changes, which while the code is `arriving` costs in proportion to the
 * change rather than to the block. A reply streams a long fence a few hundred
 * characters at a time, and highlighting all of it on every update costs the
 * square of its length over the stream.
 *
 * While the code is `arriving`, each call parses from the previous call's
 * tree, which Lezer reuses wherever the change leaves it whole, and marks
 * again only the lines from the one the change starts in; the lines above
 * keep the markup they were shown with. That markup can lag: text further on
 * can change how earlier text parses (an underline that makes the line above
 * it a Markdown heading), and a reused tree is not always the one a fresh
 * parse gives (YAML's indentation can come out wrong). So a call that is not
 * `arriving` parses the whole code afresh, and a finished block reads exactly
 * as {@link highlightLoaded} marks it.
 *
 * It gives the marked lines and the grammar's name, which
 * {@link encloseLines} makes into {@link highlightLoaded}'s markup.
 */
export function createIncrementalHighlighter() {
  let language: LanguageDescription | undefined;
  let code = "";
  let tree: Tree | undefined;
  /** Marked lines, without the `<pre>` that encloses them. */
  let lines: string[] = [];
  /** Where each line of `code` starts. */
  const lineStarts = [0];
  /** Whether `lines` came from one fresh parse of all of `code`. */
  let fresh = false;
  let shown = { language: "", lines };

  return {
    highlight(
      next: string,
      description: LanguageDescription,
      { arriving }: { arriving: boolean },
    ): { language: string; lines: string[] } {
      const grammar = loadedGrammar(description);
      const sameLanguage = description === language;
      if (sameLanguage && next === code && (arriving || fresh)) {
        return shown;
      }
      language = description;

      let firstLine = 0;
      if (arriving && sameLanguage && tree) {
        // Where the two first differ: mostly the old end, as code streams in.
        let changedFrom = next.startsWith(code) ? code.length : 0;
        const limit = Math.min(code.length, next.length);
        while (
          changedFrom < limit &&
          code.charCodeAt(changedFrom) === next.charCodeAt(changedFrom)
        ) {
          changedFrom++;
        }
        tree = grammar.parser.parse(
          next,
          TreeFragment.applyChanges(TreeFragment.addTree(tree), [
            {
              fromA: changedFrom,
              fromB: changedFrom,
              toA: code.length,
              toB: next.length,
            },
          ]),
        );
        // The line the change starts in, searched from the end, where a
        // streaming block changes.
        firstLine = Math.max(
          0,
          lineStarts.findLastIndex((start) => start <= changedFrom),
        );
        fresh = false;
      } else {
        tree = grammar.parser.parse(next);
        fresh = true;
      }

      const lineStart = lineStarts[firstLine] ?? 0;
      lines = lines
        .slice(0, firstLine)
        .concat(markLines(next, tree, lineStart));
      lineStarts.length = firstLine + 1;
      for (
        let at = next.indexOf("\n", lineStart);
        at !== -1;
        at = next.indexOf("\n", at + 1)
      ) {
        lineStarts.push(at + 1);
      }
      code = next;
      shown = { language: description.name.toLowerCase(), lines };
      return shown;
    },
  };
}

/**
 * {@link highlightLoaded}, loading the grammar first. Undefined when there is
 * no grammar for the language.
 */
export async function highlightLines(
  code: string,
  language: string | undefined,
): Promise<string[] | undefined> {
  const description = syntaxLanguage(language);
  if (!description) {
    return;
  }
  await description.load();
  return highlightLoaded(code, description);
}
