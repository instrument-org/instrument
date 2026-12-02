import { APP_CATEGORY_IDS } from "@instrument-org/shared/app-directory";
import { describe, expect, it } from "vitest";

import {
  appCategoryGroups,
  appsPartLabel,
  appsPartOf,
  appsPartOfHref,
} from "./apps-parts";

describe("appsPartOf", () => {
  it.each([
    ["shopping", "shopping"],
    ["ready", "ready"],
    ["yours", "yours"],
    ["nothing-the-page-has", undefined],
    ["", undefined],
    [null, undefined],
    [undefined, undefined],
  ])("reads %s as %s", (value, part) => {
    expect(appsPartOf(value)).toBe(part);
  });

  it("reads the part off an Apps address", () => {
    expect(appsPartOfHref("/apps?show=travel")).toBe("travel");
    expect(appsPartOfHref("/apps")).toBeUndefined();
    expect(appsPartOfHref("/apps?show=nope")).toBeUndefined();
  });
});

describe("appsPartLabel", () => {
  it("names a category as the directory does, and each list by its heading", () => {
    expect(appsPartLabel("food")).toBe("Food & groceries");
    expect(appsPartLabel("ai")).toBe("AI");
    expect(appsPartLabel("ready")).toBe("Ready to set up");
    expect(appsPartLabel("yours")).toBe("Your apps");
  });
});

describe("appCategoryGroups", () => {
  it("puts every category under one group, the shared ones first", () => {
    const groups = appCategoryGroups();
    expect(groups.map((group) => group.label)).toEqual([
      "Work & productivity",
      "Personal",
      "Business",
    ]);
    expect(groups.flatMap((group) => group.categories).toSorted()).toEqual(
      APP_CATEGORY_IDS.toSorted(),
    );
    expect(groups[0]?.categories).toEqual(["mail", "calendar", "notes"]);
    expect(groups[1]?.categories[0]).toBe("ai");
  });

  it("leaves out a group none of the categories given is in", () => {
    expect(appCategoryGroups(["shopping", "developer"])).toEqual([
      { categories: ["shopping"], label: "Personal" },
      { categories: ["developer"], label: "Business" },
    ]);
  });
});
