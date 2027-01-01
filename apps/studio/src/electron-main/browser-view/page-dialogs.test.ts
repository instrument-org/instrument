import { type BrowserTargetId } from "@instrument-org/workspace/schemas";
import type { WebContents } from "electron";

import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { BrowserEntry } from "./entry";

vi.mock("electron", () => ({ ipcMain: { on: vi.fn() } }));
/** Whether an agent is at work in the page, as a test says. */
const agent = vi.hoisted(() => ({ isAtWork: false }));
vi.mock("@/electron-main/lib/agent-facts", () => ({
  isAgentAtWorkIn: () => agent.isAtWork,
}));
vi.mock("@/electron-main/rpc/publisher", () => ({
  publisher: { publish: vi.fn() },
}));

const {
  askBeforeClosingPage,
  closingPageMayAskToLeave,
  leavePagesForQuit,
  createPageDialogs,
  guardPageLeaving,
  noteGoing,
  takePageDialogs,
  wouldPageAskToLeave,
} = await import("./page-dialogs");
const { guests } = await import("./guest-registry");

const tab = "tab-1" as BrowserTargetId;

describe("page dialogs", () => {
  it("lists what is waiting and answers each once", () => {
    const onChange = vi.fn();
    const dialogs = createPageDialogs(onChange);
    const reply = vi.fn();
    const id = dialogs.add(
      {
        kind: "prompt",
        message: "Your name?",
        site: "example.com",
        targetId: tab,
      },
      7,
      reply,
    );
    expect(dialogs.list()).toMatchInlineSnapshot(`
      [
        {
          "id": "1",
          "kind": "prompt",
          "message": "Your name?",
          "site": "example.com",
          "targetId": "tab-1",
        },
      ]
    `);
    expect(dialogs.answer(id, { accept: true, text: "Sam" })).toBe(true);
    expect(dialogs.answer(id, { accept: false })).toBe(false);
    expect(reply.mock.calls).toMatchInlineSnapshot(`
      [
        [
          {
            "accept": true,
            "text": "Sam",
          },
        ],
      ]
    `);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("shows only so much of a page's message", () => {
    const dialogs = createPageDialogs(vi.fn());
    dialogs.add(
      {
        kind: "alert",
        message: "a".repeat(1_000_000),
        site: "example.com",
        targetId: tab,
      },
      7,
      vi.fn(),
    );
    expect(dialogs.list()[0]?.message).toBe(`${"a".repeat(4000)}…`);
  });

  it("cancels what a guest was waiting on when it goes", () => {
    const dialogs = createPageDialogs(vi.fn());
    const reply = vi.fn();
    dialogs.add(
      { kind: "confirm", message: "Sure?", site: "a.test", targetId: tab },
      7,
      reply,
    );
    dialogs.add(
      { kind: "alert", message: "Hi", site: "b.test", targetId: tab },
      8,
      vi.fn(),
    );
    dialogs.dropGuest(7);
    expect(reply.mock.calls).toMatchInlineSnapshot(`
      [
        [
          {
            "accept": false,
          },
        ],
      ]
    `);
    expect(dialogs.list().map(({ site }) => site)).toEqual(["b.test"]);
  });
});

describe("leaving a page that holds its navigation up", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const guestOf = (id: number) => {
    const guest = Object.assign(new EventEmitter(), {
      getURL: () => "https://example.com/draft",
      id,
      isDestroyed: () => false,
      loadURL: vi.fn(() => Promise.resolve()),
      navigationHistory: {
        getActiveIndex: () => 3,
        goBack: vi.fn(),
        goForward: vi.fn(),
        goToIndex: vi.fn(),
        goToOffset: vi.fn(),
      },
      reload: vi.fn(),
      reloadIgnoringCache: vi.fn(),
    });
    return guest;
  };

  it.each([
    [
      "a page's own link",
      { kind: "push", steps: 0, url: "https://example.com/next" },
      "loadURL",
    ],
    ["a traverse", { kind: "traverse", steps: -2, url: "" }, "goToOffset"],
    [
      "a reload",
      { kind: "reload", steps: 0, url: "https://example.com/draft" },
      "reload",
    ],
  ] as const)(
    "asks in the tab and, on Leave, goes the way %s was going",
    async (_name, going, method) => {
      vi.useFakeTimers();
      const dialogs = createPageDialogs(vi.fn());
      const guest = guestOf(11);
      const loadURL = guest.loadURL;
      const reload = guest.reload;
      const { goToOffset } = guest.navigationHistory;
      guardPageLeaving(
        guest as unknown as WebContents,
        { targetId: tab } as BrowserEntry,
        { dialogs, mayPageGoTo: () => true, personUsedAt: () => Date.now() },
      );
      noteGoing(11, going);
      const held = { preventDefault: vi.fn() };
      guest.emit("will-prevent-unload", held);
      expect(held.preventDefault).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      const [dialog] = dialogs.list();
      expect(dialog?.kind).toBe(method === "reload" ? "reload" : "leave");
      dialogs.answer(dialog!.id, { accept: true });
      await vi.advanceTimersByTimeAsync(0);
      const calls = {
        goToOffset: goToOffset.mock.calls,
        loadURL: loadURL.mock.calls,
        reload: reload.mock.calls,
      };
      expect(calls[method]).toHaveLength(1);
      // The navigation it starts goes through the page's question this once.
      const again = { preventDefault: vi.fn() };
      guest.emit("will-prevent-unload", again);
      expect(again.preventDefault).toHaveBeenCalledOnce();
    },
  );

  it.each([
    [
      "a push",
      { byPage: true, kind: "push", steps: 0, url: "file:///private/a.html" },
    ],
    ["a traverse", { byPage: true, kind: "traverse", steps: -2, url: "" }],
  ] as const)(
    "goes nowhere on Leave when the page's own word names %s it may not make",
    async (_name, going) => {
      vi.useFakeTimers();
      const dialogs = createPageDialogs(vi.fn());
      const guest = Object.assign(guestOf(13), {
        navigationHistory: {
          ...guestOf(13).navigationHistory,
          getEntryAtIndex: (index: number) =>
            index === 1 ? { url: "file:///private/b.html" } : undefined,
        },
      });
      const { loadURL } = guest;
      const { goToOffset } = guest.navigationHistory;
      const asked: string[] = [];
      guardPageLeaving(
        guest as unknown as WebContents,
        { targetId: tab } as BrowserEntry,
        {
          dialogs,
          mayPageGoTo: (url) => {
            asked.push(url);
            return !url.startsWith("file:");
          },
          personUsedAt: () => Date.now(),
        },
      );
      noteGoing(13, going);
      guest.emit("will-prevent-unload", { preventDefault: vi.fn() });
      await vi.advanceTimersByTimeAsync(200);
      dialogs.answer(dialogs.list()[0]!.id, { accept: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(asked).toEqual([
        going.kind === "push" ? going.url : "file:///private/b.html",
      ]);
      expect(loadURL).not.toHaveBeenCalled();
      expect(goToOffset).not.toHaveBeenCalled();
    },
  );

  it("stays on the page on Cancel", async () => {
    vi.useFakeTimers();
    const dialogs = createPageDialogs(vi.fn());
    const guest = guestOf(12);
    const loadURL = guest.loadURL;
    guardPageLeaving(
      guest as unknown as WebContents,
      { targetId: tab } as BrowserEntry,
      { dialogs, mayPageGoTo: () => true, personUsedAt: () => Date.now() },
    );
    noteGoing(12, { kind: "push", steps: 0, url: "https://example.com/next" });
    guest.emit("will-prevent-unload", { preventDefault: vi.fn() });
    await vi.advanceTimersByTimeAsync(200);
    dialogs.answer(dialogs.list()[0]!.id, { accept: false });
    await vi.advanceTimersByTimeAsync(0);
    expect(loadURL).not.toHaveBeenCalled();
  });
});

describe("a page's alert and confirm", () => {
  const guestWithSheet = () => {
    const sheet = vi.fn();
    const guest = Object.assign(new EventEmitter(), {
      getURL: () => "https://example.com/form",
      id: 21,
      isDestroyed: () => false,
    });
    guest.on("-run-dialog", sheet);
    return { guest, sheet };
  };

  it.each([
    ["confirm", { accept: true }, [true, ""]],
    ["confirm", { accept: false }, [false, ""]],
    ["alert", { accept: true }, [true, ""]],
  ] as const)(
    "asks a %s in the tab and replies with the answer",
    async (kind, answer, replied) => {
      const dialogs = createPageDialogs(vi.fn());
      const { guest, sheet } = guestWithSheet();
      takePageDialogs(
        guest as unknown as WebContents,
        { targetId: tab } as BrowserEntry,
        { dialogs, personUsedAt: () => Date.now() },
      );
      const reply = vi.fn();
      guest.emit(
        "-run-dialog",
        { defaultPromptText: "", dialogType: kind, messageText: "Sure?" },
        reply,
      );
      await vi.waitFor(
        () => {
          expect(dialogs.list()).toHaveLength(1);
        },
        { interval: 1 },
      );
      expect(sheet).not.toHaveBeenCalled();
      dialogs.answer(dialogs.list()[0]!.id, answer);
      await vi.waitFor(
        () => {
          expect(reply).toHaveBeenCalledWith(...replied);
        },
        { interval: 1 },
      );
    },
  );

  it("puts a dialog before the agent at work in the page as the page asks, waiting on nothing", () => {
    agent.isAtWork = true;
    const { guest } = guestWithSheet();
    const told = vi.fn();
    takePageDialogs(
      guest as unknown as WebContents,
      {
        eventListeners: new Set([told]),
        targetId: tab,
      } as unknown as BrowserEntry,
      { dialogs: createPageDialogs(vi.fn()), personUsedAt: () => undefined },
    );
    guest.emit(
      "-run-dialog",
      { defaultPromptText: "", dialogType: "confirm", messageText: "Sure?" },
      vi.fn(),
    );
    agent.isAtWork = false;
    expect(told).toHaveBeenCalledExactlyOnceWith(
      "Page.javascriptDialogOpening",
      expect.objectContaining({ message: "Sure?", type: "confirm" }),
    );
  });

  it("takes the card down without replying once Electron cancels the page's dialogs", async () => {
    const dialogs = createPageDialogs(vi.fn());
    const { guest } = guestWithSheet();
    takePageDialogs(
      guest as unknown as WebContents,
      { targetId: tab } as BrowserEntry,
      { dialogs, personUsedAt: () => Date.now() },
    );
    const reply = vi.fn();
    guest.emit(
      "-run-dialog",
      { defaultPromptText: "", dialogType: "alert", messageText: "Hi" },
      reply,
    );
    await vi.waitFor(
      () => {
        expect(dialogs.list()).toHaveLength(1);
      },
      { interval: 1 },
    );
    guest.emit("-cancel-dialogs");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(dialogs.list()).toEqual([]);
    expect(reply).not.toHaveBeenCalled();
  });
});

describe("closing a page that holds its going up", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  /** A guest whose `beforeunload` answers a close with `proceed`, the page asking first when it holds the close up. */
  const guestAnswering = (proceed: boolean) => {
    const guest = Object.assign(new EventEmitter(), {
      close: vi.fn(() => {
        if (!proceed) {
          guest.emit("will-prevent-unload", { preventDefault: vi.fn() });
        }
        const fired = { preventDefault: vi.fn() };
        guest.emit("-before-unload-fired", fired, proceed);
        vetoes.push(fired.preventDefault);
      }),
      getURL: () => "https://example.com/draft",
      id: 31,
      isDestroyed: () => false,
      isWaitingForResponse: () => false,
      loadURL: vi.fn(() => Promise.resolve()),
      navigationHistory: {
        getActiveIndex: () => 0,
        goBack: vi.fn(),
        goForward: vi.fn(),
        goToIndex: vi.fn(),
        goToOffset: vi.fn(),
      },
      reload: vi.fn(),
      reloadIgnoringCache: vi.fn(),
    });
    const vetoes: ReturnType<typeof vi.fn>[] = [];
    return { guest, vetoes };
  };

  // The page's own window, with a `beforeunload` on it, as the debugger tells it.
  const withLeaveHandler = {
    isAttached: () => true,
    sendCommand: (method: string) =>
      Promise.resolve(
        method === "DOMDebugger.getEventListeners"
          ? { listeners: [{ type: "beforeunload" }] }
          : { result: { objectId: "1", value: false } },
      ),
  };

  it("cancels each dialog a closing page is held at, so it says whether it asks to leave", async () => {
    const dialogs = createPageDialogs(vi.fn());
    const { guest } = guestAnswering(true);
    const answers: unknown[] = [];
    // The page asks one question after another, and until the last is
    // answered the debugger's commands wait.
    let letGo = () => {};
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    const page = Object.assign(guest, {
      debugger: {
        isAttached: () => true,
        sendCommand: (method: string) =>
          held.then(() => withLeaveHandler.sendCommand(method)),
      },
    });
    takePageDialogs(
      page as unknown as WebContents,
      { targetId: tab } as BrowserEntry,
      { dialogs, personUsedAt: () => undefined },
    );
    const run = (messageText: string, reply: (success: boolean) => void) =>
      page.emit(
        "-run-dialog",
        { defaultPromptText: "", dialogType: "confirm", messageText },
        reply,
      );
    run("Leave the greenhouse?", (first) => {
      answers.push(first);
      run("Sure?", (second) => {
        answers.push(second);
        letGo();
      });
    });
    expect(dialogs.list()).toHaveLength(1);

    await expect(
      closingPageMayAskToLeave(page as unknown as WebContents, dialogs),
    ).resolves.toBe(true);
    expect(answers).toEqual([false, false]);
    expect(dialogs.list()).toEqual([]);
  });

  // Chromium holds the debugger's commands while a site has not answered,
  // which one asking to sign in has not until its box is.
  it.each([
    [
      "at once while a site has not answered, no person having used the page",
      true,
      0,
    ],
    ["after a while when it is stuck", false, 3000],
  ])("lets a page close %s", async (_, isWaitingForResponse, takes) => {
    vi.useFakeTimers();
    const { guest } = guestAnswering(true);
    const page = Object.assign(guest, {
      debugger: {
        isAttached: () => true,
        sendCommand: () => new Promise(() => undefined),
      },
      isWaitingForResponse: () => isWaitingForResponse,
    }) as unknown as WebContents;
    const settled = vi.fn();
    void closingPageMayAskToLeave(page, createPageDialogs(vi.fn())).then(
      settled,
    );
    await vi.advanceTimersByTimeAsync(takes);
    expect(settled).toHaveBeenCalledExactlyOnceWith(false);
  });

  it.each([true, false])(
    "asks a page a person has used while its next address has not answered: lets go %s",
    async (proceed) => {
      const dialogs = createPageDialogs(vi.fn());
      const { guest } = guestAnswering(proceed);
      const page = Object.assign(guest, {
        isWaitingForResponse: () => true,
      }) as unknown as WebContents;
      const record = guests.track(page, "webview");
      expect(await closingPageMayAskToLeave(page, dialogs)).toBe(false);
      record.usedByPerson = true;
      expect(await closingPageMayAskToLeave(page, dialogs)).toBe(true);

      const closed = askBeforeClosingPage(
        page,
        { targetId: tab } as BrowserEntry,
        { bringUp: vi.fn(), closing: "close", dialogs },
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
      const asked = dialogs.list();
      expect(asked.map(({ kind }) => kind)).toEqual(proceed ? [] : ["leave"]);
      for (const { id } of asked) {
        dialogs.answer(id, { accept: false });
      }
      await expect(closed).resolves.toBe(proceed);
      guest.emit("destroyed");
    },
  );

  it.each([true, false])(
    "finds out whether a page would ask to leave, showing nothing and keeping it open: lets go %s",
    async (proceed) => {
      const dialogs = createPageDialogs(vi.fn());
      const { guest, vetoes } = guestAnswering(proceed);
      const page = Object.assign(guest, {
        debugger: withLeaveHandler,
      }) as unknown as WebContents;
      await expect(wouldPageAskToLeave(page, dialogs)).resolves.toBe(!proceed);
      expect(vetoes[0]).toHaveBeenCalledOnce();
      expect(dialogs.list()).toEqual([]);
    },
  );

  it("asks as ever for a close that comes while the page is looked at", async () => {
    const dialogs = createPageDialogs(vi.fn());
    const { guest } = guestAnswering(false);
    const page = Object.assign(guest, {
      debugger: withLeaveHandler,
    }) as unknown as WebContents;
    // The page's handler still running as the close comes.
    const answer = guest.close.getMockImplementation();
    guest.close.mockImplementationOnce(() => undefined);
    const looked = wouldPageAskToLeave(page, dialogs);
    await vi.waitFor(
      () => {
        expect(guest.close).toHaveBeenCalledOnce();
      },
      { interval: 1 },
    );
    const closed = askBeforeClosingPage(
      page,
      { targetId: tab } as BrowserEntry,
      { bringUp: vi.fn(), closing: "close", dialogs },
    );
    answer?.();
    await vi.waitFor(
      () => {
        expect(dialogs.list().map(({ kind }) => kind)).toEqual(["leave"]);
      },
      { interval: 1 },
    );
    await expect(looked).resolves.toBe(true);
    // Its question up, the page is one that asks.
    await expect(wouldPageAskToLeave(page, dialogs)).resolves.toBe(true);
    dialogs.answer(dialogs.list()[0]!.id, { accept: false });
    await expect(closed).resolves.toBe(false);
  });

  it("closes at once when the page does not hold the close up, keeping the page for the caller to close", async () => {
    const dialogs = createPageDialogs(vi.fn());
    const { guest, vetoes } = guestAnswering(true);
    const bringUp = vi.fn();
    await expect(
      askBeforeClosingPage(
        guest as unknown as WebContents,
        { targetId: tab } as BrowserEntry,
        { bringUp, closing: "close", dialogs },
      ),
    ).resolves.toBe(true);
    expect(dialogs.list()).toEqual([]);
    expect(bringUp).not.toHaveBeenCalled();
    expect(vetoes[0]).toHaveBeenCalledOnce();
  });

  it.each([
    [{ accept: true }, true],
    [{ accept: false }, false],
  ] as const)(
    "asks Leave site? in the tab when the page holds it up: %o closes %s",
    async (answer, closes) => {
      vi.useFakeTimers();
      const dialogs = createPageDialogs(vi.fn());
      const { guest } = guestAnswering(false);
      guardPageLeaving(
        guest as unknown as WebContents,
        { targetId: tab } as BrowserEntry,
        { dialogs, mayPageGoTo: () => true, personUsedAt: () => undefined },
      );
      const bringUp = vi.fn();
      const asked = askBeforeClosingPage(
        guest as unknown as WebContents,
        { targetId: tab } as BrowserEntry,
        { bringUp, closing: "close", dialogs },
      );
      await vi.waitFor(
        () => {
          expect(dialogs.list().map(({ kind }) => kind)).toEqual(["leave"]);
        },
        { interval: 1 },
      );
      expect(bringUp).toHaveBeenCalledOnce();
      dialogs.answer(dialogs.list()[0]!.id, answer);
      await expect(asked).resolves.toBe(closes);
      // The close's own hold never also asks as a navigation would.
      await vi.advanceTimersByTimeAsync(200);
      expect(dialogs.list()).toEqual([]);
    },
  );

  it.each(["close", "quit"] as const)(
    "leaves the page when its %s is asked for again while it asks",
    async (closing) => {
      const dialogs = createPageDialogs(vi.fn());
      const { guest } = guestAnswering(false);
      const ask = () =>
        askBeforeClosingPage(
          guest as unknown as WebContents,
          { targetId: tab } as BrowserEntry,
          { bringUp: vi.fn(), closing, dialogs },
        );
      const first = ask();
      await vi.waitFor(
        () => {
          expect(dialogs.list().map(({ kind }) => kind)).toEqual(["leave"]);
        },
        { interval: 1 },
      );
      if (closing === "close") {
        await expect(ask()).resolves.toBe(true);
      } else {
        expect(leavePagesForQuit(dialogs)).toBe(1);
      }
      await expect(first).resolves.toBe(true);
      expect(dialogs.list()).toEqual([]);
    },
  );
});
