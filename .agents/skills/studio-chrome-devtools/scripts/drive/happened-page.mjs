// Stays in the window while a run drives it, and remembers the last few
// hundred things that happened there: presses and what they landed on, who
// took the keyboard, wheel turns, chords, and what changed in the tabs, each
// with the code that did it. It never keeps a typed character. Loaded as text
// by happened.mjs, which replaces an older copy of it.
// oxlint-disable-next-line eslint/no-unused-expressions -- happened.mjs adds the call
((version) => {
  if (window.__driveHappened?.version === version) return;
  window.__driveHappened?.stop();
  const MOST = 400;
  const entries = [];
  const stops = [];
  const now = () => performance.timeOrigin + performance.now();
  const stackHere = () => {
    const was = Error.stackTraceLimit;
    Error.stackTraceLimit = 60;
    const { stack } = new Error();
    Error.stackTraceLimit = was;
    return stack;
  };
  const add = (entry) => {
    entries.push(entry);
    if (entries.length > MOST) entries.shift();
    return entry;
  };
  const listen = (type, heard) => {
    const options = { capture: true, passive: true };
    addEventListener(type, heard, options);
    stops.push(() => removeEventListener(type, heard, options));
  };

  const CONTROL = "button, a, input, textarea, select, summary, label, webview, [contenteditable=true], [role=button], [role=tab], [role=option], [role=switch], [role=checkbox], [role=radio], [role=link], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=textbox]";
  const controlOf = (element) => element?.closest?.(CONTROL) ?? element;
  const nameOf = (element) => {
    if (!element || element === document || element === document.body || element === document.documentElement) return "the window's own background";
    if (element.localName === "webview") return `the page ${JSON.stringify((element.getAttribute("src") ?? "").slice(0, 60))}`;
    const role = element.getAttribute("role") ?? element.localName;
    // A menu or a dialog holds too many words to be known by them.
    const isHolder = /^(?:menu|dialog|alertdialog|listbox|region|main|form)$/.test(role);
    const label = (element.getAttribute("aria-label") ?? (isHolder ? document.getElementById(element.getAttribute("aria-labelledby") ?? "")?.textContent : element.matches("input, textarea, [contenteditable=true]") ? element.getAttribute("placeholder") : element.querySelector("style") ? element.innerText : element.textContent) ?? "").replace(/\s+/g, " ").trim();
    return `${role}${label ? ` ${JSON.stringify(label.length > 40 ? `${label.slice(0, 39)}…` : label)}` : ""}`;
  };
  const boxOf = (element) => {
    if (!element?.isConnected) return undefined;
    const { height, width, x, y } = element.getBoundingClientRect();
    return { height: Math.round(height), width: Math.round(width), x: Math.round(x), y: Math.round(y) };
  };

  /** The press under way or done last, with the control it went down on. */
  let press;
  listen("pointerdown", ({ button, clientX, clientY, target }) => {
    const control = controlOf(target);
    press = { control, entry: add({ at: now(), box: boxOf(control), button, down: nameOf(control), kind: "press", x: Math.round(clientX), y: Math.round(clientY) }) };
  });
  listen("pointerup", ({ target }) => {
    if (!press) return;
    const { control, entry } = press;
    entry.upAfterMs = now() - entry.at;
    entry.boxAtUp = boxOf(control);
    const at = controlOf(target);
    if (at !== control) entry.up = nameOf(at);
  });
  listen("click", ({ detail, target }) => {
    if (press && detail > 0) press.entry.clicked = nameOf(controlOf(target));
  });
  listen("contextmenu", () => {
    if (press) press.entry.clicked = press.entry.down;
  });
  listen("pointercancel", () => {
    if (press) press.entry.up = "nothing: the press was taken over, as a drag or a scroll is";
  });

  listen("focusin", ({ target }) => {
    add({ at: now(), kind: "keyboard", stack: stackHere(), text: `keyboard → ${nameOf(target)}` });
  });
  listen("focusout", ({ relatedTarget, target }) => {
    if (!relatedTarget) add({ at: now(), kind: "keyboard", stack: stackHere(), text: `keyboard left ${nameOf(target)}` });
  });
  listen("keydown", ({ altKey, ctrlKey, key, metaKey, target }) => {
    // A letter on its own is what someone typed.
    if (!(metaKey || ctrlKey || altKey || key.length > 1) || /^(?:Meta|Control|Alt|Shift)$/.test(key)) return;
    add({ at: now(), kind: "key", text: `key ${[metaKey && "Meta", ctrlKey && "Control", altKey && "Alt", key].filter(Boolean).join("+")} to ${nameOf(target)}` });
  });

  let wheel;
  let wheelTarget;
  /** What the wheel scrolled last, and when. */
  let scroll;
  listen("wheel", ({ clientX, clientY, target }) => {
    const over = nameOf(target);
    wheelTarget = target;
    if (!wheel || wheel.over !== over || now() - wheel.lastAt > 400) {
      wheel = add({ at: now(), kind: "wheel", over, turns: 0, x: Math.round(clientX), y: Math.round(clientY) });
    }
    wheel.turns++;
    wheel.lastAt = now();
  });
  listen("scroll", ({ target }) => {
    if (!wheel || !target.contains(wheelTarget) || now() - Math.max(wheel.lastAt, scroll?.at ?? 0) > 400) return;
    scroll = { at: now(), target };
    wheel.scrolled = nameOf(target);
  });

  /** Where each tab is, for what changed since the last look. */
  const tabsNow = () => {
    const look = window.__studioDrive?.look();
    const tabs = new Map();
    for (const group of look?.groups ?? []) {
      group.sides.forEach((side, at) => {
        for (const tab of side.tabs) {
          tabs.set(tab.id, { address: tab.address, group: group.id, groupName: group.name, isUp: tab.isUp, side: group.sides.length > 1 ? ["left", "right"][at] : "only", title: tab.title || tab.address });
        }
      });
    }
    const up = look?.groups.find((each) => each.isUp);
    return { sides: up?.sides.length ?? 0, tabs, up: up?.id, upName: up?.name };
  };
  let tabsWere;
  const tabsChanged = () => {
    const is = tabsNow();
    const was = tabsWere;
    tabsWere = is;
    const said = [];
    const where = (tab) => `${tab.group === is.up ? "" : `in the group ${JSON.stringify(tab.groupName ?? "untitled")}, `}${tab.side === "only" ? "" : `${tab.side} side, `}${tab.isUp ? "up" : "behind"}`;
    for (const [id, tab] of is.tabs) {
      const before = was.tabs.get(id);
      const named = `tab ${JSON.stringify(tab.title.slice(0, 40))}`;
      if (!before) said.push(`${named} opened (${where(tab)})`);
      else if (before.group !== tab.group || (before.side !== tab.side && tab.side !== "only" && before.side !== "only")) said.push(`${named} moved (${where(tab)})`);
      else if (before.isUp !== tab.isUp && tab.isUp) said.push(`${named} came up${tab.side === "only" ? "" : ` on the ${tab.side} side`}`);
      else if (before.address !== tab.address) said.push(`${named} went to ${tab.address.slice(0, 60)}`);
    }
    for (const [id, tab] of was.tabs) if (!is.tabs.has(id)) said.push(`tab ${JSON.stringify(tab.title.slice(0, 40))} closed`);
    if (was.up !== is.up) said.push(`the group ${JSON.stringify(is.upName ?? "untitled")} came up`);
    else if (was.sides !== is.sides) said.push(`the group went from ${was.sides} side${was.sides === 1 ? "" : "s"} to ${is.sides}`);
    if (said.length > 0) add({ at: now(), kind: "tabs", stack: stackHere(), text: said.join("; ") });
  };
  // The window's tabs are in its store, which calls whoever listens from
  // inside the change, so the stack there is the change's own. The dev server
  // hands out the modules the window runs; a built app has none to hand.
  const hearTabs = async () => {
    const source = await (await fetch("/client/lib/studio-drive.ts")).text();
    const addressOf = (module) => new RegExp(`from "([^"]*${module}[^"]*)"`).exec(source)?.[1];
    const [jotai, tabs] = [addressOf("/jotai\\.js"), addressOf("/window-tabs\\.ts")];
    if (!jotai || !tabs) return;
    const [{ getDefaultStore }, { groupOnScreenAtom, windowTabsAtom }] = await Promise.all([import(jotai), import(tabs)]);
    tabsWere = tabsNow();
    for (const atom of [windowTabsAtom, groupOnScreenAtom]) stops.push(getDefaultStore().sub(atom, tabsChanged));
  };
  if (/^https?:/.test(location.protocol)) hearTabs().catch(() => {});

  /** Each box that moves the window when pressed, worked out as Electron does: in document order, whatever lies on top. */
  const dragRegionAt = (x, y) => {
    let over;
    for (const element of document.querySelectorAll("*")) {
      const value = getComputedStyle(element).getPropertyValue("-webkit-app-region") || getComputedStyle(element).getPropertyValue("app-region");
      if (value !== "drag" && value !== "no-drag") continue;
      const { bottom, left, right, top } = element.getBoundingClientRect();
      if (x >= left && x < right && y >= top && y < bottom) over = value === "drag" ? element : undefined;
    }
    return over && `${over.localName}${over.id ? `#${over.id}` : ""}${typeof over.className === "string" && over.className.trim() ? `.${over.className.trim().split(/\s+/).slice(0, 3).join(".")}` : ""}`;
  };

  window.__driveHappened = {
    /** What happened since a moment, and where the last press was and is. */
    since(at) {
      const own = entries.filter((entry) => entry.at >= at);
      const last = own.findLast((entry) => entry.kind === "press");
      // A page's own clock stands still while the computer sleeps.
      const clock = Date.now() - now();
      return { clock, dragRegion: last && dragRegionAt(last.x, last.y), entries: own };
    },
    now,
    /** Where what the wheel scrolled since a moment has come to rest (150 ms with no scroll, or 3 s), or null. */
    async scrolledSince(at) {
      const asked = now();
      while (now() - Math.max(asked, scroll?.at ?? 0) < 150 && now() - asked < 3000) await new Promise((done) => setTimeout(done, 16));
      if (!scroll || scroll.at < at) return null;
      const { scrollLeft: left, scrollTop: top } = scroll.target.scrollingElement ?? scroll.target;
      return { left, top };
    },
    stop() {
      for (const stop of stops) stop();
      delete window.__driveHappened;
    },
    version,
  };
})
