import { describe, expect, it } from "vitest";

import { isWordsValue, parseNumbers } from "./parse-numbers";

describe("parseNumbers shares", () => {
  it.each([
    ["Saved: $4,200 of $10,000 (by June)", 0.42],
    ["Saved: $4,200 (of $10,000)", 0.42],
    ["Storage: 412 GB of 1 TB", 0.412],
    ["Steps today: 7,850 of 10,000", 0.785],
    ["Raised: $12k of $10k", 1],
    ["Saved: $4,200 of €10,000", undefined],
    ["Storage: 412 GB of 2 hrs", undefined],
    ["Monthly payment: $2,377 (principal and interest)", undefined],
  ])("reads %s", (line, share) => {
    expect(parseNumbers(line).figures[0]?.share).toBe(share);
  });
});

describe("parseNumbers signs", () => {
  it.each([
    ["a hyphen", "Deductible: -$1,240", "−$1,240"],
    ["a minus sign", "Deductible: −$1,240", "−$1,240"],
    ["a spaced minus", "Fees: − $45", "−$45"],
    ["a bold bullet", "- **Change:** -$2,980", "−$2,980"],
    ["parentheses", "Refund owed: ($1,240)", "($1,240)"],
    ["a percent", "Margin: -4%", "−4%"],
    ["a plus", "Sales: +12%", "+12%"],
  ])("keeps the sign written as %s", (_name, line, value) => {
    expect(parseNumbers(line).figures[0]?.value).toBe(value);
  });

  it("keeps the sign with a note after the value", () => {
    expect(
      parseNumbers("Depreciation: -$1,830 (paid once the work is done)")
        .figures[0],
    ).toMatchInlineSnapshot(`
      {
        "label": "Depreciation",
        "note": "paid once the work is done",
        "value": "−$1,830",
      }
    `);
  });
});

describe("parseNumbers", () => {
  it("reads figures, their notes, and keeps what is not one", () => {
    expect(
      parseNumbers(
        "Revenue: $48,200 (up 12% from Q2)\n- **Clients:** 7\n**Rate**: 6.125%\nClosing costs: $4,980 — the highest\nA line that is no figure",
      ),
    ).toMatchInlineSnapshot(`
      {
        "figures": [
          {
            "label": "Revenue",
            "note": "up 12% from Q2",
            "value": "$48,200",
          },
          {
            "label": "Clients",
            "value": "7",
          },
          {
            "label": "Rate",
            "value": "6.125%",
          },
          {
            "label": "Closing costs",
            "note": "the highest",
            "value": "$4,980",
          },
        ],
        "rest": [
          "A line that is no figure",
        ],
      }
    `);
  });
});

describe("isWordsValue", () => {
  it.each([
    ["$2,734", false],
    ["6.125%", false],
    ["31 months", false],
    ["August", false],
    ["$1.2M per year", false],
    ["about $0.19 per kWh every month", true],
    ["about a third", true],
    ["In unit", true],
    ["**Lakeview Bank**", true],
  ])("reads %s as words: %s", (value, expected) => {
    expect(isWordsValue(value)).toBe(expected);
  });

  it.each([
    ["Total interest: $475,700 over 30 years", "$475,700", "over 30 years"],
    ["Usage: 9,284 kWh across the year", "9,284 kWh", "across the year"],
    ["Growth: 12% since last spring", "12%", "since last spring"],
  ])("sets the words after a figure under it: %s", (line, value, note) => {
    expect(parseNumbers(line).figures[0]).toEqual({
      label: line.slice(0, line.indexOf(":")),
      note,
      value,
    });
  });

  it.each([
    [
      "words after it lead the note in brackets",
      "Money in: about $4,200 a month ($3,100 to $5,600)",
      { note: "a month ($3,100 to $5,600)", value: "~$4,200" },
    ],
    [
      "a word that bounds it stays as written",
      "Saved: Up to $900",
      { value: "Up to $900" },
    ],
    [
      "one short word stays with its figure",
      "Term: 31 months",
      { value: "31 months" },
    ],
    [
      "a range is one figure",
      "Rent: $1,400 to $1,800",
      { value: "$1,400 to $1,800" },
    ],
  ])("finds the figure in a phrase: %s", (_name, line, figure) => {
    expect(parseNumbers(line).figures[0]).toEqual({
      label: line.slice(0, line.indexOf(":")),
      ...figure,
    });
  });

  it("marks a value with no figure to set large as words", () => {
    expect(
      parseNumbers("Share: about a third of income\nUsage: 9,284 kWh").figures,
    ).toMatchInlineSnapshot(`
      [
        {
          "isWords": true,
          "label": "Share",
          "value": "about a third of income",
        },
        {
          "label": "Usage",
          "value": "9,284 kWh",
        },
      ]
    `);
  });
});
