// Random sequences of tab commands, played through the menus of a running
// app, checked against what the window shows after each step. The model test
// (tab-sequences.test.ts) finds mistakes in how tabs move in thousands of
// sequences a second; this finds the ones it cannot see, in the code between
// that model and the screen, at about a step a second.
//
//   pnpm --filter @instrument-org/studio tabs:drive [--seconds 120] [--seed 1]
//   pnpm --filter @instrument-org/studio tabs:drive --replay split,next,closeReopen
//   pnpm --filter @instrument-org/studio tabs:drive --slow 10 [--seed 1]
//
// `--slow <rate>` runs the window's renderer that many times slower for the
// run (studio-drive's `run --slow`), as a busy computer's would be, so an order
// between the window, main and the pages that holds on an idle machine is
// tried the other way round.
//
// Between the menu commands the person presses in a page, in the address field
// and on a button, and an agent presses in pages the person is not in, by the
// way its own commands take (`debug.drive.pressAsAgent`). After each step the
// keyboard has to be where the person put it, or where the command takes it,
// both as the window has it and by where a key typed arrives.
//
// Boots its own instance on the `documents` fixture (studio-drive), serves the
// pages it opens from 127.0.0.1, and stops the instance when it ends.

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";

const STUDIO = path.resolve(import.meta.dirname, "..");
const DRIVE = path.resolve(
  STUDIO,
  "../../.agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs",
);
const WORKSPACE = ["--workspace", "documents"];

/** Rules a running window can break that the model has no picture of. */
export const APP_RULES = {
  closeSplitKeepsOther:
    "Close Split closes the side with the keyboard and leaves the other as it was",
  focusSide:
    "Focus Left Side and Focus Right Side move the keyboard and nothing else",
  groupAndBack:
    "Next Tab Group then Previous Tab Group leaves the group as it was",
  keyboardFollowsPress:
    "A press of the person's in a page or the address field puts the keyboard there, and what they type goes in",
  keyboardInPageUp:
    "A person typing in a page who brings up another tab or side has the keyboard in the page up there",
  keyboardKept:
    "An agent's press in another page, and the person's press on a button, leave the keyboard and what was typed where they were",
  keyboardOnShow:
    "The keyboard is in something on show, off the side without it, and a key typed arrives there",
  noErrors: "The page throws nothing",
  nothingUnderPage:
    "Every open menu, list and dialog stands over the window's pages, none of which paints over it",
  pagesPlaced:
    "The window's page stands only in the side with the keyboard, and each side with a page up shows a page there in place",
  panesShowUp: "Each side's pane shows the tab that is up there",
  reloadKeeps:
    "Reloading the window brings back its groups, sides and keyboard as they were",
  splitOpens: "New Tab in Split opens a second side with the new tab up",
  stripShowsTabs:
    "Each strip shows its side's tabs in order, the one up selected",
} as const;

/** The model's rules by name, read from tab-sequences.ts, which this script cannot import. */
export function modelRules(): Record<string, string> {
  const source = fs.readFileSync(
    path.join(STUDIO, "src/client/components/window/tab-sequences.ts"),
    "utf8",
  );
  const block =
    /export const RULES = \{([\s\S]*?)\n\} as const/.exec(source)?.[1] ?? "";
  const rules: Record<string, string> = {};
  for (const [, key, text] of block.matchAll(/^\s+(\w+): "([^"]*)",$/gm)) {
    if (key !== undefined && text !== undefined) {
      rules[key] = text;
    }
  }
  return rules;
}

const FindingSchema = z.object({
  bad: z.array(z.object({ detail: z.string(), rule: z.string() })),
  names: z.array(z.string()),
  repeats: z.boolean().optional(),
  seed: z.number().optional(),
  story: z.array(z.string()),
});
const RunSchema = z.object({
  error: z.string().optional(),
  value: z
    .object({
      found: z.record(z.string(), FindingSchema),
      /** How often each step was played, which leaves out one that never applied. */
      played: z.record(z.string(), z.number()),
      seconds: z.number(),
      sequences: z.number(),
      steps: z.number(),
    })
    .optional(),
});

/**
 * One studio-drive command. Its output goes through files and it is done when
 * it exits: `boot` leaves the app it started holding whatever pipes it had,
 * so waiting for those to close would wait for the app.
 */
