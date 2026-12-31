/**
 * A chat's records as a feedback report sends them: what the
 * person and the agent said and every step it took, without what it read.
 *
 * Every kind of record the app writes has a handler here naming each of its
 * fields: kept as written, written as its length (`"<2373 chars>"`), or kept
 * as the host it names. A kind with no handler keeps its keys and numbers and
 * every string goes as its length, so a new tool or note sends nothing it
 * read until someone lists what of it may go. Nothing here looks for
 * patterns in text; the one thing parsed is a shell command, through the
 * sandbox's own parser.
 */

import {
  parse,
  type ScriptNode,
  type SimpleCommandNode,
  type WordNode,
} from "just-bash";

/** The most of a tool's error a report keeps: its end, where the error is. */
const OUTLINE_KEPT_OUTPUT = 2000;

/** A quoted word in a command longer than this goes as its length. */
const LONG_WORD = 80;

/** Where what the agent read came from, for the person to see before they send it. */
export type OutlineSources = {
  /** Apps it got answers from, by slug. */
  apps: Set<string>;
  /** Files it read or wrote with its file tools. */
  files: number;
  /** Sites it fetched, opened, or had on screen, by host. */
  hosts: Set<string>;
};

export function emptySources(): OutlineSources {
  return { apps: new Set(), files: 0, hosts: new Set() };
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A value with its structure and numbers kept and every string as its length. */
function size(value: unknown): unknown {
  if (typeof value === "string") {
    return value === "" ? "" : `<${value.length} chars>`;
  }
  if (Array.isArray(value)) {
    return value.map(size);
  }
  if (isObj(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, size(item)]),
    );
  }
  return value;
}

function hostOf(url: unknown): string | undefined {
  if (typeof url !== "string") {
    return undefined;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? parsed.host
      : undefined;
  } catch {
    return undefined;
  }
}

/** A web address as its scheme and host, with the rest as its length. */
function hostOnly(url: unknown, sources?: OutlineSources): unknown {
  const host = hostOf(url);
  if (typeof url !== "string" || !host) {
    return size(url);
  }
  sources?.hosts.add(host);
  const origin = `${url.slice(0, url.indexOf("://"))}://${host}`;
  const rest = url.slice(origin.length);
  return rest.length > 1 ? `${origin}/<${rest.length - 1} chars>` : origin;
}

/** Some fields as written, some as their host, and every other one as its length. */
function fields(
  value: Obj,
  keep: readonly string[],
  hosts: readonly string[] = [],
  sources?: OutlineSources,
): Obj {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      keep.includes(key)
        ? item
        : hosts.includes(key)
          ? hostOnly(item, sources)
          : size(item),
    ]),
  );
}

/** `fields` for a value that may not be an object, which then goes as its length. */
function pick(
  value: unknown,
  keep: readonly string[],
  hosts: readonly string[] = [],
  sources?: OutlineSources,
): unknown {
  return isObj(value) ? fields(value, keep, hosts, sources) : size(value);
}

/** An object with every string in it as its length. */
function sizeFields(value: Obj): Obj {
  return fields(value, []);
}

const capped = (text: string) => text.slice(-OUTLINE_KEPT_OUTPUT);

// ---- the command line ------------------------------------------------------

function wordText(word: WordNode): string | undefined {
  let text = "";
  for (const part of word.parts) {
    if (part.type === "Literal" || part.type === "SingleQuoted") {
      text += part.value;
    } else if (part.type === "DoubleQuoted") {
      for (const inner of part.parts) {
        if (inner.type !== "Literal") {
          return undefined;
        }
        text += inner.value;
      }
    } else {
      return undefined;
    }
  }
  return text;
}

function commandWords(command: SimpleCommandNode): string[] {
  return [command.name, ...command.args].flatMap((word) =>
    word ? [wordText(word) ?? "?"] : [],
  );
}

