import { StreamLanguage, type StringStream } from "@codemirror/language";

/**
 * Languages no CodeMirror grammar fits, colored from a description of each:
 * how its comments and strings open and close, and its keywords. Comments and
 * strings are exact, since one read wrong miscolors what follows it.
 *
 * Every pattern but a block comment's is sticky (`y`): it is tried where the
 * reading is, and a lookbehind can see the line before that.
 */
interface Syntax {
  /** Opens and closes a comment that can cover several lines; each pattern starts with `^`. */
  blockComment?: readonly [open: RegExp | string, close: RegExp | string];
  /** Words in any case are the same word. */
  ignoresCase?: boolean;
  /** Whether block comments go inside one another. */
  blockCommentsNest?: boolean;
  /** Values that are neither a word nor a number, such as `$id`. */
  constant?: RegExp;
  /** What follows a word that names a key, even one spelled as a keyword. */
  keyEnd?: RegExp;
  keywords: string;
  /** What is a keyword only as the first thing on its line. */
  lead?: RegExp;
  /** Opens a comment that runs to the end of its line. */
  lineComment: RegExp;
  /** What the editor's comment command puts before a line. */
  lineCommentToken: string;
  /** A string or a character matched whole. */
  literal?: RegExp;
  /** Annotations, attributes and directives. */
  meta?: RegExp;
  /** Tried in order, so a longer opening goes before one it starts with. */
  strings: StringForm[];
  types?: string;
  values?: string;
  word?: RegExp;
}

interface StringForm {
  /** What closes it, or how to tell from what opened it. */
  close: ((opened: RegExpExecArray) => RegExp) | RegExp;
  /** Whether only the start of a line can close it. */
  closesAtLineStart?: boolean;
  /** What is not read as its close; a backslash and what follows it unless given. */
  escape?: RegExp | null;
  interpolation?: Interpolation;
  /** Whether it can cover several lines. */
  isMultiline?: boolean;
  open: RegExp;
}

interface Interpolation {
  close: string;
  /** What `close` closes other than the interpolation itself. */
  nested: string;
  open: RegExp;
}

/** What the reading is inside of, innermost last. */
type Inside =
  | { close: RegExp; form: StringForm; kind: "string" }
  | { depth: number; kind: "comment" }
  | { depth: number; interpolation: Interpolation; kind: "interpolation" };

const ESCAPE = /\\./y;
const NUMBER =
  /(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:'?[\p{L}_]\w*)?/uy;
const WORD = /[\p{L}_][\p{L}\p{N}_]*/uy;
const ANNOTATION = /@[\p{L}_][\w.]*/uy;
const OPERATOR = /[-+*/%&|^!~=<>?]+/y;
const CHARACTER = /'(?:\\(?:x[\da-fA-F]+|u\{?[\da-fA-F]+\}?|\d+|.)|[^\\'])'/uy;

const DOUBLE: StringForm = { close: /"/y, open: /"/y };
const SINGLE: StringForm = { close: /'/y, open: /'/y };
const TRIPLE_DOUBLE: StringForm = {
  close: /"""/y,
  isMultiline: true,
  open: /"""/y,
};
const TRIPLE_SINGLE: StringForm = {
  close: /'''/y,
  isMultiline: true,
  open: /'''/y,
};
const BACKTICK: StringForm = {
  close: /`/y,
  escape: null,
  isMultiline: true,
  open: /`/y,
};
const C_BLOCK = ["/*", "*/"] as const;

