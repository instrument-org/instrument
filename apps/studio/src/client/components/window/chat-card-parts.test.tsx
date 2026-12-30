import { StoreId } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";

import { type AppOfSlug, AppsBySlug } from "./apps-by-slug";
import {
  cardAppsOf,
  type CardFile,
  cardFilesOf,
  cardLinksOf,
  cardPartsOf,
  cardWebsitesOf,
  listedFirst,
  partsOpenAtFirst,
} from "./chat-card-parts";

const messageId = StoreId.newMessageId();

function file(path: string, folder?: string): CardFile {
  return {
    at: 1,
    ...(folder !== undefined && {
      folder: { hostPath: `/host${folder}`, path: folder },
    }),
    hostPath: `/host${path}`,
    isHere: true,
    isSent: false,
    messageId,
    path,
  };
}

function link(url: string, name = "a page") {
  return { at: 1, messageId, name, url };
}

const app = (name: string, site: string): AppOfSlug => ({ name, site });
const appsBySlug = new AppsBySlug([
  ["google-drive", app("Google Drive", "https://drive.google.com")],
  ["youtube", app("YouTube", "https://youtube.com")],
  ["youtube-music", app("YouTube Music", "https://music.youtube.com")],
]);

describe("cardFilesOf", () => {
  it("lists the newest first and drops a file no computer is known to have", () => {
    const made = { ...file("/a.pdf"), at: 1 };
    const sent = { ...file("/b.pdf"), at: 3 };
    const elsewhere = {
      ...file("/c.pdf"),
      at: 2,
      computer: "Kitchen Mac",
      hostPath: null,
      isHere: false,
    };
    const gone = { ...file("/d.pdf"), hostPath: null, isHere: false };

    expect(
      cardFilesOf({ made: [made, elsewhere, gone], sent: [sent] }).map(
        ({ isSent, path }) => [path, isSent],
      ),
    ).toEqual([
      ["/b.pdf", true],
      ["/c.pdf", false],
      ["/a.pdf", false],
    ]);
  });
});

describe("cardLinksOf", () => {
  const linksOf = (
    links: ReturnType<typeof link>[],
    sites: string[],
    apps: string[] = [],
  ) =>
    cardLinksOf({ apps, appsBySlug, links, sites }).map(({ name, url }) => [
      name,
      url,
    ]);

  it("lists two links of one name on a website once, the newest", () => {
    expect(
      linksOf(
        [
          link("https://example.com/b", "the menu"),
          link("https://www.example.com/a", "The menu"),
          link("https://example.org/a", "the menu"),
        ],
        ["example.com", "example.org"],
      ),
    ).toEqual([
      ["The menu", "https://example.com/b"],
      ["The menu", "https://example.org/a"],
    ]);
  });

  it("leaves out front pages and the sources a reply cites", () => {
    expect(
      linksOf(
        [
          link("https://example.com/?q=tea"),
          link("https://example.com/"),
          link("https://cited.example.org/article"),
        ],
        ["pay.example.com"],
      ),
    ).toEqual([["A page", "https://example.com/?q=tea"]]);
  });

  it("lists a page in an app the chat used without its website", () => {
    expect(
      linksOf([link("https://youtube.com/watch?v=1")], [], ["youtube"]),
    ).toHaveLength(1);
  });
});

it("reads each app's address once however many links and sites it places", () => {
  const readsFor = (count: number) => {
    const hosts = Array.from({ length: count }, (_, at) => `site${at}.example`);
    const reads = vi.spyOn(URL, "canParse");
    cardLinksOf({
      apps: [],
      // A map of its own, as the app list changing makes.
      appsBySlug: new AppsBySlug(appsBySlug),
      links: hosts.map((host) => link(`https://${host}/menu`)),
      sites: hosts,
    });
    const { length } = reads.mock.calls;
    reads.mockRestore();
    return length;
  };
  expect(readsFor(1)).toBe(appsBySlug.size);
  expect(readsFor(20)).toBe(appsBySlug.size);
});

