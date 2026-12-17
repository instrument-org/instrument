// The scripts focus-free typing runs inside a guest page, kept free of imports
// so a real-browser test can run them against a real DOM.

/**
 * Runs in the guest's main frame, in the typing world: finds where typing goes
 * (through open shadow roots and same-origin frames) and, when it can be
 * carried there, starts listening on that document's window for what the
 * caller is about to send. Answers "frame" when focus is in a cross-origin
 * frame, whose document this world cannot reach; "none" when text has no field
 * to go into; "armed" once listening. An element that may have a closed shadow
 * root counts as a field: what has focus inside it is hidden from every script,
 * and `seen()` says whether the text reached one. So does an element with an
 * `EditContext` (Monaco, canvas editors), which hears of its text there alone.
 *
 * Called as `(mode, last, grace, limit, command)`: `mode` is "text" or "key",
 * `last` the key's last DOM event (`lastKeyEvent`), `grace` how long a keydown
 * waits for the keypress it may bring, `limit` how long `handled()` waits at
 * most, `command` a macOS editing command (`selectAll`, `moveToLeftEndOfLine`,
 * `deleteToBeginningOfLine`) the key runs as its default action, in the
 * document typing goes to, unless the page prevents its keydown; "" for none.
 * A move or a selection change runs as `Selection.modify`, which moves the
 * caret in a text field as well as in editable content, and a delete extends
 * the selection to the line's start and deletes it; the rest run as
 * `document.execCommand`. Armed,
 * it leaves `globalThis.__instrumentTyping` with `seen()` (the trusted events
 * fired since, and stops listening), `handled()` (resolves with the event that
 * ended the key, or "timeout") and `stop()`.
 */
export const ARM_SOURCE = `(mode, last, grace, limit, command) => {
  const TEXT_TYPES = ["", "email", "number", "password", "search", "tel", "text", "url"];
  const MOVES = {
    moveToBeginningOfDocument: ["backward", "documentboundary"],
    moveToEndOfDocument: ["forward", "documentboundary"],
    moveToLeftEndOfLine: ["left", "lineboundary"],
    moveToRightEndOfLine: ["right", "lineboundary"],
  };
  const EXTENDS = "AndModifySelection";
  let doc = document;
  let el = doc.activeElement;
  for (;;) {
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (!el || (el.localName !== "iframe" && el.localName !== "frame")) break;
    let inner = null;
    try { inner = el.contentDocument; } catch {}
    if (!inner) return "frame";
    doc = inner;
    el = inner.activeElement;
  }
  const context = (el && el.editContext) || null;
  const field = !!el && (!!context || el.isContentEditable ||
    ((el.localName === "textarea" || (el.localName === "input" && TEXT_TYPES.includes(el.type))) && !el.readOnly && !el.disabled));
  const mayHideField = !!el && !el.shadowRoot && el !== doc.body &&
    (el.localName.includes("-") || ["article", "aside", "div", "main", "p", "section", "span"].includes(el.localName));
  if (mode === "text" && !field && !mayHideField) return "none";
  const win = doc.defaultView;
  if (globalThis.__instrumentTyping) globalThis.__instrumentTyping.stop();
  const types = mode === "text" ? ["beforeinput", "input"] : ["keydown", "keypress", "keyup"];
  let seen = 0;
  let settle;
  let timer;
  let keydown;
  let finished = false;
  const handled = new Promise((resolve) => { settle = resolve; });
  const finish = (how) => {
    clearTimeout(timer);
    if (finished) return;
    finished = true;
    // Answered after the task the event is in, so its default action has run.
    setTimeout(() => {
      if (command && keydown && !keydown.defaultPrevented) runCommand(command);
      settle(how);
    }, 0);
  };
  const runCommand = (name) => {
    const selection = win.getSelection();
    const extend = name.endsWith(EXTENDS);
    const move = MOVES[extend ? name.slice(0, -EXTENDS.length) : name];
    if (move && selection) {
      selection.modify(extend ? "extend" : "move", move[0], move[1]);
    } else if (name === "deleteToBeginningOfLine") {
      if (selection && selection.isCollapsed) selection.modify("extend", "backward", "lineboundary");
      doc.execCommand("delete");
    } else {
      doc.execCommand(name);
    }
  };
  const on = (event) => {
    if (!event.isTrusted) return;
    seen += 1;
    if (mode !== "key") return;
    if (event.type === "keydown") keydown = event;
    if (event.type === last) finish(event.type);
    else if (event.type === "keydown" && last === "keypress") {
      clearTimeout(timer);
      timer = setTimeout(() => finish("keydown"), grace);
    }
  };
  for (const type of types) win.addEventListener(type, on, true);
  if (context && mode === "text") context.addEventListener("textupdate", on);
  const stop = () => {
    clearTimeout(timer);
    for (const type of types) win.removeEventListener(type, on, true);
    if (context) context.removeEventListener("textupdate", on);
    if (globalThis.__instrumentTyping === state) globalThis.__instrumentTyping = undefined;
  };
  const state = {
    stop,
    seen: () => { stop(); return seen; },
    handled: () => {
      timer = setTimeout(() => finish("timeout"), limit);
      return handled.then((how) => { stop(); return how; });
    },
  };
  globalThis.__instrumentTyping = state;
  return "armed";
}`;

/**
 * The page's main world, run through the debugger: the owner element of the
 * cross-origin frame focus is in, reached the way the arm check walks, or null
 * when focus is not in one.
 */
export const FOCUSED_FRAME_OWNER = `(() => {
  let el = document.activeElement;
  for (;;) {
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (!el || (el.localName !== "iframe" && el.localName !== "frame")) return null;
    let inner = null;
    try { inner = el.contentDocument; } catch {}
    if (!inner) return el;
    el = inner.activeElement;
  }
})()`;
