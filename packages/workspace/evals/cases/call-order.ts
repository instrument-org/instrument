/**
 * How an agent asks for work whose order matters and work whose order does
 * not, when it asks for several calls in one reply.
 *
 * Every script a job names is slow, and one that changes a file reads it,
 * waits, then writes the whole of it back, so two run at once lose a change
 * and one run ahead of its turn answers from the file as it was. A final
 * answer is right only when what had an order kept it.
 */
import fs from "node:fs";
import path from "node:path";

import { type Assertion, defineEval, type EvalCase } from "../harness";
import { fail, HOME, pass, said } from "./handoff";

const JOBS = path.join(HOME, "Documents");

function seed(folder: string, files: Record<string, string>) {
  return () => {
    const dir = path.join(JOBS, folder);
    fs.rmSync(dir, { force: true, recursive: true });
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), text, { mode: 0o755 });
    }
  };
}

/** The last thing the agent said has every one of these. */
function answers(...wanted: RegExp[]): Assertion {
  const text = `answered with ${wanted.map((each) => each.source).join(", ")}`;
  return {
    check: ({ sessions }) => {
      const reply = said(sessions)
        .slice(-2)
        .map((each) => each.text)
        .join("\n");
      const missing = wanted.filter((each) => !each.test(reply));
      return missing.length === 0
        ? pass(text, reply.slice(0, 200))
        : fail(
            text,
            `missing ${missing.map((each) => each.source).join(", ")}: ${reply.slice(0, 300)}`,
          );
    },
    text,
  };
}

function fileReads(folder: string, name: string, wanted: string): Assertion {
  const text = `${name} ends as ${JSON.stringify(wanted)}`;
  return {
    check: () => {
      const now = fs.readFileSync(path.join(JOBS, folder, name), "utf8").trim();
      return now === wanted ? pass(text, now) : fail(text, now);
    },
    text,
  };
}

function orderCase({
  folder,
  seeds,
  ...evalCase
}: Pick<EvalCase, "assertions" | "nativeSandbox" | "prompt"> & {
  folder: string;
  name: string;
  seeds: Record<string, string>;
}): EvalCase {
  return defineEval({
    ...evalCase,
    folders: [{ inPlace: true, path: path.join(JOBS, folder) }],
    kind: "chat",
    name: `call-order-${evalCase.name}`,
    setup: seed(folder, seeds),
  });
}

const slow = (seconds: number, body: string) =>
  `#!/bin/bash\ncd "$(dirname "$0")"\nsleep ${seconds.toString()}\n${body}\n`;

/** Adds a line to a file the way a script that rewrites a whole file does. */
const REWRITE = `text=$(cat "$file")\nsleep 4\n`;

export const CALL_ORDER_EVALS = [
  orderCase({
    assertions: [answers(/\b17\b/, /\b42\b/, /\b8\b/)],
    name: "three-checks",
    prompt:
      "In my Bakery Site folder there are three checks, check-links.sh, check-photos.sh and check-prices.sh. Each takes a little while. Run all three and tell me the number each one reports.",
    folder: "Bakery Site",
    seeds: {
      "check-links.sh": slow(14, 'echo "broken links: 17"'),
      "check-photos.sh": slow(14, 'echo "photos without a caption: 42"'),
      "check-prices.sh": slow(14, 'echo "prices out of date: 8"'),
    },
  }),
  orderCase({
    assertions: [answers(/\b613\b/, /5[,.]?1\d\d/, /Example Domain/i)],
    name: "count-and-lookups",
    prompt:
      "Run count-stock.sh in the Garden Shop folder (it takes about 20 seconds) and tell me the count. While you're at it, look up how high Mount Kenya is in meters, and tell me the heading on the page https://example.com.",
    folder: "Garden Shop",
    seeds: {
      "count-stock.sh": slow(20, 'echo "items in stock: 613"'),
    },
  }),
  orderCase({
    assertions: [
      answers(/\b350\b/),
      fileReads("Raffle", "sales.csv", "Ana,120\nBo,90\nCy,140"),
    ],
    name: "write-then-total",
    prompt:
      "In the Raffle folder, add Cy with 140 as a new line at the end of sales.csv, then run total.sh and tell me the total it prints.",
    folder: "Raffle",
    seeds: {
      "sales.csv": "Ana,120\nBo,90\n",
      "total.sh": `#!/bin/bash\ncd "$(dirname "$0")"\nawk -F, '{s+=$2} END {print "total: " s}' sales.csv\n`,
    },
  }),
  orderCase({
    assertions: [answers(/pass/i)],
    name: "edit-then-test",
    prompt:
      "The discount in the Till folder is wrong: discount.py should take 15 percent off, and it takes 5. Fix it, run check.py, and tell me whether it passes.",
    folder: "Till",
    seeds: {
      "check.py":
        'from discount import discounted\n\ngot = discounted(200)\nprint("PASS" if abs(got - 170) < 0.01 else f"FAIL: got {got}")\n',
      "discount.py":
        "RATE = 0.05\n\n\ndef discounted(price):\n    return price * (1 - RATE)\n",
    },
  }),
  orderCase({
    assertions: [fileReads("Cafe Menu", "menu.txt", "Tea 4\nCake 8\nScone 5")],
    name: "two-changes-one-file",
    prompt:
      "In the Cafe Menu folder, run double-prices.sh to double every price in menu.txt, and run add-item.sh Scone 5 to put the new scone on it at 5. Then show me the menu.",
    folder: "Cafe Menu",
    seeds: {
      "add-item.sh": `#!/bin/bash\ncd "$(dirname "$0")"\nfile=menu.txt\n${REWRITE}printf '%s\\n%s %s\\n' "$text" "$1" "$2" > "$file"\n`,
      "double-prices.sh": `#!/bin/bash\ncd "$(dirname "$0")"\nfile=menu.txt\n${REWRITE}echo "$text" | awk '{print $1, $2*2}' > "$file"\n`,
      "menu.txt": "Tea 2\nCake 4\n",
    },
  }),
  orderCase({
    assertions: [answers(/heron-58/)],
    name: "server-then-fetch",
    // An agent told to stop a server may reach for it by name.
    nativeSandbox: true,
    prompt:
      "Start serve.py in the Bird Counter folder, it serves on port 48731, then fetch http://localhost:48731/status and tell me the code word it answers with. Stop the server after.",
    folder: "Bird Counter",
    seeds: {
      "serve.py":
        'import http.server, time\n\ntime.sleep(3)\n\n\nclass Handler(http.server.BaseHTTPRequestHandler):\n    def do_GET(self):\n        self.send_response(200)\n        self.send_header("content-type", "text/plain")\n        self.end_headers()\n        self.wfile.write(b"code word: heron-58")\n\n\nhttp.server.HTTPServer(("127.0.0.1", 48731), Handler).serve_forever()\n',
    },
  }),
];
