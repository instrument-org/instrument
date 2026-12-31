import fs from "node:fs/promises";

import { queryChatDatabase } from "../src/lib/chat-database-query";
import { parseScriptArgs, refuseArgs } from "./lib/parse-script-args";

const USAGE =
  "Usage: script:query-chat-db <chat-directory-or.db> (--sql <query> | --file <query.sql> | --schema) [--format json|table]";
const { positionals, values } = parseScriptArgs(USAGE, {
  allowPositionals: true,
  options: {
    file: { type: "string" },
    format: { default: "json", type: "string" },
    schema: { default: false, type: "boolean" },
    sql: { type: "string" },
  },
});

const inputPath = positionals[0];
if (!inputPath) {
  refuseArgs("A chat's folder or database is needed.", USAGE);
}

if (values.format !== "json" && values.format !== "table") {
  refuseArgs("--format must be json or table", USAGE);
}

if (values.schema && (values.file || values.sql)) {
  refuseArgs("--schema cannot be combined with --sql or --file", USAGE);
}

if (values.file && values.sql) {
  refuseArgs("Use either --sql or --file, not both", USAGE);
}

const sql = values.schema
  ? "select type, name, tbl_name, sql from sqlite_master where sql is not null order by type, name"
  : values.file
    ? await fs.readFile(values.file, "utf8")
    : values.sql;

if (!sql) {
  refuseArgs("Provide --sql, --file, or --schema", USAGE);
}

const result = queryChatDatabase({ databasePath: inputPath, sql });
process.stdout.write(
  values.format === "table"
    ? formatTable(result)
    : `${JSON.stringify(result, null, 2)}\n`,
);

function formatTable({
  columns,
  rows,
}: {
  columns: string[];
  rows: Record<string, unknown>[];
}): string {
  const header = columns.join(" | ");
  const separator = columns.map(() => "---").join(" | ");
  const tableRows = rows.map((row) =>
    columns.map((column) => formatValue(row[column])).join(" | "),
  );
  return `${[header, separator, ...tableRows].join("\n")}\n`;
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.replaceAll("|", "\\|").replaceAll("\n", "<br>");
  }
  if (typeof value === "object") {
    return JSON.stringify(value);
  }
  return JSON.stringify(value);
}
