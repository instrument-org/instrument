// node --test .agents/skills/drive-host-desktop/scripts/words.test.mjs
//
// The words against a stand-in driver, so what they find, wait for and refuse
// is checked without a host.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { vocabulary } from "../../studio-chrome-devtools/scripts/drive/vocabulary.mjs";
import {
  createWords,
  elementsIn,
  outline,
  textIn,
  WORD_NAMES,
} from "./words.mjs";

const row = (role, label, rest = {}) => ({
  depth: 1,
  element_token: `s1:${label}`,
  label,
  role,
  ...rest,
});

/**
 * A driver with these windows, each `{ app, title, rows }`, front first.
 * `answer(tool, args)` may reply to an action; every call is kept.
 */
function host({
  answer = () => undefined,
  system = "mac",
  isOldDriver = false,
  pictureLines = [],
  windows,
}) {
  const calls = [];
  const steps = [];
  const call = async (tool, args) => {
    if (tool === "list_windows") {
      return {
        structuredContent: {
          windows: windows.map(({ app, title }, index) => ({
            app_name: app,
            pid: index + 1,
            title,
            window_id: index + 1,
            z_index: windows.length - index,
          })),
        },
      };
    }
    if (tool === "get_window_state") {
      if (isOldDriver && args.tree_format)
        return refusal(
          "invalid_args",
          "get_window_state: unknown argument tree_format",
        );
      return {
        structuredContent: { elements: windows[args.window_id - 1].rows },
      };
    }
    calls.push([tool, args]);
    return answer(tool, args) ?? { content: [{ text: "done", type: "text" }] };
  };
  const { words } = createWords({
    call,
    system,
    onStep: (step) => steps.push(step),
    picture: async () => ({ file: "screen.png", lines: pictureLines }),
    ssh: async () => "",
  });
  return { calls, steps, windows, words };
}

const refusal = (code, text = code) => ({
  content: [{ text, type: "text" }],
  isError: true,
  structuredContent: { code },
});

void test("a control is found by name in the front window that has it", async () => {
  const { calls, words } = host({
    isOldDriver: true,
    windows: [
      { app: "Finder", rows: [row("AXButton", "Cancel")], title: "Trips" },
      {
        app: "TextEdit",
        rows: [
          row("AXButton", "Save"),
          row("AXMenuItem", "Save…", { depth: 3 }),
        ],
        title: "Untitled",
      },
    ],
  });
  await words.click("Save");
  assert.deepEqual(calls, [
    ["click", { element_token: "s1:Save", pid: 2, window_id: 2 }],
  ]);
});

void test("keys and looser names go to the app in use, though another window is in front", async () => {
  const { calls, words } = host({
    windows: [
      {
        app: "Instrument.exe",
        rows: [row("MenuItem", "Save")],
        title: "Guide",
      },
      {
        app: "Notepad.exe",
        rows: [row("Edit", "Text editor"), row("MenuItem", "Save")],
        title: "Untitled",
      },
    ],
  });
  await words.window("Notepad").field("Text editor").click();
  await words.press("ctrl+s");
  await words.item("Save").click();
  assert.deepEqual(
    calls.map(([tool, { pid }]) => [tool, pid]),
    [
      ["click", 2],
      ["hotkey", 2],
      ["click", 2],
    ],
  );
});

void test("a window waited for puts its app in use", async () => {
  const { calls, words } = host({
    windows: [
      { app: "Instrument", rows: [], title: "Guide" },
      { app: "TextEdit", rows: [], title: "Untitled" },
    ],
  });
  await words.window("TextEdit").wait();
  await words.menu("File", "Save…");
  assert.equal(calls[0][1].pid, 2);
});

void test("an input the window takes only in front is sent again there, and the step says so", async () => {
  const { calls, steps, words } = host({
    answer: (_tool, args) =>
      args.delivery_mode === "foreground"
        ? undefined
        : refusal("background_unavailable"),
    windows: [{ app: "Notepad.exe", rows: [], title: "Untitled" }],
  });
  await words.window("Notepad").press("ctrl+shift+s");
  assert.deepEqual(
    calls.map(([tool, args]) => [tool, args.keys, args.delivery_mode]),
    [
      ["hotkey", ["ctrl", "shift", "s"], undefined],
      ["hotkey", ["ctrl", "shift", "s"], "foreground"],
    ],
  );
  assert.deepEqual(steps.at(-1).notes, ["in front"]);
});

void test("a prompt the driver refuses to answer is not tried another way", async () => {
  const { calls, words } = host({
    answer: () =>
      refusal(
        "security_prompt_protected",
        "That window is a system security or consent prompt, so nothing was sent.",
      ),
    pictureLines: [{ text: "Allow", x: 680, y: 253 }],
    windows: [
      {
        app: "UserNotificationCenter",
        rows: [row("AXButton", "Allow")],
        title: "",
      },
    ],
  });
  await assert.rejects(words.click("Allow"), /consent prompt/u);
  assert.equal(calls.length, 1);
});

void test("words no window has are clicked in the picture, over a control that only contains them", async () => {
  const { calls, steps, words } = host({
    pictureLines: [
      { text: "Don't Allow", x: 601, y: 253 },
      { text: "Allow", x: 680, y: 253 },
    ],
    windows: [
      {
        app: "Settings",
        rows: [row("AXCheckBox", "Allow notifications")],
        title: "Trips",
      },
    ],
  });
  await words.click("Allow");
  assert.deepEqual(calls, [["click", { scope: "desktop", x: 680, y: 253 }]]);
  assert.deepEqual(steps.at(-1).notes, ["found in the picture"]);
});