/** Every node type just-bash's parser writes; a command holding any other goes as its length. */
const AST_TYPES = new Set([
  "ArithArrayElement",
  "ArithAssignment",
  "ArithBinary",
  "ArithBracedExpansion",
  "ArithCommandSubst",
  "ArithConcat",
  "ArithDoubleSubscript",
  "ArithDynamicAssignment",
  "ArithDynamicBase",
  "ArithDynamicElement",
  "ArithDynamicNumber",
  "ArithGroup",
  "ArithNested",
  "ArithNumber",
  "ArithNumberSubscript",
  "ArithSingleQuote",
  "ArithSpecialVar",
  "ArithSyntaxError",
  "ArithTernary",
  "ArithUnary",
  "ArithVariable",
  "ArithmeticCommand",
  "ArithmeticExpansion",
  "ArithmeticExpression",
  "ArrayKeys",
  "AssignDefault",
  "Assignment",
  "BadSubstitution",
  "BraceExpansion",
  "CStyleFor",
  "Case",
  "CaseItem",
  "CaseModification",
  "CommandSubstitution",
  "CondAnd",
  "CondBinary",
  "CondGroup",
  "CondNot",
  "CondOr",
  "CondUnary",
  "CondWord",
  "ConditionalCommand",
  "DefaultValue",
  "DoubleQuoted",
  "ErrorIfUnset",
  "Escaped",
  "For",
  "FunctionDef",
  "Glob",
  "Group",
  "If",
  "Indirection",
  "Length",
  "LengthSliceError",
  "Literal",
  "ParameterExpansion",
  "PatternRemoval",
  "PatternReplacement",
  "Pipeline",
  "ProcessSubstitution",
  "Range",
  "Redirection",
  "Script",
  "SimpleCommand",
  "SingleQuoted",
  "Statement",
  "Subshell",
  "Substring",
  "TildeExpansion",
  "Transform",
  "Until",
  "UseAlternative",
  "VarNamePrefix",
  "While",
  "Word",
]);

/** The string fields of a node that hold text as written: a literal, a quoted string, a glob. */
const TEXT_FIELDS = new Set(["pattern", "value"]);

type Carried = {
  /**
   * Heredocs in the order the parser met them, by their closing word, each
   * `code` when it is a script an interpreter runs.
   */
  heredocs: { code: boolean; delimiter: string; stripTabs: boolean }[];
  /** Text over 80 characters written in the command itself. */
  long: string[];
};

/**
 * Programs that run a script handed to them on stdin, by the option that
 * runs the word after it as a script (`deno eval` is a subcommand).
 */
const INTERPRETERS = new Map([
  ["bash", "-c"],
  ["bun", "-e"],
  ["deno", "eval"],
  ["node", "-e"],
  ["osascript", "-e"],
  ["perl", "-e"],
  ["php", "-r"],
  ["python", "-c"],
  ["python3", "-c"],
  ["ruby", "-e"],
  ["sh", "-c"],
  ["zsh", "-c"],
]);

/**
 * What of a command is a script the agent wrote, which a report sends as
 * written: whether its heredoc is one (`python - <<'PY'`), and the word an
 * interpreter runs after its own `-c` or `-e`, or a page runs after
 * `agent-browser eval`. Only the interpreter's options before a script
 * file count, so `python3 process.py <<'EOF'` and `node tool.js -e x`
 * carry data.
 */
function scriptOf(command: SimpleCommandNode): {
  code: string | undefined;
  stdin: boolean;
} {
  const words = commandWords(command);
  const program = words[0]?.split("/").at(-1) ?? "";
  if (program === "agent-browser" && words[1] === "eval") {
    return { code: words[2], stdin: false };
  }
  const codeOption = INTERPRETERS.get(program);
  if (!codeOption) {
    return { code: undefined, stdin: false };
  }
  for (const [index, word] of words.entries()) {
    if (index === 0 || (program === "deno" && word === "run")) {
      continue;
    }
    if (word === codeOption) {
      return { code: words[index + 1], stdin: false };
    }
    if (word === "-") {
      return { code: undefined, stdin: true };
    }
    if (!word.startsWith("-")) {
      // A script file, whose stdin and arguments are its data.
      return { code: undefined, stdin: false };
    }
  }
  return { code: undefined, stdin: true };
}

