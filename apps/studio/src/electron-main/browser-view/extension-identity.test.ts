import type { Session } from "electron";
import type { ElectronChromeExtensions } from "electron-chrome-extensions";

import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";

/** The sign-in window last opened, whose page is `webContents`. */
const opened = vi.hoisted(() => ({ page: undefined as unknown }));
vi.mock("electron", async () => {
  const events = await import("node:events");
  return {
    BrowserWindow: class extends events.EventEmitter {
      webContents = Object.assign(new events.EventEmitter(), {
        loadURL: () => Promise.resolve(),
      });
      constructor() {
        super();
        opened.page = this.webContents;
      }
      destroy() {}
      isDestroyed() {
        return false;
      }
      show() {}
    },
  };
});
vi.mock("./log", () => ({ log: { info: vi.fn() } }));

const { answerIdentityCalls, isAuthRedirect } =
  await import("./extension-identity");

const ID = "kgdhhkahbiejbhlbmpklknjagbflmfid";

describe("isAuthRedirect", () => {
  it.each([
    [`https://${ID}.chromiumapp.org/`, true],
    [`https://${ID}.chromiumapp.org/callback#access_token=abc`, true],
    [`http://${ID}.chromiumapp.org/`, false],
    [`https://other.chromiumapp.org/`, false],
    [`https://${ID}.chromiumapp.org.example.com/`, false],
    ["https://accounts.example.com/authorize", false],
    ["not a url", false],
  ])("%s is the extension's answer: %s", (url, expected) => {
    expect(isAuthRedirect(url, ID)).toBe(expected);
  });
});

describe("launchWebAuthFlow", () => {
  type Flow = (
    caller: { extension: { id: string; name: string } },
    details: unknown,
  ) => Promise<string>;
  let flow: Flow | undefined;
  // Fakes with only the members the module calls.
  answerIdentityCalls(
    {
      handleApiCall: (_name: string, answer: Flow) => {
        flow = answer;
      },
    } as unknown as ElectronChromeExtensions,
    {} as Session,
    () => null,
  );

  // Electron reports the page left as a main-frame load that failed with
  // ERR_ABORTED when something in it was still loading.
  it.fails("goes on when a page sends the person on before it has all loaded", async () => {
    const answer = `https://${ID}.chromiumapp.org/#access_token=abc`;
    const signedIn = flow?.(
      { extension: { id: ID, name: "Notes" } },
      { interactive: true, url: "https://accounts.example.com/authorize" },
    );
    const page = opened.page as EventEmitter;

    page.emit(
      "did-fail-load",
      {},
      -3,
      "",
      "https://accounts.example.com/authorize",
      true,
    );
    page.emit("will-redirect", { preventDefault: vi.fn(), url: answer });

    await expect(signedIn).resolves.toBe(answer);
  });
});
