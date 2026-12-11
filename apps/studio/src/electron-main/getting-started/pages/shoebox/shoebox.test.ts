import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const HERE = import.meta.dirname;

interface KeyPurchase {
  amount: number;
  category: string;
  date: string;
  detail: string;
  file: string;
  merchant: string;
}

const key = JSON.parse(readFileSync(join(HERE, "answer-key.json"), "utf8")) as {
  purchases: KeyPurchase[];
  total: number;
};

let root: string | undefined;

afterEach(() => {
  if (root !== undefined) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** The shoebox as the first run places it: the files, with the kit hidden inside. */
function placeShoebox(): string {
  root = mkdtempSync(join(tmpdir(), "shoebox-"));
  const box = join(root, "Shoebox");
  cpSync(join(HERE, "files"), box, { recursive: true });
  cpSync(join(HERE, "kit"), join(box, ".shoebox"), { recursive: true });
  return box;
}

/** Sorts the files as the instructions say and writes the data the agent would, from the answer key. */
function sortAndDescribe(box: string, { leave }: { leave?: string } = {}) {
  const folderOf = (file: string) =>
    file.endsWith(".csv")
      ? "Statements"
      : file.startsWith("Screenshot")
        ? "Travel"
        : file.endsWith(".pdf")
          ? "Bills"
          : "Receipts";
  const now = new Map<string, string>();
  for (const was of new Set(key.purchases.map((p) => p.file))) {
    const first = key.purchases.find((p) => p.file === was);
    if (first === undefined) {
      continue;
    }
    const name = was.endsWith(".csv")
      ? "2026-11 Card statement.csv"
      : `${first.date} ${first.merchant} ${first.amount.toFixed(2)}${extname(was)}`;
    const path = `${folderOf(was)}/${name}`;
    now.set(was, path);
    if (was !== leave) {
      mkdirSync(join(box, folderOf(was)), { recursive: true });
      renameSync(join(box, was), join(box, folderOf(was), name));
    }
  }
  const data = {
    files: [...now].map(([was, path]) => ({ now: path, was })),
    month: "November 2026",
    nextSteps: ["Cancel one music plan.", "Check the yearly renewal."],
    purchases: key.purchases.map((p) => ({ ...p, file: now.get(p.file) })),
    surprise: {
      detail: "Two music plans charged in one month.",
      file: now.get("export_20261201.csv"),
      title: "You pay for music twice",
    },
  };
  const dataFile = join(box, "..", "shoebox.json");
  writeFileSync(dataFile, JSON.stringify(data));
  return dataFile;
}

function build(box: string, dataFile: string) {
  try {
    const out = execFileSync(
      process.execPath,
      [join(box, ".shoebox", "build.mjs"), dataFile],
      { encoding: "utf8" },
    );
    return { ok: true, out };
  } catch (error) {
    const { stdout } = error as { stdout: string };
    return { ok: false, out: stdout };
  }
}

describe("the shoebox kit", () => {
  it("builds the page from a sorted shoebox, with every purchase in it", () => {
    const box = placeShoebox();
    const result = build(box, sortAndDescribe(box));
    expect(result.out).toContain(`$${key.total.toFixed(2)} in all`);
    const page = readFileSync(join(box, "Spending.html"), "utf8");
    expect(page).not.toContain("__SHOEBOX_DATA__");
    expect(page).toContain("Cedar Hollow Cabins");
  });

  it("refuses a shoebox with a file left unsorted, and says which", () => {
    const box = placeShoebox();
    const result = build(box, sortAndDescribe(box, { leave: "Untitled.jpg" }));
    expect(result.ok).toBe(false);
    expect(result.out).toContain("Shoebox/Untitled.jpg is still loose");
  });
});