/** A node of the tree the walk reads untyped, by the type the parser gave it. */
function isSimpleCommand(node: Obj): node is Obj & SimpleCommandNode {
  return node.type === "SimpleCommand";
}

/**
 * What a command carries rather than says, from every node of its syntax
 * tree: each heredoc, wherever it is, and every piece of text over 80
 * characters (an argument, an assignment's value, a word inside a command
 * substitution or a `[[ ]]` test), leaving out a script the agent wrote
 * (`scriptOf`). Undefined when the tree holds a node this walk doesn't
 * know, so the whole command goes as its length.
 */
function carried(script: ScriptNode): Carried | undefined {
  const found: Carried = { heredocs: [], long: [] };
  let known = true;
  let inScript: ReturnType<typeof scriptOf> = {
    code: undefined,
    stdin: false,
  };
  const visit = (value: unknown) => {
    if (!known) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!isObj(value)) {
      return;
    }
    if (typeof value.type === "string") {
      if (value.type === "HereDoc") {
        found.heredocs.push({
          code: inScript.stdin,
          delimiter: String(value.delimiter),
          stripTabs: value.stripTabs === true,
        });
        // Its body is sized whole from the source, expansions and all.
        return;
      }
      if (!AST_TYPES.has(value.type)) {
        known = false;
        return;
      }
      if (isSimpleCommand(value)) {
        const outer = inScript;
        inScript = scriptOf(value);
        visitFields(value);
        inScript = outer;
        return;
      }
    }
    visitFields(value);
  };
  const visitFields = (value: Obj) => {
    for (const [key, item] of Object.entries(value)) {
      if (
        TEXT_FIELDS.has(key) &&
        typeof item === "string" &&
        item.length > LONG_WORD
      ) {
        if (!inScript.code?.includes(item)) {
          found.long.push(item);
        }
      } else if (typeof item === "object") {
        visit(item);
      }
    }
  };
  visit(script);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- set inside visit()
  return known ? found : undefined;
}

const escapeRegExp = (text: string) =>
  text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The command with each heredoc's body as its length, found in the source
 * in the order the parser met them: an opener (`<<'EOF'`), the lines after
 * the line it is on, and the closing word on a line of its own. Undefined
 * when one can't be found as the parser read it, or when the source spells
 * an opener more often than the parser found heredocs (one quoted as an
 * example), since the search could then take the example for the real one.
 */
