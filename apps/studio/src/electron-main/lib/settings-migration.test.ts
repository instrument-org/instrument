import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  migrateMachineSettings,
  migrateWorkspaceSettings,
  workspaceSettingsDirOf,
} from "./settings-migration";
import {
  defaultWorkspacePath,
  readWorkspaceIdentity,
  type ResolvedWorkspace,
  writeWorkspaceIdentity,
} from "@instrument-org/workspace/launch";

let userDataDir: string;

beforeEach(() => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "settings-migration-"));
});

afterEach(() => {
  fs.rmSync(userDataDir, { force: true, recursive: true });
});

function read(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function write(relative: string, value: unknown) {
  const file = path.join(userDataDir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    typeof value === "string" ? value : JSON.stringify(value),
  );
}

const defaultWorkspace = (): ResolvedWorkspace => ({
  id: "default",
  isDefault: true,
  path: defaultWorkspacePath(userDataDir),
  pinned: false,
});

const LEGACY_PREFERENCES = {
  agentCompletionNotifications: "always",
  defaultModelURI: "instrument/auto",
  developerMode: true,
  enableUsageMetrics: false,
  lastLaunchedVersion: "2.0.0-beta.39",
  lastUpdateCheck: 42,
  preferApiKeyOverAccount: true,
  releaseChannel: "beta",
  theme: "dark",
};
const LEGACY_APP_STATE = {
  hasCompletedProviderSetup: true,
  lastMigratedVersion: "2.0.0-beta.39",
  telemetryId: "anon-1",
};

function migrateBoth(workspace = defaultWorkspace(), packaged = false) {
  return [
    ...migrateMachineSettings(userDataDir),
    ...migrateWorkspaceSettings({ packaged, userDataDir, workspace }),
  ];
}

function seedLegacy(flavor: "dev" | "packaged") {
  write("preferences.json", LEGACY_PREFERENCES);
  write("app-state.json", LEGACY_APP_STATE);
  write("window-state.json", { zoom: 1.1 });
  write("features.json", {});
  write("app-connections.json", { connections: {} });
  if (flavor === "dev") {
    write("session-dev.json", { apiBearerToken: "token" });
    write("providers.json", { providers: [] });
  } else {
    write("session.json.enc", "ciphertext");
    write("providers.json.enc", "ciphertext");
    write("app-oauth.json.enc", "ciphertext");
    write("app-credentials.json.enc", "ciphertext");
  }
  write("page-thumbnails/a.jpg", "jpeg");
  write("Local Storage/leveldb/000003.log", "tabs");
}

describe("settings migration", () => {
  it.each(["dev", "packaged"] as const)(
    "splits and moves a %s install into machine and default workspace stores",
    (flavor) => {
      seedLegacy(flavor);
      migrateBoth(defaultWorkspace(), flavor === "packaged");

      const settings = workspaceSettingsDirOf(
        defaultWorkspacePath(userDataDir),
      );
      expect(read(path.join(userDataDir, "machine-preferences.json"))).toEqual({
        releaseChannel: "beta",
      });
      expect(read(path.join(userDataDir, "machine-state.json"))).toEqual({
        lastLaunchedVersion: "2.0.0-beta.39",
        lastUpdateCheck: 42,
      });
      expect(read(path.join(settings, "preferences.json"))).toEqual({
        agentCompletionNotifications: "always",
        defaultModelURI: "instrument/auto",
        developerMode: true,
        theme: "dark",
      });
      expect(fs.readdirSync(settings).toSorted()).toEqual(
        [
          "app-connections.json",
          "features.json",
          "preferences.json",
          "window-state.json",
          ...(flavor === "dev"
            ? ["providers.json", "session-dev.json"]
            : [
                "app-credentials.json.enc",
                "app-oauth.json.enc",
                "providers.json.enc",
                "session.json.enc",
              ]),
        ].toSorted(),
      );
      // 1.x's localStorage held only how its window looked, and stays behind.
      expect(
        fs.existsSync(
          path.join(
            defaultWorkspacePath(userDataDir),
            ".instrument/app-session/Local Storage",
          ),
        ),
      ).toBe(false);
      expect(
        fs.existsSync(
          path.join(
            defaultWorkspacePath(userDataDir),
            ".instrument/page-thumbnails/a.jpg",
          ),
        ),
      ).toBe(true);

      // Kept for an older build sharing this userData, except page
      // thumbnails (a cache), the ChatGPT account (a rotating token), and in a
      // packaged build the files holding secrets.
      const root = fs.readdirSync(userDataDir).toSorted();
      expect(root).toEqual(
        [
          "Local Storage",
          "app-connections.json",
          "app-state.json",
          "features.json",
          "machine-preferences.json",
          "machine-state.json",
          "preferences.json",
          "window-state.json",
          "workspace",
          ...(flavor === "dev" ? ["providers.json", "session-dev.json"] : []),
        ].toSorted(),
      );
      // The machine data move, which runs next, brings it to format 1.
      expect(readWorkspaceIdentity(defaultWorkspacePath(userDataDir))).toEqual({
        color: "gray",
        createdBy: { kind: "person" },
        formatVersion: 0,
        name: "Default",
        settingsVersion: 2,
      });
    },
  );

  it("does nothing on a second run", () => {
    seedLegacy("dev");
    migrateBoth();
    expect(migrateBoth()).toEqual([]);
  });

  it("never overwrites a store that is already in the workspace", () => {
    seedLegacy("dev");
    const settings = workspaceSettingsDirOf(defaultWorkspacePath(userDataDir));
    fs.mkdirSync(settings, { recursive: true });
    fs.writeFileSync(path.join(settings, "session-dev.json"), "newer");
    migrateBoth();
    expect(
      fs.readFileSync(path.join(settings, "session-dev.json"), "utf8"),
    ).toBe("newer");
  });

  it("replaces the defaults stores wrote after a take-in that stopped partway", () => {
    seedLegacy("dev");
    const settings = workspaceSettingsDirOf(defaultWorkspacePath(userDataDir));
    fs.mkdirSync(settings, { recursive: true });
    fs.writeFileSync(path.join(settings, ".take-in-unfinished"), "{}");
    fs.writeFileSync(path.join(settings, "session-dev.json"), "defaults");
    fs.writeFileSync(path.join(settings, "preferences.json"), "{}");
    migrateBoth();
    expect(
      fs.readFileSync(path.join(settings, "session-dev.json"), "utf8"),
    ).toContain("apiBearerToken");
    expect(read(path.join(settings, "preferences.json"))).toMatchObject({
      theme: "dark",
    });
    expect(fs.existsSync(path.join(settings, ".take-in-unfinished"))).toBe(
      false,
    );
  });

  it("leaves the legacy files for the default workspace when another opens first", () => {
    seedLegacy("dev");
    const other = path.join(userDataDir, "workspaces", "byok");
    migrateBoth({ id: "byok", isDefault: false, path: other, pinned: false });

    expect(fs.existsSync(path.join(userDataDir, "preferences.json"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(userDataDir, "session-dev.json"))).toBe(
      true,
    );
    expect(fs.existsSync(workspaceSettingsDirOf(other))).toBe(false);
    expect(readWorkspaceIdentity(other).settingsVersion).toBe(2);

    migrateBoth();
    expect(
      fs.existsSync(
        path.join(
          workspaceSettingsDirOf(defaultWorkspacePath(userDataDir)),
          "session-dev.json",
        ),
      ),
    ).toBe(true);
  });

  it("keeps the root copies of secret files in a dev build", () => {
    seedLegacy("packaged");
    migrateBoth(defaultWorkspace(), false);
    for (const name of ["session.json.enc", "app-credentials.json.enc"]) {
      expect(fs.existsSync(path.join(userDataDir, name))).toBe(true);
    }
  });

  it("moves the ChatGPT account rather than copying it", () => {
    seedLegacy("dev");
    write("chatgpt-account.json", { accounts: [] });
    migrateBoth();
    expect(fs.existsSync(path.join(userDataDir, "chatgpt-account.json"))).toBe(
      false,
    );
    expect(
      fs.existsSync(
        path.join(
          workspaceSettingsDirOf(defaultWorkspacePath(userDataDir)),
          "chatgpt-account.json",
        ),
      ),
    ).toBe(true);
  });

  it("starts a fresh install with nothing to move", () => {
    expect(migrateBoth()).toEqual(["settings at version 2"]);
  });
});

describe("drafts into folders", () => {
  const workspace = () => defaultWorkspacePath(userDataDir);
  const settings = () => workspaceSettingsDirOf(workspace());

  /** A beta's workspace at version 1, its drafts in `drafts.json`. */
  function seedBetaDrafts() {
    writeWorkspaceIdentity(workspace(), {
      color: "gray",
      createdBy: { kind: "person" },
      formatVersion: 0,
      name: "Mine",
      settingsVersion: 1,
    });
    const staged = path.join(
      workspace(),
      ".instrument/drafts/d1/item-1/image.png",
    );
    fs.mkdirSync(path.dirname(staged), { recursive: true });
    fs.writeFileSync(staged, "png");
    fs.mkdirSync(settings(), { recursive: true });
    fs.writeFileSync(
      path.join(settings(), "drafts.json"),
      JSON.stringify({
        "drafts.v2": [
          {
            attached: [
              {
                kind: "file",
                mimeType: "image/png",
                name: "image.png",
                path: staged,
                size: 3,
              },
            ],
            createdAt: 1,
            id: "d1",
            updatedAt: 1,
            words: "Look at this",
          },
          { createdAt: 2, id: "d2", updatedAt: 2, words: "" },
        ],
      }),
    );
    fs.writeFileSync(path.join(settings(), "history.json"), "{}");
  }

  it("moves each draft into a folder of its own, with what was pasted into it", () => {
    seedBetaDrafts();

    expect(migrateBoth()).toEqual([
      "moved 2 drafts into their folders",
      "settings at version 2",
    ]);

    const drafts = path.join(workspace(), ".instrument", "drafts");
    expect(
      fs
        .readdirSync(drafts, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
          path.relative(drafts, path.join(entry.parentPath, entry.name)),
        )
        .toSorted(),
    ).toMatchInlineSnapshot(`
      [
        "d1/.instrument/settings.json",
        "d1/draft.md",
        "d1/image.png",
        "d2/.instrument/settings.json",
        "d2/draft.md",
      ]
    `);
    // The path names the file where this step put it; the step that takes
    // that converts the drafts reads one inside the draft's own folder as
    // one of its files and moves it along with the draft.
    expect(read(path.join(drafts, "d1/.instrument/settings.json"))).toEqual({
      attached: [
        {
          kind: "file",
          mimeType: "image/png",
          name: "image.png",
          path: path.join(drafts, "d1", "image.png"),
          size: 3,
        },
      ],
      createdAt: 1,
      updatedAt: 1,
    });
    expect(fs.readdirSync(settings())).not.toEqual(
      expect.arrayContaining(["drafts.json", "history.json"]),
    );
    expect(fs.existsSync(path.join(drafts, "d1", "item-1"))).toBe(false);
    expect(readWorkspaceIdentity(workspace()).name).toBe("Mine");
  });

  it("keeps a drafts.json that is not JSON", () => {
    seedBetaDrafts();
    const keptFile = path.join(settings(), "drafts.json");
    fs.writeFileSync(keptFile, `{"drafts.v2": [{"id": "d1", "words": "Lo`);

    migrateBoth();

    expect(fs.readFileSync(keptFile, "utf8")).toContain("Lo");
    expect(readWorkspaceIdentity(workspace()).settingsVersion).toBe(2);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "leaves a drafts.json it cannot read for the next launch",
    () => {
      seedBetaDrafts();
      const keptFile = path.join(settings(), "drafts.json");
      fs.chmodSync(keptFile, 0o000);

      try {
        expect(migrateBoth().at(-1)).toMatch(
          /^workspace settings migration stopped: .*EACCES/,
        );
        expect(fs.existsSync(keptFile)).toBe(true);
        expect(readWorkspaceIdentity(workspace()).settingsVersion).toBe(1);
      } finally {
        fs.chmodSync(keptFile, 0o644);
      }

      expect(migrateBoth()).toContain("moved 2 drafts into their folders");
    },
  );

  it("leaves a draft whose folder is already there as it is", () => {
    seedBetaDrafts();
    const words = path.join(workspace(), ".instrument/drafts/d1/draft.md");
    fs.mkdirSync(path.join(workspace(), ".instrument/drafts/d1/.instrument"), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(workspace(), ".instrument/drafts/d1/.instrument/settings.json"),
      "{}",
    );
    fs.writeFileSync(words, "newer");

    migrateBoth();

    expect(fs.readFileSync(words, "utf8")).toBe("newer");
  });

  // The beta staged its pastes in the folder drafts are kept in now, so a
  // draft made since must outlive the staging going.
  it("removes only the item folders it staged, never a draft kept there since", () => {
    seedBetaDrafts();
    const kept = path.join(workspace(), ".instrument", "drafts", "d9");
    for (const [name, contents] of [
      [".instrument/settings.json", `{"createdAt":9}`],
      ["draft.md", "a draft from after the move"],
      ["photo.png", "png"],
    ] as const) {
      fs.mkdirSync(path.dirname(path.join(kept, name)), { recursive: true });
      fs.writeFileSync(path.join(kept, name), contents);
    }

    migrateBoth();

    expect(
      fs
        .readdirSync(kept, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) =>
          path.relative(kept, path.join(entry.parentPath, entry.name)),
        )
        .toSorted(),
    ).toEqual([
      path.join(".instrument", "settings.json"),
      "draft.md",
      "photo.png",
    ]);
    expect(
      fs.existsSync(
        path.join(workspace(), ".instrument", "drafts", "d1", "item-1"),
      ),
    ).toBe(false);
  });
});
