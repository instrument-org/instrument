import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { drawOnceInFront } from "./draw-once-in-front";

function fakeWindow({ enabled = true, focused = true } = {}) {
  let heard: ((wParam: Buffer, lParam: Buffer) => void) | undefined;
  const setEnabled = vi.fn<(on: boolean) => void>();
  drawOnceInFront({
    hookWindowMessage: (_message, callback) => {
      heard = callback;
    },
    isDestroyed: () => false,
    isEnabled: () => enabled,
    isFocused: () => focused,
    setEnabled,
  });
  const titleBar = (active: number) => {
    const wParam = Buffer.alloc(8);
    wParam.writeUInt32LE(active);
    heard?.(wParam, Buffer.alloc(8));
    vi.runAllTimers();
  };
  return { setEnabled, titleBar };
}

describe("drawOnceInFront", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(process, "platform", "get").mockReturnValue("win32");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("turns the window off and on as one counted as focused comes in front", () => {
    const { setEnabled, titleBar } = fakeWindow();
    titleBar(1);
    expect(setEnabled.mock.calls).toEqual([[false], [true]]);
  });

  it("leaves a window alone as it goes behind", () => {
    const { setEnabled, titleBar } = fakeWindow();
    titleBar(0);
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("leaves an ordinary switch to the window alone", () => {
    const { setEnabled, titleBar } = fakeWindow({ focused: false });
    titleBar(1);
    expect(setEnabled).not.toHaveBeenCalled();
  });

  it("leaves a window a dialog turned off as it is", () => {
    const { setEnabled, titleBar } = fakeWindow({ enabled: false });
    titleBar(1);
    expect(setEnabled).not.toHaveBeenCalled();
  });
});