function sizeHeredocs(
  command: string,
  heredocs: Carried["heredocs"],
): string | undefined {
  const openers = new Map<string, number>();
  for (const { delimiter } of heredocs) {
    openers.set(delimiter, (openers.get(delimiter) ?? 0) + 1);
  }
  // Every word after a `<<`, its quoting taken off, as the shell reads it.
  const spelled = [...command.matchAll(/<<-?[ \t]*([^\s;&|<>()]+)/g)].map(
    ([, word = ""]) => word.replaceAll(/^\$(?=')|['"\\]/g, ""),
  );
  for (const [delimiter, count] of openers) {
    if (spelled.filter((word) => word === delimiter).length !== count) {
      return undefined;
    }
  }
  let out = "";
  let opened = 0;
  let bodyFrom = 0;
  for (const { code, delimiter, stripTabs } of heredocs) {
    const name = escapeRegExp(delimiter);
    const opener = new RegExp(`<<-?\\s*(['"]?)${name}\\1`, "g");
    opener.lastIndex = opened;
    const open = opener.exec(command);
    if (!open) {
      return undefined;
    }
    opened = open.index + open[0].length;
    const lineEnd = command.indexOf("\n", Math.max(opened, bodyFrom));
    if (lineEnd < 0) {
      return undefined;
    }
    const start = lineEnd + 1;
    const closer = new RegExp(`^${stripTabs ? "\\t*" : ""}${name}$`, "gm");
    closer.lastIndex = start;
    const close = closer.exec(command);
    const end = close ? close.index : command.length;
    // The newline before the closing word belongs to the body.
    const body = command.slice(start, close ? Math.max(start, end - 1) : end);
    out += code
      ? command.slice(bodyFrom, start + body.length)
      : `${command.slice(bodyFrom, start)}<${body.length} chars>`;
    bodyFrom = start + body.length;
    opened = Math.max(opened, close ? close.index + close[0].length : end);
  }
  return out + command.slice(bodyFrom);
}

/**
 * A command line as a report sends it: its words, flags, paths and any
 * script it runs (`scriptOf`) as written, and every other heredoc body and
 * piece of text over 80 characters as its length. A command the parser can't read, that holds a node the
 * walk doesn't know, or whose carried text can't be found in it, goes as
 * its length.
 */
export function outlineCommand(command: string): string {
  const whole = `<${command.length} chars>`;
  let script: ScriptNode;
  try {
    script = parse(command);
  } catch {
    return whole;
  }
  const found = carried(script);
  if (!found) {
    return whole;
  }
  let out = sizeHeredocs(command, found.heredocs);
  if (out === undefined) {
    return whole;
  }
  for (const text of found.long.toSorted((a, b) => b.length - a.length)) {
    const at = out.indexOf(text);
    if (at < 0) {
      return whole;
    }
    out = `${out.slice(0, at)}<${text.length} chars>${out.slice(at + text.length)}`;
  }
  return out;
}

// ---- tools -----------------------------------------------------------------

/**
 * A tool part's own bookkeeping as written and every other field (its input,
 * output, raw input, anything a later build adds) as its length, for each
 * handler to fill in what of it goes.
 */
function envelope(part: Obj): Obj {
  return fields(part, [
    "type",
    "toolCallId",
    "state",
    "metadata",
    "preliminary",
    "providerExecuted",
  ]);
}

const SAID = ["explanation", "activity"];

/** An `edit_file` error, with the file's text it quotes after its first blank line as a length. */
function withoutQuotedFile(errorText: string): string {
  const quote = errorText.indexOf("\n\n");
  return quote === -1
    ? errorText
    : `${errorText.slice(0, quote)}\n\n${String(size(errorText.slice(quote + 2)))}`;
}

/**
 * What of a `ran` row goes as written (`CommandRunSchema`): a command's name
 * is no more than `program` says, the source, sandbox and reason are enums,
 * and `stderr` is the start and end of a failed run's, for every program alike.
 */
const RUN_FIELDS = [
  "count",
  "durationMs",
  "exitCode",
  "failed",
  "name",
  "program",
  "reason",
  "sandbox",
  "source",
  "stderr",
];

/**
 * A call's `output` is what the agent read, so it goes as its length for every
 * command, however it ended (`cat missing mail.txt` prints the mail and exits
 * 1). How a call failed goes in `stderr` and in its `ran` rows.
 */
function toolBash(part: Obj, sources: OutlineSources): Obj {
  const input = isObj(part.input) ? part.input : {};
  const command = typeof input.command === "string" ? input.command : "";
  const next: Obj = {
    ...envelope(part),
    input: {
      ...fields(input, [...SAID, "yieldMs"]),
      ...(command && { command: outlineCommand(command) }),
    },
  };
  const output = part.output;
  if (isObj(output)) {
    const kept = fields(
      output,
      [
        "exitCode",
        "durationMs",
        "movedForMessageFrom",
        "omittedBytes",
        "logOmittedBytes",
        "commands",
        "processId",
        "pids",
        "handOffs",
        "stderr",
        "truncated",
      ],
      [],
      sources,
    );
    delete kept.command;
    if (Array.isArray(output.ran)) {
      kept.ran = output.ran.map((ran) => pick(ran, RUN_FIELDS));
    }
    if (output.browserSkill !== undefined) {
      kept.browserSkill = { loaded: true };
    }
    if (isObj(output.pageAfter)) {
      kept.pageAfter = pick(output.pageAfter, [], ["url"], sources);
    } else if (output.pageAfter !== undefined) {
      kept.pageAfter = hostOnly(output.pageAfter, sources);
    }
    next.output = kept;
  } else if ("output" in part) {
    next.output = size(output);
  }
  return next;
}

type ToolRule = {
  input?: readonly string[];
  inputHosts?: readonly string[];
  output?: readonly string[];
  /** Counts it among the files the chat read or wrote. */
  file?: true;
  /** Adds the app it names to where the chat's content came from. */
  app?: true;
  /** Input fields kept as written when the file is a script (`SCRIPT_FILE`). */
  script?: readonly string[];
};

/** A file the agent writes as code, whose text a report sends as written. */
const SCRIPT_FILE =
  /\.(?:applescript|bash|c|cjs|cpp|css|go|java|js|jsx|kt|mjs|php|pl|py|rb|rs|sh|sql|swift|ts|tsx|zsh)$/i;

/** What of each tool's input and output goes as written; the rest goes as its length. */
const TOOLS: Record<string, ToolRule> = {
  "tool-ask_permission": {
    input: ["kind", "target", "reason"],
    output: [
      "agentTarget",
      "answer",
      "asked",
      "declined",
      "kind",
      "state",
      "target",
    ],
  },
  "tool-choose": {
    input: ["question", "choices"],
    output: ["selectedChoice", "state"],
  },
  "tool-connect_app": {
    app: true,
    input: ["slug", "reason"],
    output: ["kind", "name", "slug", "state", "site"],
  },
  "tool-edit_file": {
    file: true,
    input: ["filePath"],
    output: ["filePath"],
    script: ["newString"],
  },
  "tool-load_skill": { input: ["name"], output: ["skillName"] },
  "tool-read_file": {
    file: true,
    input: ["filePath", "offset", "limit"],
    output: [
      "totalLines",
      "displayedLines",
      "hasMoreLines",
      "truncated",
      "truncatedByBytes",
      "mimeType",
      "kind",
    ],
  },
  "tool-request_folder": {
    input: ["folder", "access", "reason"],
    output: ["access", "state", "declined", "mountPoint"],
  },
  "tool-unavailable": {},
  "tool-web_fetch": {
    input: ["format", "maxCharacters"],
    inputHosts: ["url"],
    output: ["status", "contentType", "truncated", "cachedAgeMs"],
  },
  "tool-write_file": {
    file: true,
    input: ["filePath"],
    script: ["content"],
    output: ["filePath", "isNewFile", "bytes"],
  },
};

/**
 * A search's output with its outcome, the kind of results and who wrote a
 * summary as written, and each source as its host, so a report's transcript
 * reads as the search it was. Results recorded as a list are a build's from
 * before results had a kind.
 */
function webSearchOutput(output: unknown): unknown {
  if (!isObj(output)) {
    return size(output);
  }
  const { results } = output;
  if (Array.isArray(results)) {
    return {
      results: results.map((result) =>
        isObj(result) ? hostOnly(result.url) : size(result),
      ),
    };
  }
  const kept = fields(output, ["state", "errorType"]);
  if (!isObj(results)) {
    return kept;
  }
  return {
    ...kept,
    results: {
      ...fields(results, ["kind", "modelId", "modelIdServed", "provider"]),
      ...(Array.isArray(results.sources) && {
        sources: results.sources.map((source) =>
          isObj(source) ? fields(source, [], ["url"]) : size(source),
        ),
      }),
    },
  };
}

function toolPart(part: Obj, sources: OutlineSources): Obj {
  const type = String(part.type);
  const { callProviderMetadata: _dropped, ...rest } = part;
  let next: Obj;
  if (type === "tool-bash") {
    next = toolBash(rest, sources);
  } else if (type === "tool-web_search") {
    next = {
      ...envelope(rest),
      input: pick(rest.input, [...SAID, "query"]),
      output: webSearchOutput(rest.output),
    };
  } else {
    const rule = TOOLS[type];
    if (rule?.file) {
      sources.files += 1;
    }
    if (rule?.app && isObj(rest.input) && typeof rest.input.slug === "string") {
      sources.apps.add(rest.input.slug);
    }
    const script =
      isObj(rest.input) &&
      typeof rest.input.filePath === "string" &&
      SCRIPT_FILE.test(rest.input.filePath)
        ? (rule?.script ?? [])
        : [];
    next = {
      ...envelope(rest),
      ...("input" in rest && {
        input: rule
          ? pick(
              rest.input,
              [...SAID, ...(rule.input ?? []), ...script],
              rule.inputHosts,
              sources,
            )
          : size(rest.input),
      }),
      ...("output" in rest && {
        output: rule ? pick(rest.output, rule.output ?? []) : size(rest.output),
      }),
    };
  }
  if (typeof part.errorText === "string") {
    next.errorText = capped(
      type === "tool-edit_file"
        ? withoutQuotedFile(part.errorText)
        : part.errorText,
    );
  }
  return next;
}

// ---- notes -----------------------------------------------------------------

/** App notes that carry only the app's own state, kept whole. */
const NOTES_KEPT = new Set([
  "data-actions",
  "data-adminAskOpen",
  "data-adoptedTask",
  "data-appEvent",
  "data-attachedFolderChanges",
  "data-backgroundProcesses",
  "data-chatTopics",
  "data-dateChange",
  "data-environmentChange",
  "data-fromChat",
  "data-intent",
  "data-messageGap",
  "data-movedFrom",
  "data-modelAnswered",
  "data-modelChange",
  "data-outputFormat",
  "data-permissionAnswer",
  "data-printAnswer",
  "data-questionAnswer",
  "data-skillMentions",
  "data-taskEvent",
]);

/** `value` with each of `keys` it has as its length. */
function sizing(value: unknown, keys: readonly string[]): unknown {
  return isObj(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, each]) => [
          key,
          keys.includes(key) ? size(each) : each,
        ]),
      )
    : value;
}