void test("a prompt's sentence is seen across the lines it is broken over", () => {
  const line = (text, x, y, w = 90) => ({ h: 10, text, w, x, y });
  const lines = [
    line("“Terminal” wants access to", 627, 217),
    line("Get started", 200, 222),
    line("control “Finder”. Allowing", 624, 228),
    line("control will provide access", 630, 240),
  ];
  assert.match(
    textIn(lines, "wants access to control") ?? "",
    /^“Terminal” wants access to control “Finder”/u,
  );
  assert.equal(textIn(lines, "access to Get started"), undefined);
});

void test("a miss names the nearest controls of that kind", async () => {
  const { words } = host({
    windows: [
      {
        app: "TextEdit",
        rows: [row("AXButton", "Save"), row("AXStaticText", "Saved")],
        title: "Untitled",
      },
    ],
  });
  await assert.rejects(
    words.button("Sned").wait({ timeout: 0 }),
    /No button "Sned" on screen\.\nNearest: "Save"$/u,
  );
});

void test("two controls of one name are never guessed between", async () => {
  const { calls, words } = host({
    windows: [
      {
        app: "explorer.exe",
        rows: [row("Button", "Close"), row("Button", "Close")],
        title: "Downloads",
      },
    ],
  });
  await assert.rejects(
    words.button("Close").click(),
    /2 things are button "Close"/u,
  );
  await words.button("Close").nth(-1).click();
  assert.equal(calls.length, 1);
});

void test("fill types over a field that ignores being set", async () => {
  const name = row("Edit", "File name:", { value: "Untitled" });
  const { calls, words } = host({
    answer: (tool, args) => {
      if (tool === "type_text") name.value = args.text;
      return undefined;
    },
    system: "windows",
    windows: [{ app: "Notepad.exe", rows: [name], title: "Save as" }],
  });
  await words.field("File name").fill("list.txt");
  assert.deepEqual(
    calls.map(([tool]) => tool),
    ["set_value", "click", "hotkey", "type_text"],
  );
});

void test("pickFile stops on a system whose file dialogs it does not know", async () => {
  const { calls, words } = host({
    system: "linux",
    windows: [
      {
        app: "nautilus",
        rows: [row("text", "Name"), row("button", "Cancel")],
        title: "Save",
      },
    ],
  });
  await assert.rejects(words.pickFile("~/list.txt"), /macOS's and Windows'/u);
  assert.deepEqual(calls, []);
});

void test("turn presses a switch once, and leaves one that is already so", async () => {
  const dock = row("AXCheckBox", "Automatically hide and show the Dock", {
    selected: false,
  });
  const { calls, words } = host({
    answer: () => void (dock.selected = !dock.selected),
    windows: [
      { app: "System Settings", rows: [dock], title: "Desktop & Dock" },
    ],
  });
  const hide = words.toggle("Automatically hide and show the Dock");
  await hide.turn(true);
  await hide.turn(true);
  assert.equal(calls.length, 1);
  assert.equal(await hide.isOn(), true);
});

void test("on macOS the printed tree gives the names and the plain text its elements lack", () => {
  const box = (index, label, rest) =>
    row("AXCheckBox", label, { element_index: index, ...rest });
  const elements = elementsIn({
    elements: [
      box(0, "auto-hide-dock", { selected: false }),
      box(1, "stage-manager-on", { selected: true }),
      row("AXTextField", "Untitled", { element_index: 2, value: "Untitled" }),
      row("AXButton", "Save", { element_index: 3 }),
    ],
    tree_markdown: [
      '- AXStaticText = "Hide the Dock"',
      "- [0] AXCheckBox [id=auto-hide-dock actions=[press]]",
      '- AXStaticText = "Stage Manager"',
      '- AXStaticText = "Arranges your windows."',
      "- [1] AXCheckBox [id=stage-manager-on actions=[press]]",
      '- AXStaticText = "Save As:"',
      '- [2] AXTextField = "Untitled" [id=name actions=[confirm]]',
      '- [3] AXButton "Save" [id=OKButton actions=[press]]',
    ].join("\n"),
  });
  assert.deepEqual(
    elements
      .filter((each) => each.token)
      .map(({ isOn, name, value }) => [name, isOn ?? value]),
    [
      ["Hide the Dock", false],
      ["Stage Manager / Arranges your windows.", true],
      ["Save As", "Untitled"],
      ["Save", undefined],
    ],
  );
  assert.equal(elements.filter((each) => each.role === "statictext").length, 4);
});

void test("a description shows a field with nothing in it, and no boxes", () => {
  const rows = [
    row("AXGroup", "Body"),
    row("AXTextArea", ""),
    row("AXButton", "Save"),
  ];
  assert.deepEqual(outline(elementsIn({ elements: rows })), [
    "  textarea (empty)",
    '  button "Save"',
  ]);
});

void test("the skill lists the words the code has", () => {
  const skill = readFileSync(
    path.join(import.meta.dirname, "../SKILL.md"),
    "utf8",
  );
  const listed = /<!-- words:start -->\n([\s\S]*?)\n<!-- words:end -->/u.exec(
    skill,
  )?.[1];
  assert.equal(
    listed,
    vocabulary(
      readFileSync(path.join(import.meta.dirname, "words.mjs"), "utf8"),
    ),
  );
  const { words } = host({ windows: [] });
  assert.deepEqual(Object.keys(words).toSorted(), WORD_NAMES);
});
