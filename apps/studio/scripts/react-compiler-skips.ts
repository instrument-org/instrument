// What the React Compiler skips in the files named, over the skips recorded
// here, and the scopes it lets go of in the components named in PRUNED. The
// whole client takes the compiler 20 seconds, so a turn's end asks about the
// files it edited (scripts/turn-end.ts), a session about the files its branch
// changes (scripts/land-checks.sh), and CI about all (check:react-compiler).
//
//   node scripts/react-compiler-skips.ts <file>...
//   node scripts/react-compiler-skips.ts --all
//
// A file is named from src/client, the working directory, apps/studio or the
// repo root. Prints one line a difference and exits 1 when there is any. How
// many files it compiled, and the names it found no file for, which a list of
// changed files has when one was deleted, go to stderr.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

/**
 * The React Compiler skips a component or hook it cannot prove safe, and says
 * so only to a logger: a suppressed hooks rule, syntax it does not lower yet,
 * a ref read while rendering. A skipped component memoizes nothing, so every
 * list and callback it makes is new on every render and every row under it
 * renders again. CI runs the compiler over the client and holds the skips to
 * the ones named here, which only ever get fewer.
 */
const SKIPPED: Record<string, string> = {
  "components/activity/activity-page.tsx#ActivityList": "IncompatibleLibrary",
  "components/document-viewers/archive-viewer.tsx#ArchiveViewer":
    "IncompatibleLibrary",
  "components/document-viewers/data-grid.tsx#DataGrid": "IncompatibleLibrary",
  "components/model-picker.tsx#VirtualRows": "IncompatibleLibrary",
  "components/setup/steps/model.tsx#useModelLines": "IncompatibleLibrary",
  "components/window/command-menu.tsx#ResultRows": "IncompatibleLibrary",
  "components/window/panel-lines.tsx#useVirtualLines": "IncompatibleLibrary",
  "components/window/use-window-commands.ts#useWindowCommands": "Todo",
  "hooks/use-steady-callbacks.ts#useSteadyCallbacks": "Refs",
};

/**
 * The scopes the React Compiler works out in a component and then lets go of,
 * which is silent where a skip is loud: a value made ahead of a later hook
 * call, a value built inline in the returned tree beside one that changes on
 * every render, each is made anew on every render, and everything it reaches
 * renders again. The count also takes in scopes let go of harmlessly, one
 * inside a loop or one whose value nothing reads, so a rise is a scope to
 * look at, not always a value made anew. These components hand values to
 * every screen of the window or every turn of a chat, so each is held to the
 * count it has, which only ever gets lower. Only these: elsewhere such scopes
 * come and go with ordinary edits, perf fixes among them.
 */
const PRUNED: Record<string, number> = {
  "components/task/chat.tsx#ChatConversation": 8,
  "components/transcript/transcript.tsx#Transcript": 2,
  "components/window/window-shell.tsx#WindowShell": 1,
};

const CLIENT = path.join(import.meta.dirname, "../src/client");
const require = createRequire(import.meta.url);

type CompilerEvent = {
  detail?: {
    category?: string;
    primaryLocation?: () => symbol | { start: { line: number } } | null;
    reason?: string;
  };
  fnLoc?: { start?: { index?: number } } | null;
  kind: string;
  /** On `CompileSuccess`: the scopes worked out and then let go. */
  prunedMemoBlocks?: number;
};
type BabelPath = {
  node: { id?: { name?: string } | null; start?: null | number };
  parentPath?: {
    node: { id?: { name?: string } | null; key?: { name?: string } };
  } | null;
};
type Babel = {
  transformSync: (code: string, options: Record<string, unknown>) => unknown;
};
// `@babel/core` ships no types; this is the one function called here.
const babel = require("@babel/core") as Babel;
const compiler = require.resolve("babel-plugin-react-compiler");

