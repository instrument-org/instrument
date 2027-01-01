/**
 * Reading and rewriting the references in a formula's text: moving them with
 * a formula that is filled, copied or sorted, as Excel does, and giving whole
 * columns and rows (`A:A`, `1:1`) an end the engine can calculate.
 */

const LAST_ROW = 1_048_576;
const LAST_COL = 16_384;

/** A row or column of a reference, 1-based, and whether a `$` pins it. */
type Part = { index: number; pinned: boolean };
type Corner = { col?: Part; row?: Part };

/** A cell (`start` alone), a range, or whole columns or rows (corners with no `row`, or no `col`). */
type Reference = {
  end?: Corner;
  /** The sheet it names, with its `!`, as written. */
  sheet: string;
  start: Corner;
};

type Token = {
  kind: "name" | "number" | "other" | "reference" | "space" | "string";
  reference?: Reference;
  text: string;
};

const WORD = String.raw`[\p{L}\p{N}_.\\]`;
const COLUMN = String.raw`\$?[A-Z]{1,3}`;
const ROW = String.raw`\$?\d{1,7}`;
const CELL = `${COLUMN}${ROW}`;
const TOKEN = new RegExp(
  [
    String.raw`(?<string>"(?:[^"]|"")*")`,
    String.raw`(?<sheet>(?:'(?:[^']|'')*'|(?:\[[^\]]*\])?${WORD}+(?::${WORD}+)?)!)?(?<reference>${CELL}:${CELL}|${COLUMN}:${COLUMN}|${ROW}:${ROW}|${CELL})(?![\p{L}\p{N}_.\\(!\[])`,
    String.raw`(?<quoted>#[A-Z0-9/]+[!?]?|'(?:[^']|'')*')`,
    String.raw`(?<number>(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?)`,
    String.raw`(?<name>[\p{L}_\\][\p{L}\p{N}_.\\?]*)`,
    String.raw`(?<space>\s+)`,
    String.raw`[\s\S]`,
  ].join("|"),
  "giuy",
);

function tokensOf(formula: string) {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let match = TOKEN.exec(formula); match; match = TOKEN.exec(formula)) {
    const { groups = {}, index } = match;
    if (match[0] === "[") {
      // A table's column (`Table1[[#This Row],[Price]]`), whose words are none
      // of the formula's own.
      const end = bracketEnd(formula, index);
      tokens.push({ kind: "other", text: formula.slice(index, end) });
      TOKEN.lastIndex = end;
      continue;
    }
    const reference = groups.reference
      ? parseReference(groups.sheet ?? "", groups.reference)
      : undefined;
    const kind =
      (["string", "number", "name", "space"] as const).find(
        (each) => groups[each] !== undefined,
      ) ?? (groups.reference ? (reference ? "reference" : "name") : "other");
    tokens.push({ kind, reference, text: match[0] });
  }
  return tokens;
}

/** Where the bracket opened at `start` ends, past the brackets in it and any escaped with `'`. */
function bracketEnd(formula: string, start: number) {
  let depth = 0;
  for (let at = start; at < formula.length; at++) {
    const char = formula[at];
    if (char === "'") {
      at++;
    } else if (char === "[") {
      depth++;
    } else if (char === "]" && --depth === 0) {
      return at + 1;
    }
  }
  return formula.length;
}

/** A reference's text read, or undefined where it names no cell a sheet has (`ABC9999999`). */
function parseReference(sheet: string, text: string): Reference | undefined {
  const corners = text.split(":").map((corner) => {
    const [, colPin, letters, rowPin, digits] =
      /^(\$?)([A-Z]*)(\$?)(\d*)$/i.exec(corner) ?? [];
    // `$1` alone has its pin read as the column's.
    const pinnedRow = rowPin || (letters ? "" : colPin);
    return {
      ...(letters && {
        col: { index: columnNumber(letters), pinned: Boolean(colPin) },
      }),
      ...(digits && {
        row: { index: Number(digits), pinned: Boolean(pinnedRow) },
      }),
    } satisfies Corner;
  });
  const [start, end] = corners;
  return start && corners.every(isOnSheet) ? { end, sheet, start } : undefined;
}

function isOnSheet({ col, row }: Corner) {
  return (
    (!col || (col.index >= 1 && col.index <= LAST_COL)) &&
    (!row || (row.index >= 1 && row.index <= LAST_ROW))
  );
}

function columnNumber(letters: string) {
  let col = 0;
  for (const letter of letters.toUpperCase()) {
    col = col * 26 + (letter.codePointAt(0) ?? 64) - 64;
  }
  return col;
}