const DOLLAR_BRACE: Interpolation = { close: "}", nested: "{", open: /\$\{/y };
const HCL_TEMPLATE: Interpolation = {
  close: "}",
  nested: "{",
  open: /[$%]\{/y,
};

const NU_PARENTHESES: Interpolation = {
  close: ")",
  nested: "(",
  open: /\(/y,
};

const PYTHON_KEYWORDS =
  "and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield";

const SYNTAXES: Record<string, Syntax> = {
  Apex: {
    blockComment: C_BLOCK,
    ignoresCase: true,
    keywords:
      "abstract after as before break bulkify by catch class continue delete do else enum extends final finally for from get global if implements insert instanceof interface limit merge new on order override private protected public return select set sharing static switch system testmethod this super throw transient trigger try undelete update upsert using virtual webservice when where while with without",
    lineComment: /\/\//y,
    lineCommentToken: "//",
    strings: [TRIPLE_SINGLE, SINGLE],
    types:
      "blob boolean date datetime decimal double id integer list long map object string time void",
    values: "false null true",
  },
  Awk: {
    keywords:
      "BEGIN END BEGINFILE ENDFILE break case continue default delete do else exit for func function getline if in next nextfile print printf return switch while",
    lineComment: /#/y,
    lineCommentToken: "#",
    // A slash after a value divides; anywhere else it opens a pattern.
    literal:
      /(?<=(?:^|[(,!~&|{};=]|\b(?:return|case))\s*)\/(?:\\.|\[\^?\]?(?:\\.|[^\]\\])*\]|[^/\\[])+\//y,
    strings: [DOUBLE],
    values:
      "ARGC ARGV ENVIRON FILENAME FNR FS NF NR OFMT OFS ORS RLENGTH RS RSTART SUBSEP",
  },
  Bicep: {
    blockComment: C_BLOCK,
    keyEnd: /\s*:/y,
    keywords: "as existing for if in with",
    lead: /(?:assert|extension|func|import|metadata|module|output|param|provider|resource|targetScope|type|using|var)\b(?=\s+[\w'*{]|\s*=)/y,
    lineComment: /\/\//y,
    lineCommentToken: "//",
    strings: [
      { ...TRIPLE_SINGLE, escape: null },
      { ...SINGLE, interpolation: DOLLAR_BRACE },
    ],
    types: "any array bool int object string",
    values: "false null true",
  },
  Caddyfile: {
    constant: /\{[$%\w][^\s{}]*\}/y,
    keywords: "",
    lead: /@?[\w-]+(?=\s|$)/y,
    lineComment: /(?<=^|\s)#/y,
    lineCommentToken: "#",
    strings: [
      {
        close: ([, word = ""]) => new RegExp(String.raw`\s*${word}\b`, "y"),
        closesAtLineStart: true,
        escape: null,
        isMultiline: true,
        open: /<<(\w+)\s*$/y,
      },
      { ...DOUBLE, isMultiline: true },
      BACKTICK,
    ],
    word: /[^\s{}"`]+/y,
  },
  Cairo: {
    keywords:
      "as assert break const continue else enum extern fn for if impl implicits in let loop match mod mut nopanic of pub ref return struct trait type use while",
    lineComment: /\/\//y,
    lineCommentToken: "//",
    meta: /#!?\[[^\]]*\]/y,
    strings: [DOUBLE, SINGLE],
    types:
      "bool felt252 i8 i16 i32 i64 i128 u8 u16 u32 u64 u96 u128 u256 usize",
    values: "false self true",
  },
  GraphQL: {
    constant: /\$\w+/y,
    keyEnd: /\s*:/y,
    keywords: "implements on repeatable",
    // A field can have any of these names, alone on its line or before a colon.
    lead: /(?:extend\s+)?(?:directive|enum|fragment|input|interface|mutation|query|scalar|schema|subscription|type|union)\b(?=\s+[\w@]|\s*[({])/y,
    lineComment: /#/y,
    lineCommentToken: "#",
    strings: [{ ...TRIPLE_DOUBLE, escape: /\\"""/y }, DOUBLE],
    types: "Boolean Float ID Int String",
    values: "false null true",
  },
  Graphviz: {
    blockComment: C_BLOCK,
    ignoresCase: true,
    keywords: "digraph edge graph node strict subgraph",
    lineComment: /\/\/|(?<=^\s*)#/y,
    lineCommentToken: "//",
    strings: [{ ...DOUBLE, isMultiline: true }],
  },
  Jsonnet: {
    blockComment: C_BLOCK,
    keyEnd: /\s*\+?:/y,
    keywords:
      "assert else error for function if import importbin importstr in local tailstrict then",
    lineComment: /\/\/|#/y,
    lineCommentToken: "//",
    strings: [
      {
        close: /\s*\|\|\|/y,
        closesAtLineStart: true,
        escape: null,
        isMultiline: true,
        open: /\|\|\|-?\s*$/y,
      },
      { close: /"/y, escape: /""/y, isMultiline: true, open: /@"/y },
      { close: /'/y, escape: /''/y, isMultiline: true, open: /@'/y },
      { ...DOUBLE, isMultiline: true },
      { ...SINGLE, isMultiline: true },
    ],
    values: "false null self super true",
  },
  Move: {
    blockComment: C_BLOCK,
    blockCommentsNest: true,
    keywords:
      "abort acquires address as break const continue copy else entry enum friend fun has if let loop macro match module move mut native package phantom public return script spec struct type use while",
    lineComment: /\/\//y,
    lineCommentToken: "//",
    meta: /#\[[^\]]*\]/y,
    strings: [{ ...DOUBLE, open: /[bx]?"/y }],
    types: "bool signer u8 u16 u32 u64 u128 u256 vector",
    values: "false true",
  },
  Nim: {
    blockComment: [/^##?\[/, /^\]##?/],
    blockCommentsNest: true,
    keywords:
      "addr and as asm bind block break case cast concept const continue converter defer discard distinct div do elif else end enum except export finally for from func if import in include interface is isnot iterator let macro method mixin mod not notin object of or out proc ptr raise ref return shl shr static template try tuple type using var when while xor yield",
    lineComment: /#/y,
    lineCommentToken: "#",
    literal: CHARACTER,
    strings: [
      {
        close: /"""(?!")/y,
        escape: null,
        isMultiline: true,
        open: /(?:[\p{L}_]\w*)?"""/uy,
      },
      // A name against the quote, as in `r"\d"` and `re"\d"`, makes it raw.
      { close: /"/y, escape: /""/y, open: /[\p{L}_]\w*"/uy },
      DOUBLE,
    ],
    types:
      "auto bool byte char cstring float float32 float64 int int8 int16 int32 int64 openArray pointer seq set string typedesc uint uint8 uint16 uint32 uint64 untyped typed void",
    values: "false nil result true",
  },
  Nushell: {
    constant: /\$[\p{L}_][\w-]*/uy,
    keywords:
      "alias and bit-and bit-or break catch const continue def do else error export export-env extern for has hide if in let loop match mod module mut not not-in or overlay return source source-env try use where while xor",
    lineComment: /(?<=^|[\s;|(){}[\]])#/y,
    lineCommentToken: "#",
    strings: [
      {
        close: ([, pounds = ""]) => new RegExp(`'${pounds}`, "y"),
        escape: null,
        isMultiline: true,
        open: /r(#+)'/y,
      },
      {
        ...DOUBLE,
        interpolation: NU_PARENTHESES,
        isMultiline: true,
        open: /\$"/y,
      },
      {
        ...SINGLE,
        escape: null,
        interpolation: NU_PARENTHESES,
        isMultiline: true,
        open: /\$'/y,
      },
      { ...DOUBLE, isMultiline: true },
      { ...SINGLE, escape: null, isMultiline: true },
      BACKTICK,
    ],
    types:
      "any binary bool cell-path closure datetime directory duration filesize float glob int list nothing number path range record string table",
    values: "false null true",
    word: /[\p{L}_][\p{L}\p{N}_-]*/uy,
  },
  Odin: {
    blockComment: C_BLOCK,
    blockCommentsNest: true,
    keywords:
      "asm auto_cast bit_field bit_set break case cast context continue defer distinct do dynamic else enum fallthrough for foreign if import in map matrix not_in or_break or_continue or_else or_return package proc return struct switch transmute typeid union using when where",
    lineComment: /\/\//y,
    lineCommentToken: "//",
    literal: CHARACTER,
    meta: /[@#][\p{L}_]\w*/uy,
    strings: [DOUBLE, BACKTICK],
    types:
      "any b8 b16 b32 b64 bool byte complex64 complex128 cstring f16 f32 f64 i8 i16 i32 i64 i128 int rawptr rune string u8 u16 u32 u64 u128 uint uintptr",
    values: "false nil true",
  },
  Pkl: {
    blockComment: C_BLOCK,
    keyEnd: /\s*=(?!=)/y,
    keywords:
      "abstract amends as class const else extends external fixed for function hidden if import in is let local module new open out read throw trace typealias when",
    lineComment: /\/\//y,
    lineCommentToken: "//",
    strings: [
      {
        close: ([, pounds = ""]) => new RegExp(`"""${pounds}`, "y"),
        interpolation: { close: ")", nested: "(", open: /\\#*\(/y },
        isMultiline: true,
        open: /(#*)"""/y,
      },
      {
        close: ([, pounds = ""]) => new RegExp(`"${pounds}`, "y"),
        open: /(#+)"/y,
      },
      {
        ...DOUBLE,
        interpolation: { close: ")", nested: "(", open: /\\\(/y },
      },
    ],
    values: "false null outer super this true NaN Infinity",
  },
  PureScript: {
    blockComment: ["{-", "-}"],
    blockCommentsNest: true,
    keywords:
      "ado as case class data derive do else foreign forall hiding if import in infix infixl infixr instance let module newtype of then type where",
    lineComment: /--+(?![!#$%&*+./<=>?@\\^|~:])/y,
    lineCommentToken: "--",
    literal: CHARACTER,
    strings: [
      { ...TRIPLE_DOUBLE, escape: null },
      // A backslash at the end of a line carries the string over to the next.
      { ...DOUBLE, isMultiline: true },
    ],
    values: "false true",
    word: /[\p{L}_][\p{L}\p{N}_']*/uy,
  },
  Racket: {
    blockComment: ["#|", "|#"],
    blockCommentsNest: true,
    constant: /#(?:true|false|[tfTF])(?![^\s()[\]{}"';,])|#:[^\s()[\]{}"';,]+/y,
    keywords:
      "begin begin0 case case-lambda class cond define define-syntax define-syntax-rule define-values delay do else field for for/and for/first for/fold for/hash for/last for/list for/or for/sum for/vector for* for*/list if init inherit interface lambda let let* let*-values let-syntax let-values letrec letrec-values match match* match-define match-lambda module module* module+ new object only-in override parameterize private prefix-in provide public quasiquote quote quote-syntax require send set! struct struct-out super syntax syntax-case syntax-rules unless unquote when with-handlers with-syntax λ",
    lineComment: /;/y,
    lineCommentToken: ";",
    literal: /#\\(?:\p{L}+|.)/uy,
    meta: /(?<=^)#(?:lang\s.*|!.*)/y,
    strings: [{ ...DOUBLE, isMultiline: true }],
    word: /[^\s()[\]{}"';,`]+/y,
  },
  Rego: {
    keywords:
      "as contains default else every if import in not package some with",
    lineComment: /#/y,
    lineCommentToken: "#",
    strings: [DOUBLE, BACKTICK],
    values: "data false input null true",
  },
  "Ren'Py": {
    constant: /(?<=^\s*)\$(?=\s)/y,
    keywords: PYTHON_KEYWORDS,
    lead: /(?:call|camera|default|define|hide|image|init|jump|label|menu|nvl|pause|play|python|queue|scene|screen|show|stop|style|transform|translate|voice|window)\b(?!\s*[=.(])/y,
    lineComment: /#/y,
    lineCommentToken: "#",
    strings: [
      TRIPLE_DOUBLE,
      TRIPLE_SINGLE,
      { ...DOUBLE, isMultiline: true },
      { ...SINGLE, isMultiline: true },
    ],
    values: "False None True self",
  },
  Snakemake: {
    keywords: PYTHON_KEYWORDS,
    lead: /(?:checkpoint|module|rule|subworkflow|use)\b(?=\s+\w)|(?:benchmark|conda|config|configfile|container|containerized|envmodules|envvars|group|include|input|localrules|log|message|name|notebook|onerror|onstart|onsuccess|output|params|priority|resources|retries|ruleorder|run|script|shadow|shell|singularity|snakefile|threads|wildcard_constraints|workdir|wrapper)(?=\s*:)/y,
    lineComment: /#/y,
    lineCommentToken: "#",
    strings: [TRIPLE_DOUBLE, TRIPLE_SINGLE, DOUBLE, SINGLE],
    values: "False None True self",
  },
  Terraform: {
    blockComment: C_BLOCK,
    keyEnd: /\s*(?:=(?![=>])|:)/y,
    keywords: "else endfor endif for if in",
    // A block: its type, its labels, and the brace it opens.
    lead: /[\w-]+(?=(?:[ \t]+(?:"[^"]*"|[\w-]+))*[ \t]*\{)/y,
    lineComment: /#|\/\//y,
    lineCommentToken: "#",
    strings: [
      {
        close: ([, word = ""]) => new RegExp(String.raw`\s*${word}\s*$`, "y"),
        closesAtLineStart: true,
        escape: /\$\$\{|%%\{/y,
        interpolation: HCL_TEMPLATE,
        isMultiline: true,
        open: /<<-?([\w-]+)\s*$/y,
      },
      {
        ...DOUBLE,
        escape: /\\.|\$\$\{|%%\{/y,
        interpolation: HCL_TEMPLATE,
      },
    ],
    types: "any bool list map number object set string tuple",
    values: "false null true",
    word: /[\p{L}_][\p{L}\p{N}_-]*/uy,
  },
  Thrift: {
    blockComment: C_BLOCK,
    keywords:
      "async const enum exception extends include namespace oneway optional required service struct throws typedef union",
    lineComment: /#|\/\//y,
    lineCommentToken: "//",
    strings: [DOUBLE, SINGLE],
    types:
      "binary bool byte double i8 i16 i32 i64 list map set string uuid void",
    values: "false true",
  },
  VBA: {
    ignoresCase: true,
    keywords:
      "addressof and append as attribute byref byval call case class close const declare dim do each else elseif end enum erase error event exit explicit for friend function get global gosub goto if implements in input is let lib like lock loop lset mod new next not on open option optional or output paramarray preserve print private property ptrsafe public put raiseevent random read redim resume return rset seek select set shared static step stop sub then to type typeof until wend while with withevents write xor",
    lineComment: /'|rem(?=\s|$)/iy,
    lineCommentToken: "'",
    meta: /(?<=^\s*)#(?:const|else|elseif|end|if)\b.*/iy,
    strings: [{ ...DOUBLE, escape: /""/y }],
    types:
      "boolean byte currency date double integer long longlong longptr object single string variant",
    values: "empty false me nothing null true",
  },
  Zig: {
    keywords:
      "addrspace align allowzero and anyframe anytype asm break callconv catch comptime const continue defer else enum errdefer error export extern fn for if inline linksection noalias noinline nosuspend opaque or orelse packed pub resume return struct suspend switch test threadlocal try union unreachable usingnamespace var volatile while",
    lineComment: /\/\//y,
    lineCommentToken: "//",
    // A line of a multiline string, or a character.
    literal: new RegExp(String.raw`\\\\.*|${CHARACTER.source}`, "uy"),
    meta: /@[\p{L}_]\w*/uy,
    strings: [DOUBLE],
    types:
      "anyerror anyopaque bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn type u8 u16 u32 u64 u128 usize void",
    values: "false null true undefined",
  },
};

/** Reads `pattern` where the stream is. */
function read(stream: StringStream, pattern: RegExp): null | RegExpExecArray {
  pattern.lastIndex = stream.pos;
  const match = pattern.exec(stream.string);
  // One that matches nothing would leave the stream where it is.
  if (!match?.[0]) {
    return null;
  }
  stream.pos += match[0].length;
  return match;
}

function isNext(stream: StringStream, pattern: RegExp) {
  pattern.lastIndex = stream.pos;
  return pattern.test(stream.string);
}

function wordSet(words = "") {
  return new Set(words.split(" "));
}

export function wordListLanguage(name: string) {
  const syntax = SYNTAXES[name];
  if (!syntax) {
    throw new Error(`There is no word list for ${name}`);
  }
  const { blockComment, lineCommentToken: line } = syntax;
  const keywords = wordSet(syntax.keywords);
  const types = wordSet(syntax.types);
  const values = wordSet(syntax.values);

  const commentToken = (
    stream: StringStream,
    inside: Inside[],
    within: Extract<Inside, { kind: "comment" }>,
  ) => {
    const [open = "", close = ""] = blockComment ?? [];
    while (!stream.eol()) {
      if (stream.match(close)) {
        within.depth--;
        if (within.depth === 0) {
          inside.pop();
          break;
        }
      } else if (syntax.blockCommentsNest && stream.match(open)) {
        within.depth++;
      } else {
        stream.next();
      }
    }
    return "comment";
  };

  const stringToken = (
    stream: StringStream,
    inside: Inside[],
    { close, form }: Extract<Inside, { kind: "string" }>,
  ) => {
    const { escape = ESCAPE, interpolation } = form;
    if ((!form.closesAtLineStart || stream.sol()) && read(stream, close)) {
      inside.pop();
      return "string";
    }
    if (interpolation && read(stream, interpolation.open)) {
      inside.push({ depth: 1, interpolation, kind: "interpolation" });
      return "keyword";
    }
    if (escape && read(stream, escape)) {
      return "escape";
    }
    stream.next();
    stream.eatWhile(/[\p{L}\p{N}\s]/u);
    return "string";
  };

  const codeToken = (stream: StringStream, inside: Inside[]) => {
    if (stream.eatSpace()) {
      return null;
    }
    if (blockComment && stream.match(blockComment[0])) {
      const comment = { depth: 1, kind: "comment" as const };
      inside.push(comment);
      return commentToken(stream, inside, comment);
    }
    if (isNext(stream, syntax.lineComment)) {
      stream.skipToEnd();
      return "comment";
    }
    for (const form of syntax.strings) {
      const opened = read(stream, form.open);
      if (opened) {
        const { close } = form;
        inside.push({
          close: typeof close === "function" ? close(opened) : close,
          form,
          kind: "string",
        });
        return "string";
      }
    }
    if (syntax.literal && read(stream, syntax.literal)) {
      return "string";
    }
    if (read(stream, syntax.meta ?? ANNOTATION)) {
      return "meta";
    }
    if (syntax.constant && read(stream, syntax.constant)) {
      return "atom";
    }
    const isMember = stream.string[stream.pos - 1] === ".";
    if (
      syntax.lead &&
      stream.string.slice(0, stream.pos).trim() === "" &&
      read(stream, syntax.lead)
    ) {
      return "keyword";
    }
    if (read(stream, NUMBER)) {
      return "number";
    }
    const [spelled] = read(stream, syntax.word ?? WORD) ?? [];
    if (spelled !== undefined) {
      const word = syntax.ignoresCase ? spelled.toLowerCase() : spelled;
      if (!isMember && syntax.keyEnd && isNext(stream, syntax.keyEnd)) {
        return "propertyName";
      }
      if (!isMember && keywords.has(word)) {
        return "keyword";
      }
      if (!isMember && values.has(word)) {
        return "atom";
      }
      if (!isMember && types.has(word)) {
        return "typeName.standard";
      }
      if (stream.peek() === "(") {
        return "variableName.function";
      }
      return /^\p{Lu}/u.test(word) ? "typeName" : null;
    }
    if (read(stream, OPERATOR)) {
      return "operator";
    }
    const char = stream.next();
    const within = inside.at(-1);
    if (within?.kind === "interpolation") {
      if (char === within.interpolation.nested) {
        within.depth++;
      } else if (char === within.interpolation.close) {
        within.depth--;
        if (within.depth === 0) {
          inside.pop();
          return "keyword";
        }
      }
    }
    return null;
  };

  return StreamLanguage.define<{ inside: Inside[] }>({
    copyState: ({ inside }) => ({
      inside: inside.map((each) => ({ ...each })),
    }),
    languageData: {
      commentTokens: {
        line,
        ...(typeof blockComment?.[0] === "string" && {
          block: { close: blockComment[1], open: blockComment[0] },
        }),
      },
    },
    name: name.toLowerCase(),
    startState: () => ({ inside: [] }),
    token: (stream, { inside }) => {
      let within = inside.at(-1);
      // One left open on the line above ended there.
      if (
        stream.sol() &&
        within?.kind === "string" &&
        !within.form.isMultiline
      ) {
        inside.pop();
        within = inside.at(-1);
      }
      return within?.kind === "comment"
        ? commentToken(stream, inside, within)
        : within?.kind === "string"
          ? stringToken(stream, inside, within)
          : codeToken(stream, inside);
    },
  });
}
