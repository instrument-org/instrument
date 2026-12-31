import { fileHref, folderHref } from "@/shared/computer-href";
import { SCREEN_RULES } from "@/shared/window/screen-rules";
import { matchScreen, type Screen } from "@/shared/window/window-href";
import { mapValues } from "radashi";
import { describe, expect, it } from "vitest";

import {
  asksMoreThan,
  isSameTabIdentity,
  chatOfAddress,
  tabGroupOfAddress,
  tabIdentityOf,
} from "./tab-identity";

const HOME = "/Users/mac-user";
const NOTES = `${HOME}/notes.md`;

describe("isSameTabIdentity", () => {
  it.each([
    [
      "a file however far its tab walked",
      fileHref(NOTES),
      `/files?file=${encodeURIComponent(NOTES)}&path=&root=${encodeURIComponent(HOME)}&select=notes.md&tree=${encodeURIComponent(HOME)}&view=columns`,
    ],
    [
      "a folder with its layout and selection",
      folderHref(`${HOME}/Documents`),
      `/files?path=&root=${encodeURIComponent(`${HOME}/Documents`)}&select=a.txt&view=list`,
    ],
    [
      "a folder walked to from the home folder",
      folderHref(`${HOME}/Documents`),
      "/files?path=Documents%2F&root=~&view=icons",
    ],
    ["the home folder", folderHref(HOME), "/files?path=&root=~&view=list"],
    ["a chat", "/chats/2026-10-01-roofer", "/chats/2026-10-01-roofer?x=1"],
    ["a draft", "/chats?draft=d1", "/chats/?draft=d1"],
    ["a task", "/tasks/s1?chat=c1", "/tasks/s1"],
    [
      "a chat's Context page, whatever session or model it reads",
      "/context/c1?session=s1&model=a",
      "/context/c1?session=s2",
    ],
    ["the apps", "/apps", "/apps/"],
    ["an app", "/apps/github", "/apps/github/"],
    ["Help, whichever page is up", "/help", "/help/whats-new"],
    ["Help and its About page", "/help/about", "/help/shortcuts"],
    ["Help and a tab left at the old release notes", "/help", "/release-notes"],
    ["the extensions", "/extensions", "/extensions"],
    ["every chat, whatever it searches", "/chat-list", "/chat-list?q=trip"],
    [
      "the debug pages, whichever is up",
      "/debug",
      "/debug/components/transcript?scenario=long-reply",
    ],
    [
      "a version shown over its file and the copy at its own address",
      fileHref(NOTES, { version: `${HOME}/.versions/notes.md` }),
      fileHref(`${HOME}/.versions/notes.md`),
    ],
  ])("%s", (_, a, b) => {
    expect(isSameTabIdentity(a, b, HOME)).toBe(true);
  });

  it.each([
    ["two files", fileHref(NOTES), fileHref(`${HOME}/other.md`)],
    [
      "a file and a version shown over it",
      fileHref(NOTES),
      fileHref(NOTES, { version: `${HOME}/.versions/notes.md` }),
    ],
    [
      "two versions of a file",
      fileHref(NOTES, { version: `${HOME}/.versions/1/notes.md` }),
      fileHref(NOTES, { version: `${HOME}/.versions/2/notes.md` }),
    ],
    ["a file and its folder", fileHref(NOTES), folderHref(HOME)],
    ["two folders", folderHref(HOME), folderHref(`${HOME}/Documents`)],
    ["two chats", "/chats/a", "/chats/b"],
    ["a chat and a draft", "/chats/a", "/chats?draft=a"],
    ["two apps", "/apps/github", "/apps/linear"],
    ["the apps and an app", "/apps", "/apps/github"],
  ])("tells apart %s", (_, a, b) => {
    expect(isSameTabIdentity(a, b, HOME)).toBe(false);
  });

  it.each([
    ["the web's start", "/browser"],
    ["a new tab", "/new-tab"],
    ["the inbox", "/chats"],
  ])("gives %s no identity, so it is never one of a kind", (_, href) => {
    expect(tabIdentityOf(href, HOME)).toBeUndefined();
    expect(isSameTabIdentity(href, href, HOME)).toBe(false);
  });
});

