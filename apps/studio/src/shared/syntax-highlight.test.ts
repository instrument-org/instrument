import { describe, expect, it } from "vitest";

import { CODE_EXTENSION_MIME_TYPES } from "@instrument-org/shared";

import { CODE_FILE_LANGUAGES } from "./get-file-type";
import {
  highlightLines,
  syntaxLanguage,
  syntaxLanguageOfFile,
  syntaxLanguages,
  syntaxTokensOf,
} from "./syntax-highlight";

describe("syntaxLanguage", () => {
  it.each([
    ["ts", "TypeScript"],
    ["typescript", "TypeScript"],
    ["tsx", "TSX"],
    ["py", "Python"],
    ["python", "Python"],
    ["bash", "Shell"],
    ["shellscript", "Shell"],
    ["console", "Shell"],
    ["jsonc", "JSON"],
    ["md", "Markdown"],
    ["rs", "Rust"],
    ["yml", "YAML"],
    ["Dockerfile", "Dockerfile"],
    ["ps1", "PowerShell"],
    ["fish", "Shell"],
    ["elixir", "Elixir"],
    ["exs", "Elixir"],
    ["blood", "Blood"],
    ["nix", "Nix"],
    ["sol", "Solidity"],
    ["svelte", "Svelte"],
    // A name added to a grammar, one taken from another, and a language
    // colored by a close one.
    ["python3", "Python"],
    ["json5", "JSON5"],
    ["hcl", "Terraform"],
  ])("reads %s as %s", (name, grammar) => {
    expect(syntaxLanguage(name)?.name).toBe(grammar);
  });

  it.each([["text"], ["plaintext"], ["no-such-language"], [""], [undefined]])(
    "has no grammar for %s",
    (name) => {
      expect(syntaxLanguage(name)).toBeUndefined();
    },
  );
});

describe("syntaxLanguageOfFile", () => {
  it.each([
    ["/Users/mac-user/kites/Makefile", "Makefile"],
    [String.raw`C:\kites\Cargo.lock`, "TOML"],
    // CodeMirror gives these three to other languages.
    ["setup.cfg", "Properties files"],
    ["blur.cl", "OpenCL"],
    ["filter.m", "MATLAB"],
    // A pattern of CodeMirror's own, before the extension.
    ["nginx.conf", "Nginx"],
    ["KITE.PY", "Python"],
    // Named by an alias alone.
    ["kite.pascal", "Pascal"],
    ["config.yml.example", "YAML"],
    [".env.example", "Properties files"],
    [".env.local", "Properties files"],
    ["Dockerfile.dev", "Dockerfile"],
  ])("reads %s as %s", (file, language) => {
    expect(syntaxLanguageOfFile(file)?.name).toBe(language);
  });

  it.each([["notes.txt"], [".nvmrc"], ["kite.unheard-of"], ["constructor"]])(
    "has no language for %s",
    (file) => {
      expect(syntaxLanguageOfFile(file)).toBeUndefined();
    },
  );

  // What is left is the code the app opens with no colors: a grammar added
  // for one takes it off the list.
  it("has a language for the code files the app lists", () => {
    const files = [
      ...Object.keys(CODE_EXTENSION_MIME_TYPES).map((each) => `kite.${each}`),
      ...Object.keys(CODE_FILE_LANGUAGES),
    ];
    expect(files.filter((file) => !syntaxLanguageOfFile(file)))
      .toMatchInlineSnapshot(`
      [
        "kite.abap",
        "kite.bat",
        "kite.haml",
        "kite.lock",
        "kite.vim",
        ".nvmrc",
        ".python-version",
        ".ruby-version",
        ".tool-versions",
        ".vimrc",
        "gemfile.lock",
        "procfile",
      ]
    `);
  });
});

describe("syntaxLanguages", () => {
  it("loads a grammar for every language", async () => {
    for (const language of syntaxLanguages) {
      await expect(language.load()).resolves.toBeDefined();
    }
  });
});

