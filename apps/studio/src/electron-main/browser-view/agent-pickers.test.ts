import type { WebContents } from "electron";

import vm from "node:vm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BrowserEntry } from "./entry";

import {
  holdPickersForAgent,
  releasePickersToPerson,
  takesRefusedPicker,
} from "./agent-pickers";

const notePageRefusedPicker = vi.hoisted(() => vi.fn());
vi.mock("@instrument-org/workspace/electron", () => ({
  notePageRefusedPicker,
}));
vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));

// The page's own globals the hold wraps, and what each answers unwrapped.
const PAGE_GLOBALS = `
  function print() { return "printed"; }
  function showSaveFilePicker() { return "save picker"; }
  function showOpenFilePicker() { return "open picker"; }
  function showDirectoryPicker() { return "folder picker"; }
  globalThis.HTMLVideoElement = class HTMLVideoElement {
    requestPictureInPicture() { return "floating"; }
  };
  globalThis.HTMLInputElement = class HTMLInputElement {
    constructor(type) { this.localName = "input"; this.type = type; }
    showPicker() { return "field picker"; }
  };
  globalThis.DOMException = class DOMException extends Error {
    constructor(message, name) { super(message); this.name = name; }
  };
`;

// A document of the tab: a realm of its own with the page's globals, and the
// listeners added on its window, which only the debugger lists.
function pageDocument() {
  const listeners: { handler: unknown; type: string }[] = [];
  const context = vm.createContext({});
  vm.runInContext(PAGE_GLOBALS, context);
  // Kept off the page's own properties, as a browser's is on its prototype.
  Object.setPrototypeOf(
    context,
    Object.assign(Object.create(Object.getPrototypeOf(context) as object), {
      addEventListener: (type: string, handler: unknown) => {
        listeners.push({ handler, type });
      },
    }),
  );
  const run = (source: string): unknown => vm.runInContext(source, context);
  const own = () => [
    ...(run("Object.getOwnPropertyNames(globalThis)") as string[]),
    ...(run("Object.getOwnPropertySymbols(globalThis)") as symbol[]).map(
      String,
    ),
  ];
  return { context, global: run("globalThis"), listeners, own, run };
}

type PageDocument = ReturnType<typeof pageDocument>;

