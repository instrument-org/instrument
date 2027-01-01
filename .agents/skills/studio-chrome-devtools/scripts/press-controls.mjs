// Presses every control on each screen, one at a time, and lists what moved in
// one frame, moved and came back, or showed for a moment and went.
//
//   scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/press-controls.mjs --quiet --allow-reload --workspace documents --as release --args '{"out":"<folder>","screens":["/scheduled"]}'
//
// Each control is scrolled into view and pressed with the mouse, and the place
// of everything with words, a picture or a field is read on every frame for
// `ms` (800) after. Three lists come of it, each entry with how many things
// did the same in the same frame and a few of their names:
//
//   snaps  went `minPx` (4) or more in one or two frames, with no slide
//   back   moved and ended where it began
//   blink  was not there at the press and was gone again within 450 ms
//
// It reports and judges nothing: a new screen replaces the old one at once,
// and a tooltip leaves. `worst` is the longest wait between two frames of a
// press; past about 50 the computer was busy, and the press is read again
// before it is believed. A development build is slow enough to show moments a
// person never sees, so film what it finds in a production build.
//
// `<out>/press.json` is rewritten after each screen. The run stops at `minutes`
// (8) and names the screens it did not finish in `unfinished`; pass `skip`, the
// `pressed` list of the file so far, to go on from there. Args: `screens`
// (addresses; every one `sweep-screens.mjs` walks when left out), `out`
// (required), `only` (a control's name, or part of one), `ms`, `minPx`,
// `minutes`, `skip`.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  SCREEN_HREFS,
  SETTINGS_HREFS,
} from "../../../../apps/studio/scripts/drive-routes.ts";
import { fail, sleep } from "./studio-app.mjs";

/** Controls that leave the app, sign out, restart it, or start a recording. */
const NEVER_PRESSED =
  /quit|restart|relaunch|sign (?:in|out)|uninstall|delete .*account|devtools|debug|record|dictate|microphone|open in|show in finder/i;

/** Runs in the page: reads where everything is on every frame between `start` and `stop`. */
function watchPlaces(minPx) {
  const ids = new WeakMap();
  let next = 1;
  const idOf = (element) => {
    if (!ids.has(element)) {
      ids.set(element, next++);
    }
    return ids.get(element);
  };
  const nameOf = (element) =>
    `${(element.getAttribute("aria-label") || element.textContent || "").trim().replaceAll(/\s+/g, " ").slice(0, 40)}<${element.tagName.toLowerCase()}>`;
  const placeOf = (element) => {
    const marks = [];
    for (let at = element; at && marks.length < 3; at = at.parentElement) {
      const mark =
        at.dataset.slot ??
        [...at.attributes].find(({ name }) =>
          /^data-(?!state|radix)/.test(name),
        )?.name;
      if (mark) {
        marks.push(mark);
      }
    }
    return marks.join(" < ");
  };
  const drawn = () => {
    const found = [];
    for (const element of document.querySelectorAll("body *")) {
      if (found.length > 1400) {
        break;
      }
      if (element.closest("[data-developer-strip], svg *")) {
        continue;
      }
      const isDrawn =
        ["IMG", "INPUT", "svg"].includes(element.tagName) ||
        [...element.childNodes].some(
          (node) => node.nodeType === Node.TEXT_NODE && node.data.trim(),
        );
      const box = isDrawn && element.getBoundingClientRect();
      if (
        box &&
        box.width >= 2 &&
        box.height >= 2 &&
        box.bottom >= 0 &&
        box.right >= 0 &&
        box.top <= innerHeight &&
        box.left <= innerWidth
      ) {
        found.push([element, box]);
      }
    }
    return found;
  };
  let run;
  const readFrame = () => {
    if (!run) {
      return;
    }
    const at = performance.now() - run.start;
    for (const [element, box] of drawn()) {
      const id = idOf(element);
      if (!run.things.has(id)) {
        run.things.set(id, {
          name: nameOf(element),
          places: [],
          where: placeOf(element),
        });
      }
      run.things.get(id).places.push({ at, x: box.left, y: box.top });
    }
    run.frames.push(at);
  };
  // Read once the frame is drawn: what a `ResizeObserver` moves is moved
  // after the frame's callbacks, and before it is drawn.
  const { port1, port2 } = new MessageChannel();
  port1.addEventListener("message", readFrame);
  port1.start();
  const frame = () => {
    if (!run) {
      return;
    }
    port2.postMessage(undefined);
    requestAnimationFrame(frame);
  };
  const readOne = ({ name, places, where }, frames) => {
    const [first] = places;
    const last = places.at(-1);
    const away = ({ x, y }) => Math.hypot(x - first.x, y - first.y);
    let most = { px: 0 };
    let traveled = 0;
    let moves = 0;
    for (const [index, place] of places.entries()) {
      const before = places[index - 1] ?? place;
      const by = [place.x - before.x, place.y - before.y];
      const px = Math.hypot(...by);
      traveled += px;
      moves += px > 0.6 ? 1 : 0;
      if (px > most.px) {
        most = { at: Math.round(place.at), by: by.map(Math.round), px };
      }
    }
    const wasThere = first.at <= frames[1];
    const thing = { ...most, name, where };
    if (!wasThere) {
      const ms = Math.round(last.at - first.at);
      return last.at < frames.at(-3) && ms < 450
        ? { kind: "blink", thing: { at: Math.round(first.at), ms, name, where } }
        : undefined;
    }
    if (away(last) < 1) {
      return Math.max(...places.map(away)) >= 3
        ? { kind: "back", thing }
        : undefined;
    }
    return most.px >= minPx && most.px / traveled > 0.6 && moves <= 3
      ? { kind: "snaps", thing }
      : undefined;
  };
  const together = (things) => {
    const groups = new Map();
    for (const { at, by, ms, name, where } of things) {
      const key = `${by ?? ms}@${Math.round(at / 34)}`;
      const group = groups.get(key) ?? { at, by, count: 0, ms, names: [], where };
      group.count++;
      if (group.names.length < 4) {
        group.names.push(name);
      }
      groups.set(key, group);
    }
    return [...groups.values()];
  };
  window.__pressControls = {
    start() {
      run = { frames: [], start: performance.now(), things: new Map() };
      frame();
    },
    stop() {
      const { frames, things } = run;
      run = undefined;
      const read = [...things.values()]
        .map((thing) => readOne(thing, frames))
        .filter(Boolean);
      const of = (kind) =>
        together(read.filter((each) => each.kind === kind).map((each) => each.thing));
      return {
        back: of("back"),
        blink: of("blink"),
        snaps: of("snaps"),
        worst: Math.round(
          Math.max(0, ...frames.slice(1).map((at, index) => at - frames[index])),
        ),
      };
    },
  };
}

