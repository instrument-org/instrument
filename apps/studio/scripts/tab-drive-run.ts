// The sequence half of `tabs:drive` (tab-drive.ts), run inside a booted
// instance by `studio-drive run`: random sequences of menu commands against
// the real window, each followed by what must be true on screen.
//
// Steps are named after the model's actions in tab-sequences.ts and checked
// against its rules where one says the same thing; the rest are rules only a
// running window can break (what the strip and panes show, page errors).

import fc from "fast-check";
import fs from "node:fs";
import { z } from "zod";

const J = JSON.stringify;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What `studio-drive run` hands a sequence, as far as this one uses it. */
type App = {
  eval: (source: string) => Promise<unknown>;
  press: (key: string) => Promise<unknown>;
  rpc: (route: string, input: unknown) => Promise<unknown>;
  type: (text: string) => Promise<unknown>;
};
type Args = {
  inspect: string;
  replay?: string[];
  seconds: number;
  seed: number;
  /** A file each step is appended to, so a run that stops says where. */
  progress?: string;
  site: string;
  /** How many times slower the window's renderer runs (`--slow`). */
  slow?: number;
};
type Broken = { detail: string; rule: string }[];

const LookSchema = z.object({
  covered: z.array(z.string()),
  errors: z.array(z.string()),
  floats: z.number(),
  focused: z.number(),
  g: z.string().optional(),
  groups: z.number(),
  ids: z.array(z.string()),
  panes: z.array(z.string().nullable()),
  placement: z.array(z.string()),
  sides: z.array(
    z.object({ tabs: z.array(z.string()), up: z.string().optional() }),
  ),
  strips: z.array(
    z.array(z.object({ k: z.string().nullable(), on: z.boolean() })),
  ),
  want: z.object({
    panes: z.array(z.string().nullable().optional()),
    strips: z.array(z.array(z.object({ k: z.string(), on: z.boolean() }))),
  }),
});
type Look = z.output<typeof LookSchema>;

// The inspector socket is closed however the run ends: one left open keeps
// studio-drive's process alive after a failed step.
/** What has the keyboard, as the window tells it. */
const KeyboardSchema = z.object({
  /** Whether it is in something a person can see. */
  isShown: z.boolean(),
  /** `nothing`, a page by its tag, or an element of the window's by its name. */
  place: z.string(),
  /** Which side of the group on screen it is in, if either. */
  side: z.number().nullable(),
  /** What the element holds, when it is a field. */
  text: z.string(),
});
type Keyboard = z.output<typeof KeyboardSchema>;

const PagePointSchema = z.object({
  guest: z.number(),
  targetId: z.string(),
  /** A point of the page no part of the window covers, in the page's own px; null when there is none. */
  point: z.object({ x: z.number(), y: z.number() }).nullable(),
});

/** How long main and the pool may take to hand the keyboard back after an agent's last press, in ms. */
const AGENT_TAIL_MS = 700;

export default async (app: App, args: Args) => {
  let socket: WebSocket | undefined;
  try {
    return await drive(app, args, (opened) => {
      socket = opened;
    });
  } finally {
    socket?.close();
  }
};

