// The words a `run` script drives a host's desktop with. Every word finds what
// it acts on by role and name at the moment it acts, and waits for it to show,
// so a script never sleeps and never holds an element number that went stale.
// What no window's accessibility tree has (a macOS permission prompt, text
// drawn in a picture) is read off a picture of the screen instead.
//
// Each word carries a comment starting `@word`, which is where the list in
// SKILL.md comes from (`desk.mjs words`; words.test.mjs checks the two agree).

import { setTimeout as sleep } from "node:timers/promises";

import {
  bestMatches,
  fold,
  nearest,
  quote,
  tierOf,
} from "../../studio-chrome-devtools/scripts/drive/names.mjs";

/** How long a word waits for what it names before saying it is not there. */
const FIND_MS = 10_000;
const POLL_MS = 120;
/** How long a word reads only the trees before it looks at the picture too. */
const PICTURE_AFTER_MS = 1200;
/** How long a description waits for a window whose tree is empty. */
const TREE_MS = 3000;
/** The most lines a description of the screen runs to. */
const MAX_LINES = 90;

/** Roles by the word that finds them, as both systems name them, less the `AX`. */
const ROLES = {
  button: [
    "button",
    "hyperlink",
    "link",
    "menubutton",
    "popupbutton",
    "splitbutton",
  ],
  field: [
    "combobox",
    "document",
    "edit",
    "searchfield",
    "securetextfield",
    "textarea",
    "textfield",
  ],
  item: [
    "cell",
    "dataitem",
    "listitem",
    "menubaritem",
    "menuitem",
    "row",
    "tab",
    "tabitem",
    "treeitem",
  ],
  toggle: ["checkbox", "radiobutton", "switch"],
};
const TEXT_ROLES = ["heading", "statictext", "text"];

/** Every name a script has in scope. */
export const WORD_NAMES = [
  "button",
  "click",
  "field",
  "find",
  "gone",
  "item",
  "menu",
  "open",
  "pickFile",
  "press",
  "screen",
  "see",
  "shot",
  "ssh",
  "state",
  "toggle",
  "tool",
  "type",
  "until",
  "window",
  "windows",
];

export class WordError extends Error {}

/**
 * Builds the words over `call(tool, args)`, one request to the driver.
 * `picture(file?)` takes a picture of the screen and returns `{ file, lines }`,
 * each line `{ text, x, y, w, h, scale }`, x and y its click point.
 * `ssh(command)` runs a command on the host, whose `system` is "mac",
 * "windows" or "linux". `input(request)` is the host's own keyboard and
 * pointer command, on the hosts that need one because the driver's raw input
 * does not work there (GNOME on Wayland). `onStep` hears each step as it ends.
 */
