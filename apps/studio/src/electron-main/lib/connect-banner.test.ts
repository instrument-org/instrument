import { describe, expect, it } from "vitest";

import { connectBannerEntry } from "./connect-banner";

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
