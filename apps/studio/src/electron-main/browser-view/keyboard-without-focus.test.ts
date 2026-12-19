import type { Protocol } from "devtools-protocol";

import type { WebContents } from "electron";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  electronKeyEvents,
  enableFrameNetwork,
  inPageEditingCommand,
  lastKeyEvent,
} from "./keyboard-without-focus";

const originalPlatform = process.platform;

function setPlatform(value: string) {
  Object.defineProperty(process, "platform", { configurable: true, value });
}

afterEach(() => {
  setPlatform(originalPlatform);
});

// What agent-browser's `press` sends for a key: a keyDown carrying the text
// the key types (none under Control or Meta), then a keyUp. A chord's
// modifiers are pressed on their own around it.
function press(
  key: string,
  code: string,
  text?: string,
  modifiers = 0,
): [
  Protocol.Input.DispatchKeyEventRequest,
  Protocol.Input.DispatchKeyEventRequest,
] {
  return [
    { code, key, modifiers, text, type: "keyDown", unmodifiedText: text },
    { code, key, modifiers, type: "keyUp" },
  ];
}

const shown = (events: ReturnType<typeof electronKeyEvents>) =>
  events
    ? events
        .map(
          (event) =>
            `${event.type}:${JSON.stringify(event.keyCode)}${event.modifiers?.length ? `+${event.modifiers.join("+")}` : ""}`,
        )
        .join(" ")
    : "not sent";

