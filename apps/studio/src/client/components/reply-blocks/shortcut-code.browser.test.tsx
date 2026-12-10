import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";
import { page } from "vitest/browser";

import { Markdown } from "../markdown";

it("draws a shortcut in a code span as keys and leaves other code alone", async () => {
  await renderInBrowser(
    <Markdown markdown="Press `Cmd+Shift+4`, or run `npm run build`." />,
  );
  const container = page.getByText(/^Press/).element();
  expect(container.querySelector("kbd")).not.toBeNull();
  expect(
    [...container.querySelectorAll("code")].map((code) => code.textContent),
  ).toEqual(["npm run build"]);
});