async function drive(
  appAsGiven: App,
  args: Args,
  opened: (socket: WebSocket) => void,
) {
  // A window with no renderer never answers an eval, and a page that goes as a
  // key reaches it never answers the key, which would hold the run until
  // tab-drive's own deadline with no word of where it stopped.
  const answered = <T>(asked: Promise<T>, what: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    return Promise.race([
      asked.finally(() => {
        clearTimeout(timer);
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`the window did not answer: ${what}`));
        }, 30_000);
      }),
    ]);
  };
  const app: App = {
    eval: (source) => answered(appAsGiven.eval(source), source.slice(0, 120)),
    press: (key) => answered(appAsGiven.press(key), key),
    rpc: (route, input) => answered(appAsGiven.rpc(route, input), route),
    type: (text) => answered(appAsGiven.type(text), text),
  };
  const [target] = z
    .array(z.object({ webSocketDebuggerUrl: z.string() }))
    .parse(await (await fetch(`http://127.0.0.1:${args.inspect}/json`)).json());
  if (!target) {
    throw new Error(`nothing to inspect on port ${args.inspect}`);
  }
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  opened(socket);
  await new Promise((resolve) => {
    socket.onopen = resolve;
  });
  let nextId = 0;
  const MessageSchema = z.object({
    id: z.number().optional(),
    result: z
      .object({ result: z.object({ value: z.unknown() }).optional() })
      .optional(),
  });
  const waiting = new Map<number, (value: unknown) => void>();
  socket.onmessage = (event: MessageEvent<string>) => {
    const message = MessageSchema.parse(JSON.parse(event.data));
    if (message.id !== undefined) {
      waiting.get(message.id)?.(message.result?.result?.value);
      waiting.delete(message.id);
    }
  };
  const inMain = (expression: string) =>
    new Promise<unknown>((resolve, reject) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(
          new Error(
            `the main process did not answer: ${expression.slice(0, 120)}`,
          ),
        );
      }, 10_000);
      waiting.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
      socket.send(
        J({
          id,
          method: "Runtime.evaluate",
          params: {
            expression,
            includeCommandLineAPI: true,
            returnByValue: true,
          },
        }),
      );
    });

  // A menu item clicked as the app menu would, for the first window, whether
  // or not it has focus (an instance booted for a run is never in front).
  const menu = (label: string) =>
    inMain(`(() => {
      const { Menu, BrowserWindow } = process.mainModule ? process.mainModule.require("electron") : require("electron");
      const find = (m) => { for (const i of m.items) { if (i.label === ${J(label)}) return i; if (i.submenu) { const f = find(i.submenu); if (f) return f; } } };
      const item = find(Menu.getApplicationMenu());
      if (!item) return "none";
      if (!item.enabled) return "off";
      const w = BrowserWindow.getAllWindows()[0];
      const focused = BrowserWindow.getFocusedWindow;
      BrowserWindow.getFocusedWindow = () => w;
      try { item.click({}, w, w.webContents); } finally { BrowserWindow.getFocusedWindow = focused; }
      return "ok";
    })()`);

  const hearErrors = () =>
    app.eval(`(() => {
    window.__tabDrive = { errors: [] };
    addEventListener("error", (e) => __tabDrive.errors.push(e.message));
    addEventListener("unhandledrejection", (e) => __tabDrive.errors.push(String(e.reason)));
    __tabDrive.heard = [];
    addEventListener("keydown", (e) => __tabDrive.heard.push("the window"), true);
    return 1;
  })()`);
  await hearErrors();
  // Which pages hear a key, from the line each logs (`PAGE` in tab-drive.ts).
  await inMain(`(() => {
    const { app, webContents } = process.mainModule ? process.mainModule.require("electron") : require("electron");
    globalThis.__tabDriveHeard = [];
    const listen = (contents) => contents.on("console-message", ({ message }) => {
      if (message.startsWith("tab-drive heard ")) __tabDriveHeard.push(contents.getURL().replace(/^.*\\?x=/, "p"));
    });
    webContents.getAllWebContents().forEach(listen);
    app.on("web-contents-created", (_, contents) => listen(contents));
    return 1;
  })()`);

  // The group on screen as state has it and as the window draws it. Pages
  // are named by their `?x=` tag, so `p12` is the twelfth page opened.
  const look = async (): Promise<Look> =>
    LookSchema.parse(
      JSON.parse(
        z.string().parse(
          await app.eval(`(() => {
        const { errors } = __tabDrive;
        const { group: g, layout = { focused: 0, sides: [] }, tabs: s } = __studioDrive.windowTabs();
        const name = (t) => (t.kind === "page" ? (t.url || "").replace(/^.*\\?x=/, "p") : (t.href || "").slice(0, 30));
        const byId = (id) => { const t = s.tabs.find((each) => each.id === id); return t && name(t); };
        const visible = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
        const strips = [...document.querySelectorAll("[data-group-tabs]")].filter(visible).map((e) =>
          [...e.querySelectorAll("[data-tab-key]")].filter(visible).map((k) => ({
            k: k.getAttribute("data-tab-key"),
            on: k.matches("[aria-selected=true]") || !!k.querySelector("[aria-selected=true]"),
          })));
        const panes = [...document.querySelectorAll("[data-tab-up]")].filter(visible).map((e) => e.getAttribute("data-tab-up"));
        const key = (t) => t.id;
        // Where the window's page stands (\`page-placement.ts\`), and whether
        // each side with a page up shows one in place.
        const placement = [];
        const stage = document.querySelector("[data-page-stage]");
        const stageSide = stage && stage.closest("[data-group-side]");
        if (stageSide && !stageSide.matches("[data-group-up] [data-group-side][data-keyboard]")) {
          placement.push("stage in side " + stageSide.getAttribute("data-group-side") + " without the keyboard");
        }
        for (const side of document.querySelectorAll("[data-group-up] [data-group-side][data-page-tab]")) {
          const area = side.querySelector("[data-side-page]");
          const shown = [...(area ? area.querySelectorAll("[data-find-surface]") : [])].filter((e) => e.getBoundingClientRect().height > 0);
          if (!area || shown.length === 0) {
            placement.push("side " + side.getAttribute("data-group-side") + " shows no page");
          } else if (shown.some((e) => e.getBoundingClientRect().top - area.getBoundingClientRect().top > 60)) {
            placement.push("side " + side.getAttribute("data-group-side") + "'s page pushed down");
          }
        }
        // Each open menu, list and dialog, hit-tested at a few points inside
        // it with every shown page taking the pointer for the moment, so a
        // page painted over it is found even where a modal surface has
        // turned the page's presses off. A parked page (next to no opacity)
        // stands over everything and is left out.
        const guests = [...document.body.children].filter((c) => c.querySelector(":scope > webview") && getComputedStyle(c).visibility !== "hidden" && Number(getComputedStyle(c).opacity) > 0.01);
        const kept = guests.map((c) => [c, c.style.pointerEvents, c.querySelector(":scope > webview").style.pointerEvents]);
        for (const [c] of kept) { c.style.pointerEvents = "auto"; c.querySelector(":scope > webview").style.pointerEvents = "auto"; }
        const covered = [];
        const surfaces = [...document.querySelectorAll("[role=listbox], [role=menu], [role=dialog], [data-radix-popper-content-wrapper]")].filter(visible);
        try {
          for (const e of surfaces) {
            const r = e.getBoundingClientRect();
            for (const [fx, fy] of [[0.5, 0.5], [0.15, 0.15], [0.85, 0.15], [0.15, 0.85], [0.85, 0.85]]) {
              const x = r.left + r.width * fx;
              const y = r.top + r.height * fy;
              const hit = document.elementFromPoint(x, y);
              if (!hit || e.contains(hit)) continue;
              if (guests.some((c) => c.contains(hit))) {
                covered.push((e.getAttribute("role") || "popper") + (e.id ? "#" + e.id : "") + " under a page at " + Math.round(x) + "," + Math.round(y));
                break;
              }
            }
          }
        } finally {
          for (const [c, outer, inner] of kept) { c.style.pointerEvents = outer; c.querySelector(":scope > webview").style.pointerEvents = inner; }
        }
        return JSON.stringify({
          covered,
          floats: surfaces.length,
          g,
          groups: new Set(s.tabs.map((t) => t.group).filter(Boolean)).size,
          focused: layout.focused,
          sides: layout.sides.map((x) => ({ tabs: x.tabs.map(name), up: byId(x.up) })),
          want: {
            strips: layout.sides.map((x) => x.tabs.map((t) => ({ k: key(t), on: t.id === x.up }))),
            panes: layout.sides.map((x) => x.up),
          },
          strips,
          panes,
          placement,
          ids: s.tabs.map((t) => t.id),
          errors: errors.splice(0),
        });
      })()`),
        ),
      ),
    );
  // The waits for the window to answer stretch with its slowdown, so a
  // slowed window is read once it has drawn and not while it is still
  // drawing; the short sleeps that race a step against itself do not.
  const pace = args.slow ?? 1;
  // Read until nothing has changed for a moment, or three seconds pass.
  const settle = async (): Promise<Look> => {
    let was = "";
    let since = Date.now();
    const start = since;
    for (;;) {
      const latest = await look();
      const now = J(latest);
      if (now !== was) {
        was = now;
        since = Date.now();
      }
      if (Date.now() - since > 160 * pace || Date.now() - start > 3000 * pace) {
        return latest;
      }
      await sleep(25);
    }
  };

  const keyboard = async (): Promise<Keyboard> =>
    KeyboardSchema.parse(
      JSON.parse(
        z.string().parse(
          await app.eval(`(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return JSON.stringify({ isShown: false, place: "nothing", side: null, text: "" });
        if (el.tagName === "WEBVIEW") {
          return JSON.stringify({ isShown: el.hasAttribute("data-page-on-screen"), place: el.getURL().replace(/^.*\\?x=/, "p"), side: null, text: "" });
        }
        const side = el.closest("[data-group-side]");
        return JSON.stringify({
          isShown: el.checkVisibility({ visibilityProperty: true }) && !el.closest("[inert]"),
          place: (el.getAttribute("role") || el.tagName.toLowerCase()) + " " + (el.getAttribute("aria-label") || el.textContent.slice(0, 30)),
          side: side && side.closest("[data-group-up]") ? Number(side.getAttribute("data-group-side")) : null,
          text: el.value ?? (el.isContentEditable ? el.textContent : ""),
        });
      })()`),
        ),
      ),
    );

  // Types a key no part of the app has a use for, and says who heard it: a
  // page by its tag, or the window. The key goes where the browser process
  // has the keyboard, which the window's own focused element can be wrong
  // about.
  const typedInto = async (): Promise<string> => {
    const heard = async () =>
      z
        .array(z.string())
        .parse([
          ...z
            .array(z.string())
            .parse(await inMain("__tabDriveHeard.splice(0)")),
          ...z
            .array(z.string())
            .parse(await app.eval("__tabDrive.heard.splice(0)")),
        ]);
    await heard();
    // Whether it was heard is what counts, and the page may go without
    // answering it.
    await Promise.race([
      app.press("F20").catch(() => null),
      sleep(3000 * pace),
    ]);
    const end = Date.now() + 1000 * pace;
    for (;;) {
      const by = await heard();
      if (by.length > 0) return by.join(" and ");
      if (Date.now() > end) return "nothing";
      await sleep(20);
    }
  };

  // A page by its tag, and where in it a press can land.
  const pageAt = async (name: string) =>
    PagePointSchema.nullable().parse(
      JSON.parse(
        z.string().parse(
          await app.eval(`(() => {
        const view = [...document.querySelectorAll("webview")].find((each) => {
          try { return each.getURL().endsWith("?x=" + ${J(name.slice(1))}); } catch { return false; }
        });
        if (!view) return "null";
        const r = view.getBoundingClientRect();
        let point = null;
        for (const [fx, fy] of [[0.5, 0.8], [0.2, 0.8], [0.8, 0.8], [0.5, 0.95], [0.5, 0.5]]) {
          const x = r.left + r.width * fx;
          const y = r.top + r.height * fy;
          if (document.elementFromPoint(x, y) === view) { point = { x: Math.round(x - r.left), y: Math.round(y - r.top) }; break; }
        }
        return JSON.stringify({ guest: view.getWebContentsId(), point, targetId: view.getAttribute("partition").replace(/^.*:/, "") });
      })()`),
        ),
      ),
    );

  // A press of the person's, sent through main to the page or the window
  // (`null`) it is in: one sent over CDP leaves the browser process's
  // keyboard where it was, which a real press moves.
  const personPresses = (
    guest: null | number,
    { x, y }: { x: number; y: number },
  ) =>
    inMain(`(() => {
      const { BrowserWindow, webContents } = process.mainModule ? process.mainModule.require("electron") : require("electron");
      const contents = ${J(guest)} === null ? BrowserWindow.getAllWindows()[0].webContents : webContents.fromId(${J(guest)});
      const at = { button: "left", clickCount: 1, x: ${x}, y: ${y} };
      contents.sendInputEvent({ ...at, type: "mouseMove" });
      contents.sendInputEvent({ ...at, type: "mouseDown" });
      contents.sendInputEvent({ ...at, type: "mouseUp" });
      return 1;
    })()`);

  // Where in the window an element a person can press is, and undefined when
  // it is not there or something covers it.
  const pointOf = async (element: string) =>
    z
      .object({ x: z.number(), y: z.number() })
      .optional()
      .parse(
        (await app.eval(`(() => {
        const el = ${element};
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const x = Math.round(r.left + r.width / 2);
        const y = Math.round(r.top + r.height / 2);
        const hit = document.elementFromPoint(x, y);
        return hit && (el.contains(hit) || hit.contains(el)) ? { x, y } : null;
      })()`)) ?? undefined,
      );

  let page = Date.now() % 1e6;
  const seen = (l: Look) => ({ focused: l.focused, sides: l.sides });
  // Types the next page's address into the focused address field.
  const go = async () => {
    page++;
    await sleep(60);
    await app.type(`${args.site}?x=${page}`);
    await app.press("Enter");
    const end = Date.now() + 4000 * pace;
    while (Date.now() < end) {
      const l = await look();
      if (l.sides.some((s) => s.tabs.includes(`p${page}`))) {
        return settle();
      }
      await sleep(40);
    }
    return settle();
  };
  const broke = (rule: string, detail: string): Broken => [{ detail, rule }];
  const was = (b: Look, l: Look) => `${J(seen(b))} -> ${J(seen(l))}`;
  const tabsOf = (l: Look) => l.sides.flatMap((s) => s.tabs);

  // The pages an agent can press in without the person being in them: the ones
  // up across the split, and the ones behind another tab.
  const pagesAcross = (l: Look) =>
    l.sides.flatMap((side, i) =>
      i !== l.focused && side.up?.startsWith("p") ? [side.up] : [],
    );
  const pagesBehind = (l: Look) =>
    l.sides.flatMap((side) =>
      side.tabs.filter((tab) => tab !== side.up && tab.startsWith("p")),
    );

  // Presses an agent is making while the next step plays.
  let agentAtWork: Promise<void> | undefined;
  const agentPresses = async (name: string | undefined) => {
    const at = name === undefined ? null : await pageAt(name);
    if (!at) return false;
    try {
      await app.rpc("debug.drive.pressAsAgent", {
        targetId: at.targetId,
        x: 60,
        y: 100,
      });
      return true;
    } catch (error) {
      // A page can close or load under a press, as it can under an agent's.
      if (args.progress) {
        fs.appendFileSync(
          args.progress,
          `agent's press refused: ${String(error)}\n`,
        );
      }
      return false;
    }
  };

  // A new tab is there to be typed in, so it is waited for to have the
  // keyboard, and a tab that never gets it is a finding.
  const newTabWithoutKeyboard = async (): Promise<Broken | undefined> => {
    const l = await settle();
    const end = Date.now() + 2000 * pace;
    for (;;) {
      const now = await keyboard();
      if (now.isShown && (now.side === null || now.side === l.focused))
        return undefined;
      if (Date.now() > end)
        return broke("keyboardOnShow", `${J(now)} in ${J(seen(l))}`);
      await sleep(50);
    }
  };

  // Each step returns undefined when it does not apply to what is on screen,
  // else the rules it broke.
  const STEPS: Record<string, (before: Look) => Promise<Broken | undefined>> = {
    newTab: async () => {
      if ((await menu("New Tab")) !== "ok") return undefined;
      const lost = await newTabWithoutKeyboard();
      if (lost) return lost;
      const l = await go();
      return l.sides[l.focused]?.up === `p${page}`
        ? []
        : broke("frontComesUp", `p${page} in ${J(seen(l))}`);
    },
    split: async (b) => {
      if (b.sides.length > 1 || (await menu("New Tab in Split")) !== "ok")
        return undefined;
      const lost = await newTabWithoutKeyboard();
      if (lost) return lost;
      const l = await go();
      return l.sides.length === 2 && l.sides[l.focused]?.up === `p${page}`
        ? []
        : broke("splitOpens", J(seen(l)));
    },
    next: async () => ((await menu("Show Next Tab")) === "ok" ? [] : undefined),
    focusLeft: async (b) => {
      if (b.sides.length < 2 || (await menu("Focus Left Side")) !== "ok")
        return undefined;
      const l = await settle();
      return J(seen(l)) === J({ ...seen(b), focused: 0 })
        ? []
        : broke("focusSide", was(b, l));
    },
    focusRight: async (b) => {
      if (b.sides.length < 2 || (await menu("Focus Right Side")) !== "ok")
        return undefined;
      const l = await settle();
      return J(seen(l)) === J({ ...seen(b), focused: 1 })
        ? []
        : broke("focusSide", was(b, l));
    },
    close: async (b) => {
      if (tabsOf(b).length < 2) return undefined;
      const up = b.sides[b.focused]?.up;
      if ((await menu("Close Tab")) !== "ok") return undefined;
      const l = await settle();
      const want = b.sides
        .map((s, i) => s.tabs.filter((x) => i !== b.focused || x !== up))
        .filter((x) => x.length);
      return J(l.sides.map((s) => s.tabs)) === J(want)
        ? []
        : broke("closeKeepsRest", was(b, l));
    },
    closeReopen: async (b) => {
      const up = b.sides[b.focused]?.up ?? "";
      if (tabsOf(b).length < 2 || !up.startsWith("p")) return undefined;
      if ((await menu("Close Tab")) !== "ok") return undefined;
      await settle();
      await menu("Reopen Closed Tab");
      await sleep(100);
      const l = await settle();
      return J(seen(l)) === J(seen(b)) ? [] : broke("reopenTab", was(b, l));
    },
    backForward: async (b) => {
      const up = b.sides[b.focused]?.up ?? "";
      if (!up.startsWith("p") || (await menu("Back")) !== "ok")
        return undefined;
      await settle();
      if ((await menu("Forward")) !== "ok") return [];
      await sleep(300);
      const l = await settle();
      return J(seen(l)) === J(seen(b))
        ? []
        : broke("backThenForward", was(b, l));
    },
    closeSide: async (b) => {
      if (b.sides.length < 2 || (await menu("Close Split")) !== "ok")
        return undefined;
      const l = await settle();
      const other = b.sides[1 - b.focused];
      return J(l.sides) === J([other])
        ? []
        : broke("closeSplitKeepsOther", was(b, l));
    },
    sideReopen: async (b) => {
      if (b.sides.length < 2 || (await menu("Close Split")) !== "ok")
        return undefined;
      await settle();
      await menu("Reopen Closed Tab");
      await sleep(100);
      const l = await settle();
      return J(l.sides) === J(b.sides) ? [] : broke("reopenSide", was(b, l));
    },
    // The window's page loaded again, as a launch brings a window back,
    // with the keyboard on whichever side the sequence left it.
    reload: async (b) => {
      await inMain(`(() => {
        const { BrowserWindow } = process.mainModule ? process.mainModule.require("electron") : require("electron");
        BrowserWindow.getAllWindows()[0].webContents.reload();
        return 1;
      })()`);
      await sleep(300);
      const end = Date.now() + 20_000;
      while (
        !(await app
          .eval(`typeof window.__studioDrive?.windowTabs === "function"`)
          .catch(() => false))
      ) {
        if (Date.now() > end) throw new Error("the window never came back");
        await sleep(100);
      }
      await hearErrors();
      await sleep(500 * pace);
      const l = await settle();
      return J(seen(l)) === J(seen(b)) ? [] : broke("reloadKeeps", was(b, l));
    },
    // Another tab group shown and the first brought back while the sidebar
    // slides, which holds the pages' widths through the slide.
    groupMidSlide: async (b) => {
      if (b.groups < 2 || (await menu("Toggle Sidebar")) !== "ok")
        return undefined;
      await sleep(30);
      await menu("Next Tab Group");
      await sleep(30);
      await menu("Previous Tab Group");
      await sleep(30);
      await menu("Toggle Sidebar");
      const l = await settle();
      return J(seen(l)) === J(seen(b)) ? [] : broke("groupAndBack", was(b, l));
    },
    // The keyboard taken to the other side and back while the sidebar slides.
    focusMidSlide: async (b) => {
      if (b.sides.length < 2 || (await menu("Toggle Sidebar")) !== "ok")
        return undefined;
      await sleep(30);
      await menu(b.focused === 0 ? "Focus Right Side" : "Focus Left Side");
      await sleep(30);
      await menu(b.focused === 0 ? "Focus Left Side" : "Focus Right Side");
      await sleep(30);
      await menu("Toggle Sidebar");
      const l = await settle();
      return J(seen(l)) === J(seen(b)) ? [] : broke("focusSide", was(b, l));
    },
    // Words typed in the address field over the page up, whose rows open
    // over that page; checked while they show, then put away.
    typeOverPage: async (b) => {
      const up = b.sides[b.focused]?.up ?? "";
      if (!up.startsWith("p") || (await menu("Open Location…")) !== "ok")
        return undefined;
      await sleep(60);
      await app.type("Pag");
      let l = await look();
      const end = Date.now() + 3000 * pace;
      while (l.floats === 0 && Date.now() < end) {
        await sleep(40);
        l = await look();
      }
      await app.press("Escape");
      if (l.floats === 0) return undefined;
      return l.covered.length ? broke("nothingUnderPage", J(l.covered)) : [];
    },
    agentBehind: async (b) =>
      (await agentPresses(pagesBehind(b)[0])) ? [] : undefined,
    agentAcross: async (b) =>
      (await agentPresses(pagesAcross(b)[0])) ? [] : undefined,
    // An agent that goes on pressing in those pages while the next step
    // plays, which may bring up the page it is pressing in.
    agentMeanwhile: (b) => {
      const pages = [...pagesAcross(b), ...pagesBehind(b)].slice(0, 2);
      if (pages.length === 0 || agentAtWork) return Promise.resolve(undefined);
      agentAtWork = (async () => {
        for (let i = 0; i < 8; i++) {
          await agentPresses(pages[i % pages.length]);
          await sleep(120);
        }
      })();
      return Promise.resolve([]);
    },
    pressPage: async (b) => {
      const up = b.sides[b.focused]?.up ?? "";
      const at = up.startsWith("p") ? await pageAt(up) : null;
      if (!at?.point) return undefined;
      await personPresses(at.guest, at.point);
      return [];
    },
    pressAcross: async (b) => {
      const [across] = pagesAcross(b);
      const at = across === undefined ? null : await pageAt(across);
      if (!at?.point) return undefined;
      await personPresses(at.guest, at.point);
      const l = await settle();
      return J(seen(l)) === J({ ...seen(b), focused: 1 - b.focused })
        ? []
        : broke("focusSide", was(b, l));
    },
    pressAddress: async (b) => {
      const at = await pointOf(
        `document.querySelector('[data-group-up] [data-group-side="${b.focused}"] input[aria-label="Search or enter address"]')?.closest(".cursor-text")`,
      );
      if (!at) return undefined;
      await personPresses(null, at);
      await sleep(100 * pace);
      await app.type("kb");
      return [];
    },
    // The button that hides and shows the sidebar, in the left side's row.
    pressButton: async (b) => {
      const at =
        b.focused === 0
          ? await pointOf(
              `[...document.querySelectorAll('button[aria-label$=" the sidebar"]')].find((each) => each.checkVisibility())`,
            )
          : undefined;
      if (!at) return undefined;
      await personPresses(null, at);
      return [];
    },
    pressReload: async (b) => {
      const at = await pointOf(
        `document.querySelector('[data-group-up] [data-group-side="${b.focused}"] button[aria-label="Reload"]:not([disabled])')`,
      );
      if (!at) return undefined;
      await personPresses(null, at);
      await sleep(300);
      return [];
    },
    pressTab: async (b) => {
      const side = b.sides[b.focused];
      const other = side?.tabs.findIndex((tab) => tab !== side.up) ?? -1;
      if (other === -1) return undefined;
      const at = await pointOf(
        `document.querySelectorAll('[data-group-up] [data-group-side="${b.focused}"] [data-group-tabs] [data-tab-key]')[${other}]`,
      );
      if (!at) return undefined;
      await personPresses(null, at);
      const l = await settle();
      return l.sides[l.focused]?.up === side?.tabs[other]
        ? []
        : broke("frontComesUp", was(b, l));
    },
    blankTab: async (b) => {
      if ((await menu("New Tab")) !== "ok") return undefined;
      const l = await settle();
      return tabsOf(l).length === tabsOf(b).length + 1
        ? []
        : broke("frontComesUp", was(b, l));
    },
    groupAndBack: async (b) => {
      if (b.groups < 2 || (await menu("Next Tab Group")) !== "ok")
        return undefined;
      await settle();
      await menu("Previous Tab Group");
      const l = await settle();
      return J(seen(l)) === J(seen(b)) ? [] : broke("groupAndBack", was(b, l));
    },
  };

  // What must hold after every step, whatever the step was.
  const always = (l: Look) => {
    const bad: Broken = [];
    if (new Set(l.ids).size !== l.ids.length)
      bad.push({ detail: J(l.ids), rule: "unique" });
    if (l.errors.length) bad.push({ detail: J(l.errors), rule: "noErrors" });
    // A side with one tab draws no strip.
    const strips = l.strips.filter((s) => s.length > 1);
    const want = l.want.strips.filter((s) => s.length > 1);
    if (J(strips) !== J(want))
      bad.push({
        detail: `${J(strips)} want ${J(want)}`,
        rule: "stripShowsTabs",
      });
    if (l.placement.length)
      bad.push({ detail: J(l.placement), rule: "pagesPlaced" });
    if (l.covered.length)
      bad.push({ detail: J(l.covered), rule: "nothingUnderPage" });
    if (J(l.panes.toSorted()) !== J(l.want.panes.filter(Boolean).toSorted())) {
      bad.push({
        detail: `${J(l.panes)} want ${J(l.want.panes)}`,
        rule: "panesShowUp",
      });
    }
    return bad;
  };

  // What is wrong with where the keyboard is after a step, by what the step
  // does with it.
  const PRESSES_ELSEWHERE = new Set([
    "agentAcross",
    "agentBehind",
    "agentMeanwhile",
    "pressButton",
    "pressReload",
  ]);
  const PRESSES_IN_PAGE = new Set(["pressAcross", "pressPage"]);
  const wrongWithKeyboard = (
    name: string,
    before: Keyboard,
    now: Keyboard,
    l: Look,
  ): Broken => {
    const up = l.sides[l.focused]?.up ?? "";
    const detail = `${J(before)} -> ${J(now)} with ${up} up`;
    const isPage = (place: string) => /^p\d+$/.test(place);
    if (
      !now.isShown ||
      (now.side !== null && now.side !== l.focused) ||
      (isPage(now.place) && now.place !== up)
    )
      return broke("keyboardOnShow", detail);
    if (
      PRESSES_ELSEWHERE.has(name) &&
      before.isShown &&
      (now.place !== before.place || now.text !== before.text)
    )
      return broke("keyboardKept", detail);
    if (
      (PRESSES_IN_PAGE.has(name) && now.place !== up) ||
      (name === "pressAddress" &&
        !(now.place.endsWith("enter address") && now.text.startsWith("kb")))
    )
      return broke("keyboardFollowsPress", detail);
    if (isPage(before.place) && isPage(up) && name !== "pressAddress") {
      return now.place === up || name === "typeOverPage"
        ? []
        : broke("keyboardInPageUp", detail);
    }
    return [];
  };

  // The keyboard settles over a few round trips between the window, main and
  // the pages, so what is wrong is looked at again until it is right or two
  // seconds pass; then a key is typed.
  const checkKeyboard = async (name: string, before: Keyboard, l: Look) => {
    const end = Date.now() + 2000 * pace;
    for (;;) {
      const now = await keyboard();
      const wrong = wrongWithKeyboard(name, before, now, l);
      if (wrong.length === 0) {
        const heard = await typedInto();
        const want = /^p\d+$/.test(now.place) ? now.place : "the window";
        if (heard === want) return [];
        if (Date.now() > end)
          return broke(
            "keyboardOnShow",
            `the window has it in ${now.place}, and a key typed went to ${heard}`,
          );
      } else if (Date.now() > end) {
        return wrong;
      }
      await sleep(100);
    }
  };

  // A sequence's first page, opened through the window's own open: a new
  // group's screen has the keyboard in a box only some of the time, and an
  // address typed with nothing focused opens the keyboard shortcuts with its
  // `?`, which hold the window so every step after it does nothing.
  const openFirst = async () => {
    page++;
    const end = Date.now() + 4000 * pace;
    while (
      !(await app.eval(
        `__studioDrive.openPage(${J(`${args.site}?x=${page}`)})`,
      ))
    ) {
      if (Date.now() > end)
        throw new Error("the window never took the first page");
      await sleep(40);
    }
    while (Date.now() < end) {
      const l = await look();
      if (l.sides.some((s) => s.tabs.includes(`p${page}`))) {
        return settle();
      }
      await sleep(40);
    }
    throw new Error(
      `the first page of a sequence never opened: ${J(seen(await look()))}`,
    );
  };

  let sequences = 0;
  let steps = 0;
  const stepCounts: Record<string, number> = {};
  // Each sequence starts in a new group with one page, and closes what it
  // made afterward so the next starts the same way.
  const play = async (names: string[]) => {
    sequences++;
    const groupBefore = (await look()).g;
    // Opened before the new group is on screen, the page joins the old one.
    // Right after a launch the window can miss the first menu command, so it
    // is asked again; a third miss is a finding of its own.
    for (let asked = 1; ; asked++) {
      const result = await menu("New Tab Group");
      const shown = Date.now() + 1500;
      while ((await look()).g === groupBefore && Date.now() < shown)
        await sleep(40);
      if ((await look()).g !== groupBefore) break;
      if (asked === 3)
        throw new Error(
          `New Tab Group put no new group on screen (menu: ${String(result)})`,
        );
    }
    await settle();
    await openFirst();
    const story: string[] = [];
    let bad: Broken = [];
    let hadKeyboard = await keyboard();
    let reached = 0;
    for (const name of names) {
      reached++;
      const before = await settle();
      const step = STEPS[name];
      if (!step) continue;
      // With an agent pressing, the keyboard may be away as it is read.
      if (!agentAtWork) hadKeyboard = await keyboard();
      const working = agentAtWork;
      const broken = await step(before);
      if (working) {
        await working;
        agentAtWork = undefined;
      }
      if (broken === undefined) continue;
      steps++;
      stepCounts[name] = (stepCounts[name] ?? 0) + 1;
      if (working || name.startsWith("agent")) await sleep(AGENT_TAIL_MS);
      const after = await settle();
      if (args.progress) {
        fs.appendFileSync(
          args.progress,
          `${String(sequences)} ${name} ${J(seen(after))}\n`,
        );
      }
      bad = [...broken, ...always(after)];
      // While an agent is still pressing the keyboard may be away for a moment.
      if (bad.length === 0 && !agentAtWork) {
        bad = await checkKeyboard(name, hadKeyboard, after);
      }
      story.push(
        `${name} ${J(seen(after))} keyboard in ${(await keyboard()).place}`,
      );
      if (bad.length) break;
    }
    await agentAtWork;
    agentAtWork = undefined;
    for (let i = 0; i < 12; i++) {
      const l = await look();
      if (l.groups <= 2 && tabsOf(l).length <= 1) break;
      await menu(l.sides.length > 1 ? "Close Split" : "Close Tab");
      await sleep(60);
      if ((await settle()).g !== l.g) break;
    }
    return { bad, reached, story };
  };

  const started = Date.now();
  const report = (extra: { found: Record<string, unknown> }) => {
    socket.close();
    return {
      ...extra,
      played: stepCounts,
      seconds: Math.round((Date.now() - started) / 1000),
      sequences,
      steps,
    };
  };
  if (args.replay) {
    const names = args.replay.filter((name) => name in STEPS);
    const played = await play(names);
    const [first] = played.bad;
    return report({
      found: first ? { [first.rule]: { ...played, names } } : {},
    });
  }

  // One finding per rule. Shrunk by dropping one step at a time while the
  // same rule still breaks, then played once more to say whether it repeats.
  const found: Record<string, unknown> = {};
  const until = Date.now() + args.seconds * 1000;
  let seed = args.seed;
  // Most steps need a second tab or side, so each sequence opens with some,
  // and an agent works in the background about as often as a person moves.
  const MORE_OFTEN = [
    "agentAcross",
    "agentBehind",
    "agentMeanwhile",
    "agentMeanwhile",
    "pressAddress",
  ];
  const sequenceOf = fc
    .tuple(
      fc.constantFrom(["newTab"], ["split"], ["newTab", "split"], []),
      fc.array(fc.constantFrom(...Object.keys(STEPS), ...MORE_OFTEN), {
        maxLength: 9,
        minLength: 4,
      }),
    )
    .map(([opening, rest]) => [...opening, ...rest]);
  while (Date.now() < until && Object.keys(found).length < 3) {
    const names = fc.sample(sequenceOf, { numRuns: 1, seed })[0] ?? [];
    const first = await play(names);
    const rule = first.bad[0]?.rule;
    if (rule && !found[rule]) {
      let shortest = names.slice(0, first.reached);
      let last = first;
      for (
        let i = shortest.length - 1;
        i >= 0 && Date.now() < until + 60_000;
        i--
      ) {
        const fewer = shortest.filter((_, k) => k !== i);
        const tried = await play(fewer);
        if (tried.bad[0]?.rule === rule) {
          shortest = fewer;
          last = tried;
        }
      }
      const again = await play(shortest);
      found[rule] = {
        ...last,
        names: shortest,
        repeats: again.bad[0]?.rule === rule,
        seed,
      };
    }
    seed++;
  }
  return report({ found });
}
