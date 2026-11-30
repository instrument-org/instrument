import { afterEach, describe, expect, it } from "vitest";

import { HUMAN_CHECK_SOURCE } from "./human-check-page-script";

// The guest runs the script as source in an isolated world; here it runs as
// source in the page's own world, which reads the same DOM.
// oxlint-disable-next-line no-eval -- the script is source text by design
const check = (): unknown => (0, eval)(`(${HUMAN_CHECK_SOURCE})()`);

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
      "a Cloudflare challenge frame",
      frame(
        "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/if/ov2/av0/rcv/abc",
      ),
    ],
    [
      "a reCAPTCHA challenge frame",
      frame("https://www.google.com/recaptcha/api2/bframe?hl=en&v=abc&k=key"),
    ],
    [
      "an hCaptcha challenge frame",
      frame(
        "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=challenge&id=0",
      ),
    ],
    [
      "a DataDome frame",
      frame("https://geo.captcha-delivery.com/captcha/?initialCid=abc"),
    ],
    [
      "a HUMAN press-and-hold box",
      `<div id="px-captcha" style="width: 300px; height: 100px"></div>`,
    ],
  ])("finds %s", (_, html) => {
    document.body.innerHTML = html;

    expect(check()).toBe("challenge");
  });

  it.each([
    [
      "a reCAPTCHA challenge frame hidden until it is needed",
      `<div style="visibility: hidden; position: absolute; top: -10000px">${frame("https://www.google.com/recaptcha/api2/bframe?k=key")}</div>`,
    ],
    [
      "an hCaptcha checkbox",
      frame(
        "https://newassets.hcaptcha.com/captcha/v1/abc/static/hcaptcha.html#frame=checkbox&id=0",
      ),
    ],
    [
      "an invisible Turnstile frame",
      frame(
        "https://challenges.cloudflare.com/cdn-cgi/challenge-platform/turnstile/if",
        "width: 0; height: 0; border: 0",
      ),
    ],
  ])("passes over %s", (_, html) => {
    document.body.innerHTML = html;

    expect(check()).toBeNull();
  });

  it("passes over an article about captchas", () => {
    document.title = "Verify you are human: why sites ask";
    document.body.innerHTML = `<main><article>
      <h1>Verify you are human: why sites ask</h1>
      <h2>Too many requests and other blocks</h2>
      <p>Sites ask you to complete the captcha when they see unusual traffic from your computer.</p>
      <div role="alert">Checking your browser before accessing the site is common.</div>
    </article></main>`;

    expect(check()).toBeNull();
  });

  it("reads a short Too many requests page", () => {
    document.title = "429 Too Many Requests";
    document.body.innerHTML = `<center><h1>429 Too Many Requests</h1></center><hr><center>nginx</center>`;

    expect(check()).toBe("rate-limit");
  });

  it("passes over a long page of documentation that names a 429", () => {
    document.title = "Errors | API reference";
    document.body.innerHTML = `<h1>Errors</h1><h2>429 Too Many Requests</h2><p>${"Retry with backoff. ".repeat(200)}</p>`;

    expect(check()).toBeNull();
  });

  it("reads a warning about the account in a dialog over a long page", () => {
    document.body.innerHTML = `<p>${"A feed. ".repeat(500)}</p><div role="dialog"><h2>We suspect automated behavior on your account</h2></div>`;

    expect(check()).toBe("account-warning");
  });

  it("reads a Cloudflare interstitial by its title", () => {
    document.title = "Just a moment...";
    document.body.innerHTML = `<div class="main-wrapper"><noscript>Enable JavaScript and cookies to continue</noscript></div>`;

    expect(check()).toBe("challenge");
  });
});