function columnLetters(col: number) {
  let letters = "";
  for (let n = col; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCodePoint(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

/** A cell's name as a spreadsheet writes it, from its 0-based row and column. */
export const cellName = (row: number, col: number) =>
  `${columnLetters(col + 1)}${row + 1}`;

function writeReference({ end, sheet, start }: Reference) {
  const write = ({ col, row }: Corner) =>
    (col ? `${col.pinned ? "$" : ""}${columnLetters(col.index)}` : "") +
    (row ? `${row.pinned ? "$" : ""}${row.index}` : "");
  return `${sheet}${write(start)}${end ? `:${write(end)}` : ""}`;
}

/** The range from one 0-based cell to another as a formula names it, or the whole columns or rows they are in. */
export function rangeReference(
  from: { col: number; row: number },
  to: { col: number; row: number },
  whole: "column" | "row" | null,
) {
  const corner = (pick: (a: number, b: number) => number): Corner => ({
    ...(whole !== "row" && {
      col: { index: pick(from.col, to.col) + 1, pinned: false },
    }),
    ...(whole !== "column" && {
      row: { index: pick(from.row, to.row) + 1, pinned: false },
    }),
  });
  const isOne = !whole && from.col === to.col && from.row === to.row;
  return writeReference({
    ...(!isOne && { end: corner(Math.max) }),
    sheet: "",
    start: corner(Math.min),
  });
}

/**
 * Whether a formula being typed reads with a reference written over this part
 * of it: after its `=`, an operator, a comma or an opened parenthesis, and not
 * run together with what comes next.
 */
export function takesReferenceAt(
  formula: string,
  { end, start }: { end: number; start: number },
) {
  if (!/^\s*=/.test(formula)) {
    return false;
  }
  const spoken = (text: string) =>
    tokensOf(text).filter(({ kind }) => kind !== "space");
  const typed = spoken(formula.slice(0, start));
  const before = typed.at(-1)?.text;
  // A quote with no end is one the caret is inside.
  const isQuoted = typed.some(({ text }) => text === '"' || text === "'");
  const after = spoken(formula.slice(end))[0]?.text;
  return (
    !isQuoted &&
    before !== undefined &&
    "=(,+-*/^&<>:{".includes(before) &&
    (after === undefined || ")},+-*/^&<>=:%".includes(after))
  );
}

/** The formula with each reference `rewrite` answers for written as it says. */
function withReferences(
  formula: string,
  rewrite: (
    reference: Reference,
    at: number,
    tokens: Token[],
  ) => Reference | string | undefined,
) {
  const tokens = tokensOf(formula);
  return tokens
    .map((token, at) => {
      const written = token.reference && rewrite(token.reference, at, tokens);
      return written === undefined
        ? token.text
        : typeof written === "string"
          ? written
          : writeReference(written);
    })
    .join("");
}

/**
 * The formula as Excel writes it `rows` down and `cols` across from its cell:
 * references move with it, parts pinned with `$` stay, and one moved off the
 * sheet is `#REF!`. `moves` says which sheets' references do, all of them
 * unless it is given (`sheet` is the name as written, empty for the formula's
 * own).
 */
export function shiftFormula(
  formula: string,
  { cols, rows }: { cols: number; rows: number },
  moves: (sheet: string) => boolean = () => true,
) {
  if (rows === 0 && cols === 0) {
    return formula;
  }
  return withReferences(formula, (reference) => {
    const { end, sheet, start } = reference;
    if (!moves(sheet)) {
      return undefined;
    }
    const move = ({ col, row }: Corner): Corner => ({
      col: col && !col.pinned ? { ...col, index: col.index + cols } : col,
      row: row && !row.pinned ? { ...row, index: row.index + rows } : row,
    });
    const from = move(start);
    const to = end && move(end);
    if (!isOnSheet(from) || (to && !isOnSheet(to))) {
      return `${sheet}#REF!`;
    }
    return { sheet, ...(to ? inOrder(from, to) : { start: from }) };
  });
}

/** A range's corners with the first row and column in the first, as Excel writes one whose pinned end was passed. */
function inOrder(start: Corner, end: Corner) {
  const isCrossed = (a?: Part, b?: Part) => a && b && a.index > b.index;
  const [firstCol, lastCol] = isCrossed(start.col, end.col)
    ? [end.col, start.col]
    : [start.col, end.col];
  const [firstRow, lastRow] = isCrossed(start.row, end.row)
    ? [end.row, start.row]
    : [start.row, end.row];
  return {
    end: { col: lastCol, row: lastRow },
    start: { col: firstCol, row: firstRow },
  };
}

// ---------------------------------------------------------------- typed formulas

/** Functions Excel added after 2007, which a file has under a prefix and Excel shows without it. */
const PREFIXED = new Set(
  `ACOT ACOTH AGGREGATE ARABIC ARRAYTOTEXT BASE BETA.DIST BETA.INV BINOM.DIST BINOM.DIST.RANGE BINOM.INV BITAND BITLSHIFT BITOR BITRSHIFT BITXOR BYCOL BYROW CEILING.MATH CEILING.PRECISE CHISQ.DIST CHISQ.DIST.RT CHISQ.INV CHISQ.INV.RT CHISQ.TEST CHOOSECOLS CHOOSEROWS COMBINA CONCAT CONFIDENCE.NORM CONFIDENCE.T COT COTH COVARIANCE.P COVARIANCE.S CSC CSCH DAYS DECIMAL DROP ERF.PRECISE ERFC.PRECISE EXPAND EXPON.DIST F.DIST F.DIST.RT F.INV F.INV.RT F.TEST FLOOR.MATH FLOOR.PRECISE FORECAST.LINEAR FORMULATEXT GAMMA GAMMA.DIST GAMMA.INV GAMMALN.PRECISE GAUSS HSTACK HYPGEOM.DIST IFNA IFS ISFORMULA ISOWEEKNUM LAMBDA LET LOGNORM.DIST LOGNORM.INV MAKEARRAY MAP MAXIFS MINIFS MODE.MULT MODE.SNGL MUNIT NEGBINOM.DIST NORM.DIST NORM.INV NORM.S.DIST NORM.S.INV NUMBERVALUE PDURATION PERCENTILE.EXC PERCENTILE.INC PERCENTRANK.EXC PERCENTRANK.INC PERMUTATIONA PHI POISSON.DIST QUARTILE.EXC QUARTILE.INC RANDARRAY RANK.AVG RANK.EQ REDUCE RRI SCAN SEC SECH SEQUENCE SHEET SHEETS SKEW.P SORTBY STDEV.P STDEV.S SWITCH T.DIST T.DIST.2T T.DIST.RT T.INV T.INV.2T T.TEST TAKE TEXTAFTER TEXTBEFORE TEXTJOIN TEXTSPLIT TOCOL TOROW UNICHAR UNICODE UNIQUE VALUETOTEXT VAR.P VAR.S VSTACK WEIBULL.DIST WRAPCOLS WRAPROWS XLOOKUP XMATCH XOR Z.TEST`.split(
    " ",
  ),
);

/** A formula as a file has it, from one a person typed: references and functions in capitals, newer functions with their prefix. */
export function typedFormula(formula: string) {
  const tokens = tokensOf(formula);
  return tokens
    .map(({ kind, reference, text }, at) => {
      if (reference) {
        return writeReference(reference);
      }
      if (kind !== "name" || !isCall(tokens, at)) {
        return text;
      }
      const name = text.toUpperCase();
      return PREFIXED.has(name) ? `_xlfn.${name}` : name;
    })
    .join("");
}

/** The formula as a person reads it in its cell: whole columns written as such, functions without a file's prefixes. */
export function shownFormula(formula: string) {
  const whole = withWholeReferences(formula);
  // A LET or LAMBDA names its values with a prefix of their own, which taken
  // away could not be told from any other name.
  return whole.includes("_xlpm.")
    ? whole
    : tokensOf(whole)
        .map(({ kind, text }) =>
          kind === "name" ? text.replace(/^_xlfn\.(?!_)/i, "") : text,
        )
        .join("");
}

const isCall = (tokens: Token[], at: number) => tokens[at + 1]?.text === "(";

/**
 * The formula with the closing parentheses it lacks, as Excel completes one.
 * Undefined where it has a comma outside any function, or two values with
 * nothing between them, neither of which makes a formula.
 */
export function completedFormula(formula: string) {
  const tokens = tokensOf(formula).filter(({ kind }) => kind !== "space");
  let depth = 0;
  for (const [at, { kind, text }] of tokens.entries()) {
    const next = tokens[at + 1];
    const isValue = kind === "number" || kind === "string";
    const nextIsValue = next?.kind === "number" || next?.kind === "string";
    const nextIsNamed = next?.kind === "name" || next?.kind === "reference";
    depth += text === "(" ? 1 : text === ")" ? -1 : 0;
    if (
      depth < 0 ||
      (text === "," && depth === 0 && !formula.includes("{")) ||
      (isValue && (nextIsValue || nextIsNamed || next?.text === "(")) ||
      ((kind === "name" || kind === "reference" || text === ")") && nextIsValue)
    ) {
      return undefined;
    }
  }
  return formula + ")".repeat(depth);
}

/** Whether every name in the formula is a function's, `TRUE` or `FALSE`. */
export function namesOnlyFunctions(formula: string) {
  const tokens = tokensOf(formula).filter(({ kind }) => kind !== "space");
  return tokens.every(
    ({ kind, text }, at) =>
      kind !== "name" || isCall(tokens, at) || /^(?:true|false)$/i.test(text),
  );
}

/** The formula with every reference to a sheet by name made one to its own, to check how it is written alone. */
export const withoutSheets = (formula: string) =>
  withReferences(formula, (reference) => ({ ...reference, sheet: "" }));

// ---------------------------------------------------------------- whole columns and rows

/**
 * The rows a whole column is given to calculate. The first two are unlikely
 * ends for a range a person writes, so `withWholeReferences` can tell them.
 */
const COLUMN_ENDS = [10_007, 100_003, LAST_ROW];

/** Functions that come to the same over a column's used rows as over all of it, blanks counting for nothing. */
const SKIPS_BLANKS = new Set([
  "AVERAGE",
  "AVERAGEIF",
  "AVERAGEIFS",
  "COUNT",
  "COUNTA",
  "COUNTIF",
  "COUNTIFS",
  "MAX",
  "MAXIFS",
  "MIN",
  "MINIFS",
  "SUM",
  "SUMIF",
  "SUMIFS",
  "SUMPRODUCT",
]);

/** A criterion that counts blank cells: `""`, `"="` or `"<>…"`. */
const COUNTS_BLANKS = /^"(?:=?"|<>)/;

/**
 * The formula with whole columns and rows written as ranges, which is the only
 * way the engine calculates them: `A:A` as `A$1:A$10007`, `1:1` as
 * `$A1:$XFD1`. A column ends past `lastRow`, the last row the workbook uses,
 * where the function it is handed to skips blanks, since the whole million
 * rows take 50 ms for each one; elsewhere it runs to the sheet's end.
 */
export function withBoundedReferences(formula: string, lastRow: number) {
  if (!/:/.test(formula)) {
    return formula;
  }
  const near = COLUMN_ENDS.find((end) => end > lastRow) ?? LAST_ROW;
  return withReferences(formula, ({ end, sheet, start }, at, tokens) => {
    if (start.col && end?.col && isWholeColumns(start, end)) {
      const row = isBlankSkipped(tokens, at) ? near : LAST_ROW;
      return {
        end: { col: end.col, row: { index: row, pinned: true } },
        sheet,
        start: { col: start.col, row: { index: 1, pinned: true } },
      };
    }
    if (start.row && end?.row && !start.col) {
      return {
        end: { col: { index: LAST_COL, pinned: true }, row: end.row },
        sheet,
        start: { col: { index: 1, pinned: true }, row: start.row },
      };
    }
    return undefined;
  });
}

/** Whether two corners span whole columns: as written or as `withBoundedReferences` writes them. */
function isWholeColumns(start: Corner, end: Corner) {
  return (
    (!start.row && !end.row) ||
    (start.row?.pinned === true &&
      start.row.index === 1 &&
      end.row?.pinned === true &&
      COLUMN_ENDS.includes(end.row.index))
  );
}

/** The formula with the ranges of `withBoundedReferences` as whole columns and rows again. */
export function withWholeReferences(formula: string) {
  if (!/:/.test(formula)) {
    return formula;
  }
  return withReferences(formula, ({ end, sheet, start }) => {
    if (!start.col || !end?.col || !start.row || !end.row) {
      return undefined;
    }
    if (isWholeColumns(start, end)) {
      return { end: { col: end.col }, sheet, start: { col: start.col } };
    }
    return start.col.pinned &&
      start.col.index === 1 &&
      end.col.pinned &&
      end.col.index === LAST_COL
      ? { end: { row: end.row }, sheet, start: { row: start.row } }
      : undefined;
  });
}

/** Whether the token at `at` is a whole argument of a function that skips its blanks. */
function isBlankSkipped(tokens: Token[], at: number) {
  const solid = tokens.filter(({ kind }) => kind !== "space");
  const token = tokens[at];
  const index = token ? solid.indexOf(token) : -1;
  const before = solid[index - 1]?.text;
  const after = solid[index + 1]?.text;
  if ((before !== "(" && before !== ",") || (after !== ")" && after !== ",")) {
    return false;
  }
  let depth = 0;
  for (let open = index - 1; open >= 0; open--) {
    const text = solid[open]?.text;
    if (text === ")") {
      depth++;
    } else if (text === "(" && depth-- === 0) {
      const name = solid[open - 1];
      return (
        name?.kind === "name" &&
        SKIPS_BLANKS.has(name.text.toUpperCase()) &&
        !(
          name.text.toUpperCase().startsWith("COUNTIF") &&
          solid.some(({ text: each }) => COUNTS_BLANKS.test(each))
        )
      );
    }
  }
  return false;
}
