import { execa } from "execa";

import {
  askForPythonBaseRefresh,
  pythonBaseDir,
} from "../../src/lib/python-base";
import { managedPythonInterpreter } from "../../src/lib/run-uv";

/** A PDF's text per page and its form fields' values. */
export type PdfContents = { fields: Record<string, string>; pages: string[] };

/**
 * pypdfium2, the engine the app's viewers use, reads each page's text, and
 * pypdf each field's value; a file neither can open reads as null.
 */
const READ_SCRIPT = `
import json, sys
import pypdf, pypdfium2 as pdfium
for path in sys.argv[1:]:
    try:
        pdf = pdfium.PdfDocument(path)
        pages = [pdf[i].get_textpage().get_text_range() for i in range(len(pdf))]
        fields = {}
        for name, field in (pypdf.PdfReader(path).get_fields() or {}).items():
            value = field.get("/V")
            if value is not None and str(value) not in ("", "/Off"):
                fields[name] = str(value)
        print(json.dumps({"fields": fields, "pages": pages, "path": path}))
    except Exception:
        print(json.dumps({"path": path}))
`;

/**
 * Each file's contents, read by the managed Python with the base packages
 * every chat has. A problem when they are not installed yet, which scores
 * nothing rather than failing the run.
 */
export async function readPdfs(
  files: string[],
): Promise<Map<string, null | PdfContents> | { problem: string }> {
  const python = await managedPythonInterpreter();
  const base = pythonBaseDir();
  if (!("path" in python) || base === undefined) {
    askForPythonBaseRefresh();
    return { problem: "the base Python packages are not installed" };
  }
  if (files.length === 0) {
    return new Map();
  }
  const result = await execa(
    python.path,
    [
      "-I",
      "-c",
      `import sys; sys.path.append(${JSON.stringify(base)})\n${READ_SCRIPT}`,
      ...files,
    ],
    { reject: false, stdin: "ignore" },
  );
  if (result.exitCode !== 0) {
    return { problem: result.stderr.trim().split("\n").at(-1) ?? "" };
  }
  const read = new Map<string, null | PdfContents>();
  for (const line of result.stdout.split("\n").filter(Boolean)) {
    // Parsed from the script above, which prints exactly these keys.
    const entry = JSON.parse(line) as Partial<PdfContents> & { path: string };
    read.set(
      entry.path,
      entry.pages ? { fields: entry.fields ?? {}, pages: entry.pages } : null,
    );
  }
  return read;
}
