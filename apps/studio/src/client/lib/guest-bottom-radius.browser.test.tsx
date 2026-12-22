import { expect, it } from "vitest";

import { zoomedRadius } from "./guest-bottom-radius";

it("scales each corner by the zoom, in a form the pool can split on spaces", () => {
  const [left, right] = (zoomedRadius(" 10px 0px", 1.5) ?? "").split(/\s+/);
  const box = document.createElement("div");
  // As the pool writes a guest's corners.
  box.style.borderRadius = `0 0 ${right ?? ""} ${left ?? ""}`;
  document.body.append(box);
  const drawn = getComputedStyle(box);
  expect([drawn.borderBottomLeftRadius, drawn.borderBottomRightRadius]).toEqual(
    ["15px", "0px"],
  );
  box.remove();
});
