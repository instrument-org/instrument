import { afterEach, describe, expect, it } from "vitest";

import { HUMAN_CHECK_SOURCE } from "./human-check-page-script";

// The guest runs the script as source in an isolated world; here it runs as
// source in the page's own world, which reads the same DOM, told the address.
const check = (at = "https://shop.example.com/cart"): unknown =>
  // oxlint-disable-next-line no-eval -- the script is source text by design
  (0, eval)(`(location) => (${HUMAN_CHECK_SOURCE})()`)(new URL(at));

const title = document.title;

afterEach(() => {
  document.body.replaceChildren();
  document.title = title;
});

/**
 * An iframe naming a source the script matches. `srcdoc` wins over `src`, so
 * nothing loads: the test page has no business reaching those hosts.
 */
const frame = (src: string, style = "width: 300px; height: 80px") =>
  `<iframe srcdoc="" src="${src}" style="${style}"></iframe>`;

describe("the human check page script", () => {
  it.each([
    [
      "a DataDome frame",
      frame("https://geo.captcha-delivery.com/captcha/?initialCid=abc"),
    ],
    [
      "a HUMAN press-and-hold box",
      `<div id="px-captcha" style="width: 300px; height: 100px"></div>`,
    ],
    [
      "an Imperva frame alone on its page",
      frame("/_Incapsula_Resource?SWUDNSAI=31&xinfo=1"),
    ],
  ])("finds %s", (_, html) => {
    document.body.innerHTML = html;

    expect(check()).toBe("challenge");
  });

  it.each([
    ["https://www.google.com/sorry/index?continue=x", "challenge"],
    ["https://www.example.com/checkpoint/challenge/abc", "challenge"],
    ["https://www.example.com/errors/validateCaptcha", "challenge"],
    ["https://www.instagram.com/challenge/?next=x", "challenge"],
    ["https://www.example.com/checkpoint/continue?token=x", "challenge"],
    ["https://www.example.com/checkpoint/validate", "challenge"],
    ["https://www.example.com/checkpoint/lg/login", "content"],
    ["https://en.wikipedia.org/wiki/CAPTCHA", "content"],
    ["https://www.example.com/challenge/two-sum", "content"],
  ])("reads the address %s as %s", (address, shows) => {
    document.body.innerHTML = "<h1>A page</h1>";

    expect(check(address)).toBe(shows);
  });

  it.each([
    [
      "reCAPTCHA",
      frame("https://www.google.com/recaptcha/api2/bframe?hl=en&v=abc&k=key"),
    ],
    [
      "hCaptcha",
      frame(
        "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=challenge&id=0",
      ),
    ],
  ])(
    "tells a puzzle of %s's over a page from a page that is a check",
    (_, html) => {
      document.body.innerHTML = `<h1>Sign in</h1>${html}`;

      expect(check()).toBe("puzzle");
    },
  );

  it.each([
    [
      "a puzzle kept hidden until it is needed",
      `<div style="visibility: hidden; position: absolute; top: -10000px">${frame("https://www.google.com/recaptcha/api2/bframe?k=key")}</div>`,
    ],
    [
      "a captcha box waiting in a form",
      frame(
        "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=checkbox&id=0",
      ),
    ],
  ])("passes over %s", (_, html) => {
    document.body.innerHTML = `<h1>Contact us</h1>${html}`;

    expect(check()).toBe("content");
  });

  it("calls a page blank until it has words or a picture", () => {
    document.body.innerHTML = `<div id="root"></div>`;
    expect(check()).toBe("blank");

    document.body.innerHTML = `<canvas width="300" height="200"></canvas>`;
    expect(check()).toBe("content");
  });
});
