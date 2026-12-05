// Looks for flicker in the app window: a region that changes and comes back
// as it was a moment later, and an area that drops to the window's bare
// background and fills again. It drives a running instance through opening a
// new tab, opening a chat in a new tab, switching tabs, opening and switching
// tab groups, and a long Markdown reply streaming, and reads every frame the
// window drew meanwhile.
//
//   node studio-drive.mjs run flicker.mjs --quiet --clean-room flicker --args '{"out":"<folder>"}'
//
// The frames are a CDP screencast of the window (`Page.startScreencast`, half
// size), which sends each frame the compositor draws with its time. The
// driver's `burst` takes a picture every 50 ms, three frames apart, so it
// would miss a flash of one or two.
//
// Each frame is cut into cells of 20 px. A cell flickers when it held one
// look for `stableMs` (150), left it, and is back at that look within
// `backWithinMs` (400) to hold it again. A cell is bare when it held a look
// that was not the window's background, was the background for under
// `backWithinMs`, and then held another look. Frames with at least
// `minCells` (2) such cells are a finding's, and neighbors in time are one
// finding. Each finding is saved as three pictures in `out`, the frame before
// it, its worst frame and the frame after it, and reported with when it began, how long it
// lasted, its largest area and the box around it.
//
// What it cannot tell from flicker: anything meant to pulse and settle within
// the window (a mark that blinks once), which the pictures show. A caret's
// blink and a spinner are outside it: one holds each look too long, the
// other holds none.
//
// The reply streams from the stand-in model (`model.replies` with `paceMs`),
// a word every `paceMs` (25), and is watched with the transcript no longer
// following it, so the paragraphs that have arrived stand still. Args: `out` (a folder for the pictures,
// required), `rounds` (3) of each switch, `stableMs`, `backWithinMs`,
// `minCells`, `paceMs`, `only` (action names to run).
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { sleep } from "./studio-app.mjs";
import { answer, decodePng } from "./tab-feel.mjs";

/** A cell's side, in frame pixels; a frame is half the window's size. */
const CELL = 10;

const REPLY = [
  "# Lighthouses",
  ...Array.from({ length: 3 }, (_, section) =>
    [
      `## Part ${section + 1}`,
      "A lighthouse marks a coast for ships at night. ".repeat(12),
      "- a lamp\n- a lens that turns\n- a keeper, once\n",
      "The light of each one flashes in a pattern of its own, so a sailor can tell which coast is near. ".repeat(6),
      "```js\nconst flashes = [2, 1, 2];\nfor (const flash of flashes) console.log(flash);\n```",
      "| Light | Height | Range |\n| --- | --- | --- |\n| North | 40 m | 20 nmi |\n| South | 28 m | 16 nmi |\n",
    ].join("\n\n"),
  ),
].join("\n\n");

/** Each cell's mean color, three numbers a cell. */
function cellsOf(picture) {
  const columns = Math.floor(picture.width / CELL);
  const rows = Math.floor(picture.height / CELL);
  const means = new Float32Array(columns * rows * 3);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const sum = [0, 0, 0];
      // Every other pixel is enough for a mean.
      for (let y = 0; y < CELL; y += 2) {
        for (let x = 0; x < CELL; x += 2) {
          const pixel = picture.at(column * CELL + x, row * CELL + y);
          sum[0] += pixel[0];
          sum[1] += pixel[1];
          sum[2] += pixel[2];
        }
      }
      const at = (row * columns + column) * 3;
      const count = (CELL / 2) ** 2;
      means[at] = sum[0] / count;
      means[at + 1] = sum[1] / count;
      means[at + 2] = sum[2] / count;
    }
  }
  return { columns, means, rows };
}

/**
 * The frames' findings. `frames` are `{ at, cells }` in order, `background`
 * the window's bare color. Exported for a check with made-up frames.
 */
