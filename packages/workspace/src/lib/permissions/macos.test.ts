import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { bundledMacApps } from "../mac-apps/bundled-apps";
import {
  folderOfApp,
  lookAsTheApp,
  macAppStatus,
  macosGuardedRoot,
  macosRefusalStatus,
  noteMacosFolderAnswer,
  setMacosForwarder,
  watchForMacosAsking,
  watchMacosPrompt,
} from "./macos";
import { installMacosAccess } from "./macos-access";

// The folders macOS refuses the app, which no fixture can make.
const refused = vi.hoisted(() => new Set<string>());
vi.mock(import("../chat/folder-look"), () => ({
  listFolder: (folder: string) =>
    Promise.resolve(refused.has(folder) ? "system" : "open"),
}));

/** Has this test ask macOS with `access`. */
function macosAnswers(access: Parameters<typeof installMacosAccess>[0]) {
  onTestFinished(installMacosAccess(access));
}

/** What `promise` settled to within `ms`, or "pending". */
const within = <T>(promise: Promise<T>, ms: number) =>
  Promise.race([promise, sleep(ms).then(() => "pending" as const)]);

describe("watchMacosPrompt", () => {
  it("raises nothing for a slow look while no prompt is on screen", async () => {
    const onScreen = vi.fn(() => Promise.resolve(false));
    macosAnswers({ macosPromptOnScreen: onScreen });
    const onAsking = vi.fn(() => Promise.resolve());

    // Past the first look at the window list, 250ms in.
    expect(await watchMacosPrompt(sleep(400), onAsking)).toBe(false);
    expect(onScreen).toHaveBeenCalled();
    expect(onAsking).not.toHaveBeenCalled();
  });

  it("says macOS is asking once its prompt shows while the look waits", async () => {
    macosAnswers({ macosPromptOnScreen: () => Promise.resolve(true) });
    const onAsking = vi.fn(() => Promise.resolve());

    expect(await watchMacosPrompt(new Promise(() => {}), onAsking)).toBe(true);
    expect(onAsking).toHaveBeenCalledTimes(1);
  });

  it("asks nothing of the window list for a look that answers at once", async () => {
    const onScreen = vi.fn(() => Promise.resolve(true));
    macosAnswers({ macosPromptOnScreen: onScreen });

    expect(await watchMacosPrompt(Promise.resolve(), vi.fn())).toBe(false);
    expect(onScreen).not.toHaveBeenCalled();
  });
});

describe("macAppStatus", () => {
  it("reads a check macOS holds back as its prompt being up, when the prompt is on screen", async () => {
    macosAnswers({
      // macOS holds the check while its prompt for the app is up.
      macAppAccess: () => new Promise(() => {}),
      macosPromptOnScreen: () => Promise.resolve(true),
    });

    expect(
      await macAppStatus({ bundleId: "com.apple.Notes", name: "Notes" }),
    ).toBe("not-asked");
  });

  it("does not read a slow check as asking with no prompt on screen", async () => {
    const onScreen = vi.fn(() => Promise.resolve(false));
    macosAnswers({
      macAppAccess: () => new Promise(() => {}),
      macosPromptOnScreen: onScreen,
    });

    expect(
      await within(
        macAppStatus({ bundleId: "com.apple.Notes", name: "Notes" }),
        400,
      ),
    ).toBe("pending");
    expect(onScreen).toHaveBeenCalled();
  });

  it("asks about a bundled app in a call that can cross to main", async () => {
    macosAnswers({
      macAppAccess: (...call) => {
        structuredClone(call);
        return Promise.resolve("not-asked");
      },
    });

    for (const app of bundledMacApps().filter(
      ({ platform }) => platform === undefined,
    )) {
      const status = await macAppStatus(app, {
        request: true,
        // An app whose data is in a folder is asked about only for its scripts.
        ...(folderOfApp(app) && { automation: true }),
      });
      expect([app.name, status]).toEqual([app.name, "not-asked"]);
    }
  });

  // Photos' library and controlling Photos are two permissions, so the
  // answer last seen for one never stands for the other.
  it("keeps the last answer about Automation apart from the app's data", async () => {
    const photos = { bundleId: "com.apple.Photos", name: "Photos" };
    macosAnswers({ macAppAccess: () => Promise.resolve("denied") });
    expect(await macAppStatus(photos, { automation: true })).toBe("denied");
    macosAnswers({ macAppAccess: () => Promise.resolve("unknown") });
    expect(await macAppStatus(photos)).toBe("unknown");
    expect(await macAppStatus(photos, { automation: true })).toBe("denied");
  });
});

