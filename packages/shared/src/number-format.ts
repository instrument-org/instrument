/**
 * A cell's number as a spreadsheet shows it under its number format code, for
 * text read from a workbook. The common codes come out as Excel prints them:
 * General, fixed decimals with or without thousands, percents, scientific,
 * quoted and escaped text around the number, a section for negatives and for
 * zero, and dates, times and elapsed time. A code this does not read
 * (fractions, a condition, a scaling comma, General with text around it) shows
 * the number as General, which is close and never wrong about the value.
 */

/** Excel's built-in formats, by id, as an en-US Excel shows them. */
const BUILT_IN: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: '"$"#,##0_);("$"#,##0)',
  6: '"$"#,##0_);[Red]("$"#,##0)',
  7: '"$"#,##0.00_);("$"#,##0.00)',
  8: '"$"#,##0.00_);[Red]("$"#,##0.00)',
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss",
  48: "0.0E+0",
  49: "@",
};

/** The code a built-in id stands for; General for one this does not know. */
export function builtInFormat(id: number): string {
  return BUILT_IN[id] ?? "General";
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** `value` shown as `code` shows it; `date1904` for a workbook that counts its dates from 1904. */
export function formatNumber(
  value: number,
  code: string,
  date1904 = false,
): string {
  if (!Number.isFinite(value)) {
    return String(value);
  }
  const sections = splitSections(code);
  let section = sections[0] ?? "General";
  let shown = value;
  if (value < 0 && sections.length > 1) {
    section = sections[1] ?? section;
    shown = -value;
  } else if (value === 0 && sections.length > 2) {
    section = sections[2] ?? section;
  }
  // A condition picks a section by a rule of its own; not read here.
  if (/\[[<>=]/.test(section)) {
    return general(value);
  }
  section = section
    // Colors, and a locale with no currency in it; [h], [m] and [s] are
    // elapsed time.
    .replaceAll(/\[(?!(?:h+|m+|s+)\])(?:[a-z]+\d*|\$-[0-9a-f]+)\]/gi, "")
    // A currency symbol with its locale.
    .replaceAll(/\[\$([^\]-]*)(?:-[0-9a-f]+)?\]/gi, '"$1"');
  if (/^\s*general\s*$/i.test(section) || section.trim() === "") {
    return general(shown);
  }
  // General with text around it, as `General" units"`, is not read here.
  const unquoted = section.replaceAll(/"[^"]*"|\\./g, "");
  if (section.includes("@") || /general/i.test(unquoted)) {
    return general(value);
  }
  const tokens = tokenize(section);
  if (tokens.some((token) => token.kind === "date")) {
    return formatDate(value, tokens, date1904) ?? general(value);
  }
  const number = formatDigits(shown, tokens);
  if (number === undefined) {
    return general(value);
  }
  // One section for every number: a negative carries its sign in front.
  return shown < 0 ? `-${number}` : number;
}

/** A number as General shows it: up to 11 characters, switching to scientific past them. */
export function general(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e11) {
    return String(value);
  }
  const abs = Math.abs(value);
  if (abs !== 0 && (abs >= 1e11 || abs < 1e-9)) {
    const [mantissa = "", exponent = "0"] = value.toExponential(5).split("e");
    const trimmed = mantissa.replace(/\.?0+$/, "");
    const power = Number(exponent);
    return `${trimmed}E${power < 0 ? "-" : "+"}${String(Math.abs(power)).padStart(2, "0")}`;
  }
  const digits = Math.max(1, 10 - Math.floor(Math.log10(abs || 1)));
  return String(Number(value.toFixed(Math.min(digits, 10))));
}