/** Fields of a tab group's layout that hold only the app's own ids and states. */
const LAYOUT_KEPT = new Set(["change", "id", "kind"]);

/**
 * A layout note (`data-groupLayout`, `data-turnEndLayout`,
 * `data-layoutChanges`) with its ids, kinds and changes as written, each
 * tab's address as its host, and every other string as its length.
 */
function layoutOutline(value: unknown, sources: OutlineSources): unknown {
  if (Array.isArray(value)) {
    return value.map((each) => layoutOutline(each, sources));
  }
  if (!isObj(value)) {
    return size(value);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [
      key,
      key === "address"
        ? hostOnly(each, sources)
        : LAYOUT_KEPT.has(key) && typeof each === "string"
          ? each
          : layoutOutline(each, sources),
    ]),
  );
}

function notePart(part: Obj, sources: OutlineSources): Obj {
  const type = String(part.type);
  const data = part.data;
  if (NOTES_KEPT.has(type)) {
    return withPagesAsHosts(part, sources);
  }
  if (!isObj(data)) {
    return { ...part, data: size(data) };
  }
  const list = (key: string): unknown[] => {
    const value: unknown = data[key];
    return Array.isArray(value) ? value.map((each: unknown) => each) : [];
  };
  switch (type) {
    case "data-stepFacts": {
      // The apps a shell call reached, as the call recorded them: any of its
      // calls that answered.
      for (const row of list("apps")) {
        if (
          isObj(row) &&
          typeof row.app === "string" &&
          typeof row.calls === "number" &&
          typeof row.failed === "number" &&
          row.calls > row.failed
        ) {
          sources.apps.add(row.app);
        }
      }
      return { ...part, data: size(data) };
    }
    case "data-memory": {
      return {
        ...part,
        data: {
          forgotten: list("forgotten").length,
          memories: list("memories").length,
        },
      };
    }
    case "data-chatContext": {
      return { ...part, data: { chats: list("chats").length } };
    }
    case "data-viewContext": {
      const page = isObj(data.page) ? data.page : undefined;
      const tabs = list("tabs").map((tab) =>
        isObj(tab) ? hostOnly(tab.url ?? tab.at, sources) : size(tab),
      );
      if (page) {
        hostOnly(page.url, sources);
      }
      return {
        ...part,
        data: {
          screen: data.screen,
          tabs,
          url: hostOf(data.url) ? hostOnly(data.url, sources) : data.url,
          ...(page && {
            page: pick(page, ["tab"], ["url"]),
          }),
        },
      };
    }
    case "data-browserStatus": {
      return {
        ...part,
        data: {
          status: data.status,
          tabs: list("tabs").map((tab) =>
            pick(
              tab,
              ["id", "openedBy", "onScreen", "heldBy"],
              ["url"],
              sources,
            ),
          ),
        },
      };
    }
    case "data-asks": {
      return {
        ...part,
        data: {
          asks: list("asks").map((ask) => pick(ask, ["instruction", "target"])),
        },
      };
    }
    case "data-attachments": {
      return {
        ...part,
        data: {
          files: list("files").map((file) => pick(file, ["mimeType", "size"])),
        },
      };
    }
    // What the person wrote for every chat to follow, and what a project is
    // for, go as their length.
    case "data-project": {
      return {
        ...part,
        data: {
          ...data,
          project: sizing(data.project, ["about", "instructions"]),
        },
      };
    }
    case "data-workspaceInstructions": {
      return { ...part, data: sizing(data, ["instructions"]) };
    }
    case "data-setupChanges": {
      // `told` is keyed by what it names, a memory by its name, so it goes as a count.
      return {
        ...part,
        data: {
          ...data,
          changes: list("changes").map((change) => {
            const kept = sizing(change, ["memory"]);
            return isObj(kept) && Array.isArray(kept.fields)
              ? {
                  ...kept,
                  fields: kept.fields.map((field: unknown) =>
                    isObj(field) && field.field === "about"
                      ? sizing(field, ["after", "before"])
                      : field,
                  ),
                }
              : kept;
          }),
          ...("told" in data && {
            told: isObj(data.told) ? Object.keys(data.told).length : 0,
          }),
        },
      };
    }
    case "data-requestNote": {
      return { ...part, data: pick(data, ["kind", "status"]) };
    }
    case "data-groupLayout":
    case "data-layoutChanges":
    case "data-turnEndLayout": {
      return { ...part, data: layoutOutline(data, sources) };
    }
    case "data-setupNews": {
      // `told` is keyed by what it names (`skill:<name>`), so it goes as a count.
      return {
        ...part,
        data: {
          changes: list("changes").map((change) =>
            pick(change, ["change", "kind"]),
          ),
          told: isObj(data.told) ? Object.keys(data.told).length : 0,
        },
      };
    }
    default: {
      return { ...part, data: size(data) };
    }
  }
}