// Once set, the forwarder stays for the rest of the file, which reads
// nothing it forwards.
describe("in the bash worker", () => {
  it("sends what its shell learns of macOS to the main thread", () => {
    const watch = vi.fn();
    const unwatch = vi.fn();
    const folderAnswer = vi.fn();
    setMacosForwarder({ folderAnswer, unwatch, watch });
    const asker = {
      chatId: ChatIdSchema.parse("test-chat"),
      sessionId: StoreId.newSessionId(),
    };

    const stop = watchForMacosAsking(asker, "/Users/mac-user/Downloads");
    stop();
    noteMacosFolderAnswer("/Users/mac-user/Downloads/a.pdf", "denied");

    expect(watch).toHaveBeenCalledWith(
      expect.any(String),
      asker,
      "/Users/mac-user/Downloads",
    );
    expect(unwatch).toHaveBeenCalledWith(watch.mock.calls[0]?.[0]);
    expect(folderAnswer).toHaveBeenCalledWith(
      "/Users/mac-user/Downloads/a.pdf",
      "denied",
    );
  });
});

describe("macosGuardedRoot", () => {
  const home = "/Users/mac-user";

  it.each([
    ["/Users/mac-user/Desktop", "/Users/mac-user/Desktop"],
    ["/Users/mac-user/Documents/Pricing/q3.csv", "/Users/mac-user/Documents"],
    ["/Users/mac-user/Downloads/invoice.pdf", "/Users/mac-user/Downloads"],
    [
      "/Users/mac-user/Library/Mobile Documents/com~apple~CloudDocs/Notes",
      "/Users/mac-user/Library/Mobile Documents",
    ],
    ["/Volumes/Backup/Photos", "/Volumes/Backup"],
    ["/Users/mac-user/Library/Mail", undefined],
    ["/Users/mac-user/Desktopper", undefined],
    ["/Users/mac-user/code", undefined],
  ])("%s is guarded by %s", (hostPath, root) => {
    expect(macosGuardedRoot(hostPath, { home, platform: "darwin" })).toBe(root);
  });

  it("guards nothing off macOS", () => {
    expect(
      macosGuardedRoot("/Users/mac-user/Desktop", { home, platform: "linux" }),
    ).toBeUndefined();
  });
});

describe.runIf(process.platform === "darwin")("macosRefusalStatus", () => {
  it.each([
    ["Library/Group Containers/A1B2C3.recipes", "macos-refused"],
    ["Library/Containers/com.example.recipes/Data", "macos-refused"],
    ["Library/Containers/com.apple.mail", "macos-private"],
    ["Library/Group Containers/group.com.apple.notes", "macos-private"],
    [
      "Library/Group Containers/group.com.apple.VoiceMemos.shared",
      "macos-refused",
    ],
    ["Library/Messages/Attachments", "macos-refused"],
    ["Library/Containers", "macos-private"],
    [".Trash", "macos-private"],
  ])("%s is %s", (folder, status) => {
    expect(macosRefusalStatus(`/Users/mac-user/${folder}`)).toBe(status);
  });
});

describe.skipIf(process.platform === "win32")("lookAsTheApp", () => {
  it("is refused a container whose Data folder macOS guards", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "look-"));
    onTestFinished(() => {
      rmSync(root, { force: true, recursive: true });
    });
    const container = path.join(root, "Library/Containers/com.example.recipes");
    const data = path.join(container, "Data");
    mkdirSync(data, { recursive: true });
    refused.add(data);

    expect(await lookAsTheApp(container, () => Promise.resolve())).toBe(
      "system",
    );
  });
});