// A tab whose debugger answers as Chromium's does for a page of documents
// in one process (the first the top one), recording the commands main sends
// and running `before` ahead of answering each.
function tab(before?: (method: string) => Promise<void> | void) {
  const sent: string[] = [];
  const documents: [PageDocument, PageDocument] = [
    pageDocument(),
    pageDocument(),
  ];
  const scripts = new Map<string, string>();
  const bindings = new Set<string>();
  const bindingNames: string[] = [];
  const bindingCalls: { name: string; payload: string }[] = [];
  const objects = new Map<string, unknown>();
  let ids = 0;
  const remote = (value: unknown) => {
    ids += 1;
    objects.set(`object-${ids}`, value);
    return { objectId: `object-${ids}` };
  };
  const install = (document: PageDocument, name: string) => {
    document.context[name] = (payload: string) => {
      if (bindings.has(name)) {
        bindingCalls.push({ name, payload });
      }
    };
  };
  const documentOf = (global: unknown) =>
    documents.find((document) => document.global === global);
  const answer = (method: string, params: Record<string, unknown>) => {
    switch (method) {
      case "Page.addScriptToEvaluateOnNewDocument": {
        ids += 1;
        scripts.set(String(ids), String(params.source));
        return { identifier: String(ids) };
      }
      case "Page.removeScriptToEvaluateOnNewDocument":
        scripts.delete(String(params.identifier));
        return {};
      case "Runtime.addBinding":
        bindingNames.push(String(params.name));
        bindings.add(String(params.name));
        for (const document of documents) {
          install(document, String(params.name));
        }
        return {};
      case "Runtime.removeBinding":
        bindings.delete(String(params.name));
        return {};
      case "Page.getFrameTree":
        return {
          frameTree: {
            childFrames: documents
              .slice(1)
              .map((_, index) => ({ frame: { id: `frame-${index + 1}` } })),
            frame: { id: "frame-0" },
          },
        };
      case "Runtime.evaluate": {
        const value = documents[0].run(String(params.expression));
        return {
          result: params.returnByValue ? { value } : remote(value),
        };
      }
      case "DOM.getFrameOwner":
        return { backendNodeId: Number(String(params.frameId).slice(6)) };
      case "DOM.describeNode":
        return {
          node: { contentDocument: { backendNodeId: params.backendNodeId } },
        };
      case "DOM.resolveNode":
        return {
          object: remote({
            defaultView: documents[Number(params.backendNodeId)]?.global,
          }),
        };
      case "DOMDebugger.getEventListeners": {
        const document = documentOf(objects.get(String(params.objectId)));
        return {
          listeners: (document?.listeners ?? []).map(({ handler, type }) => ({
            handler: remote(handler),
            type,
          })),
        };
      }
      case "Runtime.callFunctionOn": {
        const self = objects.get(String(params.objectId));
        const realm =
          documentOf(self) ??
          documents.find(({ context }) =>
            vm.runInContext(
              "(value) => value instanceof Function",
              context,
            )(self),
          ) ??
          documents[0];
        const call = realm.run(`(${String(params.functionDeclaration)})`) as (
          ...args: unknown[]
        ) => unknown;
        const args = ((params.arguments ?? []) as { value: unknown }[]).map(
          ({ value }) => value,
        );
        return { result: remote(call.apply(self, args)) };
      }
      default:
        return {};
    }
  };
  const webContents = {
    debugger: {
      isAttached: () => true,
      sendCommand: vi.fn(
        async (method: string, params: Record<string, unknown> = {}) => {
          await before?.(method);
          sent.push(
            method === "Page.setInterceptFileChooserDialog"
              ? `${method} ${JSON.stringify(params)}`
              : method,
          );
          return answer(method, params);
        },
      ),
    },
    isDestroyed: () => false,
  } as unknown as WebContents;
  // Cast: the hold reads only these fields of an entry.
  const entry = { targetId: "tab_1", webContents } as unknown as BrowserEntry;
  // A new document in a frame of the tab: the active bindings go on its
  // global, then the page scripts run, ahead of any of the page's own.
  const load = (frame: 0 | 1) => {
    const document = pageDocument();
    for (const name of bindings) {
      install(document, name);
    }
    for (const source of scripts.values()) {
      document.run(source);
    }
    documents[frame] = document;
    return document;
  };
  // What the page's own call to each picker answers, as the debugger hears it.
  const pickers = (document: PageDocument) => {
    bindingCalls.length = 0;
    const answers = [
      "print()",
      "showSaveFilePicker()",
      "showOpenFilePicker()",
      "showDirectoryPicker()",
      "new HTMLVideoElement().requestPictureInPicture()",
    ].map((call) => {
      const called = document.run(call);
      // A promise of the page's realm: the refusal's AbortError.
      if (called instanceof vm.runInContext("Promise", document.context)) {
        (called as Promise<unknown>).catch(() => undefined);
        return "rejected";
      }
      return called;
    });
    for (const call of bindingCalls) {
      takesRefusedPicker(entry, "Runtime.bindingCalled", call);
    }
    return answers;
  };
  // Waits until main has nothing in flight with the debugger.
  const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    bindingNames,
    documents,
    entry,
    load,
    pickers,
    scripts,
    sent,
    settled,
  };
}

const HELD = [undefined, "rejected", "rejected", "rejected", "rejected"];
const GIVEN_BACK = [
  "printed",
  "save picker",
  "open picker",
  "folder picker",
  "floating",
];
const ALL_REFUSED = ["print", "save", "open", "folder", "pictureInPicture"].map(
  (picker) => ["tab_1", picker],
);

beforeEach(() => {
  notePageRefusedPicker.mockClear();
});