export function createWords({
  call,
  input,
  onStep,
  picture,
  ssh: runOnHost,
  system,
}) {
  const isMac = system === "mac";

  // --- reading ----------------------------------------------------------

  /** Only the outermost word is a step: a pickFile is one, not its parts. */
  let depth = 0;
  let notes = [];
  const step = async (label, run) => {
    if (depth > 0) return run();
    // Taken before the first await, while the script's own line is on the stack.
    const calledFrom = new Error().stack;
    const startedAt = Date.now();
    notes = [];
    depth++;
    try {
      const value = await run();
      onStep({ label, ms: Date.now() - startedAt, notes, ok: true });
      return value;
    } catch (error) {
      onStep({ label, ms: Date.now() - startedAt, notes, ok: false });
      error.calledFrom ??= calledFrom;
      throw error;
    } finally {
      depth--;
    }
  };

  const textOf = (result) =>
    (result.content ?? [])
      .filter((part) => part.type === "text")
      .map((part) => part.text.trim())
      .join("\n");

  /** The windows on screen, front first. */
  const listWindows = async () => {
    const listing = await call("list_windows", {});
    return (listing.structuredContent?.windows ?? [])
      .filter((each) => each.is_on_screen !== false && !isScenery(each))
      .toSorted((a, b) => (b.z_index ?? 0) - (a.z_index ?? 0));
  };

  /** The app a script last acted in, or waited for a window of. Input in the background leaves it behind other windows, so "front" alone would send the next keys elsewhere. */
  let actedIn;

  /** The windows on screen, those of the app in use first. */
  const windowsInUse = async () => {
    const all = await listWindows();
    return [
      ...all.filter((each) => each.pid === actedIn),
      ...all.filter((each) => each.pid !== actedIn),
    ];
  };

  /** Asks for the printed tree and the elements both, which drivers too old to know the argument (0.33.4) answer with anyway. */
  let treeFormat = { tree_format: "both" };
  /** Why a window's last read failed, by its id. */
  const unread = new Map();

  /** A window's controls and texts, or none when it could not be read, as when it closed meanwhile. */
  const readTree = async (target) => {
    const read = () =>
      call("get_window_state", {
        include_screenshot: false,
        max_elements: 3000,
        pid: target.pid,
        timeout_ms: 8000,
        window_id: target.window_id,
        ...treeFormat,
      });
    let result = await read();
    if (
      result.isError &&
      textOf(result).includes("unknown argument tree_format")
    ) {
      treeFormat = {};
      result = await read();
    }
    unread.delete(target.window_id);
    if (!result.isError) return elementsIn(result.structuredContent);
    unread.set(target.window_id, textOf(result));
    return [];
  };

  /** Runs `check` until it returns something, and then that. */
  const poll = async (check, timeout) => {
    const startedAt = Date.now();
    for (;;) {
      const elapsed = Date.now() - startedAt;
      const found = await check({ elapsed, isLast: elapsed >= timeout });
      if (found) return found;
      if (elapsed >= timeout) return undefined;
      await sleep(POLL_MS);
    }
  };

  // --- acting -----------------------------------------------------------

  /**
   * One input, in the background. Where the target takes none there, the same
   * input with its window brought forward, which the step's line says. A
   * refusal for any other reason stands.
   */
  const act = async (name, args) => {
    actedIn = args.pid ?? actedIn;
    let result = await call(name, args);
    if (isBackgroundRefusal(result)) {
      noteInFront();
      result = await call(name, { ...args, delivery_mode: "foreground" });
    }
    if (result.isError) {
      const message = textOf(result);
      // macOS answers "cannot complete" when the press closed the window it
      // was in, so whether it worked is for the next step to see.
      if (!message.includes("-25204")) throw new WordError(message);
      notes.push("no answer from the control");
    }
    return result;
  };

  const noteInFront = () => {
    if (!notes.includes("in front")) notes.push("in front");
  };

  const keysOf = (chord) =>
    String(chord)
      .split(/\+(?=.)/u)
      .map((key) => key.trim().toLowerCase())
      .map((key) => KEY_NAMES[key] ?? key);

  const sendKeys = async (chord, target) => {
    const keys = keysOf(chord);
    if (input) {
      await input({ action: "key", keys });
      return;
    }
    await (keys.length === 1
      ? act("press_key", { ...target, key: keys[0] })
      : act("hotkey", { ...target, keys }));
  };

  const sendText = async (text, target) => {
    if (input) await input({ action: "type", text: String(text) });
    else await act("type_text", { ...target, text: String(text) });
  };

  const ids = ({ pid, window_id }) => ({ pid, window_id });

  // --- finding ----------------------------------------------------------

  /** The window the last word looked in by name, which a failure describes. */
  let lookedIn;

  /** Where a word looks: every window on screen, or those one name fits. */
  const scopeOf = (name) => ({
    label: name === undefined ? "" : ` in ${quote(name)}`,
    windows: async () => {
      lookedIn = name;
      const all = await windowsInUse();
      return name === undefined ? all : windowsNamed(all, name);
    },
  });

  /**
   * The controls `name` fits best, in the front window that has one. `seen`
   * gathers every name passed over, for a failure to offer the nearest.
   */
  const search = async (scope, roles, name, seen) => {
    let best;
    for (const target of await scope.windows()) {
      const elements = await readTree(target);
      const candidates = elements.filter(
        (each) =>
          (roles
            ? roles.includes(each.role) ||
              (roles === ROLES.toggle && isSwitchButton(each))
            : !each.isInMenuBar) &&
          !(roles && !roles.includes("menuitem") && each.isInMenuBar),
      );
      seen.push(...candidates.map((each) => each.name).filter(Boolean));
      const found = bestMatches(candidates, name);
      if (found.length === 0) continue;
      const tier = name === undefined ? 0 : tierOf(found[0].name, name);
      if (!best || tier < best.tier) best = { found, target, tier };
      if (tier <= 1) break;
    }
    return best;
  };

  const thing = (scope, { kind, name, nth, roles }) => {
    const label = `${kind}${name === undefined ? "" : ` ${quote(name)}`}${nth === undefined ? "" : ` #${nth}`}${scope.label}`;
    const locate = async ({ isOptional = false, timeout = FIND_MS } = {}) => {
      const seen = [];
      const hit = await poll(async () => {
        seen.length = 0;
        const best = await search(scope, roles, name, seen);
        if (!best) return undefined;
        // A control that acts beats the label beside it with the same words.
        const acting = actingIn(best.found);
        // A combobox and the field typed into inside it share a name.
        const typed = acting.filter((each) => each.role === "edit");
        const found =
          typed.length > 0 ? typed : acting.length > 0 ? acting : best.found;
        return nth === undefined
          ? { ...best, element: found[0], found }
          : found.at(nth) && {
              ...best,
              element: found.at(nth),
              found: [found.at(nth)],
            };
      }, timeout);
      if (!hit) {
        if (isOptional) return undefined;
        throw new WordError(missing(label, seen, name));
      }
      if (hit.found.length > 1 && !isOptional) {
        throw new WordError(
          `${hit.found.length} things are ${label}: ${hit.found.map((each, index) => `${index} ${describe(each)}`).join("; ")}. Add .nth(i).`,
        );
      }
      return hit;
    };
    /** The control once it is enabled, which a dialog's button is only after its field is filled. */
    const ready = async () => {
      const first = await locate();
      if (first.element.isEnabled) return first;
      const hit = await poll(async () => {
        const now = await locate({ isOptional: true, timeout: 0 });
        return now?.element.isEnabled && now;
      }, FIND_MS);
      if (!hit) throw new WordError(`${label} is disabled.`);
      return hit;
    };
    const press = async (tool = "click", delivery = {}) => {
      const { element, target } = await ready();
      await act(tool, {
        ...ids(target),
        ...delivery,
        element_token: element.token,
      });
    };
    /**
     * Types in the background, and again with the window in front when the
     * field did not change: some take the text without a word and drop it.
     */
    const typeInto = async (text, isReplacing) => {
      const { element: before } = await ready();
      const valueNow = async () =>
        (await locate({ isOptional: true, timeout: 0 }))?.element.value ?? "";
      for (const delivery of [{}, { delivery_mode: "foreground" }]) {
        if (isReplacing) {
          await press("click", delivery);
          const { target } = await locate();
          await sendKeys(isMac ? "cmd+a" : "ctrl+a", {
            ...ids(target),
            ...delivery,
          });
        }
        const { element, target } = await locate();
        await sendText(text, {
          ...ids(target),
          ...delivery,
          element_token: element.token,
        });
        if (before.isSecure) return;
        const took = await poll(async () => {
          const value = await valueNow();
          return isReplacing
            ? value === String(text)
            : value !== (before.value ?? "");
        }, 800);
        if (took) return;
        if (!delivery.delivery_mode) noteInFront();
      }
      throw new WordError(
        `${label} has ${shownAs(await valueNow())} after typing ${shownAs(String(text))}.`,
      );
    };
    const isOn = async () => {
      const { element } = await locate();
      if (element.isOn === undefined) {
        throw new WordError(`${label} does not say whether it is on.`);
      }
      return element.isOn;
    };
    return {
      /** @word thing.nth(i): the i-th of several with one name (0 first, -1 last) */
      nth: (index) => thing(scope, { kind, name, nth: index, roles }),
      /** @word thing.click({ button }): presses it; button "right" opens its menu */
      click: ({ button } = {}) =>
        step(`click ${label}`, () =>
          press(button === "right" ? "right_click" : "click"),
        ),
      /** @word thing.fill(text): replaces what a field has, and checks it took */
      fill: (text) =>
        step(`fill ${label}`, async () => {
          const { element, target } = await locate();
          const holds = async () =>
            (await locate({ isOptional: true, timeout: 0 }))?.element.value ===
            String(text);
          actedIn = target.pid;
          const result = await call("set_value", {
            ...ids(target),
            element_token: element.token,
            value: String(text),
          });
          if (!result.isError && (element.isSecure || (await poll(holds, 600))))
            return;
          notes.push("typed");
          await typeInto(text, true);
        }),
      /** @word thing.type(text): types at its cursor, keeping what it has */
      type: (text) => step(`type into ${label}`, () => typeInto(text, false)),
      /** @word thing.turn(on): flips a switch or checkbox unless it is already so, and waits until it is */
      turn: (on) =>
        step(`turn ${label} ${on ? "on" : "off"}`, async () => {
          if ((await isOn()) === on) {
            notes.push("already");
            return;
          }
          await press();
          if (!(await poll(async () => (await isOn()) === on, FIND_MS))) {
            throw new WordError(
              `${label} is still ${on ? "off" : "on"} after a press.`,
            );
          }
        }),
      /** @word thing.isOn(): whether a switch or checkbox is on */
      isOn: () => step(`read ${label}`, isOn),
      /** @word thing.value(): what a field has */
      value: () =>
        step(`read ${label}`, async () => (await locate()).element.value ?? ""),
      /** @word thing.exists(): whether it is on screen now, without waiting */
      exists: () =>
        step(`look for ${label}`, async () =>
          Boolean(await locate({ isOptional: true, timeout: 0 })),
        ),
      /** @word thing.wait({ timeout }) / thing.gone({ timeout }): until it shows, or until it no longer does */
      wait: (options) =>
        step(`wait for ${label}`, async () => {
          await locate(options);
        }),
      gone: ({ timeout = FIND_MS } = {}) =>
        step(`wait until ${label} is gone`, async () => {
          const isGone = await poll(
            async () => !(await locate({ isOptional: true, timeout: 0 })),
            timeout,
          );
          if (!isGone) throw new WordError(`${label} is still on screen.`);
        }),
    };
  };

  const findersIn = (scope) => ({
    button: (name) =>
      thing(scope, { kind: "button", name, roles: ROLES.button }),
    field: (name) => thing(scope, { kind: "field", name, roles: ROLES.field }),
    find: (role, name) => {
      const wanted = String(role).replace(/^AX/u, "").toLowerCase();
      return thing(scope, { kind: wanted, name, roles: [wanted] });
    },
    item: (name) => thing(scope, { kind: "item", name, roles: ROLES.item }),
    toggle: (name) =>
      thing(scope, { kind: "toggle", name, roles: ROLES.toggle }),
  });

  const clickPoint = async ({ scale = 1, x, y }) => {
    if (input)
      await input({
        action: "click",
        x: Math.round(x * scale),
        y: Math.round(y * scale),
      });
    else await act("click", { scope: "desktop", x, y });
  };

  /** Clicks the one line of a picture a name fits. */
  const clickLine = async (lines, name) => {
    if (lines.length > 1) {
      const where = lines
        .map(({ text, x, y }) => `${quote(text)} at ${x},${y}`)
        .join("; ");
      throw new WordError(
        `The picture shows ${quote(name)} ${lines.length} times: ${where}. Say more of the line.`,
      );
    }
    await clickPoint(lines[0]);
  };

  const clickNamed = (scope, name) =>
    step(`click ${quote(name)}${scope.label}`, async () => {
      const seen = [];
      const hit = await poll(async ({ elapsed, isLast }) => {
        seen.length = 0;
        const best = await search(scope, undefined, name, seen);
        const acting = actingIn(best?.found ?? []);
        const pressed = acting.length > 0 && {
          ...best,
          element: acting[0],
          found: acting,
        };
        if (scope.label || best?.tier <= 1) return pressed;
        if (!pressed && elapsed < PICTURE_AFTER_MS && !isLast) return undefined;
        // "Open" in a system prompt is a closer fit than a control whose
        // longer name has the word in it.
        const lines = linesNamed(await picture(), name);
        const isLoose = lines.length === 0 || tierOf(lines[0].text, name) > 1;
        return pressed && isLoose ? pressed : lines.length > 0 && { lines };
      }, FIND_MS);
      if (!hit)
        throw new WordError(
          missing(`control ${quote(name)}${scope.label}`, seen, name),
        );
      if (hit.lines) {
        notes.push("found in the picture");
        await clickLine(hit.lines, name);
        return;
      }
      if (hit.found.length > 1) {
        throw new WordError(
          `${hit.found.length} controls are named ${quote(name)}${scope.label}: ${hit.found.map(describe).join("; ")}. Name the kind: button(), item(), find(role, name).`,
        );
      }
      await act("click", {
        ...ids(hit.target),
        element_token: hit.element.token,
      });
    });

  /** Whether a tree of the scope, or the picture when asked, shows `text`. */
  const shows = async (scope, text, withPicture) => {
    for (const target of await scope.windows()) {
      const elements = await readTree(target);
      const hit = elements.find(
        (each) =>
          !each.isInMenuBar &&
          (tierOf(each.name, text) !== undefined ||
            tierOf(each.value, text) !== undefined),
      );
      if (hit)
        return hit.value && tierOf(hit.value, text) !== undefined
          ? hit.value
          : hit.name;
    }
    return withPicture ? textIn((await picture()).lines, text) : undefined;
  };

  const seeIn =
    (scope) =>
    (text, { timeout = FIND_MS } = {}) =>
      step(`see ${quote(text)}${scope.label}`, async () => {
        const line = await poll(
          ({ elapsed, isLast }) =>
            shows(
              scope,
              text,
              !scope.label && (elapsed >= PICTURE_AFTER_MS || isLast),
            ),
          timeout,
        );
        if (!line)
          throw new WordError(
            `No ${quote(text)}${scope.label} on screen after ${timeout / 1000} s.`,
          );
        return line;
      });

  const goneIn =
    (scope) =>
    (text, { timeout = FIND_MS } = {}) =>
      step(`wait until ${quote(text)}${scope.label} is gone`, async () => {
        const isGone = await poll(
          async () => !(await shows(scope, text, !scope.label)),
          timeout,
        );
        if (!isGone)
          throw new WordError(
            `${quote(text)}${scope.label} is still on screen.`,
          );
      });

  // --- windows ----------------------------------------------------------

  /** The front window of a scope, waited for. */
  const frontOf = async (scope, timeout = FIND_MS) => {
    const target = await poll(async () => (await scope.windows())[0], timeout);
    if (target) return target;
    const open = (await listWindows()).map(windowLabel);
    throw new WordError(
      `No window${scope.label.replace(" in", "")}. On screen: ${open.join("; ") || "none"}.`,
    );
  };

  const invokeMenu = async (scope, path) => {
    const target = await frontOf(scope);
    if (isMac) {
      try {
        await act("invoke_menu", { ...ids(target), path });
      } catch (error) {
        throw new WordError(
          `No menu ${path.join(" > ")} in ${windowLabel(target)}: ${error.message}`,
        );
      }
      return;
    }
    // Windows apps draw their menus in windows of their own, so each level is
    // a press on what the one before it opened.
    for (const [index, name] of path.entries()) {
      const level = index === 0 ? scope : scopeOf();
      const { element, target: owner } = await poll(async () => {
        const best = await search(
          level,
          [...ROLES.item, ...ROLES.button],
          name,
          [],
        );
        return (
          best && {
            element: best.found.find((each) => each.token),
            target: best.target,
          }
        );
      }, FIND_MS).then((hit) => {
        if (!hit?.element) throw new WordError(`No menu item ${quote(name)}.`);
        return hit;
      });
      await act("click", { ...ids(owner), element_token: element.token });
    }
  };

  const windowNamed = (name) => {
    const scope = scopeOf(name);
    return {
      ...findersIn(scope),
      click: (what) => clickNamed(scope, what),
      exists: () =>
        step(
          `look for window ${quote(name)}`,
          async () => (await scope.windows()).length > 0,
        ),
      gone: ({ timeout = FIND_MS } = {}) =>
        step(`wait until window ${quote(name)} is gone`, async () => {
          if (
            !(await poll(
              async () => (await scope.windows()).length === 0,
              timeout,
            ))
          ) {
            throw new WordError(`Window ${quote(name)} is still open.`);
          }
        }),
      menu: (...path) =>
        step(`menu ${path.join(" > ")}${scope.label}`, () =>
          invokeMenu(scope, path),
        ),
      press: (chord) =>
        step(`press ${chord}${scope.label}`, async () =>
          sendKeys(chord, ids(await frontOf(scope))),
        ),
      see: seeIn(scope),
      state: () =>
        step(`read window ${quote(name)}`, async () => {
          await frontOf(scope);
          const described = [];
          for (const target of (await scope.windows()).slice(0, 3))
            described.push(await describeWindow(target));
          return described.join("\n");
        }),
      type: (text) =>
        step(`type${scope.label}`, async () =>
          sendText(text, ids(await frontOf(scope))),
        ),
      wait: ({ timeout } = {}) =>
        step(`wait for window ${quote(name)}`, async () => {
          actedIn = (await frontOf(scope, timeout)).pid;
        }),
    };
  };

  const describeWindow = async (target) => {
    // An Electron app builds its tree once something has read it.
    const lines = await poll(async () => {
      const read = outline(await readTree(target));
      return read.length > 0 && read;
    }, TREE_MS);
    const why =
      unread.get(target.window_id) ?? "nothing in its accessibility tree";
    return [`${windowLabel(target)}:`, ...(lines ?? [`  (${why})`])].join("\n");
  };

  /** The screen as text: the windows, what the one in question has (the one a word named last, or the app in use), what only the picture shows. */
  const describeScreen = async () => {
    const open = await listWindows();
    const [inUse] = await windowsInUse();
    const shown =
      (lookedIn === undefined ? undefined : windowsNamed(open, lookedIn)[0]) ??
      inUse;
    const trees = [];
    for (const target of open.slice(0, 4)) trees.push(await readTree(target));
    const taken = await picture();
    const titles = open.map(({ title }) => ({ name: title ?? "" }));
    const visible = trees.flat().filter((each) => !each.isInMenuBar);
    const drawn = onlyDrawn(taken.lines, [...visible, ...titles]);
    return [
      `Open windows, front first: ${open.map(windowLabel).join("; ") || "none"}`,
      ...(shown ? [await describeWindow(shown)] : []),
      ...(drawn.length > 0
        ? [
            "Only in the picture, with its click point:",
            ...drawn
              .slice(0, 30)
              .map(({ text, x, y }) => `  ${x},${y} ${text}`),
          ]
        : []),
      `picture: ${taken.file}`,
    ].join("\n");
  };

  // --- file dialogs -----------------------------------------------------

  /**
   * A file dialog's confirm button, which is named for what it does (Open,
   * Save, Allow, Select Folder) and sits beside Cancel. Other buttons share
   * those names: Windows calls a dropdown's arrow "Open".
   */
  const confirmButton = (elements) => {
    // The arrow that is part of a split Open button has no name.
    const buttons = elements.filter(
      (each) =>
        ROLES.button.includes(each.role) &&
        each.name &&
        each.token &&
        !each.isInMenuBar,
    );
    const cancel = buttons.findIndex((each) => fold(each.name) === "cancel");
    const beside = [buttons[cancel - 1], buttons[cancel + 1]].filter(Boolean);
    return beside.find((each) => CONFIRM.test(each.name)) ?? beside[0];
  };

  /** Whether a window's rows are a file dialog's: a Cancel button beside a name box or a list of files. */
  const isFileDialog = (elements) => {
    const shown = elements.filter((each) => !each.isInMenuBar);
    return (
      shown.some(
        (each) => each.role === "button" && fold(each.name) === "cancel",
      ) &&
      shown.some(
        (each) =>
          each.role === "browser" ||
          (ROLES.field.includes(each.role) && FILE_FIELD.test(each.name)) ||
          (["outline", "splitgroup"].includes(each.role) && each.name),
      )
    );
  };

  const fileDialog = async () => {
    for (const target of await windowsInUse()) {
      const elements = await readTree(target);
      if (isFileDialog(elements)) return { elements, target };
    }
    return undefined;
  };

  /**
   * Types a path into the folder field macOS's file dialogs open on
   * cmd+shift+g, which takes keys only from the keyboard itself and so only
   * with its app in front.
   */
  const goToFolder = async (target, folder) => {
    // In a Save dialog the field is part of its tree. In an Open dialog it is
    // a window of its own, with nothing in it to read.
    const known = new Set((await listWindows()).map((each) => each.window_id));
    const isOpen = async () =>
      (await listWindows()).some(
        (each) => each.pid === target.pid && !known.has(each.window_id),
      ) ||
      (await readTree(target)).some(
        (each) => fold(each.name || each.value) === "go to folder",
      );
    noteInFront();
    // Refused for a window that has the dialog as a sheet, after the app has come forward.
    await call("bring_to_front", ids(target));
    const onScreen = { scope: "desktop" };
    await act("hotkey", { ...onScreen, keys: ["cmd", "shift", "g"] });
    if (!(await poll(isOpen, FIND_MS)))
      throw new WordError("The file dialog did not open its folder field.");
    await act("type_text", { ...onScreen, text: folder });
    await act("press_key", { ...onScreen, key: "return" });
    if (!(await poll(async () => !(await isOpen()), FIND_MS))) {
      throw new WordError(`The file dialog did not go to ${shownAs(folder)}.`);
    }
  };

  const pickFile = async (wanted) => {
    if (system === "linux") {
      throw new WordError(
        "pickFile answers macOS's and Windows' file dialogs only. On Linux, use field() and button() on the dialog.",
      );
    }
    // Windows' dialogs take a home folder by its variable and refuse `/`.
    const path = isMac
      ? wanted
      : wanted.replace(/^~(?=[/\\])/u, "%USERPROFILE%").replaceAll("/", "\\");
    const dialog = await poll(fileDialog, FIND_MS);
    if (!dialog) throw new WordError("No file dialog is open.");
    const { target } = dialog;
    const name = dialog.elements.find(
      (each) => ROLES.field.includes(each.role) && FILE_FIELD.test(each.name),
    );
    if (isMac) {
      const isSaving = name !== undefined;
      const cut = path.lastIndexOf("/");
      if (isSaving) {
        await thing(scopeOf(), {
          kind: "field",
          name: name.name,
          roles: ROLES.field,
        }).fill(path.slice(cut + 1));
      }
      const folder = isSaving ? path.slice(0, cut) : path;
      if (folder) {
        await goToFolder(target, folder);
      }
    } else {
      if (!name) throw new WordError("The file dialog has no name box.");
      await thing(scopeOf(target.title), {
        kind: "field",
        name: name.name,
        roles: ["edit"],
      }).fill(path);
    }
    const confirm = await poll(async () => {
      const button = confirmButton(await readTree(target));
      return button?.isEnabled && button;
    }, FIND_MS);
    if (!confirm)
      throw new WordError(
        "The file dialog has no confirm button that is enabled.",
      );
    await act("click", { ...ids(target), element_token: confirm.token });
    if (
      !(await poll(async () => !isFileDialog(await readTree(target)), FIND_MS))
    ) {
      throw new WordError(
        `The file dialog is still open after ${quote(confirm.name)}.`,
      );
    }
  };

  // --- the words --------------------------------------------------------

  const all = scopeOf();
  const words = {
    ...findersIn(all),
    /** @word window(name): a window by title or app, the front one that fits: every word below on it alone (window("Print").button("Cancel")), and .wait(), .gone(), .exists(), .state() */
    window: windowNamed,
    /** @word windows(): the windows on screen, front first, each { app_name, title, pid, window_id } */
    windows: () => step("list windows", listWindows),
    /** @word button(name), field(name), toggle(name), item(name): a control by its name, in any window, the app in use first. item is a row, a tab or a menu item; toggle a switch, checkbox or radio button */
    /** @word find(role, name): a control of any other role, as a tree names it ("slider", "statictext") */
    /** @word click(name): presses whatever has that name. When no window has it, clicks those words in a picture of the screen, which is how a macOS permission prompt or Gatekeeper is answered: click("Allow") */
    click: (name) => clickNamed(all, name),
    /** @word see(text, { timeout }): waits until the text shows, in a window or in the picture, and returns its line; gone(text) waits until it does not */
    see: seeIn(all),
    gone: goneIn(all),
    /** @word press(chord): keys to the app in use, which is the one the script last acted in or waited for a window of, or else the front one: "enter", "cmd+shift+s", "ctrl+l" */
    press: (chord) =>
      step(`press ${chord}`, async () =>
        sendKeys(chord, ids(await frontOf(all))),
      ),
    /** @word type(text): types into what has the keyboard in the app in use */
    type: (text) =>
      step("type", async () => sendText(text, ids(await frontOf(all)))),
    /** @word menu("File", "Save…"): picks a menu item of the app in use */
    menu: (...path) =>
      step(`menu ${path.join(" > ")}`, () => invokeMenu(all, path)),
    /** @word pickFile(path): answers the file dialog that is open on macOS or Windows: a file or folder to open, or the folder and name to save as, where ~ is the home folder on both; waits until it closes */
    pickFile: (path) => step(`pick ${path}`, () => pickFile(path)),
    /** @word open(target): an app by name, a file, a folder, a web page or a settings page ("ms-settings:clipboard", "x-apple.systempreferences:…") */
    open: (target) =>
      step(`open ${target}`, async () => {
        const isAddress = /^[\w.-]{2,}:|^[/~]/u.test(target);
        if (isMac) {
          const quoted = `'${target.replaceAll("'", `'\\''`)}'`.replace(
            /^'~\//u,
            "~/'",
          );
          await runOnHost(`open ${isAddress ? "" : "-a "}${quoted}`);
          actedIn = undefined;
          return;
        }
        const { structuredContent } = await act(
          "launch_app",
          isAddress ? { urls: [target] } : { name: target },
        );
        actedIn = structuredContent?.pid;
      }),
    /** @word screen: the screen as a picture. screen.text() is its words, each line with its click point; screen.see(text) and screen.click(text) look only there */
    screen: {
      click: (name) =>
        step(`click ${quote(name)} in the picture`, async () => {
          let names = [];
          const lines = await poll(async () => {
            const taken = await picture();
            names = taken.lines.map((line) => line.text);
            const found = linesNamed(taken, name);
            return found.length > 0 && found;
          }, FIND_MS);
          if (!lines)
            throw new WordError(
              missing(`${quote(name)} in the picture`, names, name),
            );
          await clickLine(lines, name);
        }),
      see: (text, { timeout = FIND_MS } = {}) =>
        step(`see ${quote(text)} in the picture`, async () => {
          const line = await poll(
            async () => textIn((await picture()).lines, text),
            timeout,
          );
          if (!line)
            throw new WordError(
              `No ${quote(text)} in the picture after ${timeout / 1000} s.`,
            );
          return line;
        }),
      text: () =>
        step("read the picture", async () => {
          const { lines } = await picture();
          return (
            lines.map(({ text, x, y }) => `${x},${y} ${text}`).join("\n") ||
            "No text found"
          );
        }),
    },
    /** @word state(): what is on screen as text: the windows, the controls of the one in use (the front one at first), and words only the picture shows */
    state: () =>
      step("read the screen", () => {
        lookedIn = undefined;
        return describeScreen();
      }),
    /** @word shot(file?): a picture of the screen; returns its path */
    shot: (file) => step("picture", async () => (await picture(file)).file),
    /** @word ssh(command): runs a command on the host and returns what it printed, in the login shell, or PowerShell on Windows, quoted only once; fails when it exits non-zero */
    ssh: (command) =>
      step(`ssh ${command.split("\n")[0].slice(0, 60)}`, async () =>
        (await runOnHost(command)).trim(),
      ),
    /** @word tool(name, { window, ...args }): any of the driver's own tools, for what no word covers (drag, scroll, zoom), on the window named */
    tool: (name, { window, ...args } = {}) =>
      step(`tool ${name}`, async () => {
        const target =
          window === undefined ? {} : ids(await frontOf(scopeOf(window)));
        const result = await act(name, { ...target, ...args });
        return result.structuredContent ?? textOf(result);
      }),
    /** @word until(check, { timeout }): waits until a function returns something truthy, and returns it */
    until: (check, { timeout = FIND_MS } = {}) =>
      step("wait for a check", async () => {
        const value = await poll(check, timeout);
        if (!value)
          throw new WordError(
            `The check was not true after ${timeout / 1000} s.`,
          );
        return value;
      }),
  };
  return { describeScreen, words };
}

// --- pure parts, tested without a host ------------------------------------

/** The names the driver knows a key by, for the ones people write otherwise. */
const KEY_NAMES = {
  command: "cmd",
  control: "ctrl",
  enter: "return",
  esc: "escape",
  option: "alt",
};
/** The name box of a file dialog. */
const FILE_FIELD = /^(?:file name|folder|save as)\b/iu;
const CONFIRM =
  /^(?:add|allow|choose|open|save|select|select folder|upload)$/iu;
/** The menu bar's height in a picture of the screen, whose words say nothing. */
const MENU_BAR_PX = 20;

/** The desktop, the taskbar and the driver's own cursor, which are never the target. */
function isScenery({ app_name, title }) {
  return (
    /^cua.?driver/iu.test(app_name ?? "") ||
    /^(?:window server|dock)$/iu.test(app_name ?? "") ||
    title === "Program Manager"
  );
}

function windowLabel({ app_name, title }) {
  return `${(app_name ?? "?").replace(/\.exe$/iu, "")}${title ? ` ${shownAs(title)}` : ""}`;
}

/** The windows a name fits best, by title or by app. */
export function windowsNamed(windows, name) {
  const byTitle = bestMatches(windows, name, (each) => each.title);
  const byApp = bestMatches(windows, name, (each) =>
    each.app_name?.replace(/\.exe$/iu, ""),
  );
  const tier = (found, nameOf) =>
    found.length > 0 ? (tierOf(nameOf(found[0]), name) ?? 9) : 9;
  return tier(byApp, (each) => each.app_name?.replace(/\.exe$/iu, "")) <=
    tier(byTitle, (each) => each.title)
    ? byApp
    : byTitle;
}

/** What can be pressed among rows of one name: the controls, or the text itself when no control has the name. */
function actingIn(found) {
  const pressable = found.filter((each) => each.token);
  const controls = pressable.filter((each) => !TEXT_ROLES.includes(each.role));
  return controls.length > 0 ? controls : pressable;
}

/** Windows calls a switch a button, one that says whether it is on. */
function isSwitchButton({ isOn, role }) {
  return role === "button" && isOn !== undefined;
}

/** A tree's rows as the words use them. */
export function elementsIn(structured) {
  let menuBarDepth = Infinity;
  const elements = rowsIn(structured ?? {}).map((row) => {
    const role = String(row.role ?? "")
      .replace(/^AX/u, "")
      .toLowerCase();
    if (row.depth <= menuBarDepth) menuBarDepth = Infinity;
    if (role === "menubar" || role === "menubaritem")
      menuBarDepth = Math.min(menuBarDepth, row.depth);
    return {
      depth: row.depth,
      isEnabled: row.enabled !== false,
      isInMenuBar: menuBarDepth !== Infinity,
      isOn: isStateful(row.role, role) ? row.selected : undefined,
      isSecure: role === "securetextfield",
      name: row.label ?? "",
      role,
      token: row.element_token,
      value: row.value,
    };
  });
  // A switch or a field with no name is called what the text before it says.
  for (const [index, each] of elements.entries()) {
    if (!each.name && each.token && LABELED.includes(each.role)) {
      each.name = textBefore(elements, index);
    }
  }
  return elements;
}

/** Whether a row's `selected` says it is on: macOS gives one to every control, and a button's means nothing. */
function isStateful(given, role) {
  return (
    !String(given).startsWith("AX") ||
    [...ROLES.toggle, ...ROLES.item].includes(role)
  );
}

/**
 * The rows of a tree, its plain text included. The driver lists only what
 * takes an action among a window's elements. On Windows the rest is in its
 * observations; on macOS only the tree it prints has it, and there an element
 * with no name of its own is listed under its identifier or its value.
 */
function rowsIn({ elements = [], observations, tree_markdown: tree = "" }) {
  if (!/^\s*- (?:\[\d+\] )?AX\w/u.test(tree)) {
    const known = new Set(elements.map((row) => row.label));
    return [
      ...elements,
      ...(observations ?? []).filter((row) => !known.has(row.label)),
    ];
  }
  const byIndex = new Map(elements.map((row) => [row.element_index, row]));
  return tree.split(/\n(?=\s*- (?:\[\d+\] )?AX\w)/u).flatMap((line) => {
    const index = /^\s*- \[(\d+)\]/u.exec(line)?.[1];
    const element =
      index === undefined ? undefined : byIndex.get(Number(index));
    const printed = PRINTED_ROW.exec(line)?.groups;
    if (!printed) return element ? [element] : [];
    return [
      {
        value: printed.value,
        ...element,
        depth: printed.indent.length / 2,
        label: printed.title || printed.description,
        role: printed.role,
      },
    ];
  });
}

/** A row as macOS trees are printed: `- [3] AXButton "title" = "value" (description) [id=… actions=[…]]`. */
const PRINTED_ROW =
  /^(?<indent>\s*)- (?:\[\d+\] )?(?<role>AX\w+)(?: "(?<title>[\s\S]*?)")?(?: = "(?<value>[\s\S]*?)")?(?: \((?<description>[\s\S]*?)\))?(?: \[(?:id|help|enabled|actions|custom_actions)=[\s\S]*)?$/u;
const LABELED = [...ROLES.field, ...ROLES.toggle, "popupbutton", "slider"];

/** The text right before a control in the same box, a title and its description both. */
function textBefore(elements, index) {
  const lines = [];
  for (let at = index - 1; at >= 0; at--) {
    const { depth, name, role, value } = elements[at];
    if (depth !== elements[index].depth || role !== "statictext") break;
    lines.unshift((name || value || "").replace(/:$/u, ""));
  }
  return lines.join(" / ");
}

/** A name or text as a description shows it: on one line, its backslashes as they are. */
function shownAs(text) {
  return `"${text.trim().replaceAll(/\s*[\r\n]+\s*/gu, " ⏎ ")}"`;
}

function describe({ isOn, name, role, value }) {
  return [
    role,
    ...(name ? [shownAs(name)] : []),
    ...(isOn === undefined ? [] : [isOn ? "(on)" : "(off)"]),
    ...(value && value !== name && isOn === undefined
      ? [`= ${shownAs(value.length > 200 ? `${value.slice(0, 200)}…` : value)}`]
      : []),
    ...(!name && !value && ROLES.field.includes(role) ? ["(empty)"] : []),
  ].join(" ");
}

/** Parts of a window that say nothing about what is in it. */
const CHROME =
  /^(?:minimize|maximize|restore|close|system|(?:minimize|maximize|restore|close) .*|column (?:left|right)|page (?:left|right|up|down)|line (?:up|down))$/iu;
const BOXES = [
  "appbar",
  "group",
  "header",
  "list",
  "pane",
  "rulermarker",
  "scrollbar",
  "splitgroup",
  "statusbar",
  "titlebar",
  "toolbar",
  "window",
];

/** A tree as text, neighbors of one kind on one line, without menus, window buttons and empty boxes. */
export function outline(elements, max = MAX_LINES) {
  const lines = [];
  let above = "";
  let kind;
  for (const [index, each] of elements.entries()) {
    const isText = TEXT_ROLES.includes(each.role);
    const shown = each.name || (isText ? each.value : "");
    if (
      each.isInMenuBar ||
      BOXES.includes(each.role) ||
      (!shown && !each.value && !ROLES.field.includes(each.role))
    )
      continue;
    if (each.role === "button" && CHROME.test(each.name)) continue;
    // The label inside a button or row, or before a switch, which its own name gives.
    if (isText && above.includes(fold(shown))) continue;
    const next =
      isText &&
      elements.slice(index).find((other) => !TEXT_ROLES.includes(other.role));
    if (
      next &&
      LABELED.includes(next.role) &&
      next.name.includes(shown.replace(/:$/u, ""))
    )
      continue;
    if (!isText) above = fold(shown);
    const line = `${isText ? shownAs(shown) : describe(each).slice(each.role.length + 1)}${each.isEnabled ? "" : " (disabled)"}`;
    const last = lines.length - 1;
    if (!isText && kind === each.role && lines[last].length + line.length < 160)
      lines[last] += `, ${line}`;
    else lines.push(isText ? line : `${each.role} ${line}`);
    kind = isText ? undefined : each.role;
  }
  return [
    ...lines.slice(0, max),
    ...(lines.length > max ? [`… ${lines.length - max} more`] : []),
  ].map((line) => `  ${line}`);
}

/** The lines of a picture a name fits best. */
function linesNamed({ lines }, name) {
  return bestMatches(lines, name, (line) => line.text);
}

/** What a picture shows that fits `wanted`: a line of it, or a paragraph when the words run over several lines. */
export function textIn(lines, wanted) {
  const [line] = bestMatches(lines, wanted, (each) => each.text);
  return (
    line?.text ?? bestMatches(paragraphsIn(lines), wanted, (text) => text)[0]
  );
}

/** The lines of a picture joined where one sits right under another. */
function paragraphsIn(lines) {
  const paragraphs = [];
  for (const line of lines.toSorted((a, b) => a.y - b.y)) {
    const above = paragraphs.findLast(({ last }) => {
      const gap = line.y - last.y;
      return (
        gap > 0 &&
        gap <= 2 * last.h &&
        Math.abs(line.x - last.x) < (line.w + last.w) / 2
      );
    });
    if (above)
      Object.assign(above, { last: line, text: `${above.text} ${line.text}` });
    else paragraphs.push({ last: line, text: line.text });
  }
  return paragraphs.map(({ text }) => text);
}

/** The lines of a picture that no tree has, less what recognition makes of icons. */
export function onlyDrawn(lines, elements) {
  const plain = (text) =>
    fold(text)
      .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  const texts = elements.flatMap(({ name, value }) => [
    plain(name),
    plain(value),
  ]);
  const known = texts.join(" ");
  return lines.filter(({ text, y }) => {
    // An icon before a label reads as a stray letter or two.
    const words = plain(text).replace(/^(?:\S{1,2} )+/u, "");
    if (y <= MENU_BAR_PX || words.length <= 2) return false;
    // A button's one word turns up in the middle of other text too easily to call it known.
    return words.includes(" ")
      ? !known.includes(words)
      : !texts.includes(words);
  });
}

function missing(label, seen, name) {
  const near = name === undefined ? [] : nearest(seen, name);
  return `No ${label} on screen.${near.length > 0 ? `\nNearest: ${near.map(quote).join(", ")}` : ""}`;
}

/** Whether the driver refused only because the target takes no background input. */
export function isBackgroundRefusal(result) {
  if (!result.isError) return false;
  const told = JSON.stringify([
    result.structuredContent ?? "",
    result.content ?? "",
  ]);
  return (
    told.includes("background_unavailable") &&
    !/security_prompt|consent prompt/iu.test(told)
  );
}
