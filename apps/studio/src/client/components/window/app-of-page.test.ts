import { describe, expect, it } from "vitest";

import { appsOfPage, type SiteApp } from "./app-visits";

const app = (slug: string, ...sites: string[]): SiteApp => ({
  name: slug,
  site: sites[0],
  sites,
  slug,
});

const APPS = [
  app("google", "https://google.com"),
  app("drive", "https://drive.google.com"),
  app("gmail", "https://gmail.com", "https://mail.google.com"),
  app("notion", "https://www.notion.so"),
  app("notes"),
  app("home", "http://192.168.1.20:8123"),
  app("gmail-work", "https://gmail.com", "https://mail.google.com"),
];

describe("the app a page is on the site of", () => {
  it.each([
    ["https://drive.google.com/drive/my-drive", ["drive"]],
    ["https://mail.google.com/mail/u/0", ["gmail", "gmail-work"]],
    ["https://docs.google.com/document", ["google"]],
    ["https://notion.so/page", ["notion"]],
    ["https://notnotion.so", []],
    ["http://192.168.1.20:8123/lovelace", ["home"]],
    // Another service on the same machine.
    ["http://192.168.1.20:5000/", []],
    ["about:blank", []],
  ])("%s is %j", (url, slugs) => {
    expect(appsOfPage(url, APPS).map(({ slug }) => slug)).toEqual(slugs);
  });
});