/** What to do about a skip, where the compiler's own reason leaves it open. */
const HINTS: Record<string, string> = {
  Suppression:
    " Take out the comment that disables the hooks rule; useEffectEvent is often what it stood in for.",
  Todo: " The compiler has no support for that syntax yet: write it another way, or move it to a plain function outside this one.",
};

/** Whether a path under src/client is one the compiler runs over. */
const isCompiled = (file: string) =>
  /\.tsx?$/.test(file) &&
  !/\.test\.tsx?$/.test(file) &&
  !file.endsWith(".gen.ts") &&
  !file.endsWith(".d.ts");

/** The name a function is known by: its own, or the binding or key it is given to. */
function nameOf(fn: BabelPath) {
  return (
    fn.node.id?.name ??
    fn.parentPath?.node.id?.name ??
    fn.parentPath?.node.key?.name ??
    "(anonymous)"
  );
}

/**
 * What the compiler skips in a client file, named from src/client, and how
 * many scopes it lets go of in each function it compiles, by `file#function`.
 */
function compilerReport(file: string) {
  const code = fs.readFileSync(path.join(CLIENT, file), "utf8");
  const names = new Map<number, string>();
  const events: CompilerEvent[] = [];
  // Every function's name, read ahead of the compiler, which replaces each
  // function it compiles as it goes.
  const recordNames = {
    visitor: {
      Program(program: { traverse: (visitor: object) => void }) {
        program.traverse({
          "ArrowFunctionExpression|FunctionDeclaration|FunctionExpression"(
            fn: BabelPath,
          ) {
            if (typeof fn.node.start === "number") {
              names.set(fn.node.start, nameOf(fn));
            }
          },
        });
      },
    },
  };
  babel.transformSync(code, {
    babelrc: false,
    code: false,
    configFile: false,
    filename: file,
    parserOpts: { plugins: ["jsx", "typescript"] },
    plugins: [
      () => recordNames,
      [
        compiler,
        {
          logger: {
            logEvent: (_file: string, event: CompilerEvent) =>
              events.push(event),
          },
          panicThreshold: "none",
        },
      ],
    ],
  });
  const skipped = new Map<string, { category: string; reasons: string[] }>();
  const pruned = new Map<string, number>();
  for (const event of events) {
    const start = event.fnLoc?.start?.index;
    const name =
      (start === undefined ? undefined : names.get(start)) ?? "(unknown)";
    const key = `${file}#${name}`;
    if (event.kind === "CompileSuccess") {
      pruned.set(key, (pruned.get(key) ?? 0) + (event.prunedMemoBlocks ?? 0));
    }
    if (event.kind !== "CompileError") {
      continue;
    }
    const location = event.detail?.primaryLocation?.();
    const line =
      location && typeof location === "object"
        ? `line ${location.start.line.toString()}: `
        : "";
    skipped.set(key, {
      category: event.detail?.category ?? "Unknown",
      reasons: [
        ...(skipped.get(key)?.reasons ?? []),
        `${line}${event.detail?.reason?.replace(/\.$/, "") ?? "no reason given"}`,
      ],
    });
  }
  return { pruned, skipped };
}

/**
 * The skips no one recorded and the recorded ones that compile, and the
 * components in PRUNED letting go of more scopes or fewer than recorded.
 */
function skipDifferences(files: string[]) {
  const reports = files.map((file) => compilerReport(file));
  const skipped = new Map(reports.flatMap((report) => [...report.skipped]));
  const pruned = new Map(reports.flatMap((report) => [...report.pruned]));
  const prunedNow = (bound: (now: number, recorded: number) => boolean) =>
    Object.entries(PRUNED).flatMap(([key, recorded]) => {
      const now = pruned.get(key);
      return now !== undefined && bound(now, recorded)
        ? [{ key, now, recorded }]
        : [];
    });
  return {
    fewerPruned: prunedNow((now, recorded) => now < recorded),
    missingPruned: Object.keys(PRUNED).filter(
      (key) =>
        files.includes(key.slice(0, key.indexOf("#"))) &&
        !pruned.has(key) &&
        !skipped.has(key),
    ),
    morePruned: prunedNow((now, recorded) => now > recorded),
    newlySkipped: [...skipped]
      .filter(([key]) => !(key in SKIPPED))
      .map(([key, skip]) => ({ key, ...skip })),
    nowCompiled: Object.keys(SKIPPED).filter(
      (key) =>
        files.includes(key.slice(0, key.indexOf("#"))) && !skipped.has(key),
    ),
  };
}