/** Runs in the page: the controls a person could press, or, given a name, where that one is once it is in view. */
function controls(name) {
  const nameOf = (element) =>
    (element.getAttribute("aria-label") || element.textContent || "")
      .trim()
      .replaceAll(/\s+/g, " ")
      .slice(0, 60);
  const all = [
    ...document.querySelectorAll(
      "button, summary, a[href], [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=combobox]",
    ),
  ].filter(
    (element) =>
      !element.disabled &&
      !element.closest("[data-developer-strip], [inert]") &&
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      element.getBoundingClientRect().width >= 6,
  );
  if (name === undefined) {
    return all.map((element) => {
      const { x, y } = element.getBoundingClientRect();
      return { name: nameOf(element), spot: `${Math.round(x)},${Math.round(y)}` };
    });
  }
  const element = all.find((each) => nameOf(each) === name);
  if (!element) {
    return;
  }
  element.scrollIntoView({ block: "nearest" });
  const box = element.getBoundingClientRect();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const hit = document.elementFromPoint(x, y);
  return hit && (element.contains(hit) || hit.contains(element))
    ? { x, y }
    : undefined;
}

export default async (app, args = {}) => {
  if (!args.out) {
    fail('press-controls.mjs needs a folder: --args \'{"out":"<folder>"}\'');
  }
  const { js, press, size } = app.words;
  const screens = args.screens ?? [...SCREEN_HREFS, ...SETTINGS_HREFS];
  const stopAt = Date.now() + (args.minutes ?? 8) * 60_000;
  const pressed = new Set(args.skip);
  /** Controls by name and place: one at the same place on an earlier screen is the window's own, pressed there. */
  const seenOnAnother = new Set();
  const findings = [];
  const unreached = [];
  const unfinished = [];
  mkdirSync(args.out, { recursive: true });
  await size(1240, 840);

  const up = () =>
    js(
      () =>
        JSON.stringify(
          window.__studioDrive
            .look()
            .groups.filter((group) => group.isUp)
            .map(({ sides }) =>
              sides.map(({ tabs }) => tabs.find((tab) => tab.isUp)?.address),
            ),
        ) + Boolean(document.querySelector("[role=dialog], [role=menu], [role=listbox]")),
    );
  const mouse = (type, { x, y }) =>
    app.cdp.send("Input.dispatchMouseEvent", {
      button: type === "mouseMoved" ? "none" : "left",
      clickCount: type === "mouseMoved" ? 0 : 1,
      type,
      x,
      y,
    });

  for (const screen of screens) {
    const open = async () => {
      await app.goto(screen);
      await sleep(700);
      await js(watchPlaces, args.minPx ?? 4);
    };
    try {
      await open();
    } catch (error) {
      findings.push({ error: String(error).slice(0, 200), screen });
      continue;
    }
    const found = (await js(controls))
      .map((control) => ({ ...control, chrome: `${control.name}@${control.spot}` }))
      .filter(({ chrome, name }) => name && !seenOnAnother.has(chrome))
      .filter(({ name }) => !NEVER_PRESSED.test(name))
      .filter(({ name }) => !args.only || name.includes(args.only));
    for (const { chrome } of found) {
      seenOnAnother.add(chrome);
    }
    for (const name of new Set(found.map((control) => control.name))) {
      const key = `${screen} ${name}`;
      if (pressed.has(key)) {
        continue;
      }
      if (Date.now() > stopAt) {
        unfinished.push(screen);
        break;
      }
      try {
        const at = await js(controls, name);
        if (!at) {
          unreached.push(key);
          continue;
        }
        pressed.add(key);
        const before = await up();
        await mouse("mouseMoved", at);
        await sleep(260);
        await js(() => window.__pressControls.start());
        await sleep(50);
        await mouse("mousePressed", at);
        await mouse("mouseReleased", at);
        await sleep(args.ms ?? 800);
        const seen = await js(() => window.__pressControls.stop());
        const isElsewhere = (await up()) !== before;
        if (seen.snaps.length + seen.back.length + seen.blink.length > 0) {
          findings.push({ isElsewhere, press: name, screen, ...seen });
        }
        if (isElsewhere) {
          await press("Escape").catch(() => {});
          await open();
        }
      } catch (error) {
        findings.push({ error: String(error).slice(0, 200), press: name, screen });
        await open().catch(() => {});
      }
    }
    writeFileSync(
      path.join(args.out, "press.json"),
      JSON.stringify({ findings, pressed: [...pressed], unfinished, unreached }, null, 1),
    );
  }
  return {
    findings: findings.length,
    pressed: pressed.size,
    unfinished,
    unreached: unreached.length,
  };
};
