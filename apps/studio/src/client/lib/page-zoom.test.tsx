import { afterEach, expect, it, vi } from "vitest";

import { installPageZoom } from "./page-zoom";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("says a new zoom before anything else measures the page it resized", () => {
  let zoom = 1;
  vi.stubGlobal("api", { pageZoom: () => zoom });
  const said = () =>
    document.documentElement.style.getPropertyValue("--app-zoom");
  installPageZoom();
  expect(said()).toBe("1");

  const measured: string[] = [];
  window.addEventListener("resize", () => measured.push(said()));
  zoom = 1.25;
  window.dispatchEvent(new Event("resize"));
  expect(measured).toEqual(["1.25"]);
});
