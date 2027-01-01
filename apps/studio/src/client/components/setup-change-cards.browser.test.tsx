import { page } from "vitest/browser";
import { describe, expect, it, vi } from "vitest";

import { renderInBrowser } from "../../tests/render-browser";
import { MemoryChangesCard, SkillChangesCard } from "./setup-change-cards";
import { SetupChangesNote } from "./setup-changes-note";

const { undoChanges } = vi.hoisted(() => ({
  undoChanges: vi.fn(() => Promise.resolve({ skipped: 0, undone: 2 })),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    utils: { openExternalLink: { mutationOptions: () => ({}) } },
    workspace: {
      memory: { undoChanges: { call: undoChanges } },
      skill: {
        list: {
          queryOptions: () => ({
            queryFn: () => [],
            queryKey: ["skills"],
          }),
        },
      },
    },
  }),
}));

const memories = [
  {
    change: "added" as const,
    kind: "memory" as const,
    memory: { after: "Quote list prices billed annually.", before: null },
    name: "quote-annual-prices",
  },
  {
    change: "removed" as const,
    kind: "memory" as const,
    memory: { after: null, before: "Never offer more than 10% off." },
    name: "discount-rule",
  },
];

describe("MemoryChangesCard", () => {
  it("says what each memory says now, and undoes them", async () => {
    const { container } = await renderInBrowser(
      <MemoryChangesCard changes={memories} />,
    );
    const rows = () =>
      [...container.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows()).toEqual([
      "Quote annual pricesSaved: “Quote list prices billed annually.”",
      "Discount ruleForgotten: “Never offer more than 10% off.”",
    ]);
    await expect.element(page.getByText("Changed 2 memories")).toBeVisible();
    await page.getByRole("button", { name: "Undo" }).click();
    await expect.element(page.getByText("Undone")).toBeVisible();
    expect(undoChanges).toHaveBeenCalledWith({
      changes: memories.map(({ memory, name }) => ({ memory, name })),
    });
  });

  it("has no Undo for memories written by hand", async () => {
    await renderInBrowser(
      <MemoryChangesCard
        changes={[{ change: "added", kind: "memory", name: "by-hand" }]}
      />,
    );
    await expect.element(page.getByText("Saved a memory")).toBeVisible();
    expect(page.getByRole("button", { name: "Undo" }).query()).toBeNull();
  });
});

describe("SkillChangesCard", () => {
  it("names each skill by its slash form, with no Undo", async () => {
    const { container } = await renderInBrowser(
      <SkillChangesCard
        changes={[
          { change: "added", kind: "skill", name: "price-check" },
          { change: "changed", kind: "skill", name: "pricing-faq" },
        ]}
      />,
    );
    expect(
      [...container.querySelectorAll("li")].map((row) => row.textContent),
    ).toEqual(["/price-checkCreated", "/pricing-faqUpdated"]);
    expect(page.getByRole("button", { name: "Undo" }).query()).toBeNull();
  });
});

describe("SetupChangesNote", () => {
  it("sets its cards a box's gap apart", async () => {
    const { container } = await renderInBrowser(
      <SetupChangesNote
        changes={[
          ...memories,
          { change: "added", kind: "skill", name: "price-check" },
        ]}
      />,
    );
    const [first, second] = [...container.querySelectorAll(".chat-box")].map(
      (box) => box.getBoundingClientRect(),
    );
    expect((second?.top ?? 0) - (first?.bottom ?? 0)).toBe(8);
  });

  it("draws nothing for an app, so its row takes no room", async () => {
    const { container } = await renderInBrowser(
      <div data-testid="row">
        <SetupChangesNote
          changes={[{ change: "added", kind: "app", name: "notion" }]}
        />
      </div>,
    );
    expect(
      container.querySelector("[data-testid=row]")?.childElementCount,
    ).toBe(0);
  });

  it("says what a new skill is for and what changed in another", async () => {
    const { container } = await renderInBrowser(
      <SkillChangesCard
        changes={[
          {
            change: "added",
            kind: "skill",
            name: "price-check",
            skill: { description: "Compares prices at three mills." },
          },
          {
            change: "changed",
            kind: "skill",
            name: "pricing-faq",
            skill: {
              edits: [
                { after: "Quote **annual** prices.", before: "Quote prices." },
                { before: "Ask first." },
                { after: "Two." },
                { after: "Three." },
              ],
              moreEdits: 2,
            },
          },
          {
            change: "changed",
            kind: "skill",
            name: "tidy",
            skill: { edits: [] },
          },
        ]}
      />,
    );
    const rows = () =>
      [...container.querySelectorAll("li")].map((row) => row.textContent);
    expect(rows()).toEqual([
      "/price-checkCreated: Compares prices at three mills.",
      "/pricing-faqQuote prices. Quote annual prices.Ask first.Two.Show 3 more",
      "/tidyUpdated its other files",
    ]);
    expect(container.querySelector("del")?.textContent).toBe("Quote prices.");
    await page.getByRole("button", { name: "Show 3 more" }).click();
    expect(rows()[1]).toBe(
      "/pricing-faqQuote prices. Quote annual prices.Ask first.Two.Three.And 2 more changes",
    );
  });
});
