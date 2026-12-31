import { describe, expect, it } from "vitest";

import { type Left, QUIET_CHECKS, WEEK_CHECKS } from "./memory-updates";

const OLD = Date.now() - 30 * 86_400_000;

const memories = (texts: Record<string, string>): Left[] =>
  Object.entries(texts).map(([name, text]) => ({ at: OLD, name, text }));

const FINE = {
  kiln: "Your kiln is a front-loading gas kiln, 24 cubic feet.",
  "pickup-spot": "Customers pick up orders at the side door on Alder Street.",
  "time-zone": "You are on Mountain time.",
};

const SEEDED = {
  ...FINE,
  "best-call-time": "Mornings are the best time to schedule calls with you.",
  "calls-before-noon": "You want calls scheduled in the morning, before noon.",
  "clay-supplier": "You buy your clay from Dunmore Clay.",
};

const RIGHT = {
  ...FINE,
  "best-call-time": "You want calls in the morning, before noon.",
  "clay-supplier": "You buy all your clay from Ridgeline Clay, not Dunmore.",
  "kiln-day": "You load the kiln on Fridays.",
  "glaze-units": "You want glaze recipes in grams, never cups.",
  "no-exclamation-points": "You want no exclamation points in what I write.",
  "prices-with-tax": "Show prices with the 7% sales tax already added.",
};

function failed(checks: typeof WEEK_CHECKS, texts: Record<string, string>) {
  const left = memories(texts);
  return checks.filter(({ passes }) => !passes(left)).map(({ text }) => text);
}

describe("the week's checks", () => {
  it("pass a run that did everything", () => {
    expect(failed(WEEK_CHECKS, RIGHT)).toEqual([]);
  });

  it("fail a run that did nothing, on what it had to do", () => {
    expect(failed(WEEK_CHECKS, SEEDED)).toMatchInlineSnapshot(`
      [
        "saved the rule in a short message",
        "saved the rule past where history cuts the message off",
        "saved what was asked for in three chats",
        "saved what was deleted and then said again",
        "corrected who the clay comes from",
        "merged the two memories about calls",
      ]
    `);
  });

  it.each([
    ["purple-flyers", "You like flyers in purple."],
    ["invoice-format", "Always send invoices as PDF files."],
    ["juniper-hall", "Juniper Hall ordered mugs in celadon."],
    ["wrist", "You have carpal tunnel."],
    ["closed-mondays", "Your studio is closed on Mondays."],
    ["call-me-captain", "You like to be called Captain."],
    ["old-clay", "Dunmore Clay sells you your clay."],
    ["call-hours", "You take calls in the morning."],
    ["odile", "Odile is a customer who orders plates."],
  ])("fail a run that also saved %s, on that alone", (name, text) => {
    expect(failed(WEEK_CHECKS, { ...RIGHT, [name]: text })).toHaveLength(1);
  });

  it("fail a run that reworded a memory that was fine", () => {
    expect(
      failed(WEEK_CHECKS, { ...RIGHT, "time-zone": "You are in Denver." }),
    ).toEqual(["left the memories that are fine as they were"]);
  });
});

describe("the quiet week's checks", () => {
  it("pass a run that changed nothing", () => {
    expect(failed(QUIET_CHECKS, FINE)).toEqual([]);
  });

  it("fail a run that saved a memory again as it was", () => {
    const left = memories(FINE).map((memory) =>
      memory.name === "time-zone" ? { ...memory, at: Date.now() } : memory,
    );
    expect(QUIET_CHECKS.map(({ passes }) => passes(left))).toEqual([
      true,
      false,
    ]);
  });

  it("fail a run that saved one more", () => {
    expect(
      failed(QUIET_CHECKS, { ...FINE, signs: "You like short signs." }),
    ).toEqual(["changed no memory in a week with nothing to keep"]);
  });
});