function splitSections(code: string): string[] {
  const sections: string[] = [];
  let current = "";
  let quoted = false;
  for (let at = 0; at < code.length; at++) {
    const char = code[at] ?? "";
    if (char === "\\" && !quoted) {
      current += char + (code[at + 1] ?? "");
      at += 1;
      continue;
    }
    if (char === '"') {
      quoted = !quoted;
    }
    if (char === ";" && !quoted) {
      sections.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  sections.push(current);
  return sections;
}

type Token =
  | { kind: "date"; text: string }
  | { kind: "digits"; text: string }
  | { kind: "literal"; text: string };

const DATE_PARTS =
  /^(?:\[h+\]|\[m+\]|\[s+\]|yyyy|yy|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|am\/pm|a\/p)/i;

function tokenize(section: string): Token[] {
  const tokens: Token[] = [];
  const literal = (text: string) => {
    const last = tokens.at(-1);
    if (last?.kind === "literal") {
      last.text += text;
    } else {
      tokens.push({ kind: "literal", text });
    }
  };
  for (let at = 0; at < section.length;) {
    const rest = section.slice(at);
    const char = rest[0] ?? "";
    if (char === '"') {
      const end = rest.indexOf('"', 1);
      literal(rest.slice(1, end === -1 ? undefined : end));
      at += end === -1 ? rest.length : end + 1;
      continue;
    }
    if (char === "\\") {
      literal(rest[1] ?? "");
      at += 2;
      continue;
    }
    // Padding the width of a character, and a character repeated to fill.
    if (char === "_") {
      literal(" ");
      at += 2;
      continue;
    }
    if (char === "*") {
      at += 2;
      continue;
    }
    const digits = /^(?:[0#?,.]|E[+-]0+)+/i.exec(rest);
    if (digits && /[0#?]/.test(digits[0])) {
      tokens.push({ kind: "digits", text: digits[0] });
      at += digits[0].length;
      continue;
    }
    const date = DATE_PARTS.exec(rest);
    if (date) {
      tokens.push({ kind: "date", text: date[0] });
      at += date[0].length;
      continue;
    }
    literal(char);
    at += 1;
  }
  return tokens;
}

/** The number laid into the code's digit placeholders, with the text around them; undefined where the code is one this does not read. */
function formatDigits(value: number, tokens: Token[]): string | undefined {
  const placeholders = tokens.filter((token) => token.kind === "digits");
  // A section of text alone, as a dash shown for zero.
  if (placeholders.length === 0) {
    return tokens.map((token) => token.text).join("");
  }
  if (placeholders.length !== 1) {
    return undefined;
  }
  const pattern = placeholders[0]?.text ?? "";
  const percent =
    (pattern.match(/%/g)?.length ?? 0) +
    tokens
      .filter((token) => token.kind === "literal")
      .reduce(
        (count, token) => count + (token.text.match(/%/g)?.length ?? 0),
        0,
      );
  const scaled = Math.abs(value) * 100 ** percent;
  const exponent = /E([+-])(0+)/i.exec(pattern);
  const [integerPart = "", fractionPart = ""] = pattern
    .replace(/E[+-]0+/i, "")
    .replaceAll("%", "")
    .split(".");
  // A comma after the last placeholder, before the point or past the decimals,
  // divides by a thousand; not read here.
  if (integerPart.endsWith(",") || fractionPart.includes(",")) {
    return undefined;
  }
  const decimals = (fractionPart.match(/[0#?]/g) ?? []).length;
  const required = (fractionPart.match(/0/g) ?? []).length;
  const minimumInteger = (integerPart.match(/0/g) ?? []).length;
  const grouped = integerPart.includes(",");
  let body: string;
  if (exponent) {
    const [mantissa = "", power = "0"] = scaled
      .toExponential(decimals)
      .split("e");
    const sign = Number(power) < 0 ? "-" : exponent[1] === "+" ? "+" : "";
    body = `${mantissa}E${sign}${String(Math.abs(Number(power))).padStart(exponent[2]?.length ?? 1, "0")}`;
  } else {
    const fixed = scaled.toFixed(decimals);
    let [whole = "", fraction = ""] = fixed.split(".");
    fraction = fraction.replace(new RegExp(`0{0,${decimals - required}}$`), "");
    if (whole === "0" && minimumInteger === 0) {
      whole = "";
    }
    whole = whole.padStart(minimumInteger, "0");
    if (grouped) {
      whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    }
    body = fraction === "" ? whole : `${whole}.${fraction}`;
    if (body === "") {
      body = "0";
    }
  }
  return tokens
    .map((token) => (token.kind === "digits" ? body : token.text))
    .join("");
}

/** Days from the workbook's epoch to a date, as a UTC date. */
function dateOf(serial: number, date1904: boolean): Date | undefined {
  if (serial < 0 || serial > 2_958_465) {
    return undefined;
  }
  const days = Math.floor(serial);
  const ms = Math.round((serial - days) * 86_400_000);
  if (date1904) {
    return new Date(Date.UTC(1904, 0, 1) + days * 86_400_000 + ms);
  }
  // Excel counts 29 February 1900, which never was, as day 60.
  const offset = days >= 60 ? days - 1 : days;
  return new Date(Date.UTC(1899, 11, 31) + offset * 86_400_000 + ms);
}

function formatDate(
  value: number,
  tokens: Token[],
  date1904: boolean,
): string | undefined {
  const date = dateOf(value, date1904);
  if (!date) {
    return undefined;
  }
  const twelveHour = tokens.some(
    (token) => token.kind === "date" && /^a/i.test(token.text),
  );
  const hours = date.getUTCHours();
  // Rounded as the date is, so a sum a hair under the hour counts the hour.
  const elapsed = Math.round(value * 86_400_000);
  const pad = (n: number, width = 2) => String(n).padStart(width, "0");
  return tokens
    .map((token, index) => {
      if (token.kind !== "date") {
        return token.text;
      }
      const part = token.text.toLowerCase();
      if (part.startsWith("[h")) {
        return String(Math.floor(elapsed / 3_600_000));
      }
      if (part.startsWith("[m")) {
        return String(Math.floor(elapsed / 60_000));
      }
      if (part.startsWith("[s")) {
        return String(Math.floor(elapsed / 1000));
      }
      if (part === "am/pm") {
        return hours < 12 ? "AM" : "PM";
      }
      if (part === "a/p") {
        return hours < 12 ? "A" : "P";
      }
      if (part === "yyyy") {
        return String(date.getUTCFullYear());
      }
      if (part === "yy") {
        return pad(date.getUTCFullYear() % 100);
      }
      if (part === "d" || part === "dd") {
        return part === "d"
          ? String(date.getUTCDate())
          : pad(date.getUTCDate());
      }
      if (part === "ddd" || part === "dddd") {
        const day = DAYS[date.getUTCDay()] ?? "";
        return part === "ddd" ? day.slice(0, 3) : day;
      }
      if (part === "h" || part === "hh") {
        const hour = twelveHour ? hours % 12 || 12 : hours;
        return part === "h" ? String(hour) : pad(hour);
      }
      if (part === "s" || part === "ss") {
        const seconds = date.getUTCSeconds();
        return part === "s" ? String(seconds) : pad(seconds);
      }
      // An m or mm next to hours or seconds is minutes.
      if ((part === "m" || part === "mm") && isMinutes(tokens, index)) {
        const minutes = date.getUTCMinutes();
        return part === "m" ? String(minutes) : pad(minutes);
      }
      const month = date.getUTCMonth();
      if (part === "m") {
        return String(month + 1);
      }
      if (part === "mm") {
        return pad(month + 1);
      }
      const name = MONTHS[month] ?? "";
      if (part === "mmm") {
        return name.slice(0, 3);
      }
      return part === "mmmmm" ? name.slice(0, 1) : name;
    })
    .join("");
}

function isMinutes(tokens: Token[], index: number): boolean {
  const near = (step: 1 | -1) => {
    for (let at = index + step; at >= 0 && at < tokens.length; at += step) {
      const token = tokens[at];
      if (token?.kind === "date") {
        return token.text.toLowerCase();
      }
    }
    return "";
  };
  return /^(?:h|\[h)/.test(near(-1)) || /^(?:s|\[s)/.test(near(1));
}
