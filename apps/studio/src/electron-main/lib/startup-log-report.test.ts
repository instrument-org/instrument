import os from "node:os";
import path from "node:path";
import { beforeEach, expect, it, vi } from "vitest";

import { parseLaunches } from "./startup-history";
import { sendStartupLog, startupLogText } from "./startup-log-report";

const { sent } = vi.hoisted(() => ({ sent: vi.fn() }));

vi.mock("electron", () => ({
  app: { getVersion: () => "3.2.0" },
  session: {
    fromPartition: (name: string) => ({
      fetch: (url: string, init: RequestInit): unknown => sent(name, url, init),
    }),
  },
}));
vi.mock("@/electron-main/platform-api/base-url", () => ({
  platformApiBaseUrl: () => "https://api.example.test",
}));

// Electron adds this to Node's process, and these tests run in plain Node.
Object.assign(process, { getSystemVersion: () => "27.0" });

const at = "2026-12-16T09:14:02.000Z";
const [launch] = parseLaunches(
  [
    "version 3.2.0",
    `stage start-crash-reporter: dumps in ${path.join(os.homedir(), "Library", "Crashpad")}`,
    "stage open-workspace",
  ]
    .map((text) => `${at} 10@${at} +1ms ${text}`)
    .join("\n"),
);
const BODY = { details: "the log", email: "", launch };

beforeEach(() => {
  sent.mockReset();
});

it("takes the home folder out of the log", () => {
  const text = startupLogText(launch ? [launch] : []);
  expect(text).toContain("stage open-workspace");
  expect(text).toContain(`dumps in ${path.join("~", "Library", "Crashpad")}`);
});

it("sends the text it was given, signed out, from the window's own session", async () => {
  sent.mockResolvedValue(new Response("{}"));

  await expect(
    sendStartupLog({ ...BODY, email: "dana@example.com" }),
  ).resolves.toBe("sent");

  const [partition, url, init] = sent.mock.calls[0] ?? [];
  expect([partition, url]).toEqual([
    "recovery",
    "https://api.example.test/reports",
  ]);
  expect(init).toMatchObject({ credentials: "omit" });
  expect(
    Object.keys((init as { headers: object }).headers), // What the mock was called with.
  ).not.toContain("authorization");
  expect(
    JSON.parse((init as { body: string }).body), // What the mock was called with.
  ).toMatchInlineSnapshot(`
    {
      "automatic": false,
      "details": "the log",
      "fingerprint": "crash:dfc24c2715d4f47a",
      "kind": "crash",
      "reply_to": "dana@example.com",
      "surface": "recovery-window",
      "title": "Instrument didn't open",
    }
  `);
});

it.each([
  ["offline", () => Promise.reject(new Error("net::ERR"))],
  ["too-many", () => Promise.resolve(new Response("", { status: 429 }))],
  ["refused", () => Promise.resolve(new Response("", { status: 500 }))],
])("answers %s", async (outcome, answer) => {
  sent.mockImplementation(answer);
  await expect(sendStartupLog(BODY)).resolves.toBe(outcome);
});
