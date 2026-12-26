// What both proofs check of the rig itself, with no model and no click: the
// app runs with its built-in skills and without this Mac's location, and the
// windows macOS would draw for Save As…, Share… and Print… are answered with
// none of them on the screen. Each window is asked for in the app's own page,
// through the function or route its menu item runs.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/** A picture of one pixel. */
const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

/**
 * `call` and `check` are the proof's own, `main` runs code in the app's main
 * process and `own` is the statement there that names the tester's window.
 */
export async function proveRig({ booted, call, check, checkout, home, main, own }) {
  const inApp = (code) =>
    main(
      `${own} return own.executeJavaScript(${JSON.stringify(`(async () => {
        const load = (file) => import(performance.getEntriesByType("resource").map((entry) => entry.name)
          .find((name) => new URL(name).pathname.endsWith(file)) ?? file);
        const { rpcClient } = await load("/client/rpc/client.ts");
        ${code}
      })()`)}, true);`,
    );

  const registry = path.join(checkout, "registry");
  const skills = await inApp("return (await rpcClient.workspace.skill.list.call()).map((each) => each.path);");
  const builtIn = skills.filter((each) => each.startsWith(`${registry}/`)).length;
  check("the app has its built-in skills", builtIn > 0, `${builtIn} of ${skills.length} skills`);
  const logs = path.join(checkout, "apps/studio/.logs");
  const skipped = readdirSync(logs)
    .filter((name) => name.endsWith("Z.jsonl"))
    .flatMap((name) => readFileSync(path.join(logs, name), "utf8").split("\n"))
    .filter((line) => line.includes("Skipping the skills") && JSON.parse(line).time >= booted);
  check("the app's log skips no skills", skipped.length === 0, skipped[0]);
  check(
    "the app is told no location",
    (await inApp("return rpcClient.approximateLocation.get.call();")) === null,
  );

  const pid = await main("return process.pid;");
  /** The windows on the real screen, looked for over the three seconds after `ask`. */
  const shownBy = async (ask) => {
    const answer = await ask();
    const shown = new Set();
    for (const until = Date.now() + 3000; Date.now() < until; ) {
      for (const line of execFileSync(process.env.FRT_ONSCREEN_BIN, [String(pid)], { encoding: "utf8" }).split("\n")) {
        if (line) shown.add(line);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { answer, shown: [...shown] };
  };
  const picture = path.join(home, "Pictures", `proof ${Date.now().toString(36)}.png`);
  writeFileSync(picture, Buffer.from(PICTURE, "base64"));
  const name = path.basename(picture);
  const saved = path.join(home, "Downloads", name);
  const saveAs = await shownBy(() =>
    inApp(`const { downloadFile } = await load("/client/lib/file-actions.ts");
      const { getComputerFileUrl } = await load("/client/lib/computer-file-url.ts");
      const hostPath = ${JSON.stringify(picture)};
      await downloadFile({ filename: ${JSON.stringify(name)}, hostPath, url: getComputerFileUrl({ hostPath }) });`),
  );
  check("Save As… put nothing on the screen", saveAs.shown.length === 0, saveAs.shown.join("; "));
  check(
    "Save As… saved the file in the stand-in home",
    existsSync(saved) && readFileSync(saved).equals(readFileSync(picture)),
    saved,
  );
  check("the tester is told of the save window", (await call("look")).includes(`offering to save "${name}"`));

  const share = await shownBy(() =>
    inApp(`await rpcClient.utils.shareFiles.call({ paths: [${JSON.stringify(picture)}] });`),
  );
  check("Share… put nothing on the screen", share.shown.length === 0, share.shown.join("; "));
  check("the tester is told of the share menu", (await call("look")).includes("share menu opened"));

  const print = await shownBy(() =>
    inApp(`return rpcClient.utils.printFile.call({ filepath: ${JSON.stringify(picture)} });`),
  );
  check("Print… was answered as canceled", print.answer === "canceled", JSON.stringify(print.answer));
  check("the tester is told of the print window", (await call("look")).includes("print window opened"));

  rmSync(saved);
  rmSync(picture);
}
