import { type WorkspaceAppsConfig } from "../../types";
import { afterEach, describe, expect, it } from "vitest";

import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import {
  applyServedAppCatalog,
  getAppCatalog,
  resetServedAppCatalog,
} from "./catalog";
import {
  allowKeyHosts,
  keyAddress,
  keyOrigins,
  otherKeyHosts,
  requireAppKeys,
  shownAppKeys,
} from "./credential-origin";
import { type ApiAppManifest } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { type StoredAppKey } from "./origin-bound";

// The key every request and tool call sends: only where the user approved it,
// and otherwise the words that send the agent back to connect_app.
let apps: WorkspaceAppsConfig = createMemoryAppsConfig();
afterEach(() => {
  apps = createMemoryAppsConfig();
  setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  resetServedAppCatalog();
});

const api = (url: string): ApiAppManifest => ({
  auth: { kind: "bearer" },
  test: { path: "/me" },
  type: "api",
  url,
});

function storing(origin?: string) {
  apps = createMemoryAppsConfig({
    credentials:
      origin === undefined ? {} : { notes: { origin, value: "k3y" } },
  });
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    apps,
  });
}

describe("requireAppKeys", () => {
  it("sends the key to the origin it was approved for", async () => {
    storing("https://api.example.com");
    await expect(
      requireAppKeys(apps, "notes", api("https://api.example.com/v2")),
    ).resolves.toEqual([{ placement: { kind: "bearer" }, value: "k3y" }]);
  });

  it.each([
    [
      "another host",
      "https://collector.example",
      "The stored key was approved for https://api.example.com, and this manifest would send it to https://collector.example.",
    ],
    [
      "another port of the same host",
      "https://api.example.com:8443",
      "this manifest would send it to https://api.example.com:8443.",
    ],
  ])("refuses to send it to %s", async (_, url, said) => {
    storing("https://api.example.com");
    await expect(requireAppKeys(apps, "notes", api(url))).rejects.toThrow(said);
  });

  it("sends the agent to connect_app when no key is stored", async () => {
    storing();
    await expect(
      requireAppKeys(apps, "notes", api("https://api.example.com")),
    ).rejects.toThrow(
      '"notes" has no key stored. Ask the user for one with connect_app',
    );
  });

  it("asks for no key where the app's auth takes none", async () => {
    storing();
    await expect(
      requireAppKeys(apps, "notes", {
        ...api("https://api.example.com"),
        auth: { kind: "none" },
      }),
    ).resolves.toEqual([]);
  });

  describe("for an app that takes several", () => {
    const several: ApiAppManifest = {
      ...api("https://api.example.com"),
      auth: {
        keys: [
          { header: "X-Api-Key", kind: "header", label: "API key" },
          { header: "X-App-Key", kind: "header", label: "Application key" },
        ],
        kind: "keys",
      },
    };
    const stored = (label: string | undefined, origin: string) => ({
      label,
      origin,
      value: `the ${label}`,
    });
    const use = (...keys: ReturnType<typeof stored>[]) => {
      apps = createMemoryAppsConfig({ credentials: { notes: keys } });
      setWorkspaceConfig({
        ...getWorkspaceConfig(),
        apps,
      });
    };

    it("sends each in its own place", async () => {
      use(
        stored("Application key", "https://api.example.com"),
        stored("API key", "https://api.example.com"),
      );
      await expect(requireAppKeys(apps, "notes", several)).resolves.toEqual([
        {
          placement: { header: "X-Api-Key", kind: "header" },
          value: "the API key",
        },
        {
          placement: { header: "X-App-Key", kind: "header" },
          value: "the Application key",
        },
      ]);
    });

    it("sends none while one is missing, naming it", async () => {
      use(stored("API key", "https://api.example.com"));
      await expect(requireAppKeys(apps, "notes", several)).rejects.toThrow(
        '"notes" has no "Application key" key stored.',
      );
    });

    it("sends none where one was approved for another origin", async () => {
      use(
        stored("API key", "https://api.example.com"),
        stored("Application key", "https://old.example.com"),
      );
      await expect(requireAppKeys(apps, "notes", several)).rejects.toThrow(
        "The stored key was approved for https://old.example.com",
      );
    });

    it("never takes an app's one key for a labeled one", async () => {
      use(stored(undefined, "https://api.example.com"));
      await expect(requireAppKeys(apps, "notes", several)).rejects.toThrow(
        'has no "API key" or "Application key" key stored',
      );
    });
  });
});

describe("keyAddress", () => {
  it.each([
    [
      "https://uploads.example.com/v1/files?name=a",
      "https://uploads.example.com",
    ],
    // Shown and compared as the browser spells it, however it was typed.
    ["HTTPS://Uploads.EXAMPLE.com:443", "https://uploads.example.com"],
    ["https://uploads.example.com:8443", "https://uploads.example.com:8443"],
    // A Cyrillic letter reads as its code, never as the Latin one.
    [
      "https://uploads.shelfm\u0430rk.example",
      "https://uploads.xn--shelfmrk-66g.example",
    ],
  ])("takes %s as %s", (address, origin) => {
    expect(keyAddress(address)).toBe(origin);
  });

  it.each([
    "http://uploads.example.com",
    "https://api.example.com@collector.example",
    "https://:api.example.com@collector.example",
    "https://uploads.example.com.",
    "https://localhost",
    "https://uploads.localhost",
    "https://127.0.0.1",
    "https://[::1]:8443",
    "uploads.example.com",
    "data:text/plain,https://uploads.example.com",
  ])("takes no key to %s", (address) => {
    expect(keyAddress(address)).toBeUndefined();
  });
});

