import { afterEach, describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { ARM_SOURCE, FOCUSED_FRAME_OWNER } from "./typing-page-scripts";

// The guest runs these as source in an isolated world; here they run as source
// in the page's own world, which reads the same DOM and gets the same trusted
// events.
// oxlint-disable-next-line no-eval -- the scripts are source text by design
const run = (source: string): unknown => (0, eval)(source);

const arm = (mode: "key" | "text", last = "", arrowsOpenMenus = false) =>
  run(
    `(${ARM_SOURCE})(${JSON.stringify(mode)}, ${JSON.stringify(last)}, 50, 1000, "", ${String(arrowsOpenMenus)})`,
  );

type Typing = {
  handled: () => Promise<string>;
  seen: () => number;
  stop: () => void;
};

function typing(): Typing {
  const state = (globalThis as { __instrumentTyping?: Typing })
    .__instrumentTyping;
  if (!state) {
    throw new Error("not armed");
  }
  return state;
}

async function frame(html: string, sandbox?: string) {
  const iframe = document.createElement("iframe");
  if (sandbox !== undefined) {
    iframe.setAttribute("sandbox", sandbox);
  }
  iframe.srcdoc = html;
  const loaded = new Promise((resolve) => {
    iframe.addEventListener("load", resolve, { once: true });
  });
  document.body.append(iframe);
  await loaded;
  return iframe;
}

function focus(selector: string, root: Document | ShadowRoot = document) {
  const el = root.querySelector<HTMLElement>(selector);
  if (!el) {
    throw new Error(`fixture missing ${selector}`);
  }
  el.focus();
  return el;
}

afterEach(() => {
  (globalThis as { __instrumentTyping?: Typing }).__instrumentTyping?.stop();
  (document.activeElement as HTMLElement | null)?.blur();
  document.body.replaceChildren();
});

describe("the arm check", () => {
  it.each([
    ["nothing focused", `<input>`, undefined, "none"],
    ["a checkbox", `<input type="checkbox">`, "input", "none"],
    ["a read-only input", `<input readonly>`, "input", "none"],
    ["a button", `<button>Go</button>`, "button", "none"],
    ["a text input", `<input>`, "input", "armed"],
    ["an email input", `<input type="email">`, "input", "armed"],
    ["a textarea", `<textarea></textarea>`, "textarea", "armed"],
    ["a contenteditable", `<div contenteditable></div>`, "div", "armed"],
  ])("answers text for %s with %s", (_, html, selector, answer) => {
    document.body.innerHTML = html;
    if (selector) {
      focus(selector);
    }

    expect(arm("text")).toBe(answer);
  });

  it("arms keys with nothing focused, since a key goes to the page itself", () => {
    expect(arm("key", "keydown")).toBe("armed");
  });

  it("reaches a field inside an open shadow root", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<div contenteditable></div>`;
    focus("div", shadow);

    expect(arm("text")).toBe("armed");
  });

  it("counts the text typed into a field inside a closed shadow root", async () => {
    document.body.innerHTML = `<closed-search></closed-search>`;
    const root = document
      .querySelector("closed-search")!
      .attachShadow({ mode: "closed" });
    root.innerHTML = `<input><button>Go</button>`;
    focus("input", root);
    expect(arm("text")).toBe("armed");
    await userEvent.keyboard("x");
    expect(typing().seen()).toBeGreaterThan(0);

    focus("button", root);
    expect(arm("text")).toBe("armed");
    await userEvent.keyboard("x");
    expect(typing().seen()).toBe(0);
  });

  it("counts the text an EditContext takes, which fires no input event", async () => {
    document.body.innerHTML = `<canvas tabindex="0"></canvas>`;
    const canvas = document.querySelector("canvas")!;
    // Cast: the DOM types have no EditContext.
    const { EditContext } = globalThis as unknown as {
      EditContext: new () => EventTarget;
    };
    Object.assign(canvas, { editContext: new EditContext() });
    focus("canvas");
    expect(arm("text")).toBe("armed");
    await userEvent.keyboard("x");
    expect(typing().seen()).toBeGreaterThan(0);
  });

  it("reaches a field in a same-origin frame and counts the text typed there", async () => {
    const iframe = await frame(`<textarea></textarea>`);
    focus("textarea", iframe.contentDocument!);

    expect(arm("text")).toBe("armed");
    expect(run(FOCUSED_FRAME_OWNER)).toBeNull();
    await userEvent.keyboard("hi");
    expect(typing().seen()).toBe(4);
  });

  it("answers frame for focus in a cross-origin frame, and names its owner", async () => {
    const iframe = await frame(`<textarea></textarea>`, "allow-scripts");
    iframe.focus();

    expect(arm("text")).toBe("frame");
    expect(arm("key", "keydown")).toBe("frame");
    expect(run(FOCUSED_FRAME_OWNER)).toBe(iframe);
  });

  it("names no frame owner when focus is in the page itself", () => {
    document.body.innerHTML = `<input>`;
    focus("input");

    expect(run(FOCUSED_FRAME_OWNER)).toBeNull();
  });
});

describe("what the page fires", () => {
  it("counts the trusted beforeinput and input of each character", async () => {
    document.body.innerHTML = `<input>`;
    focus("input");
    arm("text");

    await userEvent.keyboard("abc");

    expect(typing().seen()).toBe(6);
  });

  it("ignores events a page script dispatches", () => {
    document.body.innerHTML = `<input>`;
    const input = focus("input");
    arm("text");

    input.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));

    expect(typing().seen()).toBe(0);
  });

  it("stops the listeners of an earlier arm", async () => {
    document.body.innerHTML = `<input>`;
    focus("input");
    arm("text");
    const first = typing();
    arm("text");

    await userEvent.keyboard("a");

    expect(first.seen()).toBe(0);
    expect(typing().seen()).toBe(2);
  });

  it.each([
    ["a character's keypress", "a", "keypress", "keypress"],
    ["Enter's keypress", "{Enter}", "keypress", "keypress"],
    ["an arrow's keydown", "{ArrowLeft}", "keydown", "keydown"],
  ])(
    "answers a key once the page has handled %s",
    async (_, keys, last, how) => {
      document.body.innerHTML = `<textarea></textarea>`;
      focus("textarea");
      arm("key", last);

      await userEvent.keyboard(keys);

      await expect(typing().handled()).resolves.toBe(how);
    },
  );

  it("answers at the keydown when the page prevents the keypress", async () => {
    document.body.innerHTML = `<input>`;
    const input = focus("input");
    input.addEventListener("keydown", (event) => {
      event.preventDefault();
    });
    arm("key", "keypress");

    await userEvent.keyboard("a");

    await expect(typing().handled()).resolves.toBe("keydown");
  });

  it("answers timeout when the key never reaches the page", async () => {
    document.body.innerHTML = `<input>`;
    focus("input");
    run(`(${ARM_SOURCE})("key", "keypress", 50, 100)`);

    await expect(typing().handled()).resolves.toBe("timeout");
  });
});

describe("an editing command the key runs", () => {
  // Shift stands in for the chord: what matters is that the page saw a
  // trusted keydown and what it did with it.
  const armRunning = (command: string) =>
    run(
      `(${ARM_SOURCE})("key", "keydown", 50, 1000, ${JSON.stringify(command)})`,
    );

  function textarea(root: Document | ShadowRoot = document) {
    const field = focus("textarea", root) as HTMLTextAreaElement;
    field.setSelectionRange(3, 3);
    return field;
  }

  it("runs it once the page leaves the keydown alone", async () => {
    document.body.innerHTML = `<textarea>old text</textarea>`;
    const field = textarea();
    armRunning("selectAll");

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 8]);
  });

  it("leaves it to a page that handles the keydown itself", async () => {
    document.body.innerHTML = `<textarea>old text</textarea>`;
    const field = textarea();
    field.addEventListener("keydown", (event) => {
      event.preventDefault();
    });
    armRunning("selectAll");

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
  });

  it("runs it for a field inside an open shadow root", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `<textarea>old text</textarea>`;
    const field = textarea(shadow);
    armRunning("selectAll");

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 8]);
  });

  it("runs it in the same-origin frame typing goes to", async () => {
    const iframe = await frame(`<textarea>old text</textarea>`);
    const field = textarea(iframe.contentDocument!);
    armRunning("selectAll");

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 8]);
  });

  it("undoes what was typed", async () => {
    document.body.innerHTML = `<textarea>old</textarea>`;
    const field = textarea();
    await userEvent.keyboard(" new");
    armRunning("undo");

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    expect(field.value).toBe("old");
  });

  it.each([
    ["moveToLeftEndOfLine", "11..11"],
    ["moveToRightEndOfLine", "22..22"],
    ["moveToBeginningOfDocument", "0..0"],
    ["moveToEndOfDocument", "22..22"],
    ["moveToLeftEndOfLineAndModifySelection", "11..13"],
    ["moveToEndOfDocumentAndModifySelection", "13..22"],
    ["deleteToBeginningOfLine", "11..11 alpha beta|mma delta"],
  ])("runs %s in a text field", async (command, after) => {
    document.body.innerHTML = `<textarea cols="80">alpha beta\ngamma delta</textarea>`;
    const field = focus("textarea") as HTMLTextAreaElement;
    field.setSelectionRange(13, 13);
    armRunning(command);

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    const value =
      field.value === "alpha beta\ngamma delta"
        ? ""
        : ` ${field.value.replace("\n", "|")}`;
    expect(`${field.selectionStart}..${field.selectionEnd}${value}`).toBe(
      after,
    );
  });

  it("moves to the line's start in editable content", async () => {
    document.body.innerHTML = `<div contenteditable>alpha beta gamma</div>`;
    const div = focus("div");
    const text = div.firstChild!;
    getSelection()!.collapse(text, 8);
    armRunning("moveToLeftEndOfLine");

    await userEvent.keyboard("{Shift}");

    await expect(typing().handled()).resolves.toBe("keydown");
    expect(getSelection()!.anchorOffset).toBe(0);
  });

  it("runs nothing for a key that never reaches the page", async () => {
    document.body.innerHTML = `<textarea>old text</textarea>`;
    const field = textarea();
    run(`(${ARM_SOURCE})("key", "keydown", 50, 100, "selectAll")`);

    await expect(typing().handled()).resolves.toBe("timeout");
    expect([field.selectionStart, field.selectionEnd]).toEqual([3, 3]);
  });
});

describe("the keys that open a control's popup", () => {
  const dropdown = `<select><option>New Jersey</option><option>New York</option></select>`;

  it.each([
    ["ArrowDown on a dropdown", dropdown, "{ArrowDown}", "keydown", "menu"],
    ["F4 on a dropdown", dropdown, "{F4}", "keydown", "menu"],
    ["a space on a dropdown", dropdown, " ", "keypress", "menu"],
    ["F4 on a date", `<input type="date">`, "{F4}", "keydown", "keydown"],
    ["a space on a date", `<input type="date">`, " ", "keypress", "keydown"],
  ])("open nothing for %s", async (_, html, key, last, how) => {
    document.body.innerHTML = html;
    const control = focus("select, input");
    arm("key", last, true);
    const handled = typing().handled();

    await userEvent.keyboard(key);

    expect(await handled).toBe(how);
    expect(control.matches(":open")).toBe(false);
  });

  it("still pick an option by its name, spaces included", async () => {
    document.body.innerHTML = dropdown;
    const select = focus("select") as HTMLSelectElement;

    for (const key of "New Y") {
      arm("key", "keypress", true);
      const handled = typing().handled();
      await userEvent.keyboard(key);
      expect(await handled).toBe("keypress");
    }

    expect(select.value).toBe("New York");
  });
});
