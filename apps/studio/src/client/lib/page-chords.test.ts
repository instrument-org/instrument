import {
  type BrowserTargetId,
  browserTargetOf,
  StoreId,
} from "@instrument-org/workspace/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { type PageChord, pageForChord, runPageChord } from "./page-chords";

const {
  foregroundBrowser,
  getGuest,
  keyboardSide,
  pageHoldingKeyboard,
  pageOfSide,
  stepPage,
} = vi.hoisted(() => ({
  foregroundBrowser: vi.fn(),
  getGuest: vi.fn(),
  keyboardSide: vi.fn(),
  pageHoldingKeyboard: vi.fn(),
  pageOfSide: vi.fn(),
  stepPage: vi.fn(),
}));

vi.mock("@/client/lib/browser-pool", () => ({ getGuest, stepPage }));
vi.mock("@/client/lib/page-keyboard", () => ({ pageHoldingKeyboard }));
vi.mock("@/client/lib/foreground-browser-registry", () => ({
  foregroundBrowser,
}));
vi.mock("@/client/lib/keyboard-place", () => ({ keyboardSide, pageOfSide }));

const TYPED_IN = browserTargetOf(StoreId.newTabId());
const LOOKED_AT = browserTargetOf(StoreId.newTabId());

function where({
  keyboard,
  looking,
}: {
  keyboard: BrowserTargetId | null;
  looking: BrowserTargetId | null;
}) {
  pageHoldingKeyboard.mockReturnValue(keyboard);
  foregroundBrowser.mockReturnValue(looking ? { targetId: looking } : null);
}

beforeEach(() => {
  vi.clearAllMocks();
  keyboardSide.mockReturnValue(null);
});

describe("pageForChord", () => {
  it.each<[PageChord, BrowserTargetId | null, BrowserTargetId | null]>([
    // [chord, the page meant while one page holds the keyboard and another is looked at, the page meant with the caret in the window]
    ["back", TYPED_IN, null],
    ["forward", TYPED_IN, null],
    ["zoomIn", TYPED_IN, null],
    ["zoomOut", TYPED_IN, null],
    ["zoomReset", TYPED_IN, null],
    ["reloadPage", TYPED_IN, LOOKED_AT],
    ["printPage", TYPED_IN, LOOKED_AT],
  ])(
    "%s means %s, and %s with the caret in the window",
    (chord, typing, caretInWindow) => {
      where({ keyboard: TYPED_IN, looking: LOOKED_AT });
      expect(pageForChord(chord)).toBe(typing);
      where({ keyboard: null, looking: LOOKED_AT });
      expect(pageForChord(chord)).toBe(caretInWindow);
    },
  );

  it("means the page of the tab group's side with the keyboard for back and forward, wherever the caret is", () => {
    where({ keyboard: TYPED_IN, looking: LOOKED_AT });
    keyboardSide.mockReturnValue({});
    pageOfSide.mockReturnValue(LOOKED_AT);
    for (const chord of ["back", "forward"] as const) {
      expect(pageForChord(chord)).toBe(LOOKED_AT);
    }
    // The rest are the side's page's through `commandTarget`.
    for (const chord of ["reloadPage", "zoomIn", "printPage"] as const) {
      expect(pageForChord(chord)).toBeNull();
    }
    pageOfSide.mockReturnValue(null);
    expect(pageForChord("back")).toBeNull();
  });

  it("means no page when none is on screen", () => {
    where({ keyboard: null, looking: null });
    for (const chord of ["back", "reloadPage", "zoomIn"] as const) {
      expect(pageForChord(chord)).toBeNull();
    }
  });
});

describe("runPageChord", () => {
  it("steps the page holding the keyboard, as its surface walks it", () => {
    where({ keyboard: TYPED_IN, looking: null });
    expect(runPageChord("back")).toBe(true);
    expect(stepPage).toHaveBeenCalledWith(TYPED_IN, "back");
  });

  it("zooms the page from its own zoom, and leaves the window's alone", () => {
    const setZoom = vi.fn();
    getGuest.mockReturnValue({ setZoom, zoom: () => 1 });
    where({ keyboard: TYPED_IN, looking: null });
    expect(runPageChord("zoomIn")).toBe(true);
    expect(setZoom).toHaveBeenCalledWith(expect.any(Number));
    expect(setZoom.mock.calls[0]?.[0]).toBeGreaterThan(1);
    expect(runPageChord("zoomReset")).toBe(true);
    expect(setZoom).toHaveBeenLastCalledWith(1);
  });

  it("reloads the page looked at when the caret is in the window", () => {
    const reload = vi.fn();
    getGuest.mockReturnValue({ reload });
    where({ keyboard: null, looking: LOOKED_AT });
    expect(runPageChord("reloadPage")).toBe(true);
    expect(getGuest).toHaveBeenCalledWith(LOOKED_AT);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("prints the page looked at when the caret is in the window", () => {
    const print = vi.fn();
    getGuest.mockReturnValue({ print });
    where({ keyboard: null, looking: LOOKED_AT });
    expect(runPageChord("printPage")).toBe(true);
    expect(getGuest).toHaveBeenCalledWith(LOOKED_AT);
    expect(print).toHaveBeenCalledOnce();
  });

  it("leaves a chord to the window when it means no page, or one not ready", () => {
    where({ keyboard: null, looking: null });
    expect(runPageChord("zoomIn")).toBe(false);
    where({ keyboard: TYPED_IN, looking: null });
    getGuest.mockReturnValue(null);
    expect(runPageChord("zoomIn")).toBe(false);
    expect(runPageChord("reloadPage")).toBe(false);
  });
});
