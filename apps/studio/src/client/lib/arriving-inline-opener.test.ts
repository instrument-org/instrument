import { describe, expect, it } from "vitest";

import {
  closeArrivingMarkdown,
  withoutArrivingInlineOpener,
} from "./arriving-inline-opener";

describe("withoutArrivingInlineOpener", () => {
  it.each([
    { block: "Then run `", shown: "Then run " },
    { block: "`", shown: "" },
    { block: "Use `a` and ``", shown: "Use `a` and " },
    { block: "**Run `", shown: "**Run " },
    { block: "Then run `pnpm fix`", shown: "Then run `pnpm fix`" },
    { block: "Then run `pnpm", shown: "Then run `pnpm" },
    { block: "Use ``a ` b``", shown: "Use ``a ` b``" },
    { block: "```", shown: "```" },
    { block: "```ts\nconst x = 1;\n```", shown: "```ts\nconst x = 1;\n```" },
    { block: "Then a **", shown: "Then a " },
    { block: "Then a *", shown: "Then a " },
    { block: "Then a _", shown: "Then a " },
    { block: "Then a ~~", shown: "Then a " },
    { block: "One.\n**", shown: "One.\n" },
    { block: "Then a **bold**", shown: "Then a **bold**" },
    { block: "Then a **bold*", shown: "Then a **bold*" },
    { block: "snake_", shown: "snake_" },
    { block: "About ~", shown: "About ~" },
    { block: "See **[", shown: "See " },
    { block: "See [**", shown: "See " },
    { block: "See ~~[", shown: "See " },
    { block: "An image ![", shown: "An image " },
    { block: "An image !", shown: "An image " },
    { block: "Wow!", shown: "Wow!" },
    { block: "Autolink <", shown: "Autolink " },
    { block: "See **[Lisbon]", shown: "See **[Lisbon" },
    { block: "See [a](b) and [x]", shown: "See [a](b) and [x" },
    { block: "See [a](b)", shown: "See [a](b)" },
    { block: "Escaped \\]", shown: "Escaped \\]" },
  ])("shows $block as $shown", ({ block, shown }) => {
    expect(withoutArrivingInlineOpener(block)).toBe(shown);
  });
});

describe("closeArrivingMarkdown", () => {
  it.each([
    { text: "See **[Lisbon", closed: "See **Lisbon**" },
    { text: "See **[Lisbon](https://exa", closed: "See **Lisbon**" },
    { text: "**Run `pnpm", closed: "**Run `pnpm`**" },
    { text: "- **Item\n", closed: "- **Item**\n" },
    { text: "Then run `pnpm", closed: "Then run `pnpm`" },
  ])("closes $text as $closed", ({ closed, text }) => {
    expect(closeArrivingMarkdown(text)).toBe(closed);
  });
});