describe("asksMoreThan", () => {
  const walkedFile = `/files?file=${encodeURIComponent(NOTES)}&path=&root=~&view=columns`;

  it.each([
    [
      "the notes since a version",
      "/release-notes?since=2.0.0",
      "/release-notes",
      true,
    ],
    [
      "the same notes again",
      "/release-notes?since=2.0.0",
      "/release-notes?since=2.0.0",
      false,
    ],
    [
      "a selection in a folder",
      folderHref(HOME, { select: "a.txt" }),
      "/files?path=&root=%2FUsers%2Fmac-user&view=list",
      true,
    ],
    ["a file's bare address", fileHref(NOTES), walkedFile, false],
    [
      "a place in a page's file",
      fileHref(`${HOME}/x.html`, { place: "?frame=2" }),
      `/files?file=${encodeURIComponent(`${HOME}/x.html`)}&path=&root=~&view=columns`,
      true,
    ],
    ["a draft by its id", "/chats?draft=d1", "/chats/?draft=d1", false],
    ["a task by its chat", "/tasks/s1?chat=c1", "/tasks/s1", false],
  ])("%s", (_, asked, shown, expected) => {
    expect(asksMoreThan(asked, shown)).toBe(expected);
  });
});

describe("chatOfAddress", () => {
  it.each([
    ["/chats/2026-10-01-roofer", "2026-10-01-roofer"],
    ["/chats/2026-10-01-roofer?x=1", "2026-10-01-roofer"],
    ["/chats?group=group%3A1", undefined],
    ["/chats?draft=d1", undefined],
  ])("%s asks for %s", (href, chat) => {
    expect(chatOfAddress(href)).toBe(chat);
  });
});

describe("tabGroupOfAddress", () => {
  it.each([
    ["/chats?group=group%3A1", "group:1"],
    ["/chats?group=2026-10-01-roofer", "2026-10-01-roofer"],
    ["/chats/2026-10-01-roofer", undefined],
    ["/chats?draft=d1", undefined],
    ["/chats", undefined],
    ["/apps", undefined],
    ["/tasks/s1?chat=c1", undefined],
    [folderHref(HOME), undefined],
  ])("%s stands on %s", (href, group) => {
    expect(tabGroupOfAddress(href)).toBe(group);
  });
});

describe("tabIdentityOf", () => {
  /** An address of each kind of screen, and another of its kind showing something else. */
  const TWO_OF_A_KIND: Record<Screen["kind"], [string, string]> = {
    activity: ["/activity", "/activity?q=trip"],
    app: ["/apps/gmail", "/apps/slack"],
    apps: ["/apps", "/apps?show=ready"],
    bookmarks: ["/bookmarks", "/bookmarks?q=trip"],
    browser: ["/browser", "/browser?x=1"],
    chat: ["/chats/2026-10-01-roofer", "/chats/2026-10-02-trip"],
    chatLink: ["/chats/ses_01JAB", "/chats/ses_01JAC"],
    chatOfSession: [
      "/chats/ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
      "/chats/ses_01JABBBBBBBBBBBBBBBBBBBBBB",
    ],
    chats: ["/chat-list", "/chat-list?q=trip"],
    computer: [fileHref(NOTES), folderHref(`${HOME}/Documents`)],
    context: ["/context/2026-10-01-roofer", "/context/2026-10-02-trip"],
    debug: ["/debug", "/debug/components/colors"],
    extensions: ["/extensions", "/extensions?x=1"],
    group: ["/chats?group=g1", "/chats?group=g2"],
    help: ["/help", "/help/about"],
    inbox: ["/chats", "/chats?project=p1"],
    memory: ["/memory/a", "/memory/b"],
    namedScreen: ["/screen/a", "/screen/b"],
    project: ["/projects/a", "/projects/b"],
    projects: ["/projects", "/projects?q=trip"],
    scheduled: ["/scheduled", "/scheduled?q=trip"],
    setting: ["/settings/no-such-part", "/settings/another"],
    settings: ["/settings", "/settings/providers"],
    skill: ["/skills/a", "/skills/b"],
    tabGroup: ["/tab-groups/a", "/tab-groups/b"],
    task: [
      "/tasks/ses_01JAAAAAAAAAAAAAAAAAAAAAAA",
      "/tasks/ses_01JABBBBBBBBBBBBBBBBBBBBBB",
    ],
    unknown: ["/nowhere", "/elsewhere"],
    windowTab: ["/window-tabs/a", "/window-tabs/b"],
  };

  it("gives each kind of screen the tabs its rule says", () => {
    const tabs = Object.entries(TWO_OF_A_KIND).map(([kind, [a, b]]) => {
      expect([matchScreen(a).kind, matchScreen(b).kind]).toEqual([kind, kind]);
      const [one, other] = [tabIdentityOf(a, HOME), tabIdentityOf(b, HOME)];
      return [
        kind,
        one === undefined && other === undefined
          ? "any"
          : one === other
            ? "one"
            : "onePerThing",
      ];
    });
    expect(Object.fromEntries(tabs)).toEqual(
      mapValues(SCREEN_RULES, (rule) => rule.tabs),
    );
  });
});