// ---- records ---------------------------------------------------------------

/**
 * `value` with every tab's `page` in it, at any depth (an ask, its outcome,
 * the note answering it), as its title's length and its address's host,
 * every other web address in a `url` or `web` field as its host, and what an
 * administrator command printed (`run`) as its length, as any command's is.
 */
function withPagesAsHosts(value: Obj, sources: OutlineSources): Obj {
  const inside = (each: unknown): unknown =>
    Array.isArray(each)
      ? each.map(inside)
      : isObj(each)
        ? withPagesAsHosts(each, sources)
        : each;
  return Object.fromEntries(
    Object.entries(value).map(([key, each]) => [
      key,
      key === "page" && isObj(each)
        ? { title: size(each.title), url: hostOnly(each.url, sources) }
        : key === "run" && isObj(each)
          ? sizing(each, ["output"])
          : (key === "url" || key === "web") && hostOf(each)
            ? hostOnly(each, sources)
            : inside(each),
    ]),
  );
}

/**
 * A message record without its usage's `raw`: the provider's own breakdown,
 * which older builds stored at tens of KB a step, enough to crowd
 * every task out of a report's budget.
 */
function withoutRawUsage(record: Obj): Obj {
  const message = record.message;
  if (!isObj(message) || !isObj(message.metadata)) {
    return record;
  }
  const usage = message.metadata.usage;
  if (!isObj(usage) || !("raw" in usage)) {
    return record;
  }
  const { raw: _raw, ...kept } = usage;
  return {
    ...record,
    message: { ...message, metadata: { ...message.metadata, usage: kept } },
  };
}

