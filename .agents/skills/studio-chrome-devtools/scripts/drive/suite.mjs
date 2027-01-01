// The words, checked against a real instance: boots one of its own off
// screen (documents fixture, rebuilt fresh), runs each check in order with a
// hard time limit, prints one line per check, and stops the instance.
// On demand, not in CI: it takes about a minute once booted.
//
//   node .agents/skills/studio-chrome-devtools/scripts/drive/suite.mjs [--keep] [--only <name>]
//
// --keep leaves the instance running for a look afterward (stop it with
// `studio-drive.mjs stop --workspace documents --as words-suite`).

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { connect } from "../studio-app.mjs";
import { createWords } from "./words.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const DRIVE = path.join(here, "..", "studio-drive.mjs");
const FLAGS = ["--workspace", "documents", "--as", "words-suite"];
const CHECK_MS = 60_000;
const keep = process.argv.includes("--keep");
const only = process.argv.includes("--only")
  ? process.argv[process.argv.indexOf("--only") + 1]
  : undefined;

const scratch = path.join(tmpdir(), "instrument-studio-drive", "suite");
rmSync(scratch, { force: true, recursive: true });
mkdirSync(scratch, { recursive: true });
const csv = path.join(scratch, "budget.csv");
writeFileSync(csv, "month,amount\nJanuary,10\n");

/** A page of its own on loopback, so no check depends on the network. */
const site = createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end(
    request.url === "/next"
      ? "<title>Next page</title><h1>Arrived</h1>"
      : `<title>Suite page</title><h1>Suite page</h1>
         <label>Note <input aria-label="Note"></label>
         <button onclick="document.querySelector('h1').textContent = 'Pressed'">Press me</button>
         <a href="/next">Onward</a>`,
  );
});
await new Promise((resolve) => {
  site.listen(0, "127.0.0.1", resolve);
});
const siteURL = `http://127.0.0.1:${site.address().port}/`;

const assert = (value, message) => {
  if (!value) {
    throw new Error(`Expected ${message}`);
  }
};

