import { describe, expect, it } from "vitest";

import { typedAddress } from "./typed-address";

describe("typedAddress", () => {
  it.each([
    ["example.com", "https://example.com/", "example.com"],
    ["  example.com  ", "https://example.com/", "example.com"],
    [
      "news.bbc.co.uk/sport",
      "https://news.bbc.co.uk/sport",
      "news.bbc.co.uk/sport",
    ],
    ["user.github.io", "https://user.github.io/", "user.github.io"],
  ])(
    "reads %s as a public address tried over https first",
    (words, url, shown) => {
      expect(typedAddress(words)).toEqual({
        httpsByDefault: true,
        kind: "page",
        shown,
        url,
      });
    },
  );

  it.each([
    [
      "https://www.zendesk.com/pricing/",
      "https://www.zendesk.com/pricing/",
      "zendesk.com/pricing",
    ],
    [
      "http://example.com/a?b=1",
      "http://example.com/a?b=1",
      "example.com/a?b=1",
    ],
    ["localhost", "http://localhost/", "localhost"],
    ["localhost:3000", "http://localhost:3000/", "localhost:3000"],
    ["127.0.0.1:3000", "http://127.0.0.1:3000/", "127.0.0.1:3000"],
    ["foo.localhost", "http://foo.localhost/", "foo.localhost"],
    ["myserver:8080", "http://myserver:8080/", "myserver:8080"],
    ["192.168.1.5", "http://192.168.1.5/", "192.168.1.5"],
    ["[::1]:8080", "http://[::1]:8080/", "[::1]:8080"],
    ["go/foo", "http://go/foo", "go/foo"],
    ["nas/", "http://nas/", "nas"],
    [
      "file:///Users/mac-user/wireframes/new%20tab.html?frame=3",
      "file:///Users/mac-user/wireframes/new%20tab.html?frame=3",
      "/Users/mac-user/wireframes/new tab.html?frame=3",
    ],
    [
      "file:///Users/mac-user/My%",
      "file:///Users/mac-user/My%",
      "/Users/mac-user/My%",
    ],
    [
      "view-source:https://www.example.com/a",
      "view-source:https://www.example.com/a",
      "view-source:example.com/a",
    ],
    [
      "view-source:example.com",
      "view-source:https://example.com/",
      "view-source:example.com",
    ],
  ])("reads %s as an address", (words, url, shown) => {
    expect(typedAddress(words)).toEqual({ kind: "page", shown, url });
  });

  it.each([
    ["node.js", "http://node.js/", "node.js"],
    ["foo.zzzzz", "http://foo.zzzzz/", "foo.zzzzz"],
    ["node.js/docs", "http://node.js/docs", "node.js/docs"],
    ["raspberrypi.local", "http://raspberrypi.local/", "raspberrypi.local"],
  ])("doubts the host of %s", (words, url, shown) => {
    expect(typedAddress(words)).toEqual({
      doubt: "host",
      kind: "page",
      shown,
      url,
    });
  });

  it.each([
    ["ftp://example.com", "ftp://example.com/"],
    ["chrome://extensions", "chrome://extensions"],
  ])("doubts the scheme of %s", (words, url) => {
    expect(typedAddress(words)).toEqual({
      doubt: "scheme",
      kind: "page",
      shown: words,
      url,
    });
  });

  it.each([
    ["instrument://chat/2026-10-01-roofer"],
    ["  instrument://settings/general  "],
    ["instrument://file/Users/mac-user/Documents/"],
  ])("reads %s as the app's own address", (words) => {
    expect(typedAddress(words)).toEqual({
      address: words.trim(),
      kind: "app",
    });
  });

  it.each([
    [""],
    ["hello"],
    ["git"],
    ["v1.2"],
    ["Compare zendesk.com/pricing with our plans"],
    ["example.com please"],
    ["someone@example.com"],
    ["mailto:someone@example.com"],
    ["view-source:"],
    ["view-source:ftp://example.com"],
    ["view-source:node.js"],
    ["view-source:file:///tmp/a.html"],
    ["https://"],
    ["instrument://chat/2026-10-01-roofer and more"],
  ])("reads %j as no address", (words) => {
    expect(typedAddress(words)).toBeUndefined();
  });
});
