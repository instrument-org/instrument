import { describe, expect, it, vi } from "vitest";

import { whenPutBack, writeRequest } from "./guide-request-box";

const boxWith = (words: string) => {
  let value = words;
  return {
    flash: vi.fn(),
    focus: vi.fn(),
    getValue: () => value,
    handOver: vi.fn((next: string) => {
      value = next;
    }),
    scrollToStart: vi.fn(),
    type: (next: string) => {
      value = next;
    },
  };
};

const TABLE = "> Compare pricing · Step 2\n\nMake the table";
const SEATS = "> Compare pricing · Step 3\n\nMake it for 25 seats";

describe("writeRequest", () => {
  it("writes into an empty box with nothing to offer back", () => {
    const box = boxWith("");
    expect(
      writeRequest(box, "empty", { isAgain: false, words: TABLE }),
    ).toBeUndefined();
    expect(box.getValue()).toBe(TABLE);
    expect(box.focus).toHaveBeenCalled();
  });

  it("offers back the person's own words it took the place of", () => {
    const box = boxWith("Can you add one more competitor?");
    expect(writeRequest(box, "own", { isAgain: false, words: TABLE })).toBe(
      "Can you add one more competitor?",
    );
    expect(box.getValue()).toBe(TABLE);
  });

  it("offers back a request only when the person changed it", () => {
    const box = boxWith("");
    writeRequest(box, "swap", { isAgain: false, words: TABLE });
    expect(
      writeRequest(box, "swap", { isAgain: false, words: SEATS }),
    ).toBeUndefined();
    box.type(`${SEATS}, yearly prices only`);
    expect(writeRequest(box, "swap", { isAgain: false, words: TABLE })).toBe(
      `${SEATS}, yearly prices only`,
    );
  });

  it("knows its request as the editor wrote it back", () => {
    // The editor trims a quote line's trailing spaces as it writes it.
    const box = boxWith("");
    box.handOver.mockImplementation((next: string) => {
      box.type(next.replace(" \n", "\n"));
    });
    writeRequest(box, "rewritten", {
      isAgain: false,
      words: TABLE.replace("\n", " \n"),
    });
    expect(
      writeRequest(box, "rewritten", { isAgain: false, words: SEATS }),
    ).toBeUndefined();
  });

  it("leaves a request asked for again as the person has it, and lights the box", () => {
    const box = boxWith(`${TABLE}, yearly prices only`);
    expect(
      writeRequest(box, "again", { isAgain: true, words: TABLE }),
    ).toBeUndefined();
    expect(box.handOver).not.toHaveBeenCalled();
    expect(box.getValue()).toBe(`${TABLE}, yearly prices only`);
    expect(box.flash).toHaveBeenCalledOnce();
    expect(box.focus).toHaveBeenCalledOnce();
    expect(box.scrollToStart).toHaveBeenCalledOnce();
  });
});

describe("whenPutBack", () => {
  const boxWords = (words: string) => {
    let value = words;
    const listeners = new Set<() => void>();
    return {
      read: () => value,
      set: (next: string) => {
        value = next;
        for (const listener of listeners) {
          listener();
        }
      },
      watch: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  };

  it("says so once, when the box has the replaced words again", () => {
    const words = boxWords(TABLE);
    const onBack = vi.fn();
    whenPutBack(words, "my own note", onBack);
    words.set(`${TABLE}, yearly prices only`);
    expect(onBack).not.toHaveBeenCalled();
    words.set("my own note");
    words.set(TABLE);
    words.set("my own note");
    expect(onBack).toHaveBeenCalledOnce();
  });

  it("says so where the watch calls back before it returns", () => {
    const onBack = vi.fn();
    const stopWatch = vi.fn();
    whenPutBack(
      {
        read: () => "my own note",
        watch: (listener) => {
          listener();
          return stopWatch;
        },
      },
      "my own note",
      onBack,
    );
    expect(onBack).toHaveBeenCalledOnce();
    expect(stopWatch).toHaveBeenCalledOnce();
  });

  it("says nothing once stopped", () => {
    const words = boxWords(TABLE);
    const onBack = vi.fn();
    whenPutBack(words, "my own note", onBack)();
    words.set("my own note");
    expect(onBack).not.toHaveBeenCalled();
  });
});
