import { describe, expect, it } from "vitest";

import { getAppCatalog } from "./catalog";
import { type AppManifest, AppSlugSchema } from "./manifest";
import { suggestableSite } from "./suggestion";

const web = (url: string): AppManifest => ({ type: "web", url });
const site = (slug: string, manifest: AppManifest, name = "Our app") =>
  suggestableSite({ manifest, name, slug: AppSlugSchema.parse(slug) });

describe("suggestableSite", () => {
  it.each([
    [
      "casebook",
      web("https://app.casebook.example.com/nc/"),
      "app.casebook.example.com",
    ],
    [
      "casebook",
      {
        auth: { kind: "oauth" },
        type: "mcp",
        url: "https://mcp.casebook.example.com/mcp",
      } satisfies AppManifest,
      "casebook.example.com",
    ],
    // Listed, by its slug or by its address.
    ["linear", web("https://linear.app"), undefined],
    ["our-issues", web("https://linear.app"), undefined],
    ["twitter", web("https://twitter.com"), undefined],
    // Co-ops share a vendor's site, each listed or not by its own host on it.
    ["our-co-op", web("https://mtemc.smarthub.coop/ui/"), undefined],
    ["our-co-op", web("https://city.smarthub.coop/ui/"), "city.smarthub.coop"],
    // Only this computer or its network reaches it.
    ["wiki", web("https://wiki/home"), undefined],
    ["nas", web("https://nas.local"), undefined],
    ["router", web("https://192.168.1.1"), undefined],
    ["box", web("https://203.0.113.7"), undefined],
    ["six", web("https://[2001:db8::1]"), undefined],
  ])("%s at %o: %s", (slug, manifest, host) => {
    expect(site(slug, manifest)).toBe(host);
  });

  it("takes an app by a listed one's name as listed, wherever it is", () => {
    const elsewhere = web("https://linear-login.example.com");
    expect(site("our-issues", elsewhere, "linear")).toBeUndefined();
    expect(site("our-issues", elsewhere)).toBe("linear-login.example.com");
  });

  it("takes any address on a listed app's site as listed", () => {
    // Each address is checked against the whole directory, so a set number of
    // entries keeps the time from growing with its square.
    const catalog = getAppCatalog();
    const step = Math.floor(catalog.length / 25);
    const some = catalog.filter((_, index) => index % step === 0);
    const suggested = some.flatMap(({ domain }) =>
      ["", "www.", "app.", "api.", "acme."].filter(
        (prefix) =>
          site("our-app", web(`https://${prefix}${domain}`)) !== undefined,
      ),
    );
    expect(some.length).toBeGreaterThan(20);
    expect(suggested).toEqual([]);
  });
});
