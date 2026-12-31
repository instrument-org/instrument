// A page with a frame from another site filling most of it, as a search
// result's video player or an embedded call is: what a person does inside
// the frame counts as it does on the page. Serves both from one local
// server, on `localhost` for the page and `127.0.0.1` for the frame, which
// Chromium treats as two sites and so runs the frame in a process of its
// own, as it does a real embed. Nothing reaches the network.
//
// Checks, in order: a click in the frame is the person using the tab, read
// from the `person input` line main logs for the first press after a quiet
// spell (so the check waits out that spell first, about 5s); and a thumb
// button over the frame steps the tab back and forward; and, on a second
// page whose frame shows a paragraph, a selection in the frame and the
// frame's text reach what the window reads of the page for a message
// (`browser.readPageWords`) and what an agent reads of it (`instrument window
// read`, run as the newest chat, so the workspace needs one: `--workspace
// documents`). Returns each check's outcome and fails when any is wrong. Reads
// the development log, so it runs against a development instance only.
const http = await import("node:http");
const { execFileSync } = await import("node:child_process");
const { readFileSync, statSync } = await import("node:fs");
const path = await import("node:path");

// The development log of this checkout's instance (studio-dev-logs skill).
const logFile = path.join(
  execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim(),
  "apps/studio/.logs/current.jsonl",
);
const logSince = (offset) => readFileSync(logFile).subarray(offset).toString("utf8");
/** How long after a press the next one is part of the same run of input (USER_INPUT_WINDOW_MS), plus a margin. */
const QUIET_MS = 5_500;

const server = http.createServer((request, response) => {
  const port = server.address().port;
  const pages = {
    "/start.html": `<title>Start</title><body><h1>Start</h1><a href="http://localhost:${port}/page.html">To the page</a></body>`,
    "/page.html": `<title>Embedding page</title><style>body{margin:0}iframe{position:fixed;top:20vh;left:0;width:100vw;height:80vh;border:0}</style>
      <a href="http://localhost:${port}/start.html">To the start</a>
      <iframe src="http://127.0.0.1:${port}/frame.html"></iframe>`,
    "/frame.html": `<title>Frame</title><body style="margin:0"><textarea aria-label="Reply" style="width:100vw;height:100vh;border:0;background:#fdd"></textarea></body>`,
    "/reading.html": `<title>Reading page</title><style>body{margin:0}iframe{position:fixed;top:20vh;left:0;width:100vw;height:80vh;border:0}</style>
      <p>Inbox</p>
      <iframe src="http://127.0.0.1:${port}/body.html"></iframe>`,
    "/body.html": `<title>Body</title><body style="margin:0;display:grid;place-items:center;height:100vh"><p style="font:32px sans-serif;margin:0">The launch moves to Tuesday.</p></body>`,
  };
  const body = pages[request.url];
  response.writeHead(body ? 200 : 404, { "content-type": "text/html" });
  response.end(body ?? "missing");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const results = {};
const check = (name, ok, detail) => {
  results[name] = ok ? "ok" : `wrong: ${JSON.stringify(detail)}`;
};

const urlBecomes = (part) =>
  until(() => page().url().then((url) => url.includes(part) && url), { timeout: 3000 }).catch(() => page().url());

try {
  if (!(await tab().exists())) {
    await goto("/browser");
  } else {
    await goto("/browser", { newTab: true });
  }
  await omnibar.go(`http://localhost:${port}/page.html`);
  await page().see("To the start");
  await new Promise((resolve) => setTimeout(resolve, QUIET_MS));
  const offset = statSync(logFile).size;
  // The middle of the page is inside the frame.
  await page().click(undefined);
  const heard = await until(
    () => logSince(offset).split("\n").find((line) => line.includes("person input") && line.includes("type=mouseDown")) ?? null,
    { timeout: 3000 },
  ).catch(() => null);
  check("click in the frame is the person using the tab", Boolean(heard), logSince(offset).slice(0, 400));

  // Text put into the frame's field with no key pressed, as a paste or
  // dictation does: only the frame's own preload can say so.
  const typedAt = statSync(logFile).size;
  await page().type("pasted words");
  const edited = await until(
    () => logSince(typedAt).split("\n").find((line) => line.includes("page edited") && line.includes("from=page")) ?? null,
    { timeout: 3000 },
  ).catch(() => null);
  check("text put into the frame's field marks the page edited", Boolean(edited), logSince(typedAt).slice(0, 400));

  // Clicked links, so each page is a step back reaches.
  await page().click("To the start");
  await page().see("Start");
  await page().click("To the page");
  await page().see("To the start");
  await page().click(undefined, { button: "back" });
  const back = await urlBecomes("start.html");
  check("back over the frame", String(back).includes("start.html"), back);
  await page().click(undefined, { button: "forward" });
  const forward = await urlBecomes("page.html");
  check("forward over the frame", String(forward).includes("page.html"), forward);

  // A selection in the frame and the frame's text, as the window reads them.
  await goto("/browser", { newTab: true });
  await omnibar.go(`http://localhost:${port}/reading.html`);
  await page().see("Inbox");
  const targetId = await js(`(() => {
    const view = [...document.querySelectorAll("webview")].find((each) => { try { return each.getURL().includes("reading.html"); } catch { return false; } });
    // The partition is "persist:browser-route:" and the encoded target id (shared/browser.ts).
    const partition = view?.getAttribute("partition") ?? "";
    return partition.startsWith("persist:browser-route:") ? decodeURIComponent(partition.slice("persist:browser-route:".length)) : null;
  })()`);
  // The middle of the page is the frame's paragraph; three clicks select it.
  await page().click(undefined, { count: 3 });
  const words = await until(async () => {
    const read = await rpc("browser.readPageWords", { targetId });
    return read?.selection ? read : null;
  }, { timeout: 3000 }).catch(() => rpc("browser.readPageWords", { targetId }));
  check("a selection in the frame reaches a message", String(words?.selection).includes("Tuesday"), words);
  const { rows } = await rpc("workspace.chats.live.rows");
  const { id: chatId, sessionId } = await rpc("workspace.chats.byId", { id: rows.at(-1).id });
  const { stdout: text } = await rpc("workspace.debug.runBash", { chatId, command: `instrument window read ${targetId}`, sessionId });
  check(
    "the frame's text reaches an agent's read",
    text.includes(`[in a frame from 127.0.0.1:${port}]\nThe launch moves to Tuesday.`),
    text,
  );
} finally {
  server.close();
}

const wrong = Object.entries(results).filter(([, outcome]) => outcome !== "ok");
expect(wrong.length === 0, `embedded frame: ${JSON.stringify(wrong)}`);
return results;
