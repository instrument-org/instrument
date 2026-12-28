import { expect, it } from "vitest";

import { pastedTextLabel } from "./pasted-text-label";

const lines = (count: number) => "\nmore".repeat(count);

it.each([
  {
    paste: `Hi Sam,\r\n\r\n  Thanks for\tsending over the revised quote.${lines(14)}`,
    says: "Hi Sam, Thanks for sending over… · 17 lines",
    why: "line breaks and runs of whitespace read as one space",
  },
  {
    paste: "a\nb\n\n\n\n\n\n\n\n\n\n\n",
    says: "a b · 12 lines",
    why: "a paste that fits has no ellipsis",
  },
  {
    paste: `https://maps.example.com/embed?layers=${"x".repeat(2362)}`,
    says: "https://maps.example.com… · 2,400 characters",
    why: "one word longer than the room is cut inside it, and one line counts characters",
  },
  {
    paste: `See ${"x".repeat(100)}${lines(12)}`,
    says: `See ${"x".repeat(29)}… · 13 lines`,
    why: "a short word ahead of a long one does not stand alone",
  },
  {
    paste: `export function PricingTable({ plans }) {${lines(85)}`,
    says: "export function PricingTable… · 86 lines",
    why: "marks before the cut go with it",
  },
  {
    paste: `\n\n====\n\n---- Forwarded message ----${lines(12)}`,
    says: "Forwarded message ---- more more… · 17 lines",
    why: "starts at the first line with words, past the dashes ahead of them",
  },
  {
    paste: `│ - [ ] ¿Qué falta?${" ".repeat(3)}${lines(12)}`,
    says: "¿Qué falta? more more more more… · 13 lines",
    why: "a mark against the first word stays",
  },
  {
    paste: `## Plan\n\n- **Fly** to [Oslo](https://example.com/oslo)${lines(12)}`,
    says: "Plan Fly to Oslo more more more… · 15 lines",
    why: "words without their Markdown marks",
  },
  {
    paste: `def run(*args, **kwargs):${lines(12)}`,
    says: "def run(*args, **kwargs): more… · 13 lines",
    why: "stars in code that enclose nothing stay",
  },
  {
    paste: `Привет, это письмо о новой смете и сроках${lines(12)}`,
    says: "Привет, это письмо о новой смете… · 13 lines",
    why: "words in any script",
  },
  {
    paste: `🎉🎉 1${"👨‍👩‍👧‍👦".repeat(40)}${lines(12)}`,
    says: `🎉🎉 1${"👨‍👩‍👧‍👦".repeat(29)}… · 13 lines`,
    why: "an emoji is one character, never split",
  },
  {
    paste: `${"नि".repeat(40)}${lines(12)}`,
    says: `${"नि".repeat(33)}… · 13 lines`,
    why: "a combined character is never split",
  },
  {
    paste: Array.from({ length: 14 }, () => "+-----+-----+").join("\n"),
    says: "undefined · 14 lines",
    why: "no letter or number, no words",
  },
])("$why", ({ paste, says }) => {
  const { count, words } = pastedTextLabel(paste);
  expect(`${words} · ${count}`).toBe(says);
});
