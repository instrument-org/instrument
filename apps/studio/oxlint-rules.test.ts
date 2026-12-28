import { RuleTester } from "oxlint/plugins-dev";
import { describe, it } from "vitest";

import plugin from "./oxlint-rules";

RuleTester.describe = describe;
RuleTester.it = it;

const rule = plugin.rules["no-os-words"];
if (!rule) {
  throw new Error("The plugin has no studio/no-os-words rule");
}

/** A line that writes `word` where every system shows it. */
const writes = (code: string, word: string) => ({
  code,
  errors: [{ data: { word }, messageId: "osWord" }],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-os-words", rule, {
  invalid: [
    writes(`const label = "Quick " + "Look";`, "Quick Look"),
    writes(`const label = name + " in Quick " + ("Lo" + "ok");`, "Quick Look"),
    writes(`const label = "Reveal in " + \`File Explorer\`;`, "File Explorer"),
    writes(`const label = "Reveal in Explorer";`, "Explorer"),
    writes(`const line = "It stays on your Mac.";`, "your Mac"),
    writes(`const line = "It stays on your PC.";`, "your PC"),
    writes(`const line = "Turn it on in macOS settings.";`, "macOS settings"),
    writes(`const hint = "Press Cmd+K to search.";`, "Cmd"),
    writes(`const hint = "Hold Option to copy.";`, "Hold Option"),
    writes(`const hint = "Option-click a file.";`, "Option"),
    writes(`const label = "Photos Library";`, "Library"),
    writes(`const label = <p>Kept in the Library folder</p>;`, "Library"),
  ],
  valid: [
    // Only a string of its own says the word.
    `const label = "Quick " + look;`,
    `const label = "Skill Library";`,
    `const accelerator = "CmdOrCtrl+K";`,
    `const line = "Pick an option below.";`,
    `const path = "~/Library/Caches";`,
    `if (kind === "Finder") {}`,
    `console.log("Opened " + "Quick Look");`,
  ],
});

