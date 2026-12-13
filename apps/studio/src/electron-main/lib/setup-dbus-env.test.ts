import { describe, expect, it, vi } from "vitest";

import { choosePasswordStore, readBusNames } from "./setup-dbus-env";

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

/** A bus answering ListNames with `owned` and ListActivatableNames with `activatable`. */
const bus =
  ({
    activatable = [],
    owned = [],
  }: {
    activatable?: string[];
    owned?: string[];
  }) =>
  (method: string): string => {
    if (method === "ListNames") {
      return reply(["org.freedesktop.DBus", ":1.80", ...owned]);
    }
    if (method === "ListActivatableNames") {
      return reply(["org.freedesktop.DBus", ...activatable]);
    }
    throw new Error(`unexpected ${method}`);
  };

const storeFor = (names: Parameters<typeof bus>[0]) =>
  choosePasswordStore(readBusNames(bus(names)));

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
        activatable: ["org.freedesktop.secrets"],
        owned: ["org.kde.kwalletd5"],
      },
      session: "a Secret Service the bus starts on demand",
    },
    {
      expected: "kwallet6",
      names: { owned: ["org.kde.kwalletd6"] },
      session: "KWallet 6 with its Secret Service off",
    },
    {
      expected: "kwallet5",
      names: { activatable: ["org.kde.kwalletd5"] },
      session: "a KWallet 5 the bus starts on demand",
    },
    {
      expected: "gnome-libsecret",
      names: { owned: ["org.gnome.Shell"] },
      session: "no keyring on the bus",
    },
  ])("picks $expected for $session", ({ expected, names }) => {
    expect(storeFor(names)).toBe(expected);
  });

  it("leaves the choice to Chromium when the bus can't be asked", () => {
    expect(
      choosePasswordStore(
        readBusNames(() => {
          throw new Error("Failed to open connection to session bus");
        }),
      ),
    ).toBeNull();
  });

  it("still finds a running keyring when the activatable names can't be listed", () => {
    expect(
      choosePasswordStore(
        readBusNames((method) => {
          if (method === "ListActivatableNames") {
            throw new Error("timed out");
          }
          return reply(["org.kde.kwalletd6"]);
        }),
      ),
    ).toBe("kwallet6");
  });
});
