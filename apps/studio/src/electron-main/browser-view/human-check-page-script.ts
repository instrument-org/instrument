// The script that reads whether a guest page asks for a human check, kept free
// of imports so a real-browser test can run it against a real DOM.

/**
 * Runs in the guest's main frame, in an isolated world of its own, and
 * answers "challenge", "rate-limit", "account-warning" or null. It answers
 * only that reason, never any of the page's text, so nothing the page says
 * reaches the agent this way.
 *
 * In order: a challenge's frame or container by where it comes from (Cloudflare,
 * reCAPTCHA's challenge, hCaptcha's challenge, DataDome, HUMAN/PerimeterX,
 * Akamai), shown at a size a person could use; an address whose path reads as
 * one; then a few English phrases in the title, `h1` and `h2`, and any alert or
 * dialog, none of them inside an `<article>`, which is where a page writes
 * about captchas rather than shows one. The title and headings count only on a
 * short page with no article, as a block page is, so a long page of
 * documentation that names "429 Too Many Requests" in a heading, or a post
 * titled for captchas, does not trip it; an alert or dialog counts anywhere,
 * as a warning laid over the page it stopped.
 */
export const HUMAN_CHECK_SOURCE = String.raw`() => {
  const SHORT_PAGE = 3000;
  const shown = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width < 20 || box.height < 20) return false;
    const style = getComputedStyle(el);
    return style.visibility === "visible" && style.display !== "none" && Number(style.opacity) > 0;
  };
  const CHALLENGES = [
    'iframe[src*="challenges.cloudflare.com"]',
    "#challenge-running", "#challenge-stage", "#challenge-form",
    'iframe[src*="/recaptcha/api2/bframe"]', 'iframe[src*="/recaptcha/enterprise/bframe"]',
    'iframe[src*="hcaptcha.com"][src*="frame=challenge"]',
    'iframe[src*="captcha-delivery.com"]',
    "#px-captcha",
    "#sec-if-cpt-container",
  ].join(", ");
  if ([...document.querySelectorAll(CHALLENGES)].some(shown)) return "challenge";
  const path = location.pathname;
  if (/\/(challenge|checkpoint|captcha)(\/|$)/i.test(path) ||
      (/(^|\.)google\.[a-z.]+$/.test(location.hostname) && path.startsWith("/sorry/"))) return "challenge";
  const outsideArticle = (el) => !el.closest("article");
  const text = (el) => (el.innerText || "").replace(/\s+/g, " ").trim();
  const short = !document.querySelector("article") &&
    (document.body ? document.body.innerText.length : 0) < SHORT_PAGE;
  const said = [...document.querySelectorAll('[role="alert"], [role="alertdialog"], [role="dialog"], dialog[open]')]
    .filter((el) => outsideArticle(el) && el.getClientRects().length > 0)
    .map(text);
  if (short) {
    said.push(document.title.trim());
    for (const el of document.querySelectorAll("h1, h2")) {
      if (outsideArticle(el) && el.getClientRects().length > 0) said.push(text(el));
    }
  }
  for (const line of said) {
    if (/we (suspect|detected) automated (behavior|activity)|suspected automated (behavior|activity)|automated (behavior|activity) on your account|your account (has been|is) (temporarily )?(restricted|suspended|locked)|suspicious activity (on|in) your account/i.test(line)) return "account-warning";
    if (/^just a moment\.{0,3}$|verify (that )?you('re| are) (a )?human|confirm (that )?you('re| are) (a )?human|unusual traffic from your computer|complete (the|this) (captcha|security check)|checking your browser before|press (and|&) hold/i.test(line)) return "challenge";
    if (/too many requests|rate limit exceeded|you('re| are) temporarily blocked|we restrict certain activity to protect our community|we limit how often you can/i.test(line)) return "rate-limit";
  }
  return null;
}`;
