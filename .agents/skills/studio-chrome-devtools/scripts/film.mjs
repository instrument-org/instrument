// Keeps every frame the window draws during an action, as pictures, for a
// script run with `studio-drive run`:
//
//   import { filmer } from "<this folder>/film.mjs";
//   export default async (app, args) => {
//     const film = await filmer(app, args.out);
//     return [await film("sidebar-hide", () => app.words.press("Meta+b"))];
//   };
//
// Each action's frames go in `<out>/<name>/`, named `<number>_<ms>.png` with
// the ms since the action began (a frame before it is negative), which is what
// `compare-films.py` reads. A frame comes only when the window changes, so a
// still window gives none.
//
// `moving` counts the frames in the `moving` ms (300) from the first change, and
// `longestGap` is the longest wait between two of them. A gap past about 40, or
// a 200 ms slide in fewer than about 8 frames, is a busy computer dropping
// frames, which looks like a stall: film it again. The first frames after a boot
// are uneven, so `filmer` types in the window and waits before the first take;
// `isWarmed: false` skips that where there is no chat box, as in setup.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { sleep } from "./studio-app.mjs";

export async function filmer(app, out, { height = 780, isWarmed = true, width = 1240 } = {}) {
  let frames;
  app.cdp.on(({ method, params }) => {
    if (method !== "Page.screencastFrame") {
      return;
    }
    frames?.push({ at: params.metadata.timestamp * 1000, data: params.data });
    app.cdp
      .send("Page.screencastFrameAck", { sessionId: params.sessionId })
      .catch(() => {});
  });
  await app.words.size(width, height);

  const film = async (name, act, { after = 700, moving = 300 } = {}) => {
    const folder = path.join(out, name);
    rmSync(folder, { force: true, recursive: true });
    mkdirSync(folder, { recursive: true });
    const taken = [];
    frames = taken;
    await app.cdp.send("Page.startScreencast", { format: "png" });
    await sleep(300);
    const start = Date.now();
    try {
      await act();
      await sleep(after);
    } finally {
      frames = undefined;
      await app.cdp.send("Page.stopScreencast").catch(() => {});
    }
    for (const [index, { at, data }] of taken.entries()) {
      writeFileSync(
        path.join(
          folder,
          `${String(index).padStart(3, "0")}_${Math.round(at - start)}.png`,
        ),
        Buffer.from(data, "base64"),
      );
    }
    const drawn = taken.map(({ at }) => at).filter((at) => at > start);
    const slide = drawn.filter((at) => at <= drawn[0] + moving);
    const gaps = slide.slice(1).map((at, index) => at - slide[index]);
    return {
      frames: taken.length,
      longestGap: gaps.length > 0 ? Math.round(Math.max(...gaps)) : null,
      moving: slide.length,
      name,
    };
  };

  if (isWarmed) {
    await app.goto("/chats/");
    await app.words.composer.type("x");
    await sleep(1500);
    await app.words.composer.clear();
    await sleep(500);
  }
  return film;
}