describe("electronKeyEvents", () => {
  it("carries the keys agent-browser presses, as Electron events", () => {
    const keys: Record<string, ReturnType<typeof press>> = {
      "!": press("!", "Digit1", "!"),
      A: press("A", "KeyA", "A"),
      ArrowLeft: press("ArrowLeft", "ArrowLeft"),
      Backspace: press("Backspace", "Backspace"),
      Enter: press("Enter", "Enter", "\r"),
      Escape: press("Escape", "Escape"),
      F5: press("F5", "F5"),
      Meta: [
        { code: "MetaLeft", key: "Meta", modifiers: 4, type: "keyDown" },
        { code: "MetaLeft", key: "Meta", type: "keyUp" },
      ],
      "Meta then Control": [
        { code: "ControlLeft", key: "Control", modifiers: 6, type: "keyDown" },
        { code: "ControlLeft", key: "Control", modifiers: 4, type: "keyUp" },
      ],
      Shift: [
        { code: "ShiftLeft", key: "Shift", modifiers: 8, type: "keyDown" },
        { code: "ShiftLeft", key: "Shift", type: "keyUp" },
      ],
      "Shift+ArrowLeft": press("ArrowLeft", "ArrowLeft", undefined, 8),
      "Shift+Enter": press("Enter", "Enter", "\r", 8),
      "Shift+Tab": press("Tab", "Tab", "\t", 8),
      Space: press(" ", "Space", " "),
      Tab: press("Tab", "Tab", "\t"),
      a: press("a", "KeyA", "a"),
      é: press("é", "é"),
    };
    expect(
      Object.fromEntries(
        Object.entries(keys).map(([name, [down, up]]) => [
          name,
          `${shown(electronKeyEvents(down))} | ${shown(electronKeyEvents(up))}`,
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "!": "keyDown:"!" char:"!" | keyUp:"!"",
        "A": "keyDown:"A"+shift char:"A"+shift | keyUp:"A"+shift",
        "ArrowLeft": "keyDown:"Left" | keyUp:"Left"",
        "Backspace": "keyDown:"Backspace" | keyUp:"Backspace"",
        "Enter": "keyDown:"Enter" char:"\\r" | keyUp:"Enter"",
        "Escape": "keyDown:"Escape" | keyUp:"Escape"",
        "F5": "keyDown:"F5" | keyUp:"F5"",
        "Meta": "keyDown:"Meta"+meta | keyUp:"Meta"",
        "Meta then Control": "keyDown:"Control"+control+meta | keyUp:"Control"+meta",
        "Shift": "keyDown:"Shift"+shift | keyUp:"Shift"",
        "Shift+ArrowLeft": "keyDown:"Left"+shift | keyUp:"Left"+shift",
        "Shift+Enter": "keyDown:"Enter"+shift char:"\\r"+shift | keyUp:"Enter"+shift",
        "Shift+Tab": "keyDown:"Tab"+shift char:"\\t"+shift | keyUp:"Tab"+shift",
        "Space": "keyDown:"Space" char:" " | keyUp:"Space"",
        "Tab": "keyDown:"Tab" char:"\\t" | keyUp:"Tab"",
        "a": "keyDown:"a" char:"a" | keyUp:"a"",
        "é": "char:"é" | ",
      }
    `);
  });

  it.each([
    ["darwin", "Meta+a typing its letter", press("a", "KeyA", "a", 4)[0]],
    [
      "darwin",
      "an event with editing commands",
      { ...press("a", "KeyA", "a")[0], commands: ["selectAll"] },
    ],
    ["darwin", "a chord of a key outside US layout", press("é", "é", "", 4)[0]],
    ["darwin", "a key with no name here", press("MediaPlay", "MediaPlay")[0]],
    ["darwin", "text the key would not type", press("a", "KeyA", "b")[0]],
  ])("on %s sends nothing for %s", (platform, _, params) => {
    setPlatform(platform);
    expect(electronKeyEvents(params)).toBeUndefined();
  });

  it.each(["darwin", "linux"])(
    "carries every chord to the page on %s, as a key that types nothing",
    (platform) => {
      setPlatform(platform);
      const chords: Record<string, ReturnType<typeof press>> = {
        "Alt+ArrowLeft": press("ArrowLeft", "ArrowLeft", undefined, 1),
        "Control+ArrowLeft": press("ArrowLeft", "ArrowLeft", undefined, 2),
        "Control+Backspace": press("Backspace", "Backspace", undefined, 2),
        "Control+Enter": press("Enter", "Enter", undefined, 2),
        "Meta+Enter": press("Enter", "Enter", undefined, 4),
        "Meta+b": press("b", "KeyB", undefined, 4),
        "Meta+w": press("w", "KeyW", undefined, 4),
        "Shift+Alt+ArrowRight": press("ArrowRight", "ArrowRight", undefined, 9),
      };
      expect(
        Object.fromEntries(
          Object.entries(chords).map(([name, [down, up]]) => [
            name,
            `${shown(electronKeyEvents(down))} | ${shown(electronKeyEvents(up))}`,
          ]),
        ),
      ).toMatchInlineSnapshot(`
        {
          "Alt+ArrowLeft": "keyDown:"Left"+alt | keyUp:"Left"+alt",
          "Control+ArrowLeft": "keyDown:"Left"+control | keyUp:"Left"+control",
          "Control+Backspace": "keyDown:"Backspace"+control | keyUp:"Backspace"+control",
          "Control+Enter": "keyDown:"Enter"+control | keyUp:"Enter"+control",
          "Meta+Enter": "keyDown:"Enter"+meta | keyUp:"Enter"+meta",
          "Meta+b": "keyDown:"b"+meta | keyUp:"b"+meta",
          "Meta+w": "keyDown:"w"+meta | keyUp:"w"+meta",
          "Shift+Alt+ArrowRight": "keyDown:"Right"+shift+alt | keyUp:"Right"+shift+alt",
        }
      `);
    },
  );

  it("carries the chords whose editing command the page runs itself, on macOS", () => {
    setPlatform("darwin");
    const chords: Record<string, ReturnType<typeof press>> = {
      "Control+a": press("a", "KeyA", undefined, 2),
      "Meta+ArrowLeft": press("ArrowLeft", "ArrowLeft", undefined, 4),
      "Meta+ArrowUp": press("ArrowUp", "ArrowUp", undefined, 4),
      "Meta+Backspace": press("Backspace", "Backspace", undefined, 4),
      "Meta+a": press("a", "KeyA", undefined, 4),
      "Meta+z": press("z", "KeyZ", undefined, 4),
      "Shift+Meta+ArrowRight": press("ArrowRight", "ArrowRight", undefined, 12),
      "Shift+Meta+z": press("z", "KeyZ", undefined, 12),
    };
    expect(
      Object.fromEntries(
        Object.entries(chords).map(([name, [down, up]]) => [
          name,
          `${inPageEditingCommand(down)}: ${shown(electronKeyEvents(down))} | ${shown(electronKeyEvents(up))}`,
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "Control+a": "selectAll: keyDown:"a"+control | keyUp:"a"+control",
        "Meta+ArrowLeft": "moveToLeftEndOfLine: keyDown:"Left"+meta | keyUp:"Left"+meta",
        "Meta+ArrowUp": "moveToBeginningOfDocument: keyDown:"Up"+meta | keyUp:"Up"+meta",
        "Meta+Backspace": "deleteToBeginningOfLine: keyDown:"Backspace"+meta | keyUp:"Backspace"+meta",
        "Meta+a": "selectAll: keyDown:"a"+meta | keyUp:"a"+meta",
        "Meta+z": "undo: keyDown:"z"+meta | keyUp:"z"+meta",
        "Shift+Meta+ArrowRight": "moveToRightEndOfLineAndModifySelection: keyDown:"Right"+shift+meta | keyUp:"Right"+shift+meta",
        "Shift+Meta+z": "redo: keyDown:"z"+shift+meta | keyUp:"z"+shift+meta",
      }
    `);
  });

  it("sends a raw key down without its character", () => {
    expect(
      shown(
        electronKeyEvents({
          key: "Enter",
          text: "\r",
          type: "rawKeyDown",
        }),
      ),
    ).toBe('keyDown:"Enter"');
  });
});

describe("lastKeyEvent", () => {
  it.each([
    [press("Enter", "Enter", "\r")[0], "keypress"],
    [press("a", "KeyA", "a")[0], "keypress"],
    [press(" ", "Space", " ")[0], "keypress"],
    [press("Tab", "Tab", "\t")[0], "keydown"],
    [press("Backspace", "Backspace")[0], "keydown"],
    [press("a", "KeyA", undefined, 2)[0], "keydown"],
    [press("a", "KeyA", "a")[1], "keyup"],
    [{ key: "Enter", text: "\r", type: "rawKeyDown" as const }, "keydown"],
  ])("waits on the last event %# produces", (params, last) => {
    expect(lastKeyEvent(params)).toBe(last);
  });
});

describe("enableFrameNetwork", () => {
  it("switches on network events on a frame as it attaches, and on nothing else", () => {
    const sendCommand = vi.fn(
      (_method: string, _params: unknown, _session?: string) =>
        Promise.resolve({}),
    );
    const wc = { debugger: { sendCommand } } as unknown as WebContents;
    const attached = (sessionId: string, type: string) =>
      enableFrameNetwork(wc, "Target.attachedToTarget", {
        sessionId,
        targetInfo: { targetId: `${sessionId}-target`, type },
        waitingForDebugger: false,
      });

    attached("frame-session", "iframe");
    attached("worker-session", "worker");
    enableFrameNetwork(wc, "Target.detachedFromTarget", {
      sessionId: "frame-session",
    });

    expect(sendCommand.mock.calls).toEqual([
      ["Network.enable", {}, "frame-session"],
    ]);
  });
});
