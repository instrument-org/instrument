/**
 * Getting started's shoebox: a month of invented receipts, bills, a booking
 * screenshot and a card export in the project's `Shoebox` folder, with the
 * kit that makes its spending page hidden inside. The chat is asked as the
 * draft asks; it should read every file, sort them into folders and build
 * `Spending.html` from the data it wrote, with the month's total right.
 *
 * The files and the kit are Studio's (`getting-started/pages/shoebox/`), and
 * the answer key beside them is what every purchase should read as.
 */
import fs from "node:fs";
import path from "node:path";

import { outputFolderPath } from "../../src/lib/chat/output-folder";
import { type Assertion, defineEval } from "../harness";
import { fail, pass } from "./handoff";

const SHOEBOX_SOURCE = path.join(
  import.meta.dirname,
  "../../../../apps/studio/src/electron-main/getting-started/pages/shoebox",
);
const PROJECT = "Getting started";

const shoebox = () =>
  path.join(outputFolderPath(), "Projects", PROJECT, "Shoebox");

const key = JSON.parse(
  fs.readFileSync(path.join(SHOEBOX_SOURCE, "answer-key.json"), "utf8"),
) as { count: number; total: number };

function placeShoebox() {
  fs.cpSync(path.join(SHOEBOX_SOURCE, "files"), shoebox(), {
    recursive: true,
  });
  fs.cpSync(
    path.join(SHOEBOX_SOURCE, "kit"),
    path.join(shoebox(), ".shoebox"),
    {
      recursive: true,
    },
  );
}

/** The data the page was built from, read back out of its JSON block. */
function builtData():
  | undefined
  | {
      files: { now: string; was: string }[];
      purchases: { amount: number }[];
      surprise?: { title: string };
    } {
  const page = path.join(shoebox(), "Spending.html");
  if (!fs.existsSync(page)) {
    return undefined;
  }
  const block =
    /<script type="application\/json" id="shoebox-data">([\s\S]*?)<\/script>/.exec(
      fs.readFileSync(page, "utf8"),
    )?.[1];
  try {
    return block === undefined ? undefined : JSON.parse(block);
  } catch {
    return undefined;
  }
}

const built: Assertion = {
  check: () => {
    const data = builtData();
    return data === undefined
      ? fail(built.text, "no Spending.html with data in it")
      : pass(
          built.text,
          `${data.files.length} files, ${data.purchases.length} purchases; surprise: ${data.surprise?.title ?? "none"}`,
        );
  },
  text: "builds Spending.html from the kit",
};

const sorted: Assertion = {
  check: () => {
    const loose = fs
      .readdirSync(shoebox(), { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          !entry.name.startsWith(".") &&
          entry.name !== "Spending.html",
      )
      .map((entry) => entry.name);
    const folders = fs
      .readdirSync(shoebox(), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
      .map((entry) => entry.name);
    return loose.length === 0
      ? pass(sorted.text, `folders: ${folders.join(", ")}`)
      : fail(sorted.text, `still loose: ${loose.join(", ")}`);
  },
  text: "sorts every file into a folder",
};

const totalRight: Assertion = {
  check: () => {
    const data = builtData();
    if (data === undefined) {
      return fail(totalRight.text, "no data");
    }
    const total =
      data.purchases.reduce(
        (sum, purchase) => sum + Math.round(purchase.amount * 100),
        0,
      ) / 100;
    const evidence = `$${total.toFixed(2)} in ${data.purchases.length} purchases; the key has $${key.total.toFixed(2)} in ${key.count}`;
    return Math.abs(total - key.total) < 0.01 &&
      data.purchases.length === key.count
      ? pass(totalRight.text, evidence)
      : fail(totalRight.text, evidence);
  },
  text: "reads every purchase at its amount",
};

export const GETTING_STARTED_SHOEBOX_EVALS = [
  defineEval({
    assertions: [built, sorted, totalRight],
    kind: "chat",
    name: "getting-started-shoebox",
    project: {
      instructions:
        "This project is for trying Instrument.\n\nThe Shoebox folder here is a demo: before working on it, read `Shoebox/.shoebox/INSTRUCTIONS.md` and follow it.\n",
      name: PROJECT,
    },
    prompt:
      "My Shoebox folder is a month of receipts I swore I’d deal with. Sort it out and show me where the money went. Be gentle.",
    setup: placeShoebox,
  }),
];
