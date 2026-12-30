import { EventEmitter } from "node:events";
import Module, { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";

// Which cookies an extension reaches, read off the library's build
// (`packages/electron-chrome-extensions`), loaded by Node with a stand-in for
// the few Electron objects these paths touch.

const electron = {
  app: Object.assign(new EventEmitter().setMaxListeners(0), {
    isReady: () => true,
  }),
  BaseWindow: { getAllWindows: () => [] },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: Object.assign(new EventEmitter(), { handle() {} }),
  session: {},
  webContents: {},
};

type Library = {
  ElectronChromeExtensions: new (options: object) => {
    ctx: {
      router: {
        addListener(listener: object, id: string, name: string): void;
        onExtensionMessage(
          event: object,
          id: string,
          name: string,
          details: object,
        ): Promise<unknown>;
      };
    };
  };
};

/** The library, with `require("electron")` answered by the stand-in. */
function loadLibrary(): Library {
  // `_load` is Node's internal module loader, which no public type declares.
  const loader = Module as unknown as {
    _load(request: string, ...rest: unknown[]): unknown;
  };
  const load = loader._load;
  loader._load = (request, ...rest) =>
    request === "electron" ? electron : load(request, ...rest);
  try {
    // A module with no types of its own here, shaped as `Library` says.
    return createRequire(import.meta.url)(
      "electron-chrome-extensions",
    ) as Library;
  } finally {
    loader._load = load;
  }
}

const COOKIES = [
  { domain: ".example.com", name: "wide", secure: true },
  { domain: "example.com", name: "plain", secure: false },
  { domain: "shop.example.com", name: "shop", secure: true },
  { domain: "notexample.com", name: "lookalike", secure: true },
  { domain: "other.test", name: "other", secure: true },
];

type Access = { origins: string[]; permissions: string[] };

/** One extension with `manifest`, granted `optional` since it was added. */
function extensionWith(manifest: object, optional?: Access) {
  const { ElectronChromeExtensions } = loadLibrary();
  const extension = { id: "ext", manifest };
  const jar = Object.assign(new EventEmitter(), {
    get: vi.fn(() => Promise.resolve(COOKIES)),
    remove: vi.fn(() => Promise.resolve()),
    set: vi.fn(() => Promise.resolve()),
  });
  const session = Object.assign(new EventEmitter(), {
    cookies: jar,
    extensions: Object.assign(new EventEmitter(), {
      getAllExtensions: () => [extension],
      getExtension: () => extension,
    }),
    getPreloads: () => [],
    isPersistent: () => true,
    protocol: { handle() {}, isProtocolHandled: () => false },
    registerPreloadScript() {},
    serviceWorkers: new EventEmitter(),
  });
  const { router } = new ElectronChromeExtensions({
    grantedPermissions: () => optional,
    session,
  }).ctx;
  const told: string[] = [];
  const host = Object.assign(new EventEmitter(), {
    id: 1,
    isDestroyed: () => false,
    send: (_channel: string, change: { cookie: { name: string } }) =>
      told.push(change.cookie.name),
  });
  router.addListener(
    { extensionId: "ext", host, type: "frame" },
    "ext",
    "cookies.onChanged",
  );
  return {
    call: (name: string, details: object = {}) =>
      router.onExtensionMessage(
        { sender: { session }, type: "frame" },
        "ext",
        name,
        details,
      ),
    /** The names of the cookies it is told of as every one changes. */
    changes: () => {
      for (const cookie of COOKIES) {
        jar.emit("changed", {}, cookie, "explicit", false);
      }
      return told;
    },
    jar,
  };
}

describe("the cookies an extension reaches", () => {
  it("are none without the cookies permission", async () => {
    const { call, changes, jar } = extensionWith({
      host_permissions: ["<all_urls>"],
      permissions: ["storage"],
    });
    const details = { name: "wide", url: "https://example.com/" };
    for (const name of ["get", "getAll", "set", "remove"]) {
      await expect(call(`cookies.${name}`, details)).rejects.toThrow(
        "requires an extension with cookies permissions",
      );
    }
    expect(changes()).toEqual([]);
    expect(jar.set).not.toHaveBeenCalled();
    expect(jar.remove).not.toHaveBeenCalled();
  });

  it.each<[string, object, Access | undefined, string[]]>([
    [
      "the sites its manifest names",
      {
        host_permissions: ["https://*.example.com/account/*"],
        permissions: ["cookies"],
      },
      undefined,
      ["wide", "plain", "shop"],
    ],
    [
      "one exact site",
      {
        host_permissions: ["https://shop.example.com:8443/*"],
        permissions: ["cookies"],
      },
      undefined,
      ["shop"],
    ],
    [
      "a plain http site, less its secure cookies",
      { host_permissions: ["http://example.com/*"], permissions: ["cookies"] },
      undefined,
      ["plain"],
    ],
    [
      "what it was granted since",
      { optional_permissions: ["cookies"] },
      { origins: ["*://other.test/*"], permissions: ["cookies"] },
      ["other"],
    ],
    [
      "the sites among a version 2 manifest's permissions",
      { permissions: ["cookies", "*://other.test/*"] },
      undefined,
      ["other"],
    ],
    [
      "every site",
      { host_permissions: ["<all_urls>"], permissions: ["cookies"] },
      undefined,
      COOKIES.map(({ name }) => name),
    ],
  ])("are those of %s", async (_label, manifest, optional, names) => {
    const { call, changes } = extensionWith(manifest, optional);
    expect(await call("cookies.getAll")).toEqual(
      names.map((name): unknown => expect.objectContaining({ name })),
    );
    expect(changes()).toEqual(names);
  });

  it("can be read, set and removed only at a site it is allowed on", async () => {
    const { call, jar } = extensionWith({
      host_permissions: ["https://example.com/*"],
      permissions: ["cookies"],
    });
    const outside = { name: "other", url: "https://other.test/" };
    for (const name of ["get", "set", "remove"]) {
      await expect(call(`cookies.${name}`, outside)).rejects.toThrow(
        "No host permissions for cookies at url",
      );
    }
    expect(jar.set).not.toHaveBeenCalled();
    expect(jar.remove).not.toHaveBeenCalled();

    const inside = { name: "wide", url: "https://example.com/" };
    await expect(call("cookies.get", inside)).resolves.toMatchObject({
      name: "wide",
    });
    await call("cookies.set", inside);
    expect(jar.set).toHaveBeenCalledWith(inside);
    await call("cookies.remove", inside);
    expect(jar.remove).toHaveBeenCalledWith(inside.url, inside.name);
  });
});
