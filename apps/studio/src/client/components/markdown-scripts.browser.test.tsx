import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import { SessionMarkdown } from "./session-markdown";

function found(selector: string) {
  const element = document.querySelector(selector);
  if (!element) {
    throw new Error(`expected ${selector}`);
  }
  return element;
}

it.each([false, true])(
  "draws bold that ends on Chinese punctuation, streaming %s",
  async (isStreaming) => {
    await renderInBrowser(
      <SessionMarkdown
        isStreaming={isStreaming}
        markdown={"第一段。\n\n**注意：**请先保存。"}
      />,
    );
    expect(found("strong").textContent).toBe("注意：");
  },
);