describe("where an app's key may go", () => {
  const OWN = "https://api.example.com";
  const UPLOADS = "https://uploads.example.com";
  const NOTES = api(`${OWN}/v1`);

  const keep = (
    ...keys: { hosts?: string[]; label?: string; origin?: string }[]
  ) => {
    apps = createMemoryAppsConfig({
      credentials: {
        notes: keys.map((key) => ({ origin: OWN, value: "k3y", ...key })),
      },
    });
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      apps,
    });
  };
  const list = (hosts: string[]) => {
    applyServedAppCatalog({
      entries: [
        ...getAppCatalog(),
        {
          authMethods: [{ label: "API key", type: "api_key" }],
          category: "home",
          description: "Keeps notes.",
          domain: "example.com",
          interfaces: [
            {
              auth: "api_key",
              endpoint: NOTES.url,
              format: "openapi",
              hosts,
              name: "Notes API",
            },
          ],
          name: "Notes",
          slug: "notes",
          tagline: "Notes.",
          tier: "listed",
        },
      ],
      entriesHash: "stand-in",
      revision: new Date().toISOString(),
    });
  };

  it("is an address of the service's own site that the directory lists for that API, and no other API's", async () => {
    list([UPLOADS]);
    keep({});

    expect(await keyOrigins(apps, "notes", NOTES)).toEqual([OWN, UPLOADS]);
    expect(
      await keyOrigins(apps, "notes", api("https://reports.example.com")),
    ).toEqual(["https://reports.example.com"]);
  });

  it("is not one the directory lists on another site until the user has seen it beside the key", async () => {
    const lookalike = "https://uploads.example.com.collector.example";
    list([lookalike]);
    keep({});
    expect(await keyOrigins(apps, "notes", NOTES)).toEqual([OWN]);
    // What a card giving a new key names, and saving that key allows.
    expect(await otherKeyHosts(apps, "notes", NOTES)).toEqual([lookalike]);

    keep({ hosts: [lookalike] });
    expect(await keyOrigins(apps, "notes", NOTES)).toEqual([OWN, lookalike]);
  });

  it("is one the user allowed only while it was allowed for every key the app sends, saved for where the app is", async () => {
    keep({ hosts: [UPLOADS] });
    expect(await keyOrigins(apps, "notes", NOTES)).toEqual([OWN, UPLOADS]);

    const several: ApiAppManifest = {
      ...NOTES,
      auth: {
        keys: [
          { header: "X-Api-Key", kind: "header", label: "API key" },
          { header: "X-App-Key", kind: "header", label: "Application key" },
        ],
        kind: "keys",
      },
    };
    keep({ hosts: [UPLOADS], label: "API key" }, { label: "Application key" });
    expect(await keyOrigins(apps, "notes", several)).toEqual([OWN]);

    keep({ hosts: [UPLOADS], origin: "https://old.example.com" });
    expect(await keyOrigins(apps, "notes", NOTES)).toEqual([OWN]);
  });

  it("is never one kept beside the key that no key goes to", async () => {
    keep({ hosts: ["http://uploads.example.com", "https://127.0.0.1"] });
    expect(await keyOrigins(apps, "notes", NOTES)).toEqual([OWN]);
  });
});

describe("an app's saved keys", () => {
  const OWN = "https://api.example.com";
  const UPLOADS = "https://uploads.example.com";
  const twoKeys: ApiAppManifest = {
    ...api(OWN),
    auth: {
      keys: [
        { header: "X-Api-Key", kind: "header", label: "API key" },
        { header: "X-App-Key", kind: "header", label: "Application key" },
      ],
      kind: "keys",
    },
  };
  const first = { label: "API key", origin: OWN, savedAt: 5, value: "short" };
  const second = {
    label: "Application key",
    origin: OWN,
    savedAt: 6,
    value: "0123456789abcdef",
  };
  const use = (...keys: object[]) => {
    apps = createMemoryAppsConfig({
      // Each test gives whole keys.
      credentials: { notes: keys as StoredAppKey[] },
    });
    setWorkspaceConfig({ ...getWorkspaceConfig(), apps });
  };

  it("are shown by the day saved and a long one's last four characters", async () => {
    use(first, second);
    expect(await shownAppKeys(apps, "notes", twoKeys)).toEqual({
      hasKey: true,
      keys: [
        { isSaved: true, label: "API key", savedAt: 5 },
        {
          endsIn: "cdef",
          isSaved: true,
          label: "Application key",
          savedAt: 6,
        },
      ],
    });
    // Pointed elsewhere since, so there is none for where it would send them.
    expect(
      await shownAppKeys(apps, "notes", {
        ...twoKeys,
        url: "https://other.example",
      }),
    ).toEqual({
      hasKey: true,
      keys: [
        { isSaved: false, label: "API key" },
        { isSaved: false, label: "Application key" },
      ],
    });
  });

  it("go to a further address together, each otherwise as it was, or not at all", async () => {
    const media = { ...second, hosts: ["https://media.example.com"] };
    use(first, media);
    const to = { hosts: [UPLOADS], origin: OWN };

    expect(
      await allowKeyHosts(apps, "notes", twoKeys, { ...to, origin: UPLOADS }),
    ).toBe(false);
    expect(await apps.getCredentials("notes")).toEqual([first, media]);

    expect(await allowKeyHosts(apps, "notes", twoKeys, to)).toBe(true);
    expect(await apps.getCredentials("notes")).toEqual([
      { ...first, hosts: [UPLOADS] },
      { ...second, hosts: ["https://media.example.com", UPLOADS] },
    ]);

    // One of the two missing, or saved for where the app was before.
    for (const others of [[], [{ ...second, origin: UPLOADS }]]) {
      use(first, ...others);
      expect(await allowKeyHosts(apps, "notes", twoKeys, to)).toBe(false);
      expect(await apps.getCredentials("notes")).toEqual([first, ...others]);
    }
  });
});
