import { describe, expect, it, vi } from "vitest";

import { choosePasswordStore } from "./setup-dbus-env";

vi.mock("./electron-logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));

/** What `dbus-send --print-reply` prints for a call answering `names`. */
const reply = (names: string[]): string =>
  [
    "method return time=1765600000.000000 sender=org.freedesktop.DBus -> destination=:1.80 serial=3 reply_serial=2",
    "   array [",
    ...names.map((name) => `      string "${name}"`),
    "   ]",
    "",
  ].join("\n");

/**
 * A session bus with `owned` and `activatable` names. Starting a KWallet
 * daemon gives it its name, and the Secret Service's too unless `kwalletServesSecrets`
 * is false, as KWallet does with its Secret Service turned off.
 */
const bus = ({
  activatable = [],
  kwalletServesSecrets = true,
  owned = [],
}: {
  activatable?: string[];
  kwalletServesSecrets?: boolean;
  owned?: string[];
}) => {
  const running = new Set(["org.freedesktop.DBus", ":1.80", ...owned]);
  return (method: string, ...args: string[]): string => {
    if (method === "ListNames") {
      return reply([...running]);
    }
    if (method === "ListActivatableNames") {
      return reply(["org.freedesktop.DBus", ...activatable]);
    }
    if (method === "StartServiceByName") {
      const name = args[0]?.replace("string:", "") ?? "";
      if (!activatable.includes(name)) {
        throw new Error(
          `The name ${name} was not provided by any .service files`,
        );
      }
      running.add(name);
      if (name.startsWith("org.kde.kwalletd") && kwalletServesSecrets) {
        running.add("org.freedesktop.secrets");
      }
      return "   uint32 1\n";
    }
    throw new Error(`unexpected ${method}`);
  };
};

describe("choosePasswordStore", () => {
  it.each([
    {
      expected: "gnome-libsecret",
      names: { owned: ["org.freedesktop.secrets", "org.kde.kwalletd6"] },
      session: "a running Secret Service, KWallet's own among them",
    },
    {
      expected: "gnome-libsecret",
      names: {
        activatable: ["org.freedesktop.secrets", "org.kde.kwalletd5"],
        kwalletServesSecrets: false,
      },
      session: "a Secret Service the bus starts on demand beside KWallet",
    },
    {
      expected: "gnome-libsecret",
      names: { activatable: ["org.kde.kwalletd5"] },
      session: "a KWallet not running yet that serves the Secret Service",
    },
    {
      expected: "kwallet5",
      names: {
        activatable: ["org.kde.kwalletd5"],
        kwalletServesSecrets: false,
      },
      session: "a KWallet not running yet with its Secret Service off",
    },
    {
      expected: "kwallet6",
      names: { owned: ["org.kde.kwalletd6"] },
      session: "a running KWallet with its Secret Service off",
    },
    {
      expected: "gnome-libsecret",
      names: { owned: ["org.gnome.Shell"] },
      session: "no keyring on the bus",
    },
  ])("picks $expected for $session", ({ expected, names }) => {
    expect(choosePasswordStore(bus(names))).toBe(expected);
  });

  it("keeps gnome-libsecret when KWallet won't start", () => {
    const call = bus({ activatable: ["org.kde.kwalletd5"] });
    expect(
      choosePasswordStore((method, ...args) => {
        if (method === "StartServiceByName") {
          throw new Error("org.kde.kwalletd5 exited with status 1");
        }
        return call(method, ...args);
      }),
    ).toBe("gnome-libsecret");
  });

  it("leaves the choice to Chromium when the bus can't be asked", () => {
    expect(
      choosePasswordStore(() => {
        throw new Error("Failed to open connection to session bus");
      }),
    ).toBeNull();
  });

  it("still finds a running keyring when the activatable names can't be listed", () => {
    expect(
      choosePasswordStore((method) => {
        if (method === "ListActivatableNames") {
          throw new Error("timed out");
        }
        return reply(["org.kde.kwalletd6"]);
      }),
    ).toBe("kwallet6");
  });
});
