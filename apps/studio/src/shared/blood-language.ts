import { StreamLanguage, type StringStream } from "@codemirror/language";

/**
 * Blood (`.blood`), colored by the word lists and literal forms of its own
 * TextMate grammar (github.com/anomalyco/blood, editors/textmate), since no
 * CodeMirror grammar for it is published.
 */

const KEYWORDS = new Set(
  (
    "fn struct enum trait impl service layer bundle type test prop namespace " +
    "pub priv mut move view linear shareable extern default dyn " +
    "if else match loop while for in continue return break try catch defer errdefer provide " +
    "let const requires ensures needs fails where from is assert fail quote"
  ).split(" "),
);

const SCALAR_TYPES = new Set(
  "bool str u8 u16 u32 u64 i8 i16 i32 i64 f16 f32 f64".split(" "),
);

/** Keywords only where a block or a call follows, and names anywhere else. */
const CONCURRENCY =
  /^(?:(?:fork|all|race_ok|race|scope)\s*\{|scope\s*\(\s*max_concurrency\s*=|with_timeout\s*\()/;

const NUMBER =
  /^(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?)(?:_?f(?:32|64)|[ui](?:8|16|32|64))?/;

const CHARACTER =
  /^'(?:\\(?:["'\\nrt0]|x[\da-fA-F]{2}|u\{\+?[\da-fA-F]+\})|[^\\'])'/;

const ESCAPE = /^(?:\\(?:["'\\nrt0]|x[\da-fA-F]{2}|u\{\+?[\da-fA-F]+\})|\$\$)/;

/** What the tokenizer is inside of, innermost last. */
type Inside =
  | { braces: number; kind: "interpolation" }
  | { interpolates: boolean; kind: "string" }
  | { kind: "block-string" }
  | { closer: string; kind: "raw-string" };

interface State {
  inside: Inside[];
}

function stringToken(
  stream: StringStream,
  state: State,
  within: Exclude<Inside, { kind: "interpolation" }>,
): string {
  if (within.kind === "raw-string") {
    if (stream.skipTo(within.closer)) {
      stream.match(within.closer);
      state.inside.pop();
    } else {
      stream.skipToEnd();
    }
    return "string";
  }
  if (within.kind === "block-string") {
    if (stream.sol() && stream.match(/^[ \t]*"""(?!")/)) {
      state.inside.pop();
      return "string";
    }
  } else if (stream.eat('"')) {
    state.inside.pop();
    return "string";
  }
  if (stream.match(ESCAPE)) {
    return "escape";
  }
  if (within.kind === "block-string" || within.interpolates) {
    if (stream.match("${")) {
      state.inside.push({ braces: 0, kind: "interpolation" });
      return "keyword";
    }
    if (stream.match(/^\$[A-Za-z_]\w*/)) {
      return "variableName.special";
    }
  }
  stream.next();
  stream.eatWhile(/[^"\\$]/);
  return "string";
}

function codeToken(stream: StringStream, state: State): null | string {
  if (stream.eatSpace()) {
    return null;
  }
  if (stream.match("//") || (stream.pos === 0 && stream.match("#!"))) {
    stream.skipToEnd();
    return "comment";
  }
  const raw = /^r(#*)"/.exec(stream.string.slice(stream.pos));
  if (raw) {
    stream.match(raw[0]);
    state.inside.push({ closer: `"${raw[1] ?? ""}`, kind: "raw-string" });
    return "string";
  }
  if (stream.match(/^"""(?=[ \t]*$)/)) {
    state.inside.push({ kind: "block-string" });
    return "string";
  }
  if (stream.match(/^[bc]"/)) {
    state.inside.push({ interpolates: false, kind: "string" });
    return "string";
  }
  if (stream.eat('"')) {
    state.inside.push({ interpolates: true, kind: "string" });
    return "string";
  }
  if (stream.match(CHARACTER)) {
    return "string";
  }
  if (stream.match(/^@#?[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/)) {
    return "meta";
  }
  if (stream.match("${")) {
    state.inside.push({ braces: 0, kind: "interpolation" });
    return "keyword";
  }
  if (stream.match(/^\$(?:[A-Za-z_]\w*|\([A-Za-z_]\w*\))/)) {
    return "variableName.special";
  }
  if (stream.match(NUMBER)) {
    return "number";
  }
  // `r#fn` is a name that happens to be spelled as a keyword.
  if (stream.match(/^r#[A-Za-z_]\w*/)) {
    return null;
  }
  const isMember = stream.string[stream.pos - 1] === ".";
  const startsConcurrency =
    !isMember && CONCURRENCY.test(stream.string.slice(stream.pos));
  const [word] = /^[A-Za-z_]\w*/.exec(stream.string.slice(stream.pos)) ?? [];
  if (word !== undefined) {
    stream.match(word);
    if (!isMember && (KEYWORDS.has(word) || startsConcurrency)) {
      return "keyword";
    }
    if (word === "true" || word === "false") {
      return "bool";
    }
    if (word === "self" || word === "Self") {
      return "self";
    }
    if (!isMember && SCALAR_TYPES.has(word)) {
      return "typeName.standard";
    }
    if (/^[A-Z]/.test(word)) {
      return "typeName";
    }
    return stream.match(/^\s*\(/, false) ? "variableName.function" : null;
  }
  const open = state.inside.at(-1);
  const char = stream.next();
  if (open?.kind === "interpolation") {
    if (char === "{") {
      open.braces++;
    } else if (char === "}") {
      if (open.braces === 0) {
        state.inside.pop();
        return "keyword";
      }
      open.braces--;
    }
  }
  return char !== undefined && /[-+*/%&|^!~=<>?]/.test(char)
    ? "operator"
    : null;
}

export const bloodLanguage = StreamLanguage.define<State>({
  copyState: ({ inside }) => ({ inside: inside.map((each) => ({ ...each })) }),
  languageData: {
    closeBrackets: { brackets: ["(", "[", "{", '"'] },
    commentTokens: { line: "//" },
  },
  name: "blood",
  startState: () => ({ inside: [] }),
  token: (stream, state) => {
    const within = state.inside.at(-1);
    return within === undefined || within.kind === "interpolation"
      ? codeToken(stream, state)
      : stringToken(stream, state, within);
  },
});