function drive(args: string[], timeoutMs = 300_000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tab-drive-"));
  const out = path.join(dir, "out");
  const err = path.join(dir, "err");
  const child = spawn(process.execPath, [DRIVE, ...args], {
    cwd: STUDIO,
    stdio: ["ignore", fs.openSync(out, "w"), fs.openSync(err, "w")],
  });
  return new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(
        new Error(
          `studio-drive ${args[0] ?? ""} took over ${String(timeoutMs / 1000)}s`,
        ),
      );
    }, timeoutMs);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      const stdout = fs.readFileSync(out, "utf8");
      const stderr = fs.readFileSync(err, "utf8");
      fs.rmSync(dir, { force: true, recursive: true });
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(
          new Error(
            `studio-drive ${args[0] ?? ""} failed: ${stderr || stdout}`,
          ),
        );
      }
    });
  });
}

/**
 * A page that is one text box, at a new address for each `?x=`. It logs each
 * key it hears, which the run listens for in main: where a key arrives is
 * where the browser process has the keyboard, whatever the window says.
 */
const PAGE = `<!doctype html><title>Page</title>
<textarea style="position:fixed;inset:40px 0 0 0;border:0;resize:none"></textarea>
<script>
  addEventListener("keydown", (e) => {
    console.log("tab-drive heard " + e.key + " in " + document.activeElement.tagName);
  }, true);
</script>`;

function servePages() {
  const server = http.createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(PAGE);
  });
  return new Promise<{ close: () => void; url: string }>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        close: () => server.close(),
        url: `http://127.0.0.1:${String(port)}/page.html`,
      });
    });
  });
}

async function main() {
  const { values } = parseArgs({
    options: {
      inspect: { default: "9338", type: "string" },
      replay: { type: "string" },
      seconds: { default: "120", type: "string" },
      seed: { default: "1", type: "string" },
      slow: { type: "string" },
    },
  });
  const rules: Record<string, string> = { ...modelRules(), ...APP_RULES };
  const pages = await servePages();
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tab-drive-"));
  const argsFile = path.join(scratch, "args.json");
  const progress = path.join(scratch, "progress.log");
  fs.writeFileSync(
    argsFile,
    JSON.stringify({
      inspect: values.inspect,
      progress,
      replay: values.replay?.split(","),
      seconds: Number(values.seconds),
      seed: Number(values.seed),
      site: pages.url,
      slow: values.slow === undefined ? undefined : Number(values.slow),
    }),
  );
  try {
    console.error("Booting an instance on the documents fixture…");
    await drive([
      "boot",
      "--purpose",
      "tab driver",
      ...WORKSPACE,
      "--inspect",
      values.inspect,
    ]);
    console.error(
      values.replay
        ? `Replaying ${values.replay}…`
        : `Playing sequences for ${values.seconds}s from seed ${values.seed}${values.slow ? `, the window ${values.slow}x slower` : ""}…`,
    );
    const run = RunSchema.parse(
      JSON.parse(
        await drive(
          [
            "run",
            path.join(STUDIO, "scripts/tab-drive-run.ts"),
            ...WORKSPACE,
            "--args",
            `@${argsFile}`,
            // A step reloads the window, as a launch brings it back.
            "--allow-reload",
            ...(values.slow ? ["--slow", values.slow] : []),
          ],
          (Number(values.seconds) + 240) * 1000,
        ).catch((error: unknown) => {
          const steps = fs.existsSync(progress)
            ? fs.readFileSync(progress, "utf8").trim().split("\n").slice(-5)
            : [];
          throw new Error(
            `${error instanceof Error ? error.message : String(error)}\nlast steps:\n${steps.join("\n")}`,
          );
        }),
      ),
    );
    if (!run.value) {
      throw new Error(`the run stopped: ${run.error ?? "no result"}`);
    }
    const { found, played, seconds, sequences, steps } = run.value;
    console.log(
      `${String(sequences)} sequences, ${String(steps)} steps, ${String(seconds)}s`,
    );
    console.log(
      Object.entries(played)
        .map(([name, times]) => `${name} ${String(times)}`)
        .join(", "),
    );
    for (const [rule, finding] of Object.entries(found)) {
      console.log(
        `\nBROKE "${rules[rule] ?? rule}"${finding.repeats === false ? " (did not repeat)" : ""}`,
      );
      for (const line of finding.story) {
        console.log(`  ${line}`);
      }
      for (const { detail } of finding.bad) {
        console.log(`  ${detail}`);
      }
      console.log(
        `  replay: pnpm --filter @instrument-org/studio tabs:drive --replay ${finding.names.join(",")}${values.slow ? ` --slow ${values.slow}` : ""}${finding.seed === undefined ? "" : `  (seed ${String(finding.seed)})`}`,
      );
    }
    process.exitCode = Object.keys(found).length > 0 ? 1 : 0;
  } finally {
    pages.close();
    await drive(["stop", ...WORKSPACE]).catch((error: unknown) => {
      console.error(error);
    });
  }
}

if (import.meta.main) {
  await main();
}