const checks = [
  ["state names the window", async (w) => {
    const text = await w.state();
    assert(text.includes("groups:") && text.includes('textbox "Talk to Instrument"'), `the summary and the composer in:\n${text}`);
  }],
  ["press opens a tab, tab().close() closes it", async (w) => {
    const before = (await w.tabs()).length;
    await w.press("Meta+t");
    assert((await w.tabs()).length === before + 1, "one more tab after Meta+t");
    await w.tab().close();
    assert((await w.tabs()).length === before, "the tab closed");
  }],
  ["menu bar items split and join a group", async (w) => {
    await w.menu("New Tab in Split");
    assert(await w.side("right").exists(), "a right side");
    await w.side("right").button("Close Split").click();
    assert(!(await w.side("right").exists()), "the split closed");
  }],
  ["composer types, reads and clears", async (w) => {
    await w.composer.type("draft words");
    assert((await w.composer.text()).includes("draft words"), "the typed words in the composer");
    await w.composer.clear();
    assert(!(await w.composer.text()).trim(), "an empty composer");
  }],
  ["paste leaves the clipboard alone", async (w) => {
    await w.composer.click();
    await w.paste("pasted words");
    assert((await w.composer.text()).includes("pasted words"), "the pasted words");
    await w.composer.clear();
  }],
  ["command menu searches and opens a chat", async (w) => {
    await w.commandMenu.search("Red and blue");
    const rows = await w.commandMenu.rows();
    assert(rows.some((row) => row.includes("Red and blue squares PDF")), `the chat among ${rows.join(" | ")}`);
    await w.commandMenu.pick("Red and blue squares PDF");
    assert((await w.chat().id()) === "red-and-blue-squares", "the chat up");
  }],
  ["a group's row and a tab's menu read and close", async (w) => {
    const groupItems = await w.group("Red and blue squares PDF").menu();
    assert(groupItems.length > 2, `items in the group's menu: ${groupItems}`);
    await w.press("Meta+t");
    const tabItems = await w.tab().menu();
    assert(tabItems.some((item) => item.startsWith('Close')), `Close in the tab's menu: ${tabItems}`);
  }],
  ["settings open and a switch flips back", async (w) => {
    await w.settings.open();
    await w.see("General");
    const toggle = w.find("switch").nth(0);
    const was = await toggle.isOn();
    await toggle.click();
    assert((await toggle.isOn()) !== was, "the switch flipped");
    await toggle.click();
    assert((await toggle.isOn()) === was, "the switch back");
    await w.tab().close();
  }],
  ["a page's file picker and a folder picker are answered", async (w) => {
    await w.press("Meta+t");
    await w.composer.button("Add to this message").click();
    await w.menu("Attach files");
    assert(await w.dialog.isOpen(), "the file picker held");
    await w.dialog.choose(csv);
    await w.see("budget.csv");
    await w.composer.button("Add to this message").click();
    await w.menu("Add a folder");
    assert((await w.dialog.text()).includes("Open"), "a system open dialog");
    await w.dialog.cancel();
    assert(!(await w.dialog.isOpen()), "the dialog answered");
    await w.tab().close();
    // Says the attached file is kept as a draft, over the tab strip the next checks press.
    await w.toast.button("Close toast").click();
  }],
  ["a web page is clicked, typed into and its menu read", async (w) => {
    await w.press("Meta+t");
    await w.omnibar.go(siteURL);
    const page = w.page();
    await page.see("Suite page");
    await page.click("Press me");
    await page.see("Pressed");
    await page.click("Note");
    await page.type("hi");
    assert((await page.eval("document.querySelector('input').value")) === "hi", "the typed note");
    const items = await page.menu("Onward");
    assert(items.some((item) => item.startsWith("Open Link")), `link items: ${items}`);
    await page.click("Onward");
    await page.see("Arrived");
    assert((await page.url()).endsWith("/next"), "the next page");
    assert((await w.omnibar.text()).includes("/next"), "the omnibar's address");
  }],
  ["goto opens a web page and a setting, and refuses what is neither", async (w) => {
    await w.goto(siteURL, { newTab: true });
    assert((await w.page().text()).includes("Suite page"), "the page, with no wait written");
    assert((await w.page().eval((tag) => document.querySelectorAll(tag).length, "h1")) === 1, "a function called in the page");
    await w.goto("instrument://settings/general", { newTab: true });
    await w.see("General");
    for (const address of ["instrument://settings/nowhere", "chats"]) {
      const error = await w.goto(address).then(() => undefined, (failure) => failure);
      assert(error, `${address} refused`);
    }
    await w.tab().close();
    await w.tab().close();
  }],
  ["the composer and the page are found on the other side of a split", async (w) => {
    await w.menu("New Tab Group");
    await w.goto(siteURL);
    await w.menu("New Tab in Split");
    await w.composer.click();
    assert((await w.page().title()) === "Suite page", "the page beside the composer");
    await w.page().click("Press me");
    assert((await w.keyboard()) === null || !(await w.keyboard()).includes("Talk to"), "the keyboard in the page");
    await w.composer.type("beside a page");
    assert((await w.composer.text()).includes("beside a page"), "the composer beside the page");
    await w.composer.clear();
    await w.side("right").button("Close Split").click();
    await w.tab().close();
  }],
  ["until takes a throw as not yet, and stops for a mistake", async (w) => {
    let tries = 0;
    const value = await w.until(() => {
      if (++tries < 3) throw new Error("not yet");
      return tries;
    });
    assert(value === 3, "the first try that did not throw");
    const failureOf = (check) => w.until(check, { timeout: 400 }).then(() => "", (error) => error.message);
    assert((await failureOf(() => { throw new Error("still not"); })).includes("still not"), "the last error in the failure");
    const startedAt = Date.now();
    await w.until(() => missingName, { timeout: 20_000 }).catch(() => {});
    assert(Date.now() - startedAt < 5000, "a misspelled name ended it at once");
  }],
  ["rpc reads a live route, and a wrong one names those near it", async (w) => {
    const { rows } = await w.rpc("workspace.chats.live.rows");
    assert(rows.some((row) => row.id === "red-and-blue-squares"), "the seeded chat among the rows");
    const error = await w.rpc("workspace.chats.list").then(() => undefined, (failure) => failure);
    assert(error?.message.includes("workspace.chats.live.rows"), `the real routes in: ${error?.message}`);
  }],
  ["bash with no chat up runs in one", async (w) => {
    await w.press("Meta+t");
    assert(JSON.parse(run(["bash", "echo hi"], 60_000)).stdout === "hi\n", "the command's output");
    await w.tab().close();
  }],
  ["a tab is dragged onto another group", async (w) => {
    await w.menu("New Tab Group");
    await w.omnibar.go(siteURL);
    await w.press("Meta+t");
    const other = (await w.groups()).find((group) => !group.isUp);
    const count = async () => (await w.groups()).find((group) => group.id === other.id).sides.flatMap((side) => side.tabs).length;
    const before = await count();
    const { during } = await w.drag(w.tab("Suite page")).into(w.group(other.name));
    assert(during?.held?.kind === "tab", `a tab held on the way, got ${JSON.stringify(during)}`);
    assert((await count()) === before + 1, `the tab in "${other.name}"`);
  }],
  ["files dropped on the composer attach", async (w) => {
    await w.press("Meta+t");
    await w.dropFiles([csv]).on(w.composer);
    await w.see("budget.csv");
    await w.tab().close();
  }],
  ["a stand-in model answers a chat", async (w) => {
    const stub = await w.model.replies(["The stand-in says hello."]);
    await w.press("Meta+t");
    await w.composer.send("Say hello");
    await w.chat().idle();
    await w.see("The stand-in says hello.");
    assert(stub.requests.some((each) => each.kind === "turn"), "an agent turn asked of the stand-in");
  }],
  ["the window's look: theme, size, sidebar, pictures", async (w) => {
    await w.theme("light");
    assert((await w.look()).theme === "light", "the light theme");
    await w.theme("dark");
    const sized = await w.size(1100, 760);
    assert(sized.width === 1100, "the window resized");
    await w.size(1240, 840);
    const edge = await w.sidebar.width(320);
    assert(Math.abs(edge.x - 320) < 12, `the sidebar edge near 320, at ${edge.x}`);
    await w.sidebar.toggle();
    assert(!(await w.sidebar.isOpen()), "the sidebar hidden");
    await w.sidebar.toggle();
    const file = await w.shot(path.join(scratch, "window.png"));
    const part = await w.composer.shot(path.join(scratch, "composer.png"));
    assert(file && part, "both pictures");
    const frames = await w.burst(() => w.press("Meta+t"), { dir: path.join(scratch, "burst"), every: 60 });
    assert(frames.length >= 2, `frames while a tab opened: ${frames.length}`);
  }],
  ["a second window is driven with its own words", async (w) => {
    const before = (await w.windows()).length;
    await w.menu("New Window");
    await w.until(async () => (await w.windows()).length > before, { label: "a second window" });
    const other = await w.window(0);
    const text = await other.state();
    assert(text.includes("groups:"), "the other window's state");
    await other.menu("Close Window");
    await w.until(async () => (await w.windows()).length === before, { label: "back to one window" });
  }],
  ["a toast is read and its button pressed", async (w) => {
    const shows = (words) => w.until(async () => (await w.toast()).some((text) => text.startsWith(words)), { label: `a toast that says ${words}` });
    await w.group("Red and blue squares PDF").menu("Archive");
    await shows("Archived");
    assert((await w.state()).includes("toast: Archived"), "the toast in the window's state");
    assert((await w.toast().text()).startsWith("Archived"), "the toast as one text");
    await w.toast.button("Undo").click();
    await shows("Unarchived");
  }],
  ["a disabled control refuses a click, and force presses it anyway", async (w) => {
    await w.press("Meta+t");
    await w.composer.clear();
    const message = await w.button("Send").click({ timeout: 300 }).then(() => "it clicked", (error) => error.message);
    assert(message.startsWith('button "Send" is disabled'), `a refusal, got:\n${message.slice(0, 200)}`);
    await w.button("Send").click({ force: true });
    // One that is enabled a moment later is waited for.
    await w.js(() => {
      const late = Object.assign(document.createElement("button"), { disabled: true, id: "late", onclick: () => late.remove(), textContent: "Late one" });
      late.style.cssText = "position:fixed;top:300px;left:300px;z-index:9999";
      document.body.append(late);
      setTimeout(() => (late.disabled = false), 400);
    });
    await w.button("Late one").click();
    assert(!(await w.button("Late one").exists()), "the press reached it once it was enabled");
  }],
  ["the wheel scrolls what is under it, in the window and in a web page", async (w) => {
    await w.press("Meta+t");
    await w.js(() => {
      const box = Object.assign(document.createElement("div"), { ariaLabel: "Wheel box", id: "wheel-box", role: "region" });
      box.style.cssText = "position:fixed;top:200px;left:300px;width:400px;height:200px;z-index:9999;display:flex";
      const side = (style) => `<div style="flex:1;overflow:auto;${style}">${'<div style="height:200px;width:900px;scroll-snap-align:start"></div>'.repeat(8)}</div>`;
      box.innerHTML = side("") + side("scroll-snap-type:y mandatory");
      document.body.append(box);
    });
    const box = w.find("region", "Wheel box");
    const rests = [await box.wheel(120, { at: [0.25, 0.5], dx: 70 }), await box.wheel(150, { at: [0.75, 0.5] }), await box.wheel(-50, { at: [0.25, 0.1] }), await box.wheel(-500, { at: [0.75, 0.5] }), await box.wheel(-50, { at: [0.75, 0.5] })];
    await w.js(() => document.querySelector("#wheel-box").remove());
    // The right side glides on to its next 200 px after the turn, and its last turn has nowhere to go.
    const wanted = [{ left: 70, top: 120 }, { left: 0, top: 200 }, { left: 70, top: 70 }, { left: 0, top: 0 }, null];
    assert(JSON.stringify(rests) === JSON.stringify(wanted), `each side at rest, got: ${JSON.stringify(rests)}`);
    await w.goto(siteURL);
    await w.page().eval("document.body.style.height = '5000px'");
    await w.find("Iframe").wheel(300);
    assert((await w.page().eval("scrollY")) === 300, "the page scrolled");
  }],
  ["source names where a thing, words and a menu's item are written", async (w) => {
    await w.press("Meta+t");
    const send = await w.button("Send").source();
    assert(/^apps\/studio\/src\/client\/components\/ui\/button\.tsx:\d+ /.test(send) && /prompt-input\.tsx:\d+ {2}in PromptInput {2}`<Button /.test(send), `the button and who wrote it, got:\n${send}`);
    const words = (await w.source("How can I help?")).split("\n");
    assert(/new-chat-view\.tsx:\d+ .*How can I help/.test(words[0]) && /in NewChatView {2}`<NewChatIntro/.test(words[1]), `the line with the words, then the component's own, got:\n${words.join("\n")}`);
    await w.button("Add to this message").click();
    const photos = await w.item("Attach photos").source();
    assert(/composer-add-menu\.tsx:\d+ {2}in ComposerAddMenu/.test(photos), `the menu that wrote the item, got:\n${photos}`);
    await w.press("Escape");
  }],
  ["a run that fails says what its press hit and what led there, and one that works says nothing of it", async (w) => {
    await w.press("Meta+t");
    await w.js(() => {
      const runaway = Object.assign(document.createElement("button"), { id: "runaway", textContent: "Runaway" });
      runaway.style.cssText = "position:fixed;top:300px;left:300px;width:120px;height:40px;z-index:9999";
      runaway.onpointerdown = () => (runaway.style.top = "200px");
      document.body.append(runaway);
    });
    const went = run(["run", "-e", 'await press("Escape"); return look().then(() => "done")'], 60_000);
    assert(!/The last press|Until then/.test(went), `nothing extra, got:\n${went}`);
    let failure = "";
    try {
      run(["run", "-e", 'await button("Runaway").click();\nawait see("Never there", { timeout: 300 })'], 60_000);
    } catch (error) {
      failure = `${error.stdout}${error.stderr}`;
    }
    await w.js(() => document.querySelector("#runaway").remove());
    assert(/The last press, at \d+,\d+, went down on button "Runaway" \(120×40 at 300,300\); that had moved to 300,200 \(100 px up\)/.test(failure), `where the press went, got:\n${failure.slice(-900)}`);
    assert(/Until then:\n[\s\S]*press on button "Runaway"/.test(failure), `what led there, got:\n${failure.slice(-900)}`);
  }],
  ["a miss names what is there instead", async (w) => {
    let message = "";
    try {
      await w.button("Sned").click({ timeout: 300 });
    } catch (error) {
      message = error.message;
    }
    assert(/No button "Sned"/.test(message) && /Nearest: button "Send"/.test(message) && /Picture: /.test(message), `a useful miss, got:\n${message.slice(0, 400)}`);
  }],
];

