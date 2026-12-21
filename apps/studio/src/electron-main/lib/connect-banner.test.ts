import { getAppCatalog } from "@instrument-org/workspace/electron";
import { describe, expect, it } from "vitest";

import {
  connectBannerEntry,
  connectBannerHostsOffering,
} from "./connect-banner";

const INTERCOM = "https://app.intercom.com/a/inbox";

/** The banner's service on Intercom's web app, as the directory ships it. */
function offered(
  options: Partial<Parameters<typeof connectBannerEntry>[0]> = {},
): string | undefined {
  return connectBannerEntry({
    address: INTERCOM,
    hostsShownOn: [],
    isOn: true,
    servicesWithApps: new Set(),
    ...options,
  })?.slug;
}

describe("connectBannerEntry", () => {
  it("offers the service whose web app the page is in", () => {
    expect(offered()).toBe("intercom");
  });

  it("offers nothing on a host it showed on, wherever on the host", () => {
    const hostsShownOn = ["app.intercom.com"];
    expect(offered({ hostsShownOn })).toBeUndefined();
    expect(
      offered({
        address: "https://app.intercom.com/a/apps/other/settings",
        hostsShownOn,
      }),
    ).toBeUndefined();
  });

  it("still offers on another host than the one it showed on", () => {
    expect(
      offered({
        address: "https://linear.app/acme/issue/ENG-1",
        hostsShownOn: ["app.intercom.com"],
      }),
    ).toBe("linear");
  });

  it("offers nothing while the person has it off", () => {
    expect(offered({ isOn: false })).toBeUndefined();
  });

  it("offers nothing for a service the workspace has an app of", () => {
    expect(
      offered({ servicesWithApps: new Set(["intercom"]) }),
    ).toBeUndefined();
  });

  it("offers a website the directory lists", () => {
    expect(offered({ address: "https://www.netflix.com/browse" })).toBe(
      "netflix",
    );
  });

  it("offers the service on the vendor's marketing site too", () => {
    expect(offered({ address: "https://www.intercom.com/" })).toBe("intercom");
  });
});

describe("connectBannerHostsOffering", () => {
  const HOSTS = [
    "app.intercom.com",
    "www.intercom.com",
    "linear.app",
    "docs.google.com",
    "www.netflix.com",
  ];

  /** The recorded hosts where the banner offers the directory's service. */
  function hostsOffering(slug: string): string[] {
    const entry = getAppCatalog().find((candidate) => candidate.slug === slug);
    if (entry === undefined) {
      throw new Error(`No ${slug} in the directory`);
    }
    return connectBannerHostsOffering({ entry, hosts: HOSTS });
  }

  it("finds every host the service is offered on, its web app and its site", () => {
    expect(hostsOffering("intercom")).toEqual([
      "app.intercom.com",
      "www.intercom.com",
    ]);
  });

  it("finds a host the service is offered on only within its web app", () => {
    expect(hostsOffering("google-sheets")).toEqual(["docs.google.com"]);
    expect(hostsOffering("google-docs")).toEqual(["docs.google.com"]);
  });

  it("finds a website's host from its root", () => {
    expect(hostsOffering("netflix")).toEqual(["www.netflix.com"]);
  });

  it("finds a known address on the local network, which its root over https isn't", () => {
    const [netflix] = getAppCatalog().filter(({ slug }) => slug === "netflix");
    if (netflix === undefined) {
      throw new Error("No netflix in the directory");
    }
    const entry = { ...netflix, addresses: ["http://server.local:8123"] };
    expect(
      connectBannerHostsOffering({
        catalog: [entry],
        entry,
        hosts: ["server.local", "other.local"],
      }),
    ).toEqual(["server.local"]);
  });

  it("finds no host of another service", () => {
    expect(hostsOffering("slack")).toEqual([]);
  });
});
