import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { installKeysNowhere } from "./keys-nowhere";

const { noteChordLeftAlone, noteKeyWentNowhere } = vi.hoisted(() => ({
  noteChordLeftAlone: vi.fn(() => Promise.resolve()),
  noteKeyWentNowhere: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    browser: {
      noteChordLeftAlone: { call: noteChordLeftAlone },
      noteKeyWentNowhere: { call: noteKeyWentNowhere },
    },
  }),
}));

let uninstall: () => void;

beforeEach(() => {
  uninstall = installKeysNowhere();
});

afterEach(() => {
  uninstall();
  noteChordLeftAlone.mockClear();
  noteKeyWentNowhere.mockClear();
  document.body.replaceChildren();
});

const press = (key: string, init: KeyboardEventInit = {}) =>
  document.body.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key,
      ...init,
    }),
  );

it("tells a key that types only as typing, once until the keyboard lands somewhere", () => {
  const button = document.createElement("button");
  document.body.append(button);
  button.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));

  press("p");
  press("w");

  expect(noteKeyWentNowhere).toHaveBeenCalledTimes(1);
  expect(noteKeyWentNowhere).toHaveBeenCalledWith({
    held: "body",
    key: "typing",
    lastPress: { ago: expect.any(Number), on: "button" },
    pageOnScreen: false,
  });
});

it("tells no chord as a key, and no key a handler of the window's took", () => {
  const handlers = new AbortController();
  onTestFinished(() => {
    handlers.abort();
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
      }
    },
    { capture: true, signal: handlers.signal },
  );

  press("k", { metaKey: true });
  press("Escape");

  expect(noteKeyWentNowhere).not.toHaveBeenCalled();

  press("ArrowRight");
  expect(noteKeyWentNowhere).toHaveBeenCalledWith(
    expect.objectContaining({ key: "ArrowRight" }),
  );
});

it("tells a chord left alone off a text field, and none typed into one", () => {
  const field = document.createElement("input");
  document.body.append(field);
  field.focus();
  field.dispatchEvent(
    new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "ArrowLeft",
      metaKey: true,
    }),
  );
  expect(noteChordLeftAlone).not.toHaveBeenCalled();

  field.blur();
  press("j", { code: "KeyJ", metaKey: true });
  press("u", { code: "KeyU", metaKey: true });

  expect(noteChordLeftAlone).toHaveBeenCalledTimes(1);
  expect(noteChordLeftAlone).toHaveBeenCalledWith({
    alt: false,
    code: "KeyJ",
    control: false,
    held: "body",
    key: "j",
    meta: true,
    shift: false,
  });
  expect(noteKeyWentNowhere).not.toHaveBeenCalled();
});