export function findFlicker(
  frames,
  { background, backWithinMs = 400, columns, minCells = 2, stableMs = 150 },
) {
  const cellCount = frames[0] ? frames[0].cells.length / 3 : 0;
  const far = (a, aAt, b, bAt, by) =>
    Math.abs(a[aAt] - b[bAt]) > by ||
    Math.abs(a[aAt + 1] - b[bAt + 1]) > by ||
    Math.abs(a[aAt + 2] - b[bAt + 2]) > by;
  // Per frame, the cells flagged in it and how.
  const flagged = frames.map(() => []);
  const endAt = frames.at(-1)?.at ?? 0;
  for (let cell = 0; cell < cellCount; cell += 1) {
    const at = cell * 3;
    // The cell's looks in turn: a run of frames within a little of its first.
    const runs = [];
    frames.forEach((frame, index) => {
      const run = runs.at(-1);
      if (!run || far(frame.cells, at, frames[run.from].cells, at, 4)) {
        runs.push({ from: index });
      }
    });
    if (runs.length < 3) {
      continue;
    }
    runs.forEach((run, index) => {
      run.began = frames[run.from].at;
      run.ended = runs[index + 1] ? frames[runs[index + 1].from].at : endAt;
      run.isBare = !far(frames[run.from].cells, at, background, 0, 5);
      run.holds = run.ended - run.began >= stableMs || index === runs.length - 1;
    });
    for (let index = 0; index < runs.length - 2; index += 1) {
      const held = runs[index];
      if (held.ended - held.began < stableMs) {
        continue;
      }
      for (let next = index + 1; next < runs.length; next += 1) {
        const run = runs[next];
        if (run.began - held.ended > backWithinMs) {
          break;
        }
        if (next === index + 1) {
          continue;
        }
        const between = runs.slice(index + 1, next);
        const isBack =
          run.holds &&
          !far(frames[run.from].cells, at, frames[held.from].cells, at, 3);
        const isBare =
          run.holds &&
          !held.isBare &&
          !run.isBare &&
          between.every((each) => each.isBare);
        if (isBack || isBare) {
          for (let frame = between[0].from; frame < run.from; frame += 1) {
            flagged[frame].push({ cell, isBare: between.every((each) => each.isBare) });
          }
          index = next - 1;
          break;
        }
      }
    }
  }
  const findings = [];
  let open;
  flagged.forEach((cells, index) => {
    if (cells.length < minCells) {
      open = undefined;
      return;
    }
    if (!open) {
      open = { bareCells: 0, cells: 0, frames: [], from: index, worst: index };
      findings.push(open);
    }
    open.frames.push(index);
    const bare = cells.filter((each) => each.isBare).length;
    open.bareCells = Math.max(open.bareCells, bare);
    if (cells.length > open.cells) {
      open.cells = cells.length;
      open.worst = index;
      const xs = cells.map((each) => each.cell % columns);
      const ys = cells.map((each) => Math.floor(each.cell / columns));
      open.box = {
        height: Math.max(...ys) - Math.min(...ys) + 1,
        width: Math.max(...xs) - Math.min(...xs) + 1,
        x: Math.min(...xs),
        y: Math.min(...ys),
      };
    }
  });
  return findings;
}

