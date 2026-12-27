import { renderInBrowser } from "@/tests/render-browser";
import { expect, it } from "vitest";

import { ChatLineIcon } from "./chat-line";
import { WorkingMark } from "./icons/working-mark";

it("centers the working mark, which is larger than the icon's place", async () => {
  const { container } = await renderInBrowser(
    <ChatLineIcon>
      <WorkingMark />
    </ChatLineIcon>,
  );
  const mark = container.querySelector(".working-mark");
  const place = mark?.parentElement;
  if (!mark || !place) throw new Error("no mark");
  const middle = (element: Element) => {
    const { height, left, top, width } = element.getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  };
  expect(middle(mark)).toEqual(middle(place));
});
