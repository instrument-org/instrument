import { TAB_GROUPS_KEY, WINDOW_TABS_KEY } from "@/shared/kept-state";
import {
  TAB_GROUPS_FILE_FORMAT,
  TAB_GROUPS_FILE_NAME,
} from "@/shared/tab-groups-file";
import { newDeviceId } from "@instrument-org/workspace/electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const kept = vi.hoisted(() => ({
  dir: "",
  groups: new Map<string, unknown>(),
  listed: [] as string[],
  openWindows: new Set<string>(),
  privateWindows: new Set<string>(),
}));

vi.mock("electron", () => ({}));
vi.mock("@instrument-org/workspace/electron", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@instrument-org/workspace/electron")
  >()),
  runningDevicesFolder: () => ({
    devicesDir: path.join(kept.dir, ".instrument", "devices"),
  }),
}));
vi.mock("@/electron-main/lib/get-workspace-folder", () => ({
  getWorkspaceFolder: () => kept.dir,
}));
vi.mock("@/electron-main/windows/app-window-ids", () => ({
  isPrivateAppWindow: (id: string) => kept.privateWindows.has(id),
  openAppWindowIds: () => kept.openWindows,
}));
vi.mock("@/electron-main/stores/workspace/kept-state", () => ({
  getKeptState: (_file: string, key: string) => kept.groups.get(key),
  getWindowKeptState: (_window: string, key: string) =>
    key === TAB_GROUPS_KEY ? kept.listed : undefined,
  onTabGroupsKept: () => () => undefined,
}));

const { readTabGroupsOnOtherComputers, startTabGroupsFile } =
  await import("./tab-groups-file");

const HERE = newDeviceId();
const THERE = newDeviceId();

const devicesDir = () => path.join(kept.dir, ".instrument", "devices");

function keepGroup(id: string, member: unknown) {
  kept.groups.set(`${WINDOW_TABS_KEY}/${id}`, member);
  kept.listed.push(id);
}

beforeEach(() => {
  kept.dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "tab-groups-file-")),
  );
  kept.groups.clear();
  kept.listed = [];
  kept.openWindows = new Set(["app"]);
  kept.privateWindows = new Set();
});

afterEach(() => {
  fs.rmSync(kept.dir, { force: true, recursive: true });
});