describe("pickers held while an agent drives a tab", () => {
  it("are held in every document, given back at the person's input, and held again at the agent's next command", async () => {
    const { documents, entry, pickers, sent, settled } = tab();
    const own = documents.map((document) => document.own());

    await holdPickersForAgent(entry);
    await holdPickersForAgent(entry);
    expect(documents.map(pickers)).toEqual([HELD, HELD]);
    expect(notePageRefusedPicker.mock.calls).toEqual([
      ...ALL_REFUSED,
      ...ALL_REFUSED,
    ]);

    releasePickersToPerson(entry);
    await settled();
    expect(documents.map(pickers)).toEqual([GIVEN_BACK, GIVEN_BACK]);

    await holdPickersForAgent(entry);
    await settled();
    expect(documents.map(pickers)).toEqual([HELD, HELD]);
    expect(documents.map((document) => document.own())).toEqual(own);
    // Wrapped once: the second hold reached each document's control.
    expect(
      documents.map(
        ({ listeners }) =>
          listeners.filter(({ type }) => type !== "click").length,
      ),
    ).toEqual([1, 1]);
    expect(sent).toMatchInlineSnapshot(`
      [
        "Page.enable",
        "Page.setInterceptFileChooserDialog {"enabled":true}",
        "Runtime.evaluate",
        "Page.addScriptToEvaluateOnNewDocument",
        "Page.getFrameTree",
        "Runtime.evaluate",
        "DOM.getFrameOwner",
        "DOM.describeNode",
        "DOMDebugger.getEventListeners",
        "DOM.resolveNode",
        "Runtime.callFunctionOn",
        "DOMDebugger.getEventListeners",
        "Runtime.addBinding",
        "Runtime.callFunctionOn",
        "Runtime.callFunctionOn",
        "Runtime.releaseObjectGroup",
        "Page.setInterceptFileChooserDialog {"enabled":false}",
        "Page.removeScriptToEvaluateOnNewDocument",
        "Runtime.removeBinding",
        "Page.getFrameTree",
        "Runtime.evaluate",
        "DOM.getFrameOwner",
        "DOM.describeNode",
        "DOMDebugger.getEventListeners",
        "DOM.resolveNode",
        "Runtime.callFunctionOn",
        "DOMDebugger.getEventListeners",
        "Runtime.callFunctionOn",
        "Runtime.callFunctionOn",
        "Runtime.releaseObjectGroup",
        "Page.enable",
        "Page.setInterceptFileChooserDialog {"enabled":true}",
        "Runtime.evaluate",
        "Page.addScriptToEvaluateOnNewDocument",
        "Page.getFrameTree",
        "Runtime.evaluate",
        "DOM.getFrameOwner",
        "DOM.describeNode",
        "DOMDebugger.getEventListeners",
        "DOM.resolveNode",
        "Runtime.callFunctionOn",
        "DOMDebugger.getEventListeners",
        "Runtime.addBinding",
        "Runtime.callFunctionOn",
        "Runtime.callFunctionOn",
        "Runtime.releaseObjectGroup",
      ]
    `);
  });

  it("keep a color or date field's picker closed, by script or by click, until the person's input", async () => {
    const { documents, entry, settled } = tab();
    const [top] = documents;
    const showPicker = (type: string) =>
      top.run(`new HTMLInputElement("${type}").showPicker()`);
    const clickOpens = (type: string) => {
      const field = top.run(`new HTMLInputElement("${type}")`);
      const preventDefault = vi.fn();
      for (const { handler, type: heard } of top.listeners) {
        if (heard === "click") {
          // Cast: the page script's own listener.
          (handler as (event: unknown) => void)({
            composedPath: () => [field],
            preventDefault,
          });
        }
      }
      return preventDefault.mock.calls.length === 0;
    };

    await holdPickersForAgent(entry);
    expect(["color", "date"].map(showPicker)).toEqual([undefined, undefined]);
    expect(["color", "date", "checkbox"].map(clickOpens)).toEqual([
      false,
      false,
      true,
    ]);
    // Chromium answers an upload's with the file chooser main intercepts.
    expect(showPicker("file")).toBe("field picker");

    releasePickersToPerson(entry);
    await settled();
    expect(showPicker("date")).toBe("field picker");
    expect(clickOpens("date")).toBe(true);
  });

  it("leave nothing on the page's global, and read as the page's own functions", async () => {
    const { documents, entry } = tab();
    const [top] = documents;
    const before = top.own();
    const source = top.run(
      "[print, showSaveFilePicker, HTMLVideoElement.prototype.requestPictureInPicture].map((f) => [Function.prototype.toString.call(f), f.toString(), f.name, f.length])",
    );

    await holdPickersForAgent(entry);

    expect(top.own()).toEqual(before);
    expect(
      top.run(
        "[print, showSaveFilePicker, HTMLVideoElement.prototype.requestPictureInPicture].map((f) => [Function.prototype.toString.call(f), f.toString(), f.name, f.length])",
      ),
    ).toEqual(source);
    expect(
      top.run("Function.prototype.toString.call(Function.prototype.toString)"),
    ).toBe("function toString() { [native code] }");
  });

  it("hold a document loaded during the hold, and give it back with the rest", async () => {
    const { entry, load, pickers, settled } = tab();

    await holdPickersForAgent(entry);
    const loaded = load(1);
    expect(loaded.own()).toEqual(pageDocument().own());
    expect(pickers(loaded)).toEqual(HELD);
    expect(notePageRefusedPicker.mock.calls).toEqual(ALL_REFUSED);

    releasePickersToPerson(entry);
    await settled();
    expect(pickers(loaded)).toEqual(GIVEN_BACK);
    expect(pickers(load(0))).toEqual(GIVEN_BACK);
  });

  it("leave no page script behind when holding fails partway", async () => {
    const { entry, scripts, sent } = tab((method) => {
      if (method === "Runtime.addBinding") {
        throw new Error("Execution context was destroyed");
      }
    });

    await holdPickersForAgent(entry);

    await vi.waitFor(() => {
      expect(sent).toContain("Page.removeScriptToEvaluateOnNewDocument");
    });
    expect(scripts.size).toBe(0);
    expect(sent).toContain(
      'Page.setInterceptFileChooserDialog {"enabled":false}',
    );
  });

  it("leave no page script behind when the person's input comes while holding", async () => {
    let released = false;
    const { documents, entry, pickers, scripts, settled } = tab((method) => {
      if (method === "Page.getFrameTree" && !released) {
        released = true;
        releasePickersToPerson(entry);
      }
    });

    await holdPickersForAgent(entry);
    await settled();

    expect(scripts.size).toBe(0);
    expect(documents.map(pickers)).toEqual([GIVEN_BACK, GIVEN_BACK]);
  });

  it("stay held when a newer hold begins before an older one is given back", async () => {
    let newer: Promise<void> | undefined;
    const { documents, entry, pickers, scripts, settled } = tab((method) => {
      if (method === "Runtime.addBinding" && !newer) {
        releasePickersToPerson(entry);
        newer = holdPickersForAgent(entry);
      }
    });

    await holdPickersForAgent(entry);
    await newer;
    await settled();

    expect(scripts.size).toBe(1);
    expect(documents.map(pickers)).toEqual([HELD, HELD]);
  });

  it("take another name for the binding when the page already has one by its name", async () => {
    const first = tab();
    await holdPickersForAgent(first.entry);
    const [taken = ""] = first.bindingNames;
    expect(first.bindingNames).toHaveLength(1);
    const { bindingNames, documents, entry, pickers } = tab();
    documents[0].context[taken] = "the page's own";

    await holdPickersForAgent(entry);

    expect(bindingNames).toHaveLength(1);
    expect(bindingNames[0]).not.toBe(taken);
    expect(documents[0].context[taken]).toBe("the page's own");
    expect(pickers(documents[0])).toEqual(HELD);
    expect(notePageRefusedPicker.mock.calls).toEqual(ALL_REFUSED);
  });

  it("tell the session of an upload control's file chooser", () => {
    const { entry } = tab();

    expect(takesRefusedPicker(entry, "Page.fileChooserOpened", {})).toBe(true);
    expect(notePageRefusedPicker).toHaveBeenCalledWith("tab_1", "file");
  });

  it("leave the page's own bindings and other events to the agent", () => {
    const { entry } = tab();

    expect(
      takesRefusedPicker(entry, "Runtime.bindingCalled", {
        name: "pageBinding",
        payload: "print",
      }),
    ).toBe(false);
    expect(takesRefusedPicker(entry, "Page.loadEventFired", {})).toBe(false);
    expect(notePageRefusedPicker).not.toHaveBeenCalled();
  });
});