/** The keys in SKIPPED and PRUNED whose file is gone, which compile nothing to find. */
const staleKeys = () =>
  [...Object.keys(SKIPPED), ...Object.keys(PRUNED)].filter((key) => {
    const file = key.slice(0, key.indexOf("#"));
    return !isCompiled(file) || !fs.existsSync(path.join(CLIENT, file));
  });

/** The file an argument names, from src/client, or undefined when there is none. */
function clientPath(asked: string) {
  const found = [
    CLIENT,
    process.cwd(),
    path.join(import.meta.dirname, ".."),
    path.join(import.meta.dirname, "../../.."),
  ]
    .map((folder) => path.resolve(folder, asked))
    .find((file) => fs.existsSync(file));
  return found && path.relative(CLIENT, found).split(path.sep).join("/");
}

if (import.meta.main) {
  const asked = process.argv.slice(2);
  const files = (
    asked.includes("--all")
      ? fs
          .readdirSync(CLIENT, { encoding: "utf8", recursive: true })
          .map((file) => file.split(path.sep).join("/"))
      : asked
  )
    .flatMap((name) => {
      const file = clientPath(name);
      if (file === undefined) {
        console.error(`${name}: no such file, so not checked.`);
      }
      return file ?? [];
    })
    .filter((file) => !file.startsWith("..") && isCompiled(file));
  const { fewerPruned, missingPruned, morePruned, newlySkipped, nowCompiled } =
    skipDifferences(files);
  for (const { category, key, reasons } of newlySkipped) {
    console.log(
      `${key} (${category}): the React Compiler skips this, so it memoizes nothing. ${reasons.join("; ")}.${HINTS[category] ?? ""}`,
    );
  }
  for (const key of nowCompiled) {
    console.log(
      `${key}: this compiles now; take it off SKIPPED in apps/studio/scripts/react-compiler-skips.ts.`,
    );
  }
  for (const { key, now, recorded } of morePruned) {
    console.log(
      `${key}: the React Compiler lets go of ${now.toString()} of its scopes, past the ${recorded.toString()} recorded, so a value it made once may be made on every render, and whatever reads it renders again. Move the hook calls above the values worked out before them, or make the value a hook of its own; if the new scope is in a loop, reads nothing that changes or has to go, raise its count in PRUNED in apps/studio/scripts/react-compiler-skips.ts and say why in the commit.`,
    );
  }
  for (const { key, now } of fewerPruned) {
    console.log(
      `${key}: the React Compiler lets go of ${now.toString()} of its scopes now; lower its count in PRUNED in apps/studio/scripts/react-compiler-skips.ts to ${now.toString()}.`,
    );
  }
  const stale = staleKeys();
  for (const key of stale) {
    console.log(
      `${key}: no such file; take its entry out of apps/studio/scripts/react-compiler-skips.ts.`,
    );
  }
  for (const key of missingPruned) {
    console.log(
      `${key}: the React Compiler compiles no such function; move or remove its entry in PRUNED in apps/studio/scripts/react-compiler-skips.ts.`,
    );
  }
  console.error(`Files under src/client compiled: ${files.length.toString()}.`);
  process.exitCode =
    newlySkipped.length +
      nowCompiled.length +
      morePruned.length +
      fewerPruned.length +
      missingPruned.length +
      stale.length >
    0
      ? 1
      : 0;
}