const run = (args, timeout) =>
  execFileSync(process.execPath, [DRIVE, ...args, ...FLAGS], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
  });

let failed = 0;
let ran = 0;
const startedAt = Date.now();
try {
  run(["stop"], 60_000);
  const bootAt = Date.now();
  run(["boot", "--purpose", "words suite", "--fresh"], 300_000);
  console.log(`booted in ${((Date.now() - bootAt) / 1000).toFixed(1)} s`);

  for (const [name, check] of checks) {
    if (only && !name.includes(only)) continue;
    ran++;
    const app = await connect({ workspace: "documents@words-suite" });
    const { begin, end, words } = createWords(app);
    await begin();
    const checkAt = Date.now();
    let outcome = "ok";
    try {
      await Promise.race([
        check(words),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error(`took over ${CHECK_MS / 1000} s`)), CHECK_MS).unref();
        }),
      ]);
    } catch (error) {
      failed++;
      outcome = `FAILED: ${error.message.split("\n").slice(0, 12).join("\n    ")}`;
    } finally {
      await end();
      app.close();
    }
    console.log(`${outcome === "ok" ? "✓" : "✗"} ${name}  ${((Date.now() - checkAt) / 1000).toFixed(1)} s${outcome === "ok" ? "" : `\n    ${outcome}`}`);
  }
} finally {
  site.close();
  if (!keep) {
    run(["stop"], 60_000);
  }
}
console.log(`${ran - failed} of ${ran} passed in ${((Date.now() - startedAt) / 1000).toFixed(0)} s`);
process.exitCode = failed ? 1 : 0;