describe("tab-groups.json", () => {
  it("lists the open groups another computer can open, pinned first, and reads them back there", async () => {
    keepGroup("pages", {
      focused: 0,
      name: "Competitor pricing",
      sides: [
        {
          tabs: [
            {
              id: "a",
              kind: "page",
              openedAt: 1,
              title: "Zendesk pricing",
              url: "https://www.zendesk.com/pricing",
            },
            {
              id: "b",
              kind: "page",
              openedAt: 2,
              openedUrl: "https://www.intercom.com/pricing",
            },
          ],
          up: "b",
        },
        {
          tabs: [{ href: "/chats/chat_1", id: "c", kind: "screen", side: 1 }],
          up: "c",
        },
      ],
    });
    keepGroup("blank", {
      focused: 0,
      sides: [{ tabs: [{ href: "/chats", id: "d", kind: "screen" }] }],
    });
    keepGroup("pinned", {
      focused: 0,
      pinned: true,
      project: "proj_1",
      sides: [{ tabs: [{ href: "/chats/chat_2", id: "e", kind: "screen" }] }],
    });
    // Not listed by any open window, so not open.
    kept.groups.set(`${WINDOW_TABS_KEY}/closed`, {
      focused: 0,
      sides: [{ tabs: [{ href: "/chats/chat_3", id: "f", kind: "screen" }] }],
    });

    startTabGroupsFile(THERE);
    const file = path.join(devicesDir(), THERE, TAB_GROUPS_FILE_NAME);
    await vi.waitFor(() => {
      expect(fs.existsSync(file)).toBe(true);
    });
    fs.writeFileSync(
      path.join(devicesDir(), THERE, "device.json"),
      JSON.stringify({ name: "MacBook Air", platform: "darwin" }),
    );

    // This computer, with no window open, writes nothing of its own.
    kept.openWindows = new Set();
    startTabGroupsFile(HERE);
    const read = await readTabGroupsOnOtherComputers();
    expect(fs.existsSync(path.join(devicesDir(), HERE))).toBe(false);
    expect(read.map((each) => each.device)).toEqual([THERE]);
    expect(read.map(({ device: _, writtenAt: __, ...rest }) => rest))
      .toMatchInlineSnapshot(`
      [
        {
          "groups": [
            {
              "id": "pinned",
              "pinned": true,
              "project": "proj_1",
              "sides": [
                {
                  "tabs": [
                    {
                      "href": "/chats/chat_2",
                      "kind": "screen",
                    },
                  ],
                  "up": 0,
                },
              ],
            },
            {
              "id": "pages",
              "name": "Competitor pricing",
              "sides": [
                {
                  "tabs": [
                    {
                      "kind": "page",
                      "title": "Zendesk pricing",
                      "url": "https://www.zendesk.com/pricing",
                    },
                    {
                      "kind": "page",
                      "url": "https://www.intercom.com/pricing",
                    },
                  ],
                  "up": 1,
                },
                {
                  "tabs": [
                    {
                      "href": "/chats/chat_1",
                      "kind": "screen",
                    },
                  ],
                  "up": 0,
                },
              ],
            },
          ],
          "name": "MacBook Air",
        },
      ]
    `);
  });

  it("writes nothing of a private window's, and nothing while only private windows are open", () => {
    keepGroup("secret", {
      focused: 0,
      sides: [{ tabs: [{ href: "/chats/chat_1", id: "a", kind: "screen" }] }],
    });
    kept.openWindows = new Set(["private"]);
    kept.privateWindows = new Set(["private"]);
    // The launch's write decides before it awaits anything.
    const mkdir = vi.spyOn(fs.promises, "mkdir");
    startTabGroupsFile(HERE);
    expect(mkdir).not.toHaveBeenCalled();
    mkdir.mockRestore();
  });

  it("leaves out a list written more than a month ago, or in a shape this build cannot read", async () => {
    const write = (device: string, contents: unknown) => {
      fs.mkdirSync(path.join(devicesDir(), device), { recursive: true });
      fs.writeFileSync(
        path.join(devicesDir(), device, TAB_GROUPS_FILE_NAME),
        JSON.stringify(contents),
      );
    };
    const group = {
      id: "g",
      sides: [{ tabs: [{ href: "/chats/chat_1", kind: "screen" }], up: 0 }],
    };
    write(THERE, {
      device: THERE,
      format: 1,
      groups: [group],
      writtenAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString(),
    });
    write(newDeviceId(), {
      device: "x",
      format: 2,
      groups: [group],
      writtenAt: new Date().toISOString(),
    });
    startTabGroupsFile(HERE);
    expect(await readTabGroupsOnOtherComputers()).toEqual([]);
  });

  it("opens another computer's files where the same files are on this one", async () => {
    const otherHome = "/Users/other-mac-user";
    const otherWorkspace = "/Volumes/Work/Instrument";
    fs.mkdirSync(path.join(devicesDir(), THERE), { recursive: true });
    fs.writeFileSync(
      path.join(devicesDir(), THERE, "device.json"),
      JSON.stringify({
        home: otherHome,
        name: "MacBook Air",
        platform: "darwin",
        workspace: otherWorkspace,
      }),
    );
    fs.writeFileSync(
      path.join(devicesDir(), THERE, TAB_GROUPS_FILE_NAME),
      JSON.stringify({
        device: THERE,
        format: TAB_GROUPS_FILE_FORMAT,
        groups: [
          {
            id: "g",
            sides: [
              {
                tabs: [
                  {
                    kind: "page",
                    url: `file://${otherWorkspace}/Files/Missed%20messages.html`,
                  },
                  {
                    href: `/files?${new URLSearchParams({ file: `${otherHome}/wireframes/a.html`, path: "", root: "~", view: "columns" }).toString()}`,
                    kind: "screen",
                  },
                  { kind: "page", url: "https://example.com/" },
                ],
                up: 0,
              },
            ],
          },
        ],
        writtenAt: new Date().toISOString(),
      }),
    );

    const [read] = await readTabGroupsOnOtherComputers();
    const tabs = read?.groups[0]?.sides[0]?.tabs ?? [];
    expect(tabs[0]).toEqual({
      kind: "page",
      url: pathToFileURL(path.join(kept.dir, "Files", "Missed messages.html"))
        .href,
    });
    const href = tabs[1]?.kind === "screen" ? tabs[1].href : "";
    expect(new URL(href, "instrument://app").searchParams.get("file")).toBe(
      path.join(os.homedir(), "wireframes", "a.html"),
    );
    expect(tabs[2]).toEqual({ kind: "page", url: "https://example.com/" });
  });
});
