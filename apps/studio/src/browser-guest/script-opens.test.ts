import { afterEach, expect, it, vi } from "vitest";

import { reportScriptOpensInPage } from "./script-opens";

vi.mock("electron", () => ({ contextBridge: {}, ipcRenderer: {} }));

afterEach(() => {
  vi.unstubAllGlobals();
});

it("tells of a call before the browser opens anything, and as it returns", () => {
  const heard: unknown[][] = [];
  const opened = {};
  const page = {
    open: (url: string) => {
      heard.push(["opened", url]);
      if (url === "bad:") {
        throw new SyntaxError("Unable to open a window");
      }
      return url === "/refused" ? null : opened;
    },
  };
  vi.stubGlobal("window", page);
  reportScriptOpensInPage((...told) => {
    heard.push(told);
  });

  // `as`: the page's own `open`, in the shapes a page calls it.
  const open = page.open as (url: string, name?: string) => unknown;
  expect(open("/a", "login")).toBe(opened);
  expect(open("/a")).toBe(opened);
  expect(open("/refused", "login")).toBeNull();
  expect(() => open("bad:", "login")).toThrow(SyntaxError);
  expect(heard).toEqual([
    ["start"],
    ["opened", "/a"],
    ["end", "login"],
    ["start"],
    ["opened", "/a"],
    ["end", undefined],
    ["start"],
    ["opened", "/refused"],
    ["end", undefined],
    ["start"],
    ["opened", "bad:"],
    ["end", undefined],
  ]);
});

it("runs none of the page's code between the two words to main", () => {
  const heard: unknown[] = [];
  const page = {
    open: (...given: unknown[]) => {
      heard.push(given.map(String));
      return null as unknown;
    },
  };
  vi.stubGlobal("window", page);
  reportScriptOpensInPage((step) => {
    heard.push(step);
  });
  const says = (text: string) => ({
    toString: () => {
      heard.push("the page's");
      return text;
    },
  });
  vi.spyOn(Reflect, "apply").mockImplementation(() => heard.push("the page's"));
  page.open(says("/a"), says("login"), says("noopener"));
  vi.restoreAllMocks();
  expect(heard).toEqual([
    "the page's",
    "the page's",
    "the page's",
    "start",
    ["/a", "login", "noopener"],
    "end",
  ]);
});