/** Record kinds that carry only the app's own bookkeeping, kept whole. */
const RECORDS_KEPT = new Set([
  "answer",
  "card",
  "message",
  "session",
  "state",
  "stop",
  "stopped",
  "told",
]);

function outlinePart(part: Obj, sources: OutlineSources): Obj {
  const type = typeof part.type === "string" ? part.type : "";
  const { providerMetadata: _dropped, ...rest } = part;
  if (type === "text" || type === "step-start") {
    return rest;
  }
  if (type === "reasoning") {
    return withoutThinkingPart(part);
  }
  if (type === "source-url") {
    return {
      ...rest,
      title: size(rest.title),
      url: hostOnly(rest.url, sources),
    };
  }
  if (type.startsWith("tool-")) {
    return toolPart(rest, sources);
  }
  if (type.startsWith("data-")) {
    return notePart(rest, sources);
  }
  return {
    ...sizeFields(rest),
    type,
    ...("metadata" in rest && { metadata: rest.metadata }),
  };
}

/** A thinking part with its text as its length and the provider's copy of it gone. */
function withoutThinkingPart(part: Obj): Obj {
  const { providerMetadata: _dropped, ...rest } = part;
  return { ...rest, text: size(rest.text) };
}

/** One record of a session's log as the outline has it. */
export function outlineRecord(
  record: unknown,
  sources: OutlineSources,
): unknown {
  if (!isObj(record)) {
    return size(record);
  }
  const kind = typeof record.t === "string" ? record.t : "";
  if (kind === "part" && isObj(record.part)) {
    return { ...record, part: outlinePart(record.part, sources) };
  }
  if (kind === "sites") {
    for (const host of Array.isArray(record.visited) ? record.visited : []) {
      if (typeof host === "string") {
        sources.hosts.add(host);
      }
    }
    return record;
  }
  if (kind === "message") {
    return withoutRawUsage(record);
  }
  if (RECORDS_KEPT.has(kind)) {
    return record;
  }
  if (kind === "ask") {
    // Where a card stands is the app's bookkeeping, and its target and
    // reason are the ask_permission call's, kept there already.
    return withPagesAsHosts(record, sources);
  }
  return { ...sizeFields(record), t: record.t };
}

function mapLines(content: string, map: (record: unknown) => unknown): string {
  return content
    .split("\n")
    .map((line) => {
      if (line.trim() === "") {
        return line;
      }
      try {
        return JSON.stringify(map(JSON.parse(line)));
      } catch {
        return `<${line.length} chars>`;
      }
    })
    .join("\n");
}

/** A session's log as the outline has it, and where what it left out came from. */
export function outlineSessionLog(
  content: string,
  sources: OutlineSources = emptySources(),
): { content: string; sources: OutlineSources } {
  return {
    content: mapLines(content, (record) => outlineRecord(record, sources)),
    sources,
  };
}
