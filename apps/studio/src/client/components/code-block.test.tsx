import { describe, expect, it } from "vitest";

import { syntaxLanguage } from "@/shared/syntax-highlight";
import { renderWithProviders } from "@/tests/render";

import { CodeBlock } from "./code-block";

const linesOf = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    index % 10 === 9 ? "" : `const value${index} = ${index};`,
  ).join("\n");

describe("CodeBlock", () => {
  it("keeps the earlier lines' elements as streamed code grows", async () => {
    await syntaxLanguage("ts")?.load();
    const { container, rerender } = renderWithProviders(
      <CodeBlock code={linesOf(200)} isArriving language="ts" />,
    );
    const first = container.querySelector(".line");
    expect(first?.textContent).toBe("const value0 = 0;");

    rerender(<CodeBlock code={linesOf(240)} isArriving language="ts" />);

    expect(container.querySelector(".line")).toBe(first);
    expect(container.querySelector("pre")?.textContent).toBe(linesOf(240));
  });
});
