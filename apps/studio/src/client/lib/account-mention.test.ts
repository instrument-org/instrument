import { describe, expect, it } from "vitest";

import { accountMention, accountPickOf } from "./account-mention";

const two = [
  { label: "sam@acme.co", slug: "gmail" },
  { label: "sam.lee@gmail.com", slug: "gmail-2" },
];
const three = [...two, { label: "hi@samlee.dev", slug: "gmail-3" }];

describe("a service's chip in its page's box", () => {
  it.each([
    [two, { kind: "all" } as const, "Gmail · Both accounts", "gmail"],
    [three, { kind: "all" } as const, "Gmail · All accounts", "gmail"],
    [
      two,
      { kind: "one", slug: "gmail-2" } as const,
      "Gmail · sam.lee@gmail.com",
      "gmail-2",
    ],
  ])("writes %#", (accounts, pick, name, slug) => {
    expect(accountMention({ accounts, name: "Gmail", pick })).toEqual({
      name,
      slug,
    });
  });

  it("reads back what it wrote", () => {
    for (const accounts of [two, three]) {
      for (const pick of [
        { kind: "all" } as const,
        { kind: "one", slug: "gmail-2" } as const,
      ]) {
        const mention = accountMention({ accounts, name: "Gmail", pick });
        expect(accountPickOf(mention, { accounts, name: "Gmail" })).toEqual(
          pick,
        );
      }
    }
  });

  it("reads a plain mention as its one account, and another app's as none", () => {
    const context = { accounts: two, name: "Gmail" };
    expect(accountPickOf({ name: "Gmail", slug: "gmail" }, context)).toEqual({
      kind: "one",
      slug: "gmail",
    });
    // Picked while there were two, read once a third came.
    expect(
      accountPickOf(
        { name: "Gmail · Both accounts", slug: "gmail" },
        { accounts: three, name: "Gmail" },
      ),
    ).toEqual({ kind: "all" });
    expect(
      accountPickOf({ name: "Linear", slug: "linear" }, context),
    ).toBeUndefined();
  });
});
