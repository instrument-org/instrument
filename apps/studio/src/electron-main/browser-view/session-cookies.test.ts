import { type Cookie, type CookiesSetDetails, type Session } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cookieToSet,
  forgetSessionCookies,
  keepSessionCookies,
  rewriteSessionCookies,
  savedCookieOf,
  writeSessionCookies,
} from "./session-cookies";

// Key files as a development run writes them, plain.
vi.mock("@electron-toolkit/utils", () => ({ is: { dev: true } }));
vi.mock("electron", () => ({ default: {}, safeStorage: {} }));
vi.mock("./log", () => ({ log: { error: vi.fn(), info: vi.fn() } }));

type Changed = (
  event: unknown,
  cookie: Cookie,
  cause: string,
  removed: boolean,
) => void;

/** A session whose cookie store is `present`, recording what is set on it. */
function fakeSession(present: Cookie[] = []) {
  let changed: Changed = () => {};
  const set: CookiesSetDetails[] = [];
  const session = {
    cookies: {
      get: () => Promise.resolve(present),
      on: (_name: string, listener: Changed) => {
        changed = listener;
      },
      set: (details: CookiesSetDetails) => {
        set.push(details);
        return Promise.resolve();
      },
    },
  };
  return {
    session: session as unknown as Session,
    set,
    change: (cookie: Cookie, removed = false) => {
      changed({}, cookie, removed ? "explicit" : "inserted", removed);
    },
  };
}

const signIn: Cookie = {
  domain: "bank.example",
  hostOnly: true,
  httpOnly: true,
  name: "sid",
  path: "/",
  sameSite: "lax",
  secure: true,
  session: true,
  value: "abc",
};

let dir: string;
const fileIn = (folder: string) => path.join(folder, "session-cookies.json");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "session-cookies-"));
});
afterEach(() => {
  forgetSessionCookies();
  fs.rmSync(dir, { force: true, recursive: true });
});

describe("cookieToSet", () => {
  it("sets a host-only cookie on its own host and a domain cookie on its domain, with no expiry", () => {
    expect(
      [
        signIn,
        {
          ...signIn,
          domain: ".example.com",
          hostOnly: false,
          path: "/app",
          secure: false,
        },
      ].map((cookie) => {
        const saved = savedCookieOf(cookie);
        return saved && cookieToSet(saved);
      }),
    ).toMatchInlineSnapshot(`
      [
        {
          "httpOnly": true,
          "name": "sid",
          "path": "/",
          "sameSite": "lax",
          "secure": true,
          "url": "https://bank.example/",
          "value": "abc",
        },
        {
          "domain": ".example.com",
          "httpOnly": true,
          "name": "sid",
          "path": "/app",
          "sameSite": "lax",
          "secure": false,
          "url": "http://example.com/app",
          "value": "abc",
        },
      ]
    `);
  });
});

describe("keepSessionCookies", () => {
  it("keeps session cookies through a quit and sets them back on the next launch", async () => {
    const first = fakeSession();
    await keepSessionCookies(first.session, dir);
    first.change(signIn);
    first.change({
      ...signIn,
      expirationDate: 2e9,
      name: "pref",
      session: false,
    });
    await writeSessionCookies();

    const next = fakeSession();
    await keepSessionCookies(next.session, dir);
    expect(next.set).toMatchInlineSnapshot(`
      [
        {
          "httpOnly": true,
          "name": "sid",
          "path": "/",
          "sameSite": "lax",
          "secure": true,
          "url": "https://bank.example/",
          "value": "abc",
        },
      ]
    `);
  });

  it("leaves the last run's file as it is in a quit before its cookies are back", async () => {
    const first = fakeSession();
    await keepSessionCookies(first.session, dir);
    first.change(signIn);
    await writeSessionCookies();
    const before = fs.readFileSync(fileIn(dir), "utf8");
    first.change(signIn, true);

    const next = fakeSession();
    const restoring = keepSessionCookies(next.session, dir);
    await writeSessionCookies();
    expect(fs.readFileSync(fileIn(dir), "utf8")).toBe(before);
    await restoring;
    expect(next.set).toHaveLength(1);
  });

  it("forgets a cookie the site removed or made persistent", async () => {
    const run = fakeSession();
    await keepSessionCookies(run.session, dir);
    run.change(signIn);
    run.change({ ...signIn, name: "other" });
    run.change(signIn, true);
    run.change({
      ...signIn,
      expirationDate: 2e9,
      name: "other",
      session: false,
    });
    await writeSessionCookies();
    expect(fs.existsSync(fileIn(dir))).toBe(false);
  });

  it("leaves a cookie already in the profile as it is", async () => {
    const first = fakeSession();
    await keepSessionCookies(first.session, dir);
    first.change(signIn);
    await writeSessionCookies();

    const next = fakeSession([
      { ...signIn, expirationDate: 2e9, session: false },
    ]);
    await keepSessionCookies(next.session, dir);
    expect(next.set).toEqual([]);
  });

  it("brings back nothing once site data is cleared", async () => {
    const first = fakeSession();
    await keepSessionCookies(first.session, dir);
    first.change(signIn);
    await writeSessionCookies();
    forgetSessionCookies();

    const next = fakeSession();
    await keepSessionCookies(next.session, dir);
    expect(next.set).toEqual([]);
  });

  it("keeps a file that would not read through a launch with nothing to save, and a copy of it once there is", async () => {
    fs.writeFileSync(fileIn(dir), "unreadable today");
    const run = fakeSession();
    await keepSessionCookies(run.session, dir);
    await writeSessionCookies();
    expect(fs.readFileSync(fileIn(dir), "utf8")).toBe("unreadable today");

    run.change(signIn);
    await writeSessionCookies();
    const copies = fs
      .readdirSync(dir)
      .filter((name) => name !== path.basename(fileIn(dir)));
    expect(
      copies.map((name) => fs.readFileSync(path.join(dir, name), "utf8")),
    ).toEqual(["unreadable today"]);
    expect(fs.readFileSync(fileIn(dir), "utf8")).toContain("bank.example");

    forgetSessionCookies();
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it.each([
    ["all site data is cleared", forgetSessionCookies],
    ["one site's data is deleted", rewriteSessionCookies],
  ])("removes a file that would not read when %s", async (_when, clear) => {
    fs.writeFileSync(fileIn(dir), "unreadable today");
    await keepSessionCookies(fakeSession().session, dir);
    clear();
    expect(fs.readdirSync(dir)).toEqual([]);
  });
});
