import { describe, expect, it } from "vitest";

import { pageStandingOf } from "./page-standing";

const raw = (over: object = {}) => ({
  address: "https://shop.example.com/login",
  document: 1,
  fields: [
    { filled: true, label: "Password", type: "password" },
    { label: "Sign in", type: "button" },
  ],
  text: "Sign in\nResend the code in 29s",
  title: "Sign in",
  ...over,
});
const standing = (over?: object) =>
  pageStandingOf([{ origin: "https://shop.example.com", raw: raw(over) }]);

describe("pageStandingOf", () => {
  it("says which fields are filled, and what a frame shows", () => {
    expect(
      pageStandingOf([
        { origin: "https://shop.example.com", raw: raw() },
        {
          origin: "https://bank.example.com",
          raw: raw({ fields: [], text: "Approve this payment" }),
        },
        { origin: "https://ads.example.com", raw: null },
      ])?.words,
    ).toMatchInlineSnapshot(`
      "Address: https://shop.example.com/login
      Title: Sign in
      Sign in
      Resend the code in 29s
      [password field] Password: filled
      [button] Sign in
      [in a frame from bank.example.com]
      Approve this payment"
    `);
  });

  it("keeps its mark through a countdown and typing, and changes it with the words", () => {
    const typedAndTicked = standing({
      fields: [
        { filled: false, label: "Password", type: "password" },
        { label: "Sign in", type: "button" },
      ],
      text: "Sign in\nResend the code in 8s",
    });
    expect(typedAndTicked?.mark).toBe(standing()?.mark);
    expect(standing({ text: "Wrong password" })?.mark).not.toBe(
      standing()?.mark,
    );
  });

  it("cuts a long page to its start and its end", () => {
    const words = standing({ text: `top${"x".repeat(20_000)}end` })?.words;
    expect(words?.length).toBeLessThan(5500);
    expect(words).toContain("top");
    expect(words).toContain("end");
  });

  it("answers nothing for a page still loading", () => {
    expect(pageStandingOf([{ origin: "", raw: null }])).toBeUndefined();
  });
});
