import { afterEach, describe, expect, it, vi } from "vitest";

import { getAppCatalog, isOfferedOn } from "./catalog";
import { searchAppCatalogByMeaning } from "./catalog-by-meaning";

const asked = vi.hoisted(() => ({
  bodies: [] as { questions: Record<string, unknown> }[],
  refuseOver: Number.POSITIVE_INFINITY,
  refuseWith: undefined as string | undefined,
}));
vi.mock("../decision-model", () => ({
  askDecisionModel: ({
    body,
  }: {
    body: { questions: Record<string, unknown> };
  }) => {
    asked.bodies.push(body);
    const slugs = Object.keys(body.questions);
    if (
      slugs.length > asked.refuseOver ||
      (asked.refuseWith !== undefined && slugs.includes(asked.refuseWith))
    ) {
      return Promise.reject(
        new Error("The model could not accept this request."),
      );
    }
    return Promise.resolve({
      ms: 1,
      provider: "test",
      response: {
        answers: Object.fromEntries(
          slugs.map((slug) => [
            slug,
            {
              noul: slug === "netflix" ? 0.95 : slug === "hulu" ? 0.9 : 0.1,
              type: "noul",
            },
          ]),
        ),
        model: "test",
      },
    });
  },
}));

describe("searchAppCatalogByMeaning", () => {
  afterEach(() => {
    asked.bodies = [];
    asked.refuseOver = Number.POSITIVE_INFINITY;
    asked.refuseWith = undefined;
  });

  it("asks about every service a person browses, in requests the model accepts", async () => {
    // What the model was seen to refuse: one request for the whole directory.
    asked.refuseOver = 500;
    const found = await searchAppCatalogByMeaning("watch movies tonight", {
      activity: { purpose: "app-search", surface: "apps" },
      configs: [],
      hosted: {},
    });

    expect(found.map((entry) => entry.slug)).toEqual(["netflix", "hulu"]);
    expect(asked.bodies.length).toBeGreaterThan(1);
    const about = asked.bodies.flatMap((body) => Object.keys(body.questions));
    expect(about.toSorted()).toEqual(
      getAppCatalog()
        .filter((entry) => entry.tier !== "hidden" && isOfferedOn(entry))
        .map((entry) => entry.slug)
        .toSorted(),
    );
  });

  it("offers what the parts that answered found when one part fails", async () => {
    const browsed = getAppCatalog().filter(
      (entry) => entry.tier !== "hidden" && isOfferedOn(entry),
    );
    const first = browsed[0]?.slug ?? "";
    asked.refuseWith = first;
    const found = await searchAppCatalogByMeaning("watch movies tonight", {
      activity: { purpose: "app-search", surface: "apps" },
      configs: [],
      hosted: {},
    });

    const failed = new Set(
      asked.bodies
        .map((body) => Object.keys(body.questions))
        .find((slugs) => slugs.includes(first)),
    );
    expect(failed.size).toBeGreaterThan(0);
    expect(found.map((entry) => entry.slug)).toEqual(
      ["netflix", "hulu"].filter((slug) => !failed.has(slug)),
    );
  });
});
