import { afterEach, describe, expect, it } from "vitest";

import { forgetApps, seedApp } from "../../test/helpers/seed-app";
import {
  accountLooks,
  accountPictureSource,
  forgetSharedLook,
  setAccountLook,
} from "./account-look";
import { AppSlugSchema } from "./manifest";
import { createMemoryAppsConfig } from "./memory-config";
import { appKey, appsStore, listApps, loadApp, removeApp } from "./store";

const apps = createMemoryAppsConfig();

const MAIL = AppSlugSchema.parse("gmail");
const SECOND_MAIL = AppSlugSchema.parse("gmail-2");
const CALENDAR = AppSlugSchema.parse("google-calendar");
const SLACK = AppSlugSchema.parse("slack");

const picture = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"></svg>',
);

afterEach(async () => {
  await forgetApps();
});

async function seedGoogle(slug: string, account: string) {
  const isMail = slug.startsWith("gmail");
  await seedApp(slug, {
    name: isMail ? "Gmail" : "Google Calendar",
    setup: {
      account,
      service: isMail ? "gmail" : "google-calendar",
      type: "web",
      url: isMail
        ? "https://mail.google.com/mail/"
        : "https://calendar.google.com/calendar/",
    },
  });
}

async function seedSlack() {
  await seedApp("slack", {
    name: "Slack",
    setup: { service: "slack", type: "web", url: "https://app.slack.com/" },
  });
}

async function looks() {
  const { apps: present } = await listApps();
  return Object.fromEntries(await accountLooks(apps, present));
}

describe("setAccountLook", () => {
  it("keeps the mark through a rename, and the name through a new mark", async () => {
    await seedSlack();
    await setAccountLook(apps, SLACK, {
      mark: { bytes: picture, type: "picture" },
    });
    await setAccountLook(apps, SLACK, { name: " Harbor  Desk " });

    const renamed = (await looks()).slack;
    expect(renamed).toMatchObject({
      mark: { type: "picture" },
      name: "Harbor Desk",
    });
    expect(renamed?.picture?.bytes).toEqual(Buffer.from(picture));

    await setAccountLook(apps, SLACK, { mark: { emoji: "🏡", type: "emoji" } });
    expect((await looks()).slack).toEqual({
      mark: { emoji: "🏡", type: "emoji" },
      name: "Harbor Desk",
    });
    expect((await appsStore()).get("account-picture/slack")).toBeUndefined();
  });

  it("leaves the app's own record as it was, for the builds that know nothing of looks", async () => {
    await seedSlack();
    const before = (await appsStore()).get(appKey(SLACK));
    await setAccountLook(apps, SLACK, { mark: { type: "none" }, name: "Work" });

    expect((await appsStore()).get(appKey(SLACK))).toEqual(before);
  });

  it("gives each account's icon a color of its own", async () => {
    await seedGoogle("gmail", "sam@harbordesk.example");
    await seedGoogle("gmail-2", "sam@northwind.example");
    await setAccountLook(apps, MAIL, {
      mark: { icon: "briefcase", type: "icon" },
    });
    await setAccountLook(apps, SECOND_MAIL, {
      mark: { icon: "house", type: "icon" },
    });

    const { gmail, "gmail-2": second } = await looks();
    expect(gmail?.mark?.type === "icon" && gmail.mark.color).not.toBe(
      second?.mark?.type === "icon" && second.mark.color,
    );
  });

  it("refuses an icon it does not have", async () => {
    await seedSlack();
    await expect(
      setAccountLook(apps, SLACK, { mark: { icon: "no-such", type: "icon" } }),
    ).rejects.toThrow("no-such");
  });
});

describe("a Google account", () => {
  it("looks the same in every app signed in to it, and not in another account's", async () => {
    await seedGoogle("gmail", "sam@harbordesk.example");
    await seedGoogle("gmail-2", "sam@northwind.example");
    await seedGoogle("google-calendar", "Sam@HarborDesk.example");
    await setAccountLook(apps, MAIL, { name: "Harbor Desk" });

    expect(await looks()).toEqual({
      gmail: { name: "Harbor Desk" },
      "google-calendar": { name: "Harbor Desk" },
    });
  });

  it("is forgotten with the last app of it", async () => {
    await seedGoogle("gmail", "sam@harbordesk.example");
    await seedGoogle("google-calendar", "sam@harbordesk.example");
    await setAccountLook(apps, MAIL, { name: "Harbor Desk" });

    await forgetSharedLook(apps, MAIL);
    await removeApp(MAIL);
    expect(await looks()).toEqual({
      "google-calendar": { name: "Harbor Desk" },
    });

    await forgetSharedLook(apps, CALENDAR);
    await removeApp(CALENDAR);
    await seedGoogle("gmail", "sam@harbordesk.example");
    expect(await looks()).toEqual({});
  });
});

it("is not taken up by an app set up again after a build that knew nothing of it removed the app", async () => {
  await seedSlack();
  await setAccountLook(apps, SLACK, { name: "Harbor Desk" });
  // That build deletes the app's record and leaves the look beside it.
  const store = await appsStore();
  await store.apply([{ key: appKey(SLACK), t: "del" }]);
  await seedSlack();

  expect(await looks()).toEqual({});

  await setAccountLook(apps, SLACK, { name: "Northwind" });
  expect(await looks()).toEqual({ slack: { name: "Northwind" } });
});

describe("accountPictureSource", () => {
  it.each([
    [
      "a name the service has a picture at",
      "github",
      "octocat",
      { picture: "https://github.com/octocat.png?size=128" },
    ],
    [
      "a work email",
      "slack",
      "sam@harbordesk.example",
      { site: "https://harbordesk.example" },
    ],
    ["a personal email", "slack", "sam@gmail.com", undefined],
    ["a workspace's name", "slack", "Harbor Desk", undefined],
  ])("%s", async (_, service, label, source) => {
    await seedApp(service, {
      name: service,
      setup: { service, type: "web", url: `https://${service}.com/` },
    });
    const app = (await loadApp(service))._unsafeUnwrap();
    expect(accountPictureSource(app, label)).toEqual(source);
  });
});