describe("highlightLines", () => {
  it("marks each token with its kind, a line a span, and escapes the text", async () => {
    const lines = await highlightLines(
      'const big = a < b; // "x"\nreturn <T>(v: T) => v;',
      "ts",
    );
    expect(lines).toMatchInlineSnapshot(`
      [
        "<pre class="code-highlight" data-language="typescript"><code><span class="line"><span class="syntax-keyword">const</span> big <span class="syntax-keyword">=</span> a <span class="syntax-keyword">&lt;</span> b; <span class="syntax-comment">// "x"</span></span>",
        "<span class="line"><span class="syntax-keyword">return</span> &lt;<span class="syntax-entity">T</span>&gt;(v: <span class="syntax-entity">T</span>) =&gt; v;</span></code></pre>",
      ]
    `);
  });

  it("keeps a line per line of code, blank ones included", async () => {
    const lines = await highlightLines("a = 1\n\nb = 2\n", "python");
    expect(lines).toHaveLength(4);
  });

  it("names the grammar, which property colors are chosen by", async () => {
    const [first] = (await highlightLines('{ "a": 1 }', "json")) ?? [];
    expect(first).toMatch(/^<pre class="code-highlight" data-language="json">/);
  });

  it.each([
    ["elixir", 'defmodule Hello do\n  def hi, do: "hi"\nend'],
    ["nix", '{ pkgs }: pkgs.mkShell { name = "dev"; }'],
    ["solidity", "contract Box { uint256 value; }"],
    ["svelte", "<script>let count = 0;</script>\n<button>{count}</button>"],
  ])(
    "loads the community %s grammar and marks its tokens",
    async (language, code) => {
      const lines = await highlightLines(code, language);
      expect(lines?.join("\n")).toMatch(
        /class="syntax-(keyword|string|tag|constant)"/,
      );
    },
  );

  it("colors Blood, across lines of a string and back out of code inside one", async () => {
    const lines = await highlightLines(
      [
        "/// A kite, and its string.",
        "priv fn lift(mut k: kite.Kite, by: f32) needs { std.sys.Fs } {",
        '    let label = "at ${round(k.height + 0.5)} m, $unit" // high',
        '    let note = r#"no "escape" here',
        '    or $here"#',
        "    if k.test { return Wind.Calm }",
      ].join("\n"),
      "blood",
    );
    expect(
      lines?.map((line) =>
        [...line.matchAll(/class="syntax-(\w+)">([^<]*)</g)]
          .map(([, kind, text]) => `${kind}:${text}`)
          .join(" "),
      ),
    ).toMatchInlineSnapshot(`
      [
        "comment:/// A kite, and its string.",
        "keyword:priv keyword:fn function:lift keyword:mut entity:Kite constant:f32 keyword:needs entity:Fs",
        "keyword:let keyword:= string:"at  keyword:\${ function:round keyword:+ constant:0.5 keyword:} string: m,  constant:$unit string:" comment:// high",
        "keyword:let keyword:= string:r#"no "escape" here",
        "string:    or $here"#",
        "keyword:if keyword:return entity:Wind entity:Calm",
      ]
    `);
  });

  it("has nothing for a language with no grammar", async () => {
    expect(await highlightLines("hello", "text")).toBeUndefined();
  });
});

const NOTE = `don't say "hi`;
const SLASHES = ["// @", "/* @\n@ */"];
const HTML = ["<!-- @\n@ -->"];

/** A line of code in each language with no grammar of its own, and its comments, `@` standing for what they say. */
const NO_GRAMMAR: Record<string, { code: string; comments: string[] }> = {
  Ada: { code: "Count : Integer := 5;", comments: ["-- @"] },
  Apache: { code: "ServerName kites.example", comments: ["# @"] },
  Apex: { code: "Integer count = 5;", comments: SLASHES },
  ArkTS: { code: "let count = 5;", comments: SLASHES },
  Astro: {
    code: "<p>{count}</p>",
    comments: [...HTML, "<!-- { @ -->", "{/* @ */}"],
  },
  Awk: { code: "{ count = 5 }", comments: ["# @"] },
  Bicep: { code: "param count int = 5", comments: SLASHES },
  BitBake: { code: 'COUNT = "5"', comments: ["# @"] },
  Caddyfile: { code: "encode gzip", comments: ["# @"] },
  Cairo: { code: "let count = 5;", comments: ["// @"] },
  Clarity: { code: "(define-data-var count uint u5)", comments: [";; @"] },
  CUDA: { code: "int count = 5;", comments: SLASHES },
  EEx: {
    code: "<p><%= count %></p>",
    comments: [...HTML, "<%!-- @\n@ --%>"],
  },
  EJS: { code: "<p><%= count %></p>", comments: [...HTML, "<%# @ %>"] },
  ERB: { code: "<p><%= count %></p>", comments: [...HTML, "<%# @ %>"] },
  GDScript: { code: "var count = 5", comments: ["# @"] },
  Gleam: { code: "let count = 5", comments: ["// @"] },
  GLSL: { code: "int count = 5;", comments: SLASHES },
  Goose: { code: "let count = 5", comments: ["// @"] },
  GraphQL: { code: "type Kite { count: Int }", comments: ["# @"] },
  Graphviz: { code: "a -> b;", comments: [...SLASHES, "# @"] },
  HLSL: { code: "int count = 5;", comments: SLASHES },
  JSON5: { code: "{ count: 5 }", comments: SLASHES },
  Jsonnet: { code: "local count = 5;", comments: [...SLASHES, "# @"] },
  Just: { code: "build:\n  cargo build", comments: ["# @"] },
  Luau: { code: "local count = 5", comments: ["-- @", "--[[ @\n@ ]]"] },
  Makefile: { code: "count := 5", comments: ["# @", "\t# @"] },
  MATLAB: { code: "count = 5;", comments: ["% @", "%{\n@\n%}"] },
  Metal: { code: "int count = 5;", comments: SLASHES },
  Mojo: { code: "var count = 5", comments: ["# @"] },
  "Monkey C": { code: "var count = 5;", comments: SLASHES },
  MoonBit: { code: "let count = 5", comments: ["// @"] },
  Move: { code: "let count = 5;", comments: [...SLASHES, "/* /* @ */ @ */"] },
  MQL: { code: "int count = 5;", comments: SLASHES },
  Nextflow: { code: "count = 5", comments: SLASHES },
  Nim: { code: "let count = 5", comments: ["# @", "#[ #[ @ ]#\n@ ]#"] },
  Nushell: { code: "let count = 5", comments: ["# @"] },
  Odin: { code: "count := 5", comments: [...SLASHES, "/* /* @ */ @ */"] },
  OpenCL: { code: "int count = 5;", comments: SLASHES },
  OpenSCAD: { code: "count = 5;", comments: SLASHES },
  Pkl: { code: "count = 5", comments: SLASHES },
  Prisma: { code: "model Kite {\n  id Int @id\n}", comments: SLASHES },
  Processing: { code: "int count = 5;", comments: SLASHES },
  PureScript: { code: "count = 5", comments: ["-- @", "{- {- @ -}\n@ -}"] },
  QML: { code: "Rectangle { width: 5 }", comments: SLASHES },
  Racket: { code: "(define count 5)", comments: ["; @", "#| @\n@ |#"] },
  Rattle: { code: "let count = 5;", comments: SLASHES },
  Rego: { code: "count := 5", comments: ["# @"] },
  "Ren'Py": { code: "$ count = 5", comments: ["# @"] },
  ShaderLab: { code: "int count = 5;", comments: SLASHES },
  Snakemake: { code: 'rule fly:\n    input: "a"', comments: ["# @"] },
  SourcePawn: { code: "int count = 5;", comments: SLASHES },
  Starlark: { code: "count = 5", comments: ["# @"] },
  Terraform: { code: "count = 5", comments: [...SLASHES, "# @"] },
  Thrift: { code: "1: i32 count", comments: [...SLASHES, "# @"] },
  VBA: { code: "Dim count As Integer", comments: ["' @", "Rem @"] },
  Vyper: { code: "count: uint256", comments: ["# @"] },
  WGSL: { code: "let count = 5;", comments: [...SLASHES, "/* /* @ */ @ */"] },
  Zig: { code: "const count = 5;", comments: ["// @"] },
};

