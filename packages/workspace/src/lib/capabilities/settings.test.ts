import { beforeEach, describe, expect, it } from "vitest";

import { type AppSetting, type AppSettings } from "../app-settings";
import {
  beginSettingChangeTracking,
  consumeSettingChanges,
  type SettingChange,
  undoSettingChanges,
} from "../setting-changes";
import { undoneSettingsModelNote } from "../../model-text/notes/undone-changes-model-text";
import { beginTurn, withTurnContext } from "../turn-context";
import { type PreferenceReads } from "../settings/preference-reads";
import { createMockServices } from "../../test/helpers/mock-services";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { settingsGet, settingsList, settingsSet } from "./settings";
import { PERSON_NOT_READ } from "../../test/helpers/person-allows";

const key = {
  id: ChatIdSchema.parse("settings-chat"),
  sessionId: StoreId.newSessionId(),
};
let theme = "system";

const settings: AppSettings = {
  list: () =>
    Promise.resolve([
      {
        changeable: true,
        choices: [
          { label: "Dark", value: "dark" },
          { label: "System", value: "system" },
        ],
        detail: "The app's color scheme.",
        id: "theme",
        link: "instrument://settings/theme",
        title: "Theme",
        value: { label: theme, value: theme },
      },
      {
        changeable: false,
        detail: "Whether a history is kept.",
        id: "keep-history",
        link: "instrument://settings/keep-history",
        title: "Keep a history",
        value: { label: "On", value: "on" },
      },
    ] satisfies AppSetting[]),
  set: (_id, value) => {
    theme = value;
    return Promise.resolve();
  },
};

const preferences: PreferenceReads = {
  ...PERSON_NOT_READ,
  appSettings: settings,
};
// Of the call's context, the settings capabilities read the services alone.
const ctx = {
  services: createMockServices({ preferences }),
} as Parameters<typeof settingsSet.run>[1];
const set = (id: string, value: string) => settingsSet.run({ id, value }, ctx);

beforeEach(() => {
  theme = "system";
});

async function turn(work: () => Promise<unknown>) {
  beginTurn(key);
  beginSettingChangeTracking(key);
  await withTurnContext(key, work);
  return consumeSettingChanges(key);
}

describe("instrument settings", () => {
  it("lists what each setting is, its value and what it takes", async () => {
    expect(settingsList.text(await settingsList.run({}, ctx)))
      .toMatchInlineSnapshot(`
        "theme: Theme
          The app's color scheme.
          Now: system
          Takes: dark, system
          Link: [Theme](instrument://settings/theme)

        keep-history: Keep a history
          Whether a history is kept.
          Now: on
          The user changes this one themselves; link it.
          Link: [Keep a history](instrument://settings/keep-history)

        suggest-next-message: Suggest a next message
          After each reply, a few next messages the user might send are offered under it, which adds a little to their AI usage. One choice for every computer that shares this workspace.
          Now: off
          Takes: on, off
          Link: [Suggest a next message](instrument://settings/suggest-next-message)"
      `);
  });

  it("finds one whatever its case", async () => {
    expect((await settingsGet.run({ id: "Theme" }, ctx)).id).toBe("theme");
  });

  it.each([
    ["one not here", "permissions"],
    ["the user's own", "keep-history"],
  ])("refuses %s", async (_case, id) => {
    const said = await set(id, "off").catch((error: unknown) => error);
    expect(said).toBeInstanceOf(Error);
    expect(String(said)).toContain(
      id === "keep-history" ? "instrument://settings/keep-history" : "guide",
    );
    expect(theme).toBe("system");
  });

  it("keeps the value from before the turn, and drops what ends there", async () => {
    const changes = await turn(async () => {
      await set("theme", "light");
      await set("theme", "dark");
    });
    expect(changes).toMatchObject([
      { after: { value: "dark" }, before: { value: "system" }, id: "theme" },
    ]);
    theme = "system";
    expect(
      await turn(async () => {
        await set("theme", "dark");
        await set("theme", "system");
      }),
    ).toEqual([]);
  });

  it("says what a change leaves for later, only where the setting says", () => {
    const blockAds = (value: string) =>
      ({
        afterChange: "Pages already open change once reloaded.",
        changeable: true,
        detail: "Ads are blocked.",
        id: "block-ads",
        title: "Block ads",
        value: { label: value, value },
      }) satisfies AppSetting;
    expect(settingsSet.text({ after: blockAds("on"), before: blockAds("off") }))
      .toMatchInlineSnapshot(`
      "Block ads is on. It was off.
      Pages already open change once reloaded."
    `);
    expect(
      settingsSet.text({ after: blockAds("on"), before: blockAds("on") }),
    ).toMatchInlineSnapshot(`"Block ads was on already."`);
  });

  it("goes back to the value the person set between two changes", async () => {
    const changes = await turn(async () => {
      await set("theme", "dark");
      theme = "light";
      await set("theme", "dark");
    });
    expect(changes[0]?.before.value).toBe("light");
  });

  it("undoes what still stands and skips what changed since", async () => {
    const changes = await turn(() => set("theme", "dark"));
    expect(await undoSettingChanges(preferences, changes)).toEqual({
      left: [],
      skipped: 0,
      undone: 1,
      undoneChanges: changes,
    });
    expect(theme).toBe("system");
    theme = "light";
    expect(await undoSettingChanges(preferences, changes)).toEqual({
      left: [],
      skipped: 1,
      undone: 0,
      undoneChanges: [],
    });
    expect(theme).toBe("light");
  });

  it("names what it leaves as the turn set it", async () => {
    const [change] = await turn(() => set("theme", "dark"));
    if (change === undefined) {
      throw new Error("nothing changed");
    }
    const kept: SettingChange = {
      after: { label: "On", value: "on" },
      before: { label: "Off", value: "off" },
      id: "keep-history",
      title: "Keep a history",
      undoable: false,
    };
    const changes = [change, kept];
    const { left, skipped } = await undoSettingChanges(preferences, changes);
    expect({ left, skipped }).toEqual({ left: ["keep-history"], skipped: 1 });
    expect(
      undoneSettingsModelNote({
        changes,
        undone: { at: new Date().toISOString(), left, skipped },
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user clicked Undo on your earlier settings changes: Theme is system again. Undo couldn't take back the rest: Keep a history stayed On. Do not redo them unless asked.
      </instrument-system-note>"
    `);
  });
});