describe("cardWebsitesOf", () => {
  const namesOf = (sites: string[], links: string[] = []) =>
    cardWebsitesOf({
      appsBySlug,
      links: cardLinksOf({
        apps: [],
        appsBySlug,
        links: links.map((url) => link(url)),
        sites,
      }),
      sites,
    }).map(({ name }) => name);

  it("names a website by the app that is on it, the closest one", () => {
    expect(namesOf(["www.youtube.com", "music.youtube.com"])).toEqual([
      "YouTube Music",
      "YouTube",
    ]);
  });

  it("lists a website once however many of its hosts were reached", () => {
    expect(namesOf(["pay.example.com", "www.example.com"])).toEqual([
      "example.com",
    ]);
  });

  it("leaves out a page where people sign in, and a computer's own address", () => {
    expect(namesOf(["accounts.example.com", "localhost"])).toEqual([]);
  });

  it("leaves out a website a link is listed from", () => {
    expect(
      namesOf(["example.com", "example.org"], ["https://www.example.com/menu"]),
    ).toEqual(["example.org"]);
  });
});

describe("cardAppsOf", () => {
  const appsWithAccounts = new AppsBySlug([
    ...appsBySlug,
    ["gmail", { ...app("Gmail", "https://gmail.com"), title: "Gmail (Work)" }],
    [
      "gmail-2",
      { ...app("Gmail", "https://gmail.com"), title: "Gmail (Home)" },
    ],
  ]);
  const namesOf = (apps: string[], sites: string[] = []) =>
    cardAppsOf({
      apps,
      appsBySlug: appsWithAccounts,
      links: [],
      websites: cardWebsitesOf({
        appsBySlug: appsWithAccounts,
        links: [],
        sites,
      }),
    }).map(({ name }) => name);

  it("lists each account by its title, and once however it was connected", () => {
    expect(namesOf(["gmail", "gmail-2", "gmail.api"])).toEqual([
      "Gmail (Work)",
      "Gmail (Home)",
    ]);
  });

  it("leaves out an app whose website is listed, and one nothing names", () => {
    expect(
      namesOf(["youtube", "google-drive", "gone"], ["www.youtube.com"]),
    ).toEqual(["Google Drive"]);
  });

  it("leaves out an app a link is listed from", () => {
    const links = cardLinksOf({
      apps: ["youtube"],
      appsBySlug,
      links: [link("https://youtube.com/watch?v=1")],
      sites: [],
    });
    expect(
      cardAppsOf({ apps: ["youtube"], appsBySlug, links, websites: [] }),
    ).toEqual([]);
  });
});

describe("cardPartsOf", () => {
  const idsOf = (files: CardFile[]) =>
    cardPartsOf(files).map((part) => [
      part.id,
      part.files.map(({ path }) => path),
    ]);

  it("lists a folder a reply handed over as the part its files are in", () => {
    expect(
      idsOf([file("/Trip/", "/Trip/"), file("/Trip/map.pdf", "/Trip/")]),
    ).toEqual([["folder:/host/Trip/", ["/Trip/map.pdf"]]]);
  });

  it.each([
    ["two beside a folder", ["/Trip/"], 2, false],
    ["three beside a folder", ["/Trip/"], 3, true],
    ["three and no folder", [], 3, false],
  ])("gives loose files a heading: %s", (_, folders, count, isNamed) => {
    const loose = Array.from({ length: count }, (__, at) => file(`/${at}.md`));
    const parts = cardPartsOf([
      ...folders.map((path) => file(`${path}map.pdf`, path)),
      ...loose,
    ]);
    expect(parts.at(-1)).toMatchObject({ isNamed, kind: "files" });
  });
});

describe("partsOpenAtFirst", () => {
  const folder = (name: string, count: number, kind = "md") =>
    Array.from({ length: count }, (_, at) =>
      file(`/${name}/${at}.${kind}`, `/${name}/`),
    );
  const openIn = (files: CardFile[], rowsBelow = 0) => [
    ...partsOpenAtFirst(cardPartsOf(files), rowsBelow),
  ];

  it("opens every part of a short card", () => {
    expect(openIn([...folder("a", 7), ...folder("b", 8)])).toHaveLength(2);
  });

  it("opens the first part of a long card and those after it that fit", () => {
    expect(
      openIn([...folder("a", 9), ...folder("b", 9), ...folder("c", 1)]),
    ).toEqual(["folder:/host/a/", "folder:/host/c/"]);
  });

  it("leaves room for the lists below the files", () => {
    expect(openIn([...folder("a", 4), ...folder("b", 7)], 7)).toEqual([
      "folder:/host/a/",
    ]);
  });

  it("counts a folder's pictures as one row", () => {
    expect(openIn([...folder("a", 9), ...folder("b", 30, "png")])).toHaveLength(
      2,
    );
  });
});

it("never leaves out a single row of a list", () => {
  expect([6, 7].map(listedFirst)).toEqual([6, 5]);
});
