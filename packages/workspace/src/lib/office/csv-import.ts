const SEPARATORS = [",", ";", "\t", "|"];

/** How much of a file its separator is worked out from. */
const SAMPLE_LENGTH = 64_000;

/**
 * Digits that are a code rather than an amount, which reading as a number
 * changes: one that starts with a zero, a phone number, a part number such
 * as `12E4`, and one with more digits than a workbook's numbers have.
 */
const CODE = /^(?:0\d+|\+\d{7,}|\d+e\d+|-?\d{16,})$/i;

const DECIMAL_COMMA = /^[+-]?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/;
const DECIMAL_POINT = /^[+-]?\d*\.\d+$/;
const THOUSANDS_POINTS = /^[+-]?[1-9]\d{0,2}(?:\.\d{3})+$/;

/** LibreOffice's numbers for the locales a file's amounts are read in. */
const ENGLISH = 1033;
const GERMAN = 1031;

/**
 * How LibreOffice is to read a CSV so that a workbook made from it has the
 * file's own values, as its `--infilter`, and the columns it reads as text.
 * Left to itself it takes a comma for the separator and every run of digits
 * for a number.
 * https://help.libreoffice.org/latest/en-US/text/shared/guide/csv_params.html
 */
export function csvImport(bytes: Uint8Array): {
  filter: string;
  textColumns: string[];
} {
  const { charset, text } = decode(bytes);
  const separator = separatorOf(text);
  const names: string[] = [];
  const codes = new Set<number>();
  let hasDecimalComma = false;
  let hasDecimalPoint = false;
  let isHeader = true;
  for (const row of rowsOf(text, separator)) {
    for (const [column, field] of row.entries()) {
      const value = field.trim();
      if (isHeader) {
        names[column] = value;
      }
      if (CODE.test(value)) {
        codes.add(column);
      }
      hasDecimalComma ||= DECIMAL_COMMA.test(value);
      hasDecimalPoint ||=
        DECIMAL_POINT.test(value) && !THOUSANDS_POINTS.test(value);
    }
    isHeader = false;
  }
  const columns = [...codes].sort((a, b) => a - b);
  const language =
    separator === ";" && hasDecimalComma && !hasDecimalPoint ? GERMAN : ENGLISH;
  return {
    filter: `CSV:${[
      separator.codePointAt(0),
      '"'.codePointAt(0),
      charset,
      1,
      columns.map((column) => `${column + 1}/2`).join("/"),
      language,
      false,
      false,
    ].join(",")}`,
    textColumns: columns.map(
      (column) => names[column] || `column ${column + 1}`,
    ),
  };
}

/** The file's text, and LibreOffice's number for the encoding it is in. */
function decode(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { charset: 65_535, text: new TextDecoder("utf-16le").decode(bytes) };
  }
  try {
    return {
      charset: 76,
      text: new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    };
  } catch {
    return { charset: 1, text: new TextDecoder("windows-1252").decode(bytes) };
  }
}

/** The separator that splits the most rows of the file's start into the same number of fields, the one with more fields where two do. */
function separatorOf(text: string) {
  let best = { fields: 1, rows: 0, separator: "," };
  for (const separator of SEPARATORS) {
    const widths = [...rowsOf(text.slice(0, SAMPLE_LENGTH), separator)].map(
      (row) => row.length,
    );
    // The last row may be cut short.
    if (text.length > SAMPLE_LENGTH && widths.length > 1) {
      widths.pop();
    }
    const [fields = 1] = widths;
    const rows = widths.filter((width) => width === fields).length;
    if (
      fields > 1 &&
      (rows > best.rows || (rows === best.rows && fields > best.fields))
    ) {
      best = { fields, rows, separator };
    }
  }
  return best.separator;
}

/** A CSV's rows, without its blank lines. */
function* rowsOf(text: string, separator: string) {
  const field = new RegExp(
    String.raw`(?:"([^"]*(?:""[^"]*)*)"|)([^\r\n\u{${(separator.codePointAt(0) ?? 0).toString(16)}}]*)(\r\n?|\n|\u{${(separator.codePointAt(0) ?? 0).toString(16)}}|$)`,
    "uy",
  );
  let row: string[] = [];
  while (field.lastIndex < text.length) {
    const [, quoted, plain = "", end] = field.exec(text) ?? [];
    row.push(
      quoted === undefined ? plain : quoted.replaceAll('""', '"') + plain,
    );
    if (end !== separator) {
      if (row.length > 1 || row[0] !== "") {
        yield row;
      }
      row = [];
    }
  }
  if (row.length > 0) {
    yield row;
  }
}
