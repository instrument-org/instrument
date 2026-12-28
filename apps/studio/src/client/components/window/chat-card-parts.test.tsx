import { StoreId } from "@instrument-org/workspace/client";
import { describe, expect, it } from "vitest";

import { type AppOfSlug, AppsBySlug } from "./apps-by-slug";
import {
  type CardFile,
  cardFilesOf,
  cardPartsOf,
  cardPlacesOf,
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

describe("cardPlacesOf", () => {
  const placesOf = (
    sites: string[],
    links: string[] = [],
    apps: string[] = [],
  ) =>
    cardPlacesOf({
      apps,
      appsBySlug,
      links: links.map((url) => link(url)),
      sites,
    }).map((place) => [place.name, place.links.map(({ url }) => url)]);

  it("names a website by the app that is on it, the closest one", () => {
    expect(placesOf(["www.youtube.com", "music.youtube.com"])).toEqual([
      ["YouTube Music", []],
      ["YouTube", []],
    ]);
  });

  it("lists an app once when its website was visited too", () => {
    expect(placesOf(["youtube.com"], [], ["youtube"])).toEqual([
      ["YouTube", []],
    ]);
  });

  it("leaves out a page where people sign in, and a computer's own address", () => {
    expect(
      placesOf(["accounts.example.com", "localhost", "example.com"]),
    ).toEqual([["example.com", []]]);
  });

  it("puts a link under its place, without front pages and cited sources", () => {
    expect(
      placesOf(
        ["example.com"],
        [
          "https://www.example.com/menu",
          "https://example.com/?q=tea",
          "https://example.com/",
          "https://cited.example.org/article",
        ],
      ),
    ).toEqual([
      [
        "example.com",
        ["https://www.example.com/menu", "https://example.com/?q=tea"],
      ],
    ]);
  });
});

describe("cardPartsOf", () => {
  const idsOf = (files: CardFile[]) =>
    cardPartsOf(files, []).map((part) => [
      part.id,
      part.kind !== "place" && part.files.map(({ path }) => path),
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
    const parts = cardPartsOf(
      [...folders.map((path) => file(`${path}map.pdf`, path)), ...loose],
      [],
    );
    expect(parts.at(-1)).toMatchObject({ isNamed, kind: "files" });
  });
});

describe("partsOpenAtFirst", () => {
  const folder = (name: string, count: number, kind = "md") =>
    Array.from({ length: count }, (_, at) =>
      file(`/${name}/${at}.${kind}`, `/${name}/`),
    );
  const openIn = (files: CardFile[]) => [
    ...partsOpenAtFirst(cardPartsOf(files, []), 0),
  ];

  it("opens every part of a short card", () => {
    expect(openIn([...folder("a", 8), ...folder("b", 8)])).toHaveLength(2);
  });

  it("opens the first part of a long card and those after it that fit", () => {
    expect(
      openIn([...folder("a", 9), ...folder("b", 9), ...folder("c", 1)]),
    ).toEqual(["folder:/host/a/", "folder:/host/c/"]);
  });

  it("counts a folder's pictures as one row", () => {
    expect(openIn([...folder("a", 9), ...folder("b", 30, "png")])).toHaveLength(
      2,
    );
  });
});