const tokensOf = async (code: string, name: string) => {
  const language = syntaxLanguage(name);
  if (!language) {
    throw new Error(`No language is named ${name}`);
  }
  await language.load();
  return syntaxTokensOf(code, language);
};

// A language colored by a grammar that is not its own, or from a word list,
// goes wrong first at a comment: read as code, an apostrophe in one opens a
// string that takes in the code after it.
describe("comments of languages with no grammar of their own", () => {
  it("names every one of them", () => {
    const own = new Set(syntaxLanguages.map(({ name }) => name));
    expect(Object.keys(NO_GRAMMAR).filter((name) => !own.has(name))).toEqual(
      [],
    );
    // They are listed after the grammars, templates aside.
    const first = syntaxLanguages.findIndex(({ name }) => name === "Ada");
    expect(
      syntaxLanguages
        .slice(first)
        .map(({ name }) => name)
        .filter((name) => !(name in NO_GRAMMAR)),
    ).toEqual([]);
  });

  it.each(Object.entries(NO_GRAMMAR))(
    "%s",
    async (name, { code, comments }) => {
      const codeAlone = await tokensOf(code, name);
      for (const comment of comments) {
        const text = comment.replaceAll("@", NOTE);
        const height = text.split("\n").length;
        const lines = await tokensOf(`${text}\n${code}`, name);
        const uncommented = text.split("\n").map((line, index) =>
          (lines[index] ?? [])
            .filter(({ classes }) => classes === "syntax-comment")
            .reduceRight(
              (rest, { from, to }) => rest.slice(0, from) + rest.slice(to),
              line,
            )
            .trim(),
        );
        expect({
          codeAfter: lines.slice(height),
          comment,
          // Astro's comment is an expression, whose braces are not part of it.
          uncommented: uncommented.join("").replace("{}", ""),
        }).toEqual({ codeAfter: codeAlone, comment, uncommented: "" });
      }
    },
  );
});

describe("strings of languages colored from a word list", () => {
  it.each([
    ["Awk", "$1 ~ /it's \"a/ { y[1] = 6 / 2 }"],
    ["GraphQL", '"""\nit\'s "a" kite\n"""'],
    ["Nim", String.raw`path = r"C:\"`],
    ["Nushell", `let note = r#'it's "a'#`],
    ["Racket", String.raw`(list #\" #\')`],
    ["Snakemake", 'input: "a"'],
    ["Terraform", 'name = "a ${lower("B")} c"'],
    ["Terraform", "note = <<-EOT\n  it's \"a ${var.name}\n  EOT"],
  ])("%s closes %s", async (name, text) => {
    const code = NO_GRAMMAR[name]?.code ?? "";
    const lines = await tokensOf(`${text}\n${code}`, name);
    expect(lines.slice(text.split("\n").length)).toEqual(
      await tokensOf(code, name),
    );
  });
});
