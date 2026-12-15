import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";

import { installKeysNowhere } from "./keys-nowhere";

const noteKeyWentNowhere = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("@/client/rpc/client", () => ({
  rpcClient: { browser: { noteKeyWentNowhere: { call: noteKeyWentNowhere } } },
}));

let uninstall: () => void;

beforeEach(() => {
  uninstall = installKeysNowhere();
});

afterEach(() => {
  uninstall();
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

it("tells no chord, and no key a handler of the window's took", () => {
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