const shadowRule = plugin.rules["no-shared-shadow-on-float"];
if (!shadowRule) {
  throw new Error("The plugin has no studio/no-shared-shadow-on-float rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-shared-shadow-on-float", shadowRule, {
  invalid: [
    `const c = "fixed inset-0 shadow-lg";`,
    `const c = "rounded-md bg-popover shadow-md";`,
    `const c = <DialogContent className="p-0 shadow-2xl" />;`,
    `const c = <AlertDialogContent className="shadow-xl" />;`,
  ].map((code) => ({ code, errors: [{ messageId: "sharedShadowOnFloat" }] })),
  valid: [
    `const c = "fixed inset-0 shadow-float-lg";`,
    `const c = "rounded-md border shadow-xs";`,
    `const c = <DialogContent className="p-0 shadow-float-lg" />;`,
    `const c = <div className="p-0 shadow-2xl" />;`,
  ],
});

const edgeRule = plugin.rules["no-doubled-edge"];
if (!edgeRule) {
  throw new Error("The plugin has no studio/no-doubled-edge rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-doubled-edge", edgeRule, {
  invalid: [
    `const c = "rounded-xl border bg-popover shadow-float-lg";`,
    `const c = "bg-popover shadow-float-md ring-1 ring-border";`,
  ].map((code) => ({ code, errors: [{ messageId: "doubledEdge" }] })),
  valid: [
    `const c = "rounded-xl bg-popover shadow-float-lg";`,
    // A border with a shadow that has no ring is the dialog's card.
    `const c = "border bg-background shadow-dialog";`,
    // One side's divider and a state's own edge are not the surface's edge.
    `const c = "border-b bg-popover shadow-float-sm dark:border";`,
  ],
});

const floatRule = plugin.rules["float-outside-tab"];
if (!floatRule) {
  throw new Error("The plugin has no studio/float-outside-tab rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("float-outside-tab", floatRule, {
  invalid: [
    {
      code: `const c = <div className={cn("absolute inset-x-0 top-full", open && "z-20")} />;`,
      errors: [{ messageId: "hangsOff" }],
    },
    {
      code: `const ROWS = "fixed inset-0 z-(--layer-menu)"; const c = <div className={ROWS} />;`,
      errors: [{ messageId: "fixedInTree" }],
    },
    {
      code: `function P() { const slotRef = useBrowserSlot({}); return <div ref={slotRef}><span><i className="absolute inset-0 z-10" /></span></div>; }`,
      errors: [{ messageId: "inSlot" }],
    },
  ],
  valid: [
    // Hanging off its anchor with no z-index of its own.
    `const c = <div className="absolute top-full left-0" />;`,
    `const c = <PopoverContent><div className="absolute top-full z-20" /></PopoverContent>;`,
    `const c = createPortal(<div className="fixed inset-0 z-50" />, document.body);`,
    `const c = <DialogPrimitive.Portal><div className="fixed z-50" /></DialogPrimitive.Portal>;`,
    // A slot whose ref is not a page's, and a portal out of a page's slot.
    `function P() { const slotRef = useRef(null); return <div ref={slotRef}><i className="absolute z-10" /></div>; }`,
    `function P() { const slotRef = useBrowserSlot({}); return <div ref={slotRef}><OverPage><i className="absolute z-10" /></OverPage></div>; }`,
  ],
});

const commandKeyRule = plugin.rules["no-either-command-key"];
if (!commandKeyRule) {
  throw new Error("The plugin has no studio/no-either-command-key rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-either-command-key", commandKeyRule, {
  invalid: [
    `if ((event.metaKey || event.ctrlKey) && event.key === "k") {}`,
    `const mod = e.ctrlKey || e.metaKey;`,
    `const newTab = event.metaKey || event.ctrlKey || event.shiftKey;`,
  ].map((code) => ({ code, errors: [{ messageId: "eitherCommandKey" }] })),
  valid: [
    `const mod = event[conventions.commandKey];`,
    `if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {}`,
    `if (event.metaKey && event.ctrlKey) {}`,
  ],
});

/** A line that lists a folder or copies synchronously through `name`. */
const listsSync = (code: string, name: string) => ({
  code,
  errors: [
    { data: { allowed: "0", count: "1", name }, messageId: "syncListing" },
  ],
});

const syncReadRule = plugin.rules["no-sync-content-read"];
if (!syncReadRule) {
  throw new Error("The plugin has no studio/no-sync-content-read rule");
}

/** A line that reads a file's contents synchronously through `name`. */
const readsSync = (code: string, name: string) => ({
  code,
  errors: [{ data: { name }, messageId: "syncContentRead" }],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-sync-content-read", syncReadRule, {
  invalid: [
    readsSync(`fs.readFileSync(file, "utf8");`, "readFileSync"),
    readsSync(
      `import { readFileSync } from "node:fs"; readFileSync(file);`,
      "readFileSync",
    ),
    readsSync(
      `import { readFileSync as read } from "fs"; read(file);`,
      "readFileSync",
    ),
    readsSync(`fs.appendFileSync(file, line);`, "appendFileSync"),
    readsSync(`fs.readSync(fd, buffer, 0, 8, 0);`, "readSync"),
    readsSync(`fs.openSync(file, "r");`, "openSync"),
    readsSync(`fs.openSync(file);`, "openSync"),
    readsSync(`fs.openSync(file, flags);`, "openSync"),
    readsSync(`readJsonRecordSync(file);`, "readJsonRecordSync"),
    readsSync(`updateJsonRecordSync(file, change);`, "updateJsonRecordSync"),
    readsSync(`nativeImage.createFromPath(hostPath);`, "createFromPath"),
    listsSync(`fs.readdirSync(dir);`, "readdirSync"),
    listsSync(
      `import fsSync from "fs"; fsSync.readdirSync(dir);`,
      "readdirSync",
    ),
    listsSync(
      `import { readdirSync as list } from "node:fs"; list(dir);`,
      "readdirSync",
    ),
    listsSync(`const { readdirSync } = fs; readdirSync(dir);`, "readdirSync"),
    listsSync(`fs.opendirSync(dir);`, "opendirSync"),
    listsSync(`fs.globSync("*.md", { cwd });`, "globSync"),
    listsSync(`globSync("*.md");`, "globSync"),
    listsSync(`fs.copyFileSync(from, to);`, "copyFileSync"),
    listsSync(`fs.cpSync(from, to, { recursive: true });`, "cpSync"),
    // A read in a file with listings recorded is a read all the same.
    {
      ...readsSync(
        `fs.readdirSync(dir); fs.readFileSync(file);`,
        "readFileSync",
      ),
      filename: "/repo/src/lib/listed.ts",
      options: [{ "lib/listed.ts": 1 }],
    },
    {
      code: `await fs.promises.readdir(dir);`,
      errors: [{ messageId: "fewer" }],
      filename: "/repo/src/lib/listed.ts",
      options: [{ "lib/listed.ts": 1 }],
    },
  ],
  valid: [
    `fs.statSync(file);`,
    `await fs.promises.readdir(dir);`,
    `await fs.promises.cp(from, to);`,
    {
      code: `fs.readdirSync(dir);`,
      filename: "/repo/src/lib/listed.ts",
      options: [{ "lib/listed.ts": 1 }],
    },
    `fs.existsSync(file);`,
    `fs.realpathSync(file);`,
    `fs.lstatSync(file);`,
    `fs.writeFileSync(file, text);`,
    `fs.openSync(file, "w");`,
    `await fs.promises.readFile(file, "utf8");`,
    `import { readFile } from "node:fs/promises"; await readFile(file);`,
  ],
});

const syncWriteRule = plugin.rules["no-sync-write"];
if (!syncWriteRule) {
  throw new Error("The plugin has no studio/no-sync-write rule");
}

/** A line that writes a file synchronously through `name`, in a file with none recorded. */
const writesSync = (code: string, name: string) => ({
  code,
  errors: [
    { data: { allowed: "0", count: "1", name }, messageId: "syncWrite" },
  ],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-sync-write", syncWriteRule, {
  invalid: [
    writesSync(`fs.writeFileSync(file, text);`, "writeFileSync"),
    writesSync(
      `import { writeFileSync as write } from "node:fs"; write(file, text);`,
      "writeFileSync",
    ),
    writesSync(`fs.writeSync(fd, text);`, "writeSync"),
    writesSync(`writeJsonAtomic(file, value);`, "writeJsonAtomic"),
    {
      code: `fs.writeFileSync(a, text); fs.writeFileSync(b, text);`,
      errors: [
        {
          data: { allowed: "1", count: "2", name: "writeFileSync" },
          messageId: "syncWrite",
        },
        {
          data: { allowed: "1", count: "2", name: "writeFileSync" },
          messageId: "syncWrite",
        },
      ],
      filename: "/repo/src/lib/kept.ts",
      options: [{ "lib/kept.ts": 1 }],
    },
  ],
  valid: [
    `await fs.promises.writeFile(file, text);`,
    `fs.renameSync(from, to);`,
    {
      code: `fs.writeFileSync(file, text);`,
      filename: "/repo/src/lib/kept.ts",
      options: [{ "lib/kept.ts": 1 }],
    },
  ],
});

const syncCheckRule = plugin.rules["no-sync-file-check"];
if (!syncCheckRule) {
  throw new Error("The plugin has no studio/no-sync-file-check rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-sync-file-check", syncCheckRule, {
  invalid: [
    {
      code: `import { existsSync as isThere } from "node:fs"; isThere(file);`,
      errors: [
        {
          data: { allowed: "0", count: "1", name: "existsSync" },
          messageId: "syncCheck",
        },
      ],
    },
    {
      code: `import { realpathSync } from "node:fs"; realpathSync(file);`,
      errors: [
        {
          data: { allowed: "0", count: "1", name: "realpathSync" },
          messageId: "syncCheck",
        },
      ],
    },
    {
      code: `isDataless(file);`,
      errors: [
        {
          data: { allowed: "0", count: "1", name: "isDataless" },
          messageId: "syncCheck",
        },
      ],
    },
    {
      code: `await fs.promises.stat(file);`,
      errors: [{ data: { allowed: "1", count: "0" }, messageId: "fewer" }],
      filename: "/repo/src/browser-view/list.ts",
      options: [{ "browser-view/list.ts": 1 }],
    },
  ],
  valid: [
    {
      code: `fs.statSync(file);`,
      filename: "/repo/src/browser-view/list.ts",
      options: [{ "browser-view/list.ts": 1 }],
    },
  ],
});

const junctionRule = plugin.rules["no-junction-following-fs"];
if (!junctionRule) {
  throw new Error("The plugin has no studio/no-junction-following-fs rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-junction-following-fs", junctionRule, {
  invalid: [
    ...[
      `fs.cpSync(from, to, { recursive: true });`,
      `fs.cpSync(file, copy);`,
      `import { cpSync as copy } from "node:fs"; copy(from, to);`,
    ].map((code) => ({ code, errors: [{ messageId: "copy" }] })),
    ...[
      `fs.rmSync(dir, { force: true, recursive: true });`,
      `import { rmSync } from "fs"; rmSync(dir, { recursive: true });`,
      `syncFs.rmSync(dir, { "recursive": true });`,
      `fs.rmSync(dir, { recursive: deep });`,
      `fs.rmSync(dir, options);`,
      `fs.rmSync(dir, { force: true, ...options });`,
      `fs.rmSync(dir, { recursive: false, ...options });`,
    ].map((code) => ({ code, errors: [{ messageId: "remove" }] })),
  ],
  valid: [
    `fs.rmSync(file);`,
    `fs.rmSync(file, { force: true });`,
    `fs.rmSync(file, { force: true, recursive: false });`,
    `fs.rmSync(file, { ...options, recursive: false });`,
    `await fs.promises.cp(from, to, { recursive: true });`,
    `fs.copyFileSync(from, to);`,
    `removeEntrySync(dir);`,
    `copyEntrySync(from, to);`,
  ],
});

const queryResultRule = plugin.rules["no-whole-query-result"];
if (!queryResultRule) {
  throw new Error("The plugin has no studio/no-whole-query-result rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-whole-query-result", queryResultRule, {
  invalid: [
    `function Info() { const size = useQuery(options); return <Walked size={size} />; }`,
    `function Info() { const size = useQuery(options); return <Walked {...size} />; }`,
    `function Info() { const q = useSuspenseQuery(options); return <Walked q={{ q }} />; }`,
    `function useTrash() { const trash = useMutation(options); return useCallback(() => trash.mutate(), [trash]); }`,
    `function Info() { const q = useQuery(options); useEffect(() => {}, [q]); }`,
    `function Info() { const q = useQuery(options); const shown = useMemo(() => q.data, [q]); }`,
  ]
    .map((code) => ({ code, errors: [{ messageId: "wholeQueryResult" }] }))
    .concat({
      // Each mutation that could be the one handed on.
      code: `function Info() { const a = useMutation(one); const b = useMutation(two); const pick = on ? a : b; return <Button run={pick} />; }`,
      errors: [
        { messageId: "wholeQueryResult" },
        { messageId: "wholeQueryResult" },
      ],
    }),
  valid: [
    `function Info() { const size = useQuery(options); return <Walked data={size.data} isFetching={size.isFetching} />; }`,
    `function Info() { const { data } = useQuery(options); return <Walked data={data} />; }`,
    `function Info() { const data = useQuery(options).data; useEffect(() => {}, [data]); }`,
    `function Info() { const trash = useMutation(options); return <Button onClick={() => trash.mutate()} />; }`,
    `function useFeed() { const query = useQuery(options); return { ...query, more }; }`,
    `function useFeed() { return useQuery(options); }`,
    `function Info() { useQuery(options); return null; }`,
    `function Info() { const listings = useQueries({ combine, queries }); useListed({ listings }); }`,
    `function Info() { const q = useQuery(options); const latest = useRef({ q }); }`,
    `function Info() { const q = useQuery(options); useListed({ q }); }`,
    `function Info() { const q = useQuery(options); return isComplete(q) ? null : <Spinner />; }`,
    `function Info() { const a = useMutation(one); const b = useMutation(two); const pick = on ? a : b; return <Button onClick={() => pick.mutate()} />; }`,
  ],
});

const stageRule = plugin.rules["stage-reader-opts-out"];
if (!stageRule) {
  throw new Error("The plugin has no studio/stage-reader-opts-out rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("stage-reader-opts-out", stageRule, {
  invalid: [
    `function useHeld() { const stage = useStage(); return stage.now(); }`,
    `const useHeld = () => { const stage = useStage(); return stage.now(); };`,
    // The directive belongs to the function that takes the stage.
    `function Row() { "use no memo"; const read = () => useStage(); return read; }`,
    `function useHeld() { const stage = useStage(); "use no memo"; return stage; }`,
  ].map((code) => ({ code, errors: [{ messageId: "stageReader" }] })),
  valid: [
    `function useHeld() { "use no memo"; const stage = useStage(); return stage.now(); }`,
    `const useHeld = function () { "use no memo"; return useStage().now(); };`,
    `function useOther() { const stage = useStageName(); return stage; }`,
  ],
});

const timerRule = plugin.rules["no-loose-timers"];
if (!timerRule) {
  throw new Error("The plugin has no studio/no-loose-timers rule");
}

/** A line with one loose timer, in a file with none recorded. */
const loose = (code: string, messageId: string) => ({
  code,
  errors: [{ messageId }],
});
const recorded = [{ "client/held.ts": 1 }];
const held = "/repo/src/client/held.ts";

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-loose-timers", timerRule, {
  invalid: [
    loose(`setTimeout(clear, 200);`, "setTimeout"),
    loose(`window.setTimeout(clear, 200);`, "setTimeout"),
    loose(`void setTimeout(clear, 200);`, "setTimeout"),
    loose(`setInterval(tick, 1000);`, "setInterval"),
    loose(`requestAnimationFrame(focus);`, "requestAnimationFrame"),
    loose(`new Promise((done) => setTimeout(done, 50));`, "setTimeout"),
    loose(
      `const frame = requestAnimationFrame(() => requestAnimationFrame(run));`,
      "requestAnimationFrame",
    ),
    loose(`const timer = setTimeout(run, 0);`, "zeroDelay"),
    loose(`const timer = setTimeout(run);`, "zeroDelay"),
    // One more than the file's count, which is the new one, is not known.
    {
      code: `setTimeout(a, 1); setTimeout(b, 1);`,
      errors: [{ messageId: "setTimeout" }, { messageId: "setTimeout" }],
      filename: held,
      options: recorded,
    },
    {
      code: `const timer = setTimeout(a, 1);`,
      errors: [{ messageId: "fewer" }],
      filename: held,
      options: recorded,
    },
  ],
  valid: [
    `const timer = setTimeout(clear, 200);`,
    `timer = setTimeout(clear, 200);`,
    `handles.push(setTimeout(clear, 200));`,
    `const later = (run) => setTimeout(run, 200);`,
    `function later(run) { return setTimeout(run, 200); }`,
    `clearTimeout(timer);`,
    { code: `setTimeout(a, 1);`, filename: held, options: recorded },
  ],
});

const stackedRule = plugin.rules["no-stacked-doc-comments"];
if (!stackedRule) {
  throw new Error("The plugin has no studio/no-stacked-doc-comments rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-stacked-doc-comments", stackedRule, {
  invalid: [
    {
      code: "/** Gone. */\n/** Here. */\nfunction here() {}",
      errors: [{ messageId: "stacked" }],
    },
    {
      code: "type T = {\n  /** Gone. */\n  /**\n   * Here.\n   */\n  here: string;\n};",
      errors: [{ messageId: "stacked" }],
    },
  ],
  valid: [
    "/** The file. */\n\n/** Here. */\nfunction here() {}",
    "/* oxlint-disable no-console */\n/** Here. */\nfunction here() {}",
    "// A note.\n/** Here. */\nfunction here() {}",
    "/** One. */\nfunction one() {}\n/** Two. */\nfunction two() {}",
  ],
});

const silentRule = plugin.rules["no-silent-rpc"];
if (!silentRule) {
  throw new Error("The plugin has no studio/no-silent-rpc rule");
}

const CALL = "rpcClient.files.paste.call({})";
const unheard = (code: string) => ({
  code,
  errors: [{ messageId: "unheard" }],
});
const silenced = (code: string) => ({
  code,
  errors: [{ messageId: "silenced" }],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-silent-rpc", silentRule, {
  invalid: [
    unheard(`void ${CALL};`),
    unheard(`${CALL};`),
    unheard(`void (${CALL});`),
    unheard(`void mainClient.files.paste.call({});`),
    unheard(`void rpcClient.files?.paste.call({});`),
    unheard(`void rpcClient.files.paste?.call({});`),
    unheard(`void rpcClient[area].paste.call({});`),
    unheard(`void ${CALL}.then(show);`),
    unheard(`void ${CALL}.then(show, undefined);`),
    unheard(`void ${CALL}.then(show, null);`),
    unheard(`void ${CALL}.catch(undefined);`),
    unheard(`void ${CALL}.finally(done);`),
    unheard(`void ${CALL}.then(show).finally(done);`),
    unheard(`void (isMac ? ${CALL} : other());`),
    unheard(`void (ready && ${CALL});`),
    unheard(`ready && void ${CALL};`),
    unheard(`void Promise.all([${CALL}, other()]);`),
    unheard(`useEffect(() => { void ${CALL}; }, []);`),
    unheard(`const run = () => void ${CALL};`),
    unheard(`void (async () => { await ${CALL}; })();`),
    unheard(`(async () => { show(await ${CALL}); })();`),
    unheard(`const b = <button onClick={() => ${CALL}} />;`),
    unheard(`const b = <button onClick={async () => { await ${CALL}; }} />;`),
    unheard(`const b = <button onClick={() => { return ${CALL}; }} />;`),
    unheard(`const b = <p onPointerDown={async () => show(await ${CALL})} />;`),
    unheard(`toast("Moved", { action: { onClick: () => ${CALL} } });`),
    unheard(
      `toast("Moved", { action: { async onClick() { await ${CALL}; } } });`,
    ),
    // A finally has no say in a failure, and a catch around it does.
    unheard(
      `void (async () => { try { await ${CALL}; } finally { done(); } })();`,
    ),
    silenced(`void ${CALL}.catch(() => {});`),
    silenced(`void ${CALL}.catch(() => null);`),
    silenced(`void ${CALL}.catch(() => undefined);`),
    silenced(`void ${CALL}.catch(() => void 0);`),
    silenced(`void ${CALL}.catch(function () {});`),
    silenced(`void ${CALL}.catch(noop);`),
    silenced(`void ${CALL}.then(show, () => {});`),
    silenced(`const list = await ${CALL}.catch(() => null);`),
    silenced(`async function load() { try { await ${CALL}; } catch {} }`),
    silenced(
      `async function load() { try { await ${CALL}; } catch (error) {} }`,
    ),
  ],
  valid: [
    `void ${CALL}.catch((error) => toast.error("Couldn't paste", { cause: error }));`,
    `void ${CALL}.then(show).catch(say);`,
    `void ${CALL}.then(show, say);`,
    `void ${CALL}.catch(say).finally(done);`,
    `void Promise.all([${CALL}, other()]).catch(say);`,
    `void Promise.allSettled([${CALL}]);`,
    `void ${CALL}.catch(() => { /* Only a hint, so nothing is missing. */ });`,
    `async function load() { try { await ${CALL}; } catch { /* Gone already. */ } }`,
    `async function load() { try { await ${CALL}; } catch (error) { say(error); } }`,
    `const b = <button onClick={async () => { try { await ${CALL}; } catch (error) { say(error); } }} />;`,
    `void (async () => { await ${CALL}; })().catch(say);`,
    // Handed on, and so its receiver's.
    `const load = () => ${CALL};`,
    `async function load() { return await ${CALL}; }`,
    `const query = { queryFn: () => ${CALL} };`,
    `const dialog = <Confirm onStop={async () => { await ${CALL}; }} />;`,
    `const files = await ${CALL};`,
    // No call to the main process.
    `void fn.call(self);`,
    `void rpcClient.files.paste.mutationOptions();`,
    { code: `void ${CALL};`, filename: held, options: recorded },
  ],
});

const titleRule = plugin.rules["no-title-under-tooltip"];
if (!titleRule) {
  throw new Error("The plugin has no studio/no-title-under-tooltip rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-title-under-tooltip", titleRule, {
  invalid: [
    {
      code: `<TooltipTrigger asChild><button title="Linear" /></TooltipTrigger>;`,
      errors: [{ messageId: "title" }],
    },
    {
      code: `<ToolbarTooltip label="Sort"><span><b title="Sort" /></span></ToolbarTooltip>;`,
      errors: [{ messageId: "title" }],
    },
    {
      code: `<TooltipTrigger title="Linear"><svg /></TooltipTrigger>;`,
      errors: [{ messageId: "title" }],
    },
    {
      code: `<TooltipTrigger asChild><svg><title>LM Studio</title></svg></TooltipTrigger>;`,
      errors: [{ messageId: "title" }],
    },
    {
      code: `<TooltipTrigger asChild><button><Favicon url={site} /></button></TooltipTrigger>;`,
      errors: [{ messageId: "markTooltip" }],
    },
    {
      code: `<button title="Linear"><span><Favicon url={site} /></span></button>;`,
      errors: [{ messageId: "markTooltip" }],
    },
  ],
  valid: [
    `<button title="Linear"><Favicon hasTooltip={false} url={site} /></button>;`,
    `<TooltipTrigger asChild><button><Favicon hasTooltip={false} url={site} /></button></TooltipTrigger>;`,
    `<Tooltip><TooltipTrigger asChild><button /></TooltipTrigger><TooltipContent><span title="x" /></TooltipContent></Tooltip>;`,
    // A component's own title prop is not the native one.
    `<TooltipTrigger asChild><Section title="Apps" /></TooltipTrigger>;`,
  ],
});

const boldIconsRule = plugin.rules["bold-icons"];
if (!boldIconsRule) {
  throw new Error("The plugin has no studio/bold-icons rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("bold-icons", boldIconsRule, {
  invalid: [
    ...[
      `const i = <StarIcon weight="regular" />;`,
      `const i = <StarIcon weight={kept ? "fill" : "regular"} />;`,
      `const i = <PinIcon weight={pinned && "thin"} />;`,
      `const i = <PinIcon weight={"light"} />;`,
    ].map((code) => ({ code, errors: [{ messageId: "lightWeight" }] })),
    ...[
      `const i = <svg strokeWidth={16} viewBox="0 0 256 256" />;`,
      `const i = <svg strokeWidth="20" viewBox="0 0 256 256" />;`,
    ].map((code) => ({ code, errors: [{ messageId: "strokeWidth" }] })),
  ],
  valid: [
    `const i = <StarIcon />;`,
    `const i = <StarIcon weight="bold" />;`,
    `const i = <StarIcon weight={kept ? "fill" : undefined} />;`,
    `const i = <svg strokeWidth={24} viewBox="0 0 256 256" />;`,
    `const i = <svg viewBox="0 0 256 256" />;`,
    `const i = <svg strokeWidth={2} viewBox="0 0 24 24" />;`,
  ],
});

const chmodRule = plugin.rules["no-chmod-denial-on-windows"];
if (!chmodRule) {
  throw new Error("The plugin has no studio/no-chmod-denial-on-windows rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-chmod-denial-on-windows", chmodRule, {
  invalid: [
    `it("refuses", () => { fs.chmodSync(dir, 0o000); });`,
    `it("refuses", async () => { await fs.chmod(file, 0o200); });`,
    `beforeEach(async () => { await chmod(dir, 0o000); });`,
  ].map((code) => ({ code, errors: [{ messageId: "chmodDenial" }] })),
  valid: [
    `it.skipIf(process.platform === "win32")("refuses", () => { fs.chmodSync(dir, 0o000); });`,
    `describe.runIf(process.platform !== "win32")("x", () => { it("y", async () => { await fs.chmod(dir, 0o000); }); });`,
    `if (process.platform !== "win32") { fs.chmodSync(dir, 0o000); }`,
    `fs.chmodSync(dir, 0o755);`,
    `fs.chmodSync(file, 0o444);`,
  ],
});

const apostropheRule = plugin.rules["curly-apostrophes"];
if (!apostropheRule) {
  throw new Error("The plugin has no studio/curly-apostrophes rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("curly-apostrophes", apostropheRule, {
  invalid: [
    {
      code: `toast.error("Couldn't save");`,
      errors: [{ messageId: "straight" }],
      output: `toast.error("Couldn’t save");`,
    },
    {
      code: `const line = 'the chat\\'s title';`,
      errors: [{ messageId: "straight" }],
      output: `const line = 'the chat’s title';`,
    },
    {
      code: "const line = `${name} isn't here`;",
      errors: [{ messageId: "straight" }],
      output: "const line = `${name} isn’t here`;",
    },
    {
      code: `const p = <p>You're all caught up</p>;`,
      errors: [{ messageId: "straight" }],
      output: `const p = <p>You’re all caught up</p>;`,
    },
  ],
  valid: [
    `toast.error("Couldn’t save");`,
    `const q = "'quoted'";`,
    `const shell = "echo 'hi'";`,
    `const keys = { "it's": 1 };`,
    `import x from "./it's";`,
  ],
});

const windowsProgramRule = plugin.rules["no-bare-windows-program"];
if (!windowsProgramRule) {
  throw new Error("The plugin has no studio/no-bare-windows-program rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-bare-windows-program", windowsProgramRule, {
  invalid: [
    `execFile("reg", ["query", key]);`,
    `spawn("powershell.exe", ["-NoProfile"]);`,
    `childProcess.spawnSync("taskkill", ["/pid", pid]);`,
    `await execFileAsync("MSIEXEC", ["/x", code]);`,
    `run({ file: "cmd", args: ["/c", line] });`,
  ].map((code) => ({ code, errors: [{ messageId: "bareName" }] })),
  valid: [
    `execFile(windowsSystemProgram("reg"), ["query", key]);`,
    `spawn(windowsPowerShell(), ["-NoProfile"]);`,
    `spawn("tar", ["-xf", archive]);`,
    `spawn("git", ["status"]);`,
    `run({ file: "notes.md" });`,
  ],
});

const importMetaRule = plugin.rules["no-import-meta-url-pathname"];
if (!importMetaRule) {
  throw new Error("The plugin has no studio/no-import-meta-url-pathname rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-import-meta-url-pathname", importMetaRule, {
  invalid: [
    {
      code: `const here = path.dirname(new URL(import.meta.url).pathname);`,
      errors: [{ messageId: "pathname" }],
    },
    {
      code: `const page = new URL("./page.html", import.meta.url).pathname;`,
      errors: [{ messageId: "pathname" }],
    },
    {
      code: "if (import.meta.url === `file://${process.argv[1]}`) main();",
      errors: [{ messageId: "mainModule" }],
    },
  ],
  valid: [
    `const here = import.meta.dirname;`,
    `const here = path.dirname(fileURLToPath(import.meta.url));`,
    `if (import.meta.url === pathToFileURL(process.argv[1]).href) main();`,
  ],
});

const readErrorRule = plugin.rules["no-read-error-as-missing"];
if (!readErrorRule) {
  throw new Error("The plugin has no studio/no-read-error-as-missing rule");
}

const asMissing = (code: string) => ({
  code,
  errors: [{ messageId: "asMissing" }],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-read-error-as-missing", readErrorRule, {
  invalid: [
    asMissing(
      `async function load() { try { return JSON.parse(await readFile(file, "utf8")); } catch { return {}; } }`,
    ),
    asMissing(
      `function load() { try { return fs.readFileSync(file, "utf8"); } catch (error) { return ""; } }`,
    ),
    asMissing(
      `async function load() { try { return await readJsonRecord(file); } catch { return undefined; } }`,
    ),
    asMissing(
      `const text = await fs.promises.readFile(file, "utf8").catch(() => "");`,
    ),
    {
      code: `async function list() { try { return await readdir(dir); } catch { return []; } }`,
      errors: [{ messageId: "asEmpty" }],
    },
    {
      code: `const names = await fs.promises.readdir(dir).catch(() => []);`,
      errors: [{ messageId: "asEmpty" }],
    },
    {
      code: `try { const a = readFileSync(one); } catch { a = ""; }
try { const b = readFileSync(two); } catch { b = ""; }`,
      errors: [{ messageId: "asMissing" }, { messageId: "asMissing" }],
      options: [{ "/file.ts": 1 }],
    },
  ],
  valid: [
    `async function load() { try { return await readFile(file, "utf8"); } catch (error) { if (isMissing(error)) return ""; throw error; } }`,
    `function load() { try { return readFileSync(file, "utf8"); } catch (error) { if (error instanceof Error && "code" in error && error.code === "ENOENT") return ""; throw error; } }`,
    `function load() { try { return readFileSync(file, "utf8"); } catch { throw new Error("Can't read"); } }`,
    `function load() { try { return readFileSync(file, "utf8"); } catch ({ code }) { if (code === "ENOENT") return ""; throw new Error(code); } }`,
    `const text = await readFile(file, "utf8").catch((error) => (isMissing(error) ? "" : Promise.reject(error)));`,
    `function list() { try { return fs.readdirSync(dir); } catch (error) { if (isMissing(error)) return []; throw error; } }`,
    `try { await writeFile(file, text); } catch { return; }`,
    `try { items.map(async () => readFile(file)); } catch { return; }`,
    `try { const a = readFileSync(one); } catch { a = ""; }`,
  ].map((code, index) =>
    index === 8 ? { code, options: [{ "file.ts": 1 }] } : code,
  ),
});

const pointerHoldRule = plugin.rules["no-pointer-hold-attribute"];
if (!pointerHoldRule) {
  throw new Error("The plugin has no studio/no-pointer-hold-attribute rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-pointer-hold-attribute", pointerHoldRule, {
  invalid: [
    `document.documentElement.toggleAttribute("data-tab-held", true);`,
    `document.documentElement.removeAttribute("data-tab-held");`,
    `root.setAttribute("data-pressing", "");`,
  ].map((code) => ({ code, errors: [{ messageId: "pointerHoldAttribute" }] })),
  valid: [
    `document.documentElement.toggleAttribute("data-drop-refused", true);`,
    `document.documentElement.hasAttribute("data-tab-held");`,
    `document.documentElement.classList.add("dark");`,
  ],
});

const webviewPointerRule = plugin.rules["no-webview-pointer-events"];
if (!webviewPointerRule) {
  throw new Error("The plugin has no studio/no-webview-pointer-events rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-webview-pointer-events", webviewPointerRule, {
  invalid: [
    `Object.assign(webview.style, { left: "0", pointerEvents: "auto" });`,
    `Object.assign(webview.style, { pointerEvents: "auto" } satisfies Partial<CSSStyleDeclaration>);`,
    `Object.assign(pooled.webview.style, { pointerEvents: takes ? "auto" : "none" });`,
    `webview.style.pointerEvents = "auto";`,
    `webview.style.setProperty("pointer-events", "auto");`,
  ].map((code) => ({ code, errors: [{ messageId: "webviewPointerEvents" }] })),
  valid: [
    `Object.assign(webview.style, { pointerEvents: "" });`,
    `Object.assign(webview.style, { pointerEvents: "none" });`,
    `webview.style.pointerEvents = "none";`,
    `Object.assign(container.style, { pointerEvents: "auto" });`,
  ],
});

const handmadeRpcMockRule = plugin.rules["no-handmade-rpc-mock"];
if (!handmadeRpcMockRule) {
  throw new Error("The plugin has no studio/no-handmade-rpc-mock rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-handmade-rpc-mock", handmadeRpcMockRule, {
  invalid: [
    `vi.mock("@/client/rpc/client", () => ({ rpcClient: { files: {} } }));`,
    `vi.mock("../rpc/client", () => ({ rpcClient: { files: {} } }));`,
    `vi.mock(import("@/client/rpc/client"), () => ({ rpcClient: { files: {} } }));`,
    `vi.doMock("@/client/rpc/client", () => { return { rpcClient: {} }; });`,
    `vi.mock("@/client/rpc/client", () => ({ rpcClient: { files: {} } as never }));`,
    `vi.mock("@/client/rpc/client", () => ({ rpcClient: routes }));`,
    `vi.mock("@/client/rpc/client", () => { const route = () => new Proxy({}, {}); return { rpcClient: route([]) }; });`,
    `vi.mock("@/client/rpc/client", async (original) => ({ ...(await original()), rpcClient: {} }));`,
  ].map((code) => ({ code, errors: [{ messageId: "byHand" }] })),
  valid: [
    `vi.mock("@/client/rpc/client", async () => ({ rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({ files: {} }) }));`,
    `vi.mock("@/client/rpc/client", async () => { const { fakeRpcClient } = await import("@/tests/rpc-client"); return { rpcClient: fakeRpcClient() }; });`,
    `vi.mock("@/client/rpc/client", async (original) => { const real = await original(); return { ...real, rpcClient: over(real.rpcClient, "files", files) }; });`,
    `vi.mock("@/client/rpc/client", () => ({ rpcClient: new Proxy({}, {}) }));`,
    `vi.mock("@/client/rpc/client");`,
    `vi.mock("@/client/lib/api-client", () => ({ rpcClient: {} }));`,
  ],
});

const realWaitRule = plugin.rules["no-real-wait"];
if (!realWaitRule) {
  throw new Error("The plugin has no studio/no-real-wait rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-real-wait", realWaitRule, {
  invalid: [
    `await new Promise((resolve) => setTimeout(resolve, 50));`,
    `await new Promise((resolve) => { setTimeout(() => resolve(1), DELAY); });`,
    `import { setTimeout as sleep } from "node:timers/promises"; await sleep(50);`,
    `import { setTimeout } from "node:timers/promises"; await setTimeout(50);`,
  ].map((code) => ({ code, errors: [{ messageId: "wait" }] })),
  valid: [
    `await new Promise((resolve) => setTimeout(resolve));`,
    `await new Promise((resolve) => setTimeout(resolve, 0));`,
    `import { setTimeout as sleep } from "node:timers/promises"; await sleep(0);`,
    // A timer nothing waits on is a deadline or a late answer.
    `const late = setTimeout(() => answer(), 50);`,
    `await sleep(50);`,
  ],
});

const wordMatchingRule = plugin.rules["no-word-matching"];
if (!wordMatchingRule) {
  throw new Error("The plugin has no studio/no-word-matching rule");
}

const words = (code: string) => ({ code, errors: [{ messageId: "words" }] });

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-word-matching", wordMatchingRule, {
  invalid: [
    words(String.raw`const REPORT = /\bfor report\s+([a-z2-7]{12})\b/gi;`),
    words(`if (/permission denied/i.test(stderr)) {}`),
    words(String.raw`if (/no\s+space\s+left/i.test(stderr)) {}`),
    words(String.raw`const READ = /\b(?:found|listed|read)$/i;`),
    words(`if (said.startsWith("This action was ")) {}`),
    words(`if (output.includes("No such xattr")) {}`),
  ],
  valid: [
    `if (/EACCES|EPERM/.test(message)) {}`,
    String.raw`const IMAGE = /\.(?:gif|jpeg|png)$/i;`,
    String.raw`const HOST = /^(?:api|www)\./;`,
    `const SCROLLS = /^(?:auto|overlay|scroll)$/;`,
    `const label = "Copy the link";`,
    `db.exec("DROP TABLE IF EXISTS visits");`,
    `if (name.includes("report.md")) {}`,
    {
      code: `if (/permission denied/i.test(a) || /timed out/i.test(b)) {}`,
      filename: "/repo/src/said.ts",
      options: [{ "src/said.ts": 2 }],
    },
  ],
});

const inlineStateRefRule = plugin.rules["no-inline-state-ref"];
if (!inlineStateRefRule) {
  throw new Error("The plugin has no studio/no-inline-state-ref rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("no-inline-state-ref", inlineStateRefRule, {
  invalid: [
    {
      code: `const a = <div ref={(element) => { boxRef.current = element; setBox(element); }} />;`,
      errors: [{ data: { setter: "setBox" }, messageId: "inlineStateRef" }],
    },
    {
      code: `const a = <aside ref={(node) => () => { setSlot(null); }} />;`,
      errors: [{ data: { setter: "setSlot" }, messageId: "inlineStateRef" }],
    },
  ],
  valid: [
    `const a = <div ref={boxRef} />;`,
    `const a = <div ref={(element) => { rowRefs.current.set(key, element); }} />;`,
    // An imported set* is a plain function, not a state setter.
    `import { setViewerZoomKeys } from "./keys"; const a = <div ref={(element) => element ? setViewerZoomKeys(element) : undefined} />;`,
  ],
});

const disableReasonRule = plugin.rules["disable-with-reason"];
if (!disableReasonRule) {
  throw new Error("The plugin has no studio/disable-with-reason rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("disable-with-reason", disableReasonRule, {
  invalid: [
    {
      code: `// oxlint-disable-next-line no-console\nconsole.log(1);`,
      errors: [{ messageId: "noReason" }],
    },
    {
      code: `const a = (\n  <div>\n    {/* eslint-disable-next-line studio/no-raw-anchor */}\n    <a />\n  </div>\n);`,
      errors: [{ messageId: "noReason" }],
    },
  ],
  valid: [
    `// oxlint-disable-next-line no-console -- the CLI's output\nconsole.log(1);`,
    `const a = <div>{/* oxlint-disable-next-line studio/no-raw-anchor -- an in-page anchor */}</div>;`,
    `// What a disable comment is for.\nconst b = 1;`,
  ],
});

const nativeCommandRule = plugin.rules["native-command-helper"];
if (!nativeCommandRule) {
  throw new Error("The plugin has no studio/native-command-helper rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("native-command-helper", nativeCommandRule, {
  invalid: ["execShim", "programRunner", "runNative"].map((name) => ({
    code: `import { ${name} } from "./pipe-stage";`,
    errors: [{ messageId: "ownRunner" }],
  })),
  valid: [
    `import { defineNativeCommand } from "./pipe-stage";`,
    {
      code: `import { execShim } from "./exec-shim";`,
      filename: "/src/lib/shell-commands/pipe-stage.ts",
    },
  ],
});

const unboundedRule = plugin.rules["no-unbounded-workspace-read"];
if (!unboundedRule) {
  throw new Error("The plugin has no studio/no-unbounded-workspace-read rule");
}

/** A read with no time limit through `name` from `workspace-files.ts`. */
const unbounded = (code: string, name: string) => ({
  code,
  errors: [{ message: new RegExp(`^${name} waits`) }],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-unbounded-workspace-read", unboundedRule, {
  invalid: [
    unbounded(
      `import { readText } from "./workspace-files"; await readText(file);`,
      "readText",
    ),
    unbounded(
      `import { readBytes as bytes } from "../workspace-files"; await bytes(file);`,
      "readBytes",
    ),
    unbounded(
      `import { CachedReads } from "@instrument-org/workspace/workspace-files"; const reads = new CachedReads(parse);`,
      "CachedReads",
    ),
    unbounded(
      `import { readHead, readLinesFrom } from "./workspace-files"; await readHead(file, 8); await readLinesFrom(file, 0);`,
      "readHead",
    ),
  ].map((each, index) =>
    index === 3
      ? {
          ...each,
          errors: [
            { message: /^readHead waits/ },
            { message: /^readLinesFrom waits/ },
          ],
        }
      : each,
  ),
  valid: [
    `import { readTextPromptly } from "./workspace-files"; await readTextPromptly(file, 500);`,
    `import { readText } from "./text-files"; await readText(file);`,
    `import { CachedReads } from "./workspace-files"; const reads = new CachedReads(parse, { withinMs: 2000 });`,
    `async function readText(file) { return file; } await readText(file);`,
    {
      code: `import { readText } from "./workspace-files"; await readText(file);`,
      options: [{ "file.ts": 1 }],
    },
  ],
});

const presenceRule = plugin.rules["missing-from-presence"];
if (!presenceRule) {
  throw new Error("The plugin has no studio/missing-from-presence rule");
}

const ownVerdict = (code: string) => ({
  code,
  errors: [{ messageId: "ownVerdict" }],
});

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("missing-from-presence", presenceRule, {
  invalid: [
    ownVerdict(
      `import { FILE_MISSING_LABEL } from "@/client/hooks/use-file-presence"; const label = isMissing ? FILE_MISSING_LABEL : kind;`,
    ),
    ownVerdict(`const line = <p>This chat no longer exists.</p>;`),
    ownVerdict("const line = `Couldn’t find “${name}”`;"),
    ownVerdict(`const label = "Missing";`),
    ownVerdict(`const title = "Your Instrument folder is missing";`),
    ownVerdict(`const line = <span>Missing</span>;`),
  ],
  valid: [
    `const line = "Couldn’t find a microphone";`,
    `const line = "Missing a key";`,
    `const label = fileAbsenceLabel(absence);`,
    {
      code: `const line = <p>This chat no longer exists.</p>;`,
      options: [{ "file.tsx": 1 }],
    },
  ],
});

const shownNameRule = plugin.rules["shown-name"];
if (!shownNameRule) {
  throw new Error("The plugin has no studio/shown-name rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("shown-name", shownNameRule, {
  invalid: [
    ...[
      `const name = hostPath.split("/").at(-1) ?? hostPath;`,
      `const name = file.path?.split("/").pop();`,
      String.raw`const name = at.split(/[/\\]/).pop();`,
      String.raw`const name = at.split(/[\\/]/u).findLast(Boolean);`,
      `const name = segmentsOf(root).at(-1);`,
    ].map((code) => ({ code, errors: [{ messageId: "byHand" }] })),
    ...[
      "const line = `Moved to ${nameOnDisk(folder)}`;",
      "const row = { title: isOpen ? nameOnDisk(folder) : other };",
      "const row = <p>{nameOnDisk(folder)}</p>;",
      "const row = <Row label={nameOnDisk(folder)} />;",
      "const body = `Couldn't find “${path.basename(dir)}”.`;",
    ].map((code) => ({ code, errors: [{ messageId: "onDisk" }] })),
  ],
  valid: [
    `const model = modelId.split("/").at(-1);`,
    `const above = segmentsOf(root).at(-2);`,
    `const line = stdout.split("\\n").at(-1);`,
    "const at = `${prefix}${nameOnDisk(made)}/`;",
    `const link = folderHref(folder, { select: nameOnDisk(file) });`,
    "const temporary = `.~${path.basename(file)}.tmp`;",
    "log.info(`Copied ${path.basename(file)}`);",
    "const line = `Moved to ${shownName(folder)}`;",
  ],
});

const displayLocaleRule = plugin.rules["display-locale"];
if (!displayLocaleRule) {
  throw new Error("The plugin has no studio/display-locale rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("display-locale", displayLocaleRule, {
  invalid: [
    "const line = count.toLocaleString();",
    `const at = date.toLocaleDateString(undefined, { month: "short" });`,
    `const at = date.toLocaleTimeString([], { hour: "numeric" });`,
    `const at = date.toLocaleTimeString("en-US", { hour: "numeric" });`,
    `const day = new Intl.DateTimeFormat(undefined, { day: "numeric" });`,
    `const count = Intl.NumberFormat("en-US");`,
  ]
    .map((code) => ({ code, errors: [{ messageId: "ignoresRegion" }] }))
    .concat(
      [
        `import { format } from "date-fns/format";`,
        `import { addDays, format } from "date-fns";`,
      ].map((code) => ({ code, errors: [{ messageId: "fixedPattern" }] })),
    ),
  valid: [
    `import { formatDistance } from "date-fns/formatDistance";`,
    "const line = count.toLocaleString(displayLocale);",
    "const at = date.toLocaleTimeString(locale, { timeStyle: 'short' });",
    "const day = new Intl.DateTimeFormat(displayLocale, { day: 'numeric' });",
    "const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;",
    `const price = new Intl.NumberFormat("en-US", { currency: "USD", style: "currency" });`,
    `const key = name.toLocaleLowerCase();`,
  ],
});

const menuTitleCase = plugin.rules["menu-title-case"];
if (!menuTitleCase) {
  throw new Error("The plugin has no studio/menu-title-case rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("menu-title-case", menuTitleCase, {
  invalid: [
    ...[
      "const row = <DropdownMenuItem>Fit width</DropdownMenuItem>;",
      "const row = <Menu.CheckboxMenuItem><Icon /> delete</Menu.CheckboxMenuItem>;",
      "const row = <ContextMenuItem>{many ? `Delete ${count} rows` : 'Delete Row'}</ContextMenuItem>;",
      "const row = <DropdownMenuSubTrigger>New skill…</DropdownMenuSubTrigger>;",
    ].map((code) => ({ code, errors: [{ messageId: "lowercase" }] })),
    {
      code: `const rows = [{ label: "Close other tabs" }];`,
      errors: [{ messageId: "lowercase" }],
      options: [{ labels: true }],
    },
  ],
  valid: [
    "const row = <DropdownMenuItem>Open All in New Tabs</DropdownMenuItem>;",
    "const row = <DropdownMenuItem>Open in iCloud Drive</DropdownMenuItem>;",
    "const row = <DropdownMenuItem>Save as .csv</DropdownMenuItem>;",
    "const row = <DropdownMenuItem>{`Rename “${name || 'column'}”`}</DropdownMenuItem>;",
    "const row = <DropdownMenuItem disabled>No closed tabs</DropdownMenuItem>;",
    "const row = <DropdownMenuItem>{project.name}</DropdownMenuItem>;",
    "const row = <DropdownMenuItem><span>last used today</span></DropdownMenuItem>;",
    "const button = <Button>Add column</Button>;",
    `const rows = [{ label: "Close other tabs" }];`,
  ],
});

const settledTerms = plugin.rules["settled-terms"];
if (!settledTerms) {
  throw new Error("The plugin has no studio/settled-terms rule");
}

new RuleTester({
  languageOptions: { parserOptions: { lang: "tsx" } },
}).run("settled-terms", settledTerms, {
  invalid: [
    "const line = <p>Programs run by the agent can see file names.</p>;",
    "const line = <p>{listed ? 'You were logged out.' : other}</p>;",
    "const image = <img alt='The window, as the agent saw it' />;",
    "const row = { title: `Couldn’t log in to ${site}` };",
    "toast.error('Couldn’t start the background task');",
    "const line = <p>Includes our models.</p>;",
    "const line = <Button>Put Back</Button>;",
    "toast.error('Couldn’t put the chat back');",
    "toast.error('Couldn’t put the working files back');",
  ]
    .map((code) => ({ code, errors: [{ messageId: "term" }] }))
    .concat(
      [
        "const line = <p>Your history is kept on this computer.</p>;",
        "const line = <p>Open Settings and turn it off from there.</p>;",
        "const row = { description: 'We don’t keep your key.' };",
        "const line = <p>Your chats live in your Instrument folder.</p>;",
        "toast.error('Nothing talks to Slack yet');",
        "const line = <p>These are the ones it already knows.</p>;",
      ].map((code) => ({ code, errors: [{ messageId: "phrase" }] })),
    ),
  valid: [
    "const line = <Button>Keep editing</Button>;",
    "toast('That folder is already added');",
    "log.info('kept on disk');",
    "const line = <p>Open Instrument when you log in to this computer.</p>;",
    "const line = <DropdownMenuItem>Copy for an Agent</DropdownMenuItem>;",
    "const note = `Tell the agent about ${file}`;",
    "log.info('the agent closed its tab');",
    "const row = <Row className='log in' />;",
    "const line = <p>Your models haven’t loaded yet.</p>;",
  ],
});

const configRule = plugin.rules["no-workspace-config-read"];
if (!configRule) {
  throw new Error("The plugin has no studio/no-workspace-config-read rule");
}
const configCounts = [{ "src/lib/chats.ts": 1 }];
const countedFile = "/repo/packages/workspace/src/lib/chats.ts";

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-workspace-config-read", configRule, {
  invalid: [
    `getWorkspaceConfig().tabs;`,
    `if (hasWorkspaceConfig()) { save(); }`,
    `setWorkspaceConfig({ ...before, tabs });`,
    `getWorkspaceRef().stop(chatId);`,
    // Through the module, as a test that imports it late does.
    `const { rootDir } = module.getWorkspaceConfig();`,
  ]
    .map((code) => ({
      code,
      errors: [{ messageId: "read" }],
      filename: "/repo/packages/workspace/src/lib/other.ts",
      options: configCounts,
    }))
    .concat([
      {
        code: `getWorkspaceConfig().tabs; getWorkspaceConfig().apps;`,
        errors: [{ messageId: "read" }, { messageId: "read" }],
        filename: countedFile,
        options: configCounts,
      },
      {
        code: `workspacePlaces().rootDir;`,
        errors: [{ messageId: "fewer" }],
        filename: countedFile,
        options: configCounts,
      },
    ]),
  valid: [
    `workspacePlaces().rootDir;`,
    `import { getWorkspaceConfig } from "./workspace-config";`,
    {
      code: `getWorkspaceConfig().tabs;`,
      filename: countedFile,
      options: configCounts,
    },
  ],
});

const installedRule = plugin.rules["no-installed-value"];
if (!installedRule) {
  throw new Error("The plugin has no studio/no-installed-value rule");
}
const installs = (body: string) => ({
  code: `let current; const state = { current: undefined }; ${body}`,
  errors: [{ messageId: "installed" }],
});
const listedInstall = [
  { "src/lib/reporter.ts": { installReporter: "Any code may report." } },
];
const listedFile = "/repo/packages/workspace/src/lib/reporter.ts";

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-installed-value", installedRule, {
  invalid: [
    installs(`export function use(next) { current = next; }`),
    installs(`export const use = (next) => { current = next; };`),
    installs(`function use(next) { current = next; } export { use };`),
    installs(`export default function use(next) { current = next; }`),
    installs(`export function use(next) { state.current = next; }`),
    // What it is handed, by another name or as part of something.
    installs(`export function use({ tabs }) { current = tabs; }`),
    installs(`export function use(next) { current = next.tabs; }`),
    installs(`export function use(next) { const it = next!; current = it; }`),
    installs(`export function use(next) { current = { ...next, at: 1 }; }`),
    installs(`export function use(next) { current = [next as Tabs]; }`),
    installs(`export function use(next) { current = next ?? none; }`),
    installs(`export function use(next) { current = ok ? next : none; }`),
    installs(`export function use(next) { current = () => next.look(); }`),
    installs(`export function use(next) { on(() => { current = next; }); }`),
    // Listed under another name, which is then stale.
    {
      code: `let current; export function use(next) { current = next; }`,
      errors: [{ messageId: "stale" }, { messageId: "installed" }],
      filename: listedFile,
      options: listedInstall,
    },
    {
      code: `export function installReporter(capture) { capture(); }`,
      errors: [{ messageId: "stale" }],
      filename: listedFile,
      options: listedInstall,
    },
  ],
  valid: [
    // Only this file can call it.
    `let current; function use(next) { current = next; }`,
    `let current; export function use(next) { let current; current = next; }`,
    `export function use(next) { next.current = next; }`,
    // Worked out from what it is handed, and a cache's entry.
    `let current; export function use(next) { current = parse(next); }`,
    `const kept = new Map(); export function use(next) { kept.set(1, next); }`,
    `let current; export function use(next) { current = () => (next) => next; }`,
    `let current; export function use(next) { current = other; }`,
    {
      code: `let current; export function installReporter(capture) { current = capture; }`,
      filename: listedFile,
      options: listedInstall,
    },
  ],
});

const servicesRule = plugin.rules["no-services-below-entries"];
if (!servicesRule) {
  throw new Error("The plugin has no studio/no-services-below-entries rule");
}
const servicesEntries = [["src/lib/chat/wake.ts"]];

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("no-services-below-entries", servicesRule, {
  invalid: [
    ...[
      `import { type WorkspaceServices } from "../workspace-services";`,
      `import type { WorkspaceAreas } from "./workspace-services.ts";`,
      `export { type WorkspaceServices } from "./workspace-services";`,
      `export * from "./workspace-services";`,
      `type Services = import("./workspace-services").WorkspaceServices;`,
      `const { servicesOf } = await import("./workspace-services");`,
    ].map((code) => ({
      code,
      errors: [{ messageId: "below" }],
      filename: "/repo/packages/workspace/src/lib/bookmarks.ts",
      options: servicesEntries,
    })),
    {
      code: `import { type Workspace } from "../workspace";`,
      errors: [{ messageId: "stale" }],
      filename: "/repo/packages/workspace/src/lib/chat/wake.ts",
      options: servicesEntries,
    },
  ],
  valid: [
    `import { type TabHost } from "./tab-host";`,
    {
      code: `import { type WorkspaceServices } from "../workspace-services";`,
      filename: "/repo/packages/workspace/src/lib/chat/wake.ts",
      options: servicesEntries,
    },
  ],
});

const entryRule = plugin.rules["named-re-exports"];
if (!entryRule) {
  throw new Error("The plugin has no studio/named-re-exports rule");
}
/** An entry with `count` names, over two statements. */
const entryOf = (count: number) => {
  const names = Array.from({ length: count - 1 }, (_, index) => `name${index}`);
  return `export { type First } from "./a"; export { ${names.join(", ")} } from "./b";`;
};

new RuleTester({
  languageOptions: { parserOptions: { lang: "ts" } },
}).run("named-re-exports", entryRule, {
  invalid: [
    ...[
      `export * from "../lib/reporter";`,
      `export * as reporter from "../lib/reporter";`,
      `export const LIMIT = 1;`,
      `import "../lib/reporter";`,
    ].map((code) => ({ code, errors: [{ messageId: "other" }] })),
    {
      code: `import { report } from "../lib/reporter"; export { report };`,
      errors: [{ messageId: "other" }, { messageId: "other" }],
    },
    { code: entryOf(46), errors: [{ messageId: "tooMany" }] },
  ],
  valid: [entryOf(45)],
});
