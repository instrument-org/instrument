import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { bundledMacApps } from "../mac-apps/bundled-apps";
import { type MacAppDefinition } from "../mac-apps/tool";
import { noteMacAppAnswer } from "../permissions/macos";
import { installMacosAccess } from "../permissions/macos-access";
import {
  askFurtherPermissions,
  askPermission,
  lookAgainAtShownPermissions,
  permissionStandings,
  showingPermissions,
} from "./mac-permissions";

type Access = NonNullable<
  Parameters<typeof installMacosAccess>[0]["macAppAccess"]
>;

// The folders macOS refuses the app, which no fixture can make.
const refused = vi.hoisted(() => new Set<string>());
vi.mock(import("../chat/folder-look"), () => ({
  listFolder: (folder: string) =>
    Promise.resolve(refused.has(folder) ? "system" : "open"),
}));

const ATTACHMENTS = path.join(os.homedir(), "Library/Messages/Attachments");

function appOf(server: string): MacAppDefinition {
  const app = bundledMacApps().find((each) => each.server === server);
  if (app === undefined) {
    throw new Error(`No bundled app ${server}`);
  }
  return app;
}

/** Has this test ask macOS with `answer`, and answers each ask made of it. */
function macosAnswers(answer: Access) {
  const asked: Parameters<Access>[] = [];
  onTestFinished(
    installMacosAccess({
      macAppAccess: (app, options) => {
        asked.push([app, options]);
        return answer(app, options);
      },
    }),
  );
  return asked;
}

const statuses = async (app: MacAppDefinition) =>
  Object.fromEntries(
    (await permissionStandings(app)).map(({ id, status }) => [id, status]),
  );

beforeEach(() => {
  refused.clear();
});

describe("permissionStandings", () => {
  it("asks the person nothing and opens no app they would see", async () => {
    const asked = macosAnswers(() => Promise.resolve("unknown"));
    for (const app of bundledMacApps()) {
      await permissionStandings(app);
    }
    expect(asked.length).toBeGreaterThan(0);
    const seen = asked.filter(
      ([app, { opens, request }]) =>
        request ||
        (opens !== false && app.bundleId !== "com.apple.systemevents"),
    );
    expect(seen).toEqual([]);
  });

  it("reads sending as not asked while Messages is closed and was never seen allowed", async () => {
    const messages = appOf("apple-messages");
    noteMacAppAnswer(messages, "denied", { automation: true });
    macosAnswers(() => Promise.resolve("unknown"));

    expect(await statuses(messages)).toEqual({
      attachments: "allowed",
      read: "allowed",
      send: "not-asked",
    });
  });
});

describe("askFurtherPermissions", () => {
  it("asks for each once the one before is answered, a no included", async () => {
    refused.add(ATTACHMENTS);
    const messages = appOf("apple-messages");
    let refuse = () => {};
    const prompt = new Promise<"denied">((resolve) => {
      refuse = () => {
        resolve("denied");
      };
    });
    let isAnswered = false;
    macosAnswers((_app, { request }) =>
      request ? prompt : Promise.resolve(isAnswered ? "denied" : "not-asked"),
    );
    const chooseFolder = vi.fn(() => Promise.resolve(null));

    askFurtherPermissions(messages, { files: { chooseFolder }, window: 7 });
    await vi.waitFor(async () => {
      expect(await statuses(messages)).toEqual({
        attachments: "not-asked",
        read: "allowed",
        send: "asking",
      });
    });
    expect(chooseFolder).not.toHaveBeenCalled();

    isAnswered = true;
    refuse();
    await vi.waitFor(() => {
      expect(chooseFolder).toHaveBeenCalledWith(
        expect.objectContaining({ startingAt: ATTACHMENTS, window: 7 }),
      );
    });
    expect(await statuses(messages)).toMatchObject({ send: "denied" });
  });

  it("asks nothing for one allowed, once its app says so", async () => {
    const asked = macosAnswers(() => Promise.resolve("allowed"));
    askFurtherPermissions(appOf("apple-music"), {
      files: {},
      window: undefined,
    });
    await vi.waitFor(() => {
      expect(asked.map(([, options]) => options)).toEqual([
        { automation: true, opens: false, request: false },
        { automation: true, request: false },
      ]);
    });
  });

  it("opens no panel at an attachments folder macOS leaves open", async () => {
    macosAnswers(() => Promise.resolve("allowed"));
    const chooseFolder = vi.fn(() => Promise.resolve(null));
    const messages = appOf("apple-messages");
    for (const permission of messages.permissions ?? []) {
      await askPermission(messages, permission, {
        files: { chooseFolder },
        window: undefined,
      });
    }
    expect(chooseFolder).not.toHaveBeenCalled();
  });
});

it("looks again only at the apps a page shows, and says when one moved", async () => {
  let answer: "allowed" | "denied" = "denied";
  const asked = macosAnswers(() => Promise.resolve(answer));
  expect(await lookAgainAtShownPermissions()).toBe(false);
  expect(asked).toEqual([]);

  const stop = showingPermissions(appOf("apple-music"));
  onTestFinished(stop);
  await lookAgainAtShownPermissions();
  expect(await lookAgainAtShownPermissions()).toBe(false);
  answer = "allowed";
  expect(await lookAgainAtShownPermissions()).toBe(true);
});

// What a tool needs past the app's own permission is asked for as the app
// connects only when the app lists it.
it("lists controlling every app whose tools need that past its data", () => {
  const unlisted = bundledMacApps().filter(
    (app) =>
      app.tools.some(
        ({ automation }) => automation === true || automation.length > 0,
      ) && !app.permissions?.some(({ needs }) => needs === "control"),
  );
  expect(unlisted.map((app) => app.name)).toEqual([]);
});