export default async (app, args = {}) => {
  const { cdp, words } = app;
  if (!args.out) {
    throw new Error('flicker.mjs needs a folder for its pictures: --args \'{"out":"<folder>"}\'');
  }
  mkdirSync(args.out, { recursive: true });
  const rounds = args.rounds ?? 3;
  const wanted = (name) => !args.only || args.only.includes(name);
  const say = (line) => {
    console.error(`flicker: ${line}`);
  };
  const send = (method, params) =>
    answer(`CDP ${method}`, cdp.send(method, params));
  const inWindow = (name, expression) => answer(name, app.eval(expression));
  const word = (name, promise, ms) => answer(name, promise, ms);

  const kept = { frames: [], isKept: false };
  const stopHearing = cdp.on((message) => {
    if (message.method !== "Page.screencastFrame") {
      return;
    }
    const { data, metadata, sessionId } = message.params;
    if (kept.isKept) {
      kept.frames.push({ at: metadata.timestamp * 1000, data });
    }
    cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
  });

  // The window's bare color as the screen has it, whatever notation its
  // stylesheet gives it in.
  const background = await inWindow(
    "the window's background",
    `(() => {
      const context = Object.assign(document.createElement("canvas"), { height: 1, width: 1 }).getContext("2d");
      context.fillStyle = getComputedStyle(document.body).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    })()`,
  );
  const size = await inWindow(
    "the window's size",
    "({ height: innerHeight, width: innerWidth })",
  );

  const report = { actions: {}, background, out: args.out, window: size };
  /** Runs `act` with every frame kept, then a second more, and files what flickered. */
  const watch = async (name, act) => {
    if (!wanted(name)) {
      return;
    }
    say(name);
    // A frame of the window at rest opens the record, so the first change
    // has a look to be measured from.
    kept.frames = [];
    kept.isKept = true;
    await send("Page.startScreencast", {
      everyNthFrame: 1,
      format: "png",
      maxHeight: Math.round(size.height / 2),
      maxWidth: Math.round(size.width / 2),
    });
    await sleep(400);
    try {
      await act();
      await sleep(1000);
    } finally {
      kept.isKept = false;
      await send("Page.stopScreencast").catch(() => {});
    }
    const pictures = kept.frames;
    kept.frames = [];
    let columns = 0;
    let scale = 2;
    const frames = pictures.map((picture) => {
      const decoded = decodePng(picture.data);
      const cells = cellsOf(decoded);
      ({ columns } = cells);
      scale = size.width / decoded.width;
      return { at: picture.at, cells: cells.means };
    });
    const findings = findFlicker(frames, {
      background,
      backWithinMs: args.backWithinMs,
      columns,
      minCells: args.minCells,
      stableMs: args.stableMs,
    });
    const cellPx = (CELL * scale) ** 2;
    const slug = name.replaceAll(/[^a-z0-9]+/gi, "-").toLowerCase();
    const entry = (report.actions[name] ??= {
      bareFrames: 0,
      findings: [],
      flickerFrames: 0,
      frames: 0,
      largestAreaPx: 0,
      largestBareAreaPx: 0,
    });
    entry.frames += frames.length;
    for (const finding of findings) {
      const number = entry.findings.length + 1;
      const save = (index, which) => {
        const file = path.join(args.out, `${slug}-${number}-${which}.png`);
        writeFileSync(file, Buffer.from(pictures[index].data, "base64"));
        return file;
      };
      entry.flickerFrames += finding.frames.length;
      entry.bareFrames += finding.bareCells > 0 ? finding.frames.length : 0;
      entry.largestAreaPx = Math.max(entry.largestAreaPx, finding.cells * cellPx);
      entry.largestBareAreaPx = Math.max(
        entry.largestBareAreaPx,
        finding.bareCells * cellPx,
      );
      entry.findings.push({
        areaPx: finding.cells * cellPx,
        bareAreaPx: finding.bareCells * cellPx,
        box: Object.fromEntries(
          Object.entries(finding.box).map(([key, value]) => [
            key,
            value * CELL * scale,
          ]),
        ),
        frames: finding.frames.length,
        lastedMs: Math.round(
          (frames[finding.frames.at(-1) + 1]?.at ?? frames.at(-1).at) -
            frames[finding.from].at,
        ),
        pictures: [
          save(Math.max(0, finding.from - 1), "before"),
          save(finding.worst, "during"),
          save(
            Math.min(pictures.length - 1, finding.frames.at(-1) + 1),
            "after",
          ),
        ],
        startedMs: Math.round(frames[finding.from].at - frames[0].at),
      });
    }
  };

  const mouse = (type, point, more = {}) =>
    send("Input.dispatchMouseEvent", { type, x: point.x, y: point.y, ...more });
  /** Where something is, to press it. */
  const place = async (name, expression) => {
    const point = await inWindow(
      name,
      `(() => { const box = (${expression})?.getBoundingClientRect(); return box && box.width > 0 ? { x: box.x + box.width / 2, y: box.y + box.height / 2 } : null; })()`,
    );
    if (!point) {
      throw new Error(`${name}: nothing on screen to click`);
    }
    return point;
  };
  // The pointer arrives and presses at once: one that rests on a tab or a
  // tab group's row first brings up the picture they show under it, which
  // the press then takes away, and that reads as a flicker.
  const pressAt = async (point) => {
    await mouse("mouseMoved", point);
    await sleep(30);
    await mouse("mousePressed", point, { button: "left", clickCount: 1 });
    await sleep(50);
    await mouse("mouseReleased", point, { button: "left", clickCount: 1 });
  };
  const click = async (name, expression) => {
    await pressAt(await place(name, expression));
  };
  const look = () => inWindow("look", "window.__studioDrive.look()");

  try {
    await word(
      "the stand-in model",
      words.model.replies(["A first answer.", REPLY], {
        paceMs: args.paceMs ?? 25,
      }),
      60_000,
    );
    await word("a chat to open", words.seed.chat("Say hello."), 60_000);
    await word("the chat's first turn", words.chat().idle(), 130_000);
    const chatPath = (await look()).path;
    await send("Accessibility.disable").catch(() => {});

    for (let round = 0; round < rounds; round += 1) {
      await watch("open a new tab", () =>
        word("press Meta+t", words.press("Meta+t")),
      );
      await watch("close a tab", () =>
        word("press Meta+w", words.press("Meta+w")),
      );
    }
    await watch("open a chat in a new tab", () =>
      inWindow(
        "open the chat",
        `window.__studioDrive.goto(${JSON.stringify(chatPath)}, { newTab: true })`,
      ),
    );
    await word("press Meta+t", words.press("Meta+t"));
    await sleep(500);
    for (let round = 0; round < rounds * 2; round += 1) {
      const tab = await place(
        "switch tabs",
        `[...document.querySelectorAll("[data-group-up] [role=tab]")].find((tab) => tab.getAttribute("aria-selected") !== "true")`,
      );
      await watch("switch tabs", () => pressAt(tab));
    }
    await watch("open a new tab group", () =>
      word("press Meta+n", words.press("Meta+n")),
    );
    for (let round = 0; round < rounds * 2; round += 1) {
      const row = await place(
        "switch tab groups",
        `document.querySelector("[data-group-row]:not([data-up])")`,
      );
      await watch("switch tab groups", () => pressAt(row));
    }
    if (wanted("a reply streaming")) {
      const withChat = (await look()).groups.find((group) =>
        group.sides[0].tabs.some((tab) => tab.address.startsWith("/chats/")),
      );
      if (!withChat.isUp) {
        await click(
          "the chat's tab group",
          `document.querySelector(${JSON.stringify(`[data-group-row="${withChat.id}"]`)})`,
        );
        await sleep(600);
      }
      const index = withChat.sides[0].tabs.findIndex((tab) =>
        tab.address.startsWith("/chats/"),
      );
      if (!withChat.sides[0].tabs[index].isUp) {
        await click(
          "the chat's tab",
          `document.querySelectorAll("[data-group-up] [role=tab]")[${index}]`,
        );
        await sleep(600);
      }
      await word(
        "type the prompt",
        words.composer.type("Tell me about lighthouses, at length."),
        30_000,
      );
      await send("Accessibility.disable").catch(() => {});
      await word("press Enter", words.press("Enter"));
      // A wheel turn up stops the transcript following the reply, so what
      // has arrived stays where it is while more arrives under it: a
      // transcript that scrolls changes every cell at every line.
      await sleep(1200);
      await mouse(
        "mouseWheel",
        { x: size.width / 2, y: size.height / 2 },
        { deltaX: 0, deltaY: -40 },
      );
      await sleep(600);
      await watch("a reply streaming", () =>
        word("the reply ending", words.chat().idle(), 180_000),
      );
    }
  } finally {
    stopHearing();
    await cdp.send("Page.stopScreencast").catch(() => {});
  }
  report.table = [
    "| action | frames | flicker frames | largest area px² | bare frames | largest bare area px² | findings |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...Object.entries(report.actions).map(
      ([name, entry]) =>
        `| ${name} | ${entry.frames} | ${entry.flickerFrames} | ${entry.largestAreaPx} | ${entry.bareFrames} | ${entry.largestBareAreaPx} | ${entry.findings.length} |`,
    ),
  ];
  writeFileSync(
    path.join(args.out, "flicker.json"),
    JSON.stringify(report, null, 2),
  );
  return report;
};
