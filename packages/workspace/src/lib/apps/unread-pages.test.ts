import { describe, expect, it } from "vitest";

import { noteUnreadPages } from "./unread-pages";

const URL_ONE = "https://api.unknown.invalid/history?channel=C1&limit=15";

describe("noteUnreadPages", () => {
  it.each([
    [{ has_more: true, messages: [], next_cursor: "15" }, "has_more"],
    [{ files: [], nextPageToken: "abc" }, "nextPageToken"],
    [{ response_metadata: { next_cursor: "dXNlcg==" } }, "next_cursor"],
    [{ data: { issues: { pageInfo: { hasNextPage: true } } } }, "hasNextPage"],
  ])("says %j is one page of several", (body, field) => {
    const lines: string[] = [];
    noteUnreadPages(lines, { body, sent: undefined, url: URL_ONE });
    expect(lines).toEqual([
      `[One page of several: ${URL_ONE} has more, by its \`${field}\`. Read the rest before you say what is or is not there]`,
    ]);
  });

  it.each([
    [{ has_more: false, messages: [], next_cursor: "" }],
    [{ rows: [{ has_more: true, next_page: "/two" }] }],
    [[{ nextPageToken: "abc" }]],
    ["text"],
    [null],
  ])("says nothing of %j", (body) => {
    const lines: string[] = [];
    noteUnreadPages(lines, { body, sent: undefined, url: URL_ONE });
    expect(lines).toEqual([]);
  });

  it("says nothing once the call has read to the last page", () => {
    const lines = ["[canvas sent a file]"];
    const more = { has_more: true };
    noteUnreadPages(lines, { body: more, sent: undefined, url: URL_ONE });
    noteUnreadPages(lines, {
      body: more,
      sent: undefined,
      url: `${URL_ONE}&cursor=15`,
    });
    expect(lines).toHaveLength(2);
    noteUnreadPages(lines, {
      body: { has_more: false },
      sent: undefined,
      url: `${URL_ONE}&cursor=30`,
    });
    expect(lines).toEqual(["[canvas sent a file]"]);
  });

  it("keeps what one list has left when another is read", () => {
    const lines: string[] = [];
    noteUnreadPages(lines, {
      body: { has_more: true },
      sent: undefined,
      url: URL_ONE,
    });
    noteUnreadPages(lines, {
      body: { has_more: false },
      sent: undefined,
      url: URL_ONE.replace("C1", "C2"),
    });
    expect(lines).toHaveLength(1);
  });

  it("follows a cursor sent in a JSON body", () => {
    const lines: string[] = [];
    const url = "https://api.unknown.invalid/graphql";
    const page = (after?: string) => ({ query: "q", variables: { after } });
    const info = (hasNextPage: boolean) => ({
      data: { pageInfo: { hasNextPage } },
    });
    noteUnreadPages(lines, { body: info(true), sent: page(), url });
    expect(lines).toHaveLength(1);
    noteUnreadPages(lines, { body: info(false), sent: page("x"), url });
    expect(lines).toEqual([]);
  });
});
